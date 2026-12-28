import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { Object3D } from 'three';
import { useScene3DStore } from '../store/scene3DStore';
import { evaluateCsgOperation, evaluateCsgOperationViaBackend, cleanCsgGeometryData } from '../csgOps';

interface CsgHandlerProps {
  objectRefs: Record<string, Object3D>;
}

/** Lives inside `<Canvas>` so it can reach the two source objects' live `THREE.Mesh` instances
 *  (with up-to-date `matrixWorld` and real geometry) -- the store only holds plain data, not
 *  Object3Ds, so the actual boolean-op call has to happen here rather than in the store action
 *  itself. Same "counter-driven request consumed by an in-Canvas handler" pattern as
 *  `ExportHandler`/`FocusHandler` -- `csgRequestId` is monotonic and never reset (unlike the
 *  request payload, which does get cleared/replaced), see the store's comment for why that
 *  distinction mattered here specifically. */
export default function CsgHandler({ objectRefs }: CsgHandlerProps) {
  const csgRequestId = useScene3DStore(s => s.csgRequestId);
  const csgRequestPayload = useScene3DStore(s => s.csgRequestPayload);
  const resolveCsgOperation = useScene3DStore(s => s.resolveCsgOperation);
  const voxelResolution = useScene3DStore(s => s.csgRepairVoxelResolution);
  const smoothingIterations = useScene3DStore(s => s.csgRepairSmoothingIterations);
  const targetFaceCount = useScene3DStore(s => s.csgRepairTargetFaceCount);
  const lastHandled = useRef(0);

  useEffect(() => {
    if (csgRequestId === lastHandled.current || !csgRequestPayload) return;
    lastHandled.current = csgRequestId;

    const [idA, idB] = csgRequestPayload.ids;
    const meshA = objectRefs[idA];
    const meshB = objectRefs[idB];
    if (!(meshA instanceof THREE.Mesh) || !(meshB instanceof THREE.Mesh)) {
      console.error('Boolean op requires two ordinary meshes (primitives or CSG results) -- imported glTF groups and empty groups are not supported yet.');
      return;
    }

    (async () => {
      const repairOptions = { voxelResolution, smoothingIterations, targetFaceCount };
      try {
        // Primary path: an exact, watertight boolean via the backend (see `csgOps.ts`'s own doc
        // comment on `evaluateCsgOperationViaBackend` for why -- `three-bvh-csg` below was
        // confirmed to come back broken/non-watertight for perfectly ordinary inputs).
        const geometryData = await evaluateCsgOperationViaBackend(meshA, meshB, csgRequestPayload.operation, repairOptions);
        resolveCsgOperation(geometryData, csgRequestPayload.ids);
      } catch (backendErr) {
        console.warn('Backend boolean op failed, falling back to client-side three-bvh-csg', backendErr);
        try {
          const rawGeometryData = evaluateCsgOperation(meshA, meshB, csgRequestPayload.operation);
          let geometryData = rawGeometryData;
          try {
            geometryData = await cleanCsgGeometryData(rawGeometryData, repairOptions);
          } catch (cleanupErr) {
            // Best-effort: `three-bvh-csg`'s own raw output routinely has messy seam geometry that
            // this cleanup fixes, but the raw result is still usable on its own -- don't block the
            // whole boolean op just because the repair pass itself couldn't run/succeed.
            console.warn('CSG result cleanup failed, using raw (unrepaired) geometry', cleanupErr);
          }
          resolveCsgOperation(geometryData, csgRequestPayload.ids);
        } catch (err) {
          console.error('Boolean operation failed', err);
        }
      }
    })();
  }, [csgRequestId, csgRequestPayload, objectRefs, resolveCsgOperation, voxelResolution, smoothingIterations, targetFaceCount]);

  return null;
}

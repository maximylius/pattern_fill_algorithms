import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { Object3D } from 'three';
import { useScene3DStore } from '../store/scene3DStore';
import { evaluateCsgOperation } from '../csgOps';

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

    try {
      const geometryData = evaluateCsgOperation(meshA, meshB, csgRequestPayload.operation);
      resolveCsgOperation(geometryData, csgRequestPayload.ids);
    } catch (err) {
      console.error('Boolean operation failed', err);
    }
  }, [csgRequestId, csgRequestPayload, objectRefs, resolveCsgOperation]);

  return null;
}

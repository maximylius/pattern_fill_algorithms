import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { Object3D } from 'three';
import { useScene3DStore } from '../store/scene3DStore';
import { useCapturedHeightFieldRegistry } from '../../../stores/capturedHeightFieldRegistry';
import { compositeHeightFieldGrids } from '../heightFieldCompositor';
import type { HeightFieldObjectGrid } from '../heightFieldCompositor';

interface HeightFieldCaptureHandlerProps {
  objectRefs: Record<string, Object3D>;
}

function collectMeshes(root: Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse(child => { if (child instanceof THREE.Mesh) meshes.push(child); });
  return meshes;
}

const uid = () => crypto.randomUUID();

/** Lives inside `<Canvas>` so it can reach every participating object's live geometry -- the
 *  store only holds plain data, not `THREE.Mesh`es. Same "counter-driven request consumed by an
 *  in-Canvas handler" pattern as `CsgHandler`/`BlanketHandler`.
 *
 *  The actual depth-peel + compositing algorithm `HeightFieldCapture`'s doc comment describes,
 *  finally implemented (see `ROADMAP_SDF_BLEND.md`'s "The new direction" section for the full
 *  design this executes):
 *  1. For each participating solid object (primitive/mesh/csg -- water/image2d/blanket/group
 *     aren't real raycastable geometry, same scope limit `CsgHandler`/`BlanketHandler` already
 *     have; GROUP-as-one-blend-unit is accepted by the data model but NOT YET independently
 *     raycasted here -- a group's own children just participate individually, undocumented gap
 *     noted in the roadmap), cast one ORTHOGONAL ray per grid cell (parallel rays sharing the
 *     viewpoint's own `direction`, not converging to a single eye point -- see
 *     `HeightFieldCapture.viewpoint`'s own doc comment for why orthographic specifically) and
 *     record the nearest hit's distance as that object's own height at that cell (closer to the
 *     camera = a taller peak, matching the "peaks are closer to camera" convention used
 *     throughout this whole design discussion). No hit = `NaN` ("this object has no surface
 *     here"), not 0.
 *  2. `compositeHeightFieldGrids` folds every object's independent grid into one, per the
 *     capture's own blend graph.
 *  3. The raw grid is published into `capturedHeightFieldRegistry` -- NOT written directly into
 *     `heightLayerRegistry` (a real bug caught live: that registry is a one-way, WHOLESALE-
 *     overwritten mirror of the 2D editor's own layer list, so anything pushed into it from here
 *     would simply vanish the instant the 2D editor's own publish effect next ran). The 2D
 *     editor's `AddHeightLayerPanel` reads `capturedHeightFieldRegistry` and, on an explicit user
 *     click ("Import from 3D Editor"), turns an entry into a real `kind: 'grid'` `heightFn`
 *     (`GridHeight` on the backend) inside an ordinary `kind: 'custom'` layer in its OWN real,
 *     persisted layer list -- same one-way, explicit-PULL convention (not an auto-sync) the
 *     existing reverse "Import Height Map" (3D reading a 2D layer) flow already established. */
export default function HeightFieldCaptureHandler({ objectRefs }: HeightFieldCaptureHandlerProps) {
  const requestId = useScene3DStore(s => s.heightFieldCaptureRequestId);
  const payload = useScene3DStore(s => s.heightFieldCapturePayload);
  const heightFields = useScene3DStore(s => s.heightFields);
  const objects = useScene3DStore(s => s.objects);
  const resolveHeightFieldCapture = useScene3DStore(s => s.resolveHeightFieldCapture);
  const lastHandled = useRef(0);

  useEffect(() => {
    if (requestId === lastHandled.current || !payload) return;
    lastHandled.current = requestId;

    const heightField = heightFields.find(f => f.id === payload.heightFieldId);
    if (!heightField) {
      console.error('Height Field capture: recipe not found.');
      return;
    }

    try {
      const { viewpoint, resolution, objectBlendConfig } = heightField;
      const isPerspective = viewpoint.projectionMode === 'perspective';
      const nx = Math.max(2, Math.round(resolution));
      const ny = nx;
      const cellSize = (2 * viewpoint.frustumHalfSize) / (nx - 1);
      const maxDistance = viewpoint.maxDistance && viewpoint.maxDistance > 0 ? viewpoint.maxDistance : Infinity;
      // Perspective's own "reach" for sizing the grid's own bounds label -- there's no natural
      // frustum half-size for an unbounded perspective capture, so fall back to the same fixed
      // multiple of frustumHalfSize the gizmo's own preview cone uses when no floor is set.
      const perspectiveReach = Number.isFinite(maxDistance) ? maxDistance : viewpoint.frustumHalfSize * 4;
      const tanHalfFov = Math.tan(((viewpoint.fovDegrees ?? 60) * Math.PI) / 360);

      const forward = new THREE.Vector3(...viewpoint.direction).normalize();
      const worldUp = Math.abs(forward.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const right = new THREE.Vector3().crossVectors(worldUp, forward).normalize();
      const up2 = new THREE.Vector3().crossVectors(forward, right).normalize();
      const camPos = new THREE.Vector3(...viewpoint.position);
      const baseX = camPos.dot(right);
      const baseY = camPos.dot(up2);
      const originX = baseX - ((nx - 1) / 2) * cellSize;
      const originY = baseY - ((ny - 1) / 2) * cellSize;

      const raycastable = objects.filter(o => o.visible && (o.kind === 'primitive' || o.kind === 'mesh' || o.kind === 'csg'));
      const meshesByObject = raycastable
        .map(obj => {
          const ref = objectRefs[obj.id];
          if (!ref) return null;
          const meshes = collectMeshes(ref);
          if (meshes.length === 0) return null;
          meshes.forEach(m => m.updateWorldMatrix(true, false));
          return { obj, meshes };
        })
        .filter((v): v is { obj: typeof raycastable[number]; meshes: THREE.Mesh[] } => v !== null);

      if (meshesByObject.length === 0) {
        console.error('Height Field capture: no raycastable objects found in the scene.');
        return;
      }

      const ray = new THREE.Ray();
      const raycaster = new THREE.Raycaster();
      const samplePos = new THREE.Vector3();
      const rayDir = new THREE.Vector3();
      let rows: number[][];

      if (isPerspective) {
        // Direct ask ("why not both" -- give the capture camera an angle option too): rays fan
        // out from ONE point instead of running parallel, so -- unlike orthographic, where every
        // object's grid cell (ix, iy) shares the exact same real-world (x, y) column regardless of
        // which object is being tested -- two objects at different depths hit by "the same" ray
        // ANGLE land at genuinely different real-world positions. Per-object grids sharing one
        // cell layout (this file's own `compositeHeightFieldGrids` blend-graph path) would
        // silently blend unrelated locations together under perspective. Scoped down instead
        // (direct decision, after walking through the ball/wall example live): perspective mode
        // tests every object PER RAY and keeps whichever is globally nearest -- no cross-object
        // blend graph in this mode, matching a real camera's own "nearest surface wins" behavior
        // anyway. Orthographic keeps its full existing blend-graph behavior untouched.
        raycaster.far = maxDistance;
        const data = new Float32Array(nx * ny).fill(NaN);
        for (let iy = 0; iy < ny; iy++) {
          for (let ix = 0; ix < nx; ix++) {
            const u = (ix / (nx - 1)) * 2 - 1;
            const v = (iy / (ny - 1)) * 2 - 1;
            rayDir.copy(forward)
              .addScaledVector(right, u * tanHalfFov)
              .addScaledVector(up2, v * tanHalfFov)
              .normalize();
            ray.origin.copy(camPos);
            ray.direction.copy(rayDir);
            raycaster.set(ray.origin, ray.direction);

            let nearest = Infinity;
            for (const { meshes } of meshesByObject) {
              for (const mesh of meshes) {
                const hits = raycaster.intersectObject(mesh, false);
                for (const hit of hits) {
                  if (hit.distance > 1e-6 && hit.distance < nearest) nearest = hit.distance;
                }
              }
            }
            if (Number.isFinite(nearest)) data[ix + iy * nx] = -nearest;
          }
        }
        rows = [];
        for (let iy = 0; iy < ny; iy++) {
          const row: number[] = [];
          for (let ix = 0; ix < nx; ix++) row.push(data[ix + iy * nx]);
          rows.push(row);
        }
      } else {
        const grids: HeightFieldObjectGrid[] = [];
        for (const { obj, meshes } of meshesByObject) {
          const data = new Float32Array(nx * ny).fill(NaN);
          for (let iy = 0; iy < ny; iy++) {
            for (let ix = 0; ix < nx; ix++) {
              const offsetRight = (ix * cellSize) - ((nx - 1) / 2) * cellSize;
              const offsetUp = (iy * cellSize) - ((ny - 1) / 2) * cellSize;
              samplePos.copy(camPos)
                .addScaledVector(right, offsetRight)
                .addScaledVector(up2, offsetUp);
              ray.origin.copy(samplePos);
              ray.direction.copy(forward);
              raycaster.set(ray.origin, ray.direction);
              // Direct ask: "the height field in the 3d shall also receive a floor: the maximum
              // distance that is captured... adjustable" -- a ray traveling this far without
              // hitting anything is a genuine miss (stays NaN), not an infinitely-deep hit.
              raycaster.far = maxDistance;

              let nearest = Infinity;
              for (const mesh of meshes) {
                const hits = raycaster.intersectObject(mesh, false);
                for (const hit of hits) {
                  if (hit.distance > 1e-6 && hit.distance < nearest) nearest = hit.distance;
                }
              }
              if (Number.isFinite(nearest)) data[ix + iy * nx] = -nearest;
            }
          }
          grids.push({ id: obj.id, data });
        }

        const composited = compositeHeightFieldGrids(grids, objectBlendConfig, [nx, ny]);
        rows = [];
        for (let iy = 0; iy < ny; iy++) {
          const row: number[] = [];
          for (let ix = 0; ix < nx; ix++) row.push(composited[ix + iy * nx]);
          rows.push(row);
        }
      }

      // Perspective's own grid cells are ANGULAR, not spatial -- `originX/Y`/`cellSize` above
      // (built from `frustumHalfSize`, an orthographic-only concept) don't describe real-world
      // extents for this mode. Best-effort approximation: treat every ray as if it landed exactly
      // at `perspectiveReach` (as though a single flat wall sat there) -- exact for that one depth,
      // an approximation for anything nearer/further, same unavoidable tradeoff this whole mode's
      // own UI warning already flags.
      const effectiveCellSize = isPerspective ? (2 * perspectiveReach * tanHalfFov) / (nx - 1) : cellSize;
      const effectiveOriginX = isPerspective ? baseX - ((nx - 1) / 2) * effectiveCellSize : originX;
      const effectiveOriginY = isPerspective ? baseY - ((ny - 1) / 2) * effectiveCellSize : originY;

      const minX = effectiveOriginX;
      const minY = effectiveOriginY;
      const maxX = effectiveOriginX + (nx - 1) * effectiveCellSize;
      const maxY = effectiveOriginY + (ny - 1) * effectiveCellSize;
      const layerId = uid();

      useCapturedHeightFieldRegistry.getState().publishCapture({
        id: layerId,
        name: heightField.name,
        data: rows,
        bounds: { minX, minY, maxX, maxY },
        originX: effectiveOriginX, originY: effectiveOriginY, cellSize: effectiveCellSize,
      });

      resolveHeightFieldCapture(heightField.id, layerId);
    } catch (err) {
      console.error('Height Field capture failed', err);
    }
  }, [requestId, payload, heightFields, objects, objectRefs, resolveHeightFieldCapture]);

  return null;
}

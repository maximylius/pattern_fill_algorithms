import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useScene3DStore } from '../store/scene3DStore';
import { materializeMeshWrapShapes } from '../materializeMeshWrapShapes';
import type { MeshWrapMaterializeRun } from '../materializeMeshWrapShapes';

/** The actual "finish the feature" step, triggered once (not per-frame like `MeshWrapLiveOverlay`,
 *  which this otherwise mirrors the math of): reprojects the CURRENT `meshWrapWorldPoints` through
 *  the live camera one last time and writes the result into the 2D editor as real shapes, via
 *  `materializeMeshWrapShapes`. Lives inside `<Canvas>` for the same reason `MeshWrapLiveOverlay`
 *  does -- needs the real live `THREE.Camera`, which the panel (outside the Canvas tree) can't
 *  reach. Same "counter-driven request consumed by an in-Canvas handler" pattern as `CsgHandler`.
 *
 *  A ring that's PARTIALLY clipped (some of its points fell outside the mesh's UV footprint, were
 *  backface-culled, or ended up behind the camera) has no well-defined "inside" to fill anymore, so
 *  it's split into its maximal contiguous OK runs and each materialized as an OPEN polyline
 *  (`createSvgShape`'s `isLine` option) instead of pretending it's still a closed, fillable shape.
 *  A ring that survived completely intact is materialized as one real closed shape. */
export default function MeshWrapMaterializeHandler() {
  const liveCamera = useThree(s => s.camera);
  const requestId = useScene3DStore(s => s.meshWrapMaterializeRequestId);
  const payload = useScene3DStore(s => s.meshWrapMaterializePayload);
  const worldPoints = useScene3DStore(s => s.meshWrapWorldPoints);
  const unwrapped = useScene3DStore(s => s.meshWrapUnwrapped);
  const storedCameraPosition = useScene3DStore(s => s.meshWrapCameraPosition);
  const storedCameraDirection = useScene3DStore(s => s.meshWrapCameraDirection);
  const resolveMeshWrapMaterialize = useScene3DStore(s => s.resolveMeshWrapMaterialize);
  const lastHandled = useRef(0);

  useEffect(() => {
    if (requestId === lastHandled.current || !payload) return;
    lastHandled.current = requestId;

    if (!worldPoints || !worldPoints.ringLengths || worldPoints.ringLengths.length === 0) {
      resolveMeshWrapMaterialize({ created: 0, error: 'No projected pattern to insert -- run "Preview Pattern" (a real pattern layer, not the debug grid) first.' });
      return;
    }
    if (!unwrapped) {
      resolveMeshWrapMaterialize({ created: 0, error: 'No unwrapped mesh available.' });
      return;
    }

    // A dedicated captured camera (see `requestCaptureMeshWrapCamera`'s doc comment) takes priority
    // over wherever the viewport is currently pointed, for the same "stable, reproducible output"
    // reason the flat preview prefers it too -- built as a clone of the live camera (same lens/fov/
    // aspect/near/far) with just its position/orientation overridden, so `.project()` still does
    // Three's own exact math, just from a different vantage point instead of a hand-rolled one.
    let camera = liveCamera;
    let cameraPosition = liveCamera.position;
    if (storedCameraPosition && storedCameraDirection) {
      const cloned = liveCamera.clone();
      cloned.position.set(...storedCameraPosition);
      cloned.lookAt(
        storedCameraPosition[0] + storedCameraDirection[0] * 10,
        storedCameraPosition[1] + storedCameraDirection[1] * 10,
        storedCameraPosition[2] + storedCameraDirection[2] * 10,
      );
      cloned.updateMatrixWorld(true);
      if ('updateProjectionMatrix' in cloned) (cloned as THREE.PerspectiveCamera).updateProjectionMatrix();
      camera = cloned;
      cameraPosition = cloned.position;
    }

    // Per-face normal + centroid for the live backface test -- same computation
    // `MeshWrapLiveOverlay` does, just once here instead of every frame.
    const normals: THREE.Vector3[] = [];
    const centroids: THREE.Vector3[] = [];
    for (const [a, b, c] of unwrapped.faces) {
      const va = new THREE.Vector3(...unwrapped.vertices[a]);
      const vb = new THREE.Vector3(...unwrapped.vertices[b]);
      const vc = new THREE.Vector3(...unwrapped.vertices[c]);
      normals.push(new THREE.Vector3().subVectors(vb, va).cross(new THREE.Vector3().subVectors(vc, va)).normalize());
      centroids.push(new THREE.Vector3().add(va).add(vb).add(vc).multiplyScalar(1 / 3));
    }
    const viewDir = new THREE.Vector3();
    const isVisible = (faceIdx: number) => {
      if (faceIdx < 0 || faceIdx >= normals.length) return false;
      viewDir.subVectors(cameraPosition, centroids[faceIdx]);
      return normals[faceIdx].dot(viewDir) > 0;
    };

    const ndcVec = new THREE.Vector3();
    const toNdc = (p: [number, number, number]): [number, number] | null => {
      ndcVec.set(p[0], p[1], p[2]).project(camera);
      if (ndcVec.z > 1) return null; // behind the camera / beyond the far plane
      return [ndcVec.x, ndcVec.y];
    };

    const runs: MeshWrapMaterializeRun[] = [];
    let offset = 0;
    for (const len of worldPoints.ringLengths) {
      const ok: boolean[] = [];
      const ndc: ([number, number] | null)[] = [];
      for (let k = 0; k < len; k++) {
        const i = offset + k;
        const point = worldPoints.valid[i] && isVisible(worldPoints.faceIndices[i]) ? toNdc(worldPoints.worldPoints[i]) : null;
        ndc.push(point);
        ok.push(point !== null);
      }

      if (ok.every(Boolean)) {
        runs.push({ points: ndc as [number, number][], closed: true });
      } else {
        // Walk the ring (circularly) collecting maximal contiguous OK runs.
        let start = 0;
        while (start < len && ok[start]) start++; // find a break to start from, if one exists
        if (start < len) {
          for (let k = 0; k < len; k++) {
            const idx = (start + k) % len;
            if (ok[idx]) {
              const run: [number, number][] = [ndc[idx] as [number, number]];
              let j = k + 1;
              while (j < len && ok[(start + j) % len]) {
                run.push(ndc[(start + j) % len] as [number, number]);
                j++;
              }
              if (run.length >= 2) runs.push({ points: run, closed: false });
              k = j;
            }
          }
        }
      }
      offset += len;
    }

    const result = materializeMeshWrapShapes(payload.outputLayerId, runs);
    resolveMeshWrapMaterialize(result);
  }, [requestId, payload, worldPoints, unwrapped, liveCamera, storedCameraPosition, storedCameraDirection, resolveMeshWrapMaterialize]);

  return null;
}

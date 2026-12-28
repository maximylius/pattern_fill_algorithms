import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useScene3DStore } from '../store/scene3DStore';
import { computeGridCellAreaRatios, areaRatioColor } from '../meshSampling';

interface MeshWrapLiveOverlayProps {
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
}

/** Live "painted onto the object" rendering of the mesh-wrap pattern, entirely client-side --
 *  reprojects `meshWrapWorldPoints` (a one-time, camera-INDEPENDENT bake computed synchronously
 *  client-side by `computeMeshWrapWorldPoints`/`meshSampling.ts` -- no backend round-trip, see
 *  their own doc comments) through the REAL live `THREE.Camera` every frame via
 *  `Vector3.project(camera)`, the same thing Three.js's own renderer uses internally -- no need to
 *  hand-port or calibrate a separate camera model here (that concern is real for the backend's
 *  Python-side math, which has no access to an actual `THREE.Camera`; this component does, so it
 *  sidesteps it entirely). Draws onto a plain 2D `<canvas>` that `SceneCanvas.tsx` positions as a
 *  transparent, pointer-events-none overlay exactly on top of the R3F canvas -- this component
 *  itself renders nothing (`return null`), it only ever touches `canvasRef.current` imperatively
 *  inside `useFrame`, since redoing this via React state/re-renders at 60fps would be wasteful.
 *
 *  ONLY shows this mesh's own front-facing (visible) geometry -- occluded/back-facing points are
 *  skipped entirely, not dimmed (direct ask: "we dont need the backface to be visible in that
 *  version"). Does NOT account for a DIFFERENT scene object occluding this one -- same documented
 *  scope limit as `mesh_visibility.py` (backface culling is exact for a convex mesh, a necessary
 *  pre-filter only for a non-convex one or a multi-object scene). Also doesn't track live object
 *  transforms -- `meshWrapWorldPoints` are baked in world space at merge time, so moving the
 *  underlying object afterward would leave the overlay stale until Preview is re-run (same
 *  "bake once, reproject the camera live" model the rest of this pipeline already uses). */
export default function MeshWrapLiveOverlay({ canvasRef }: MeshWrapLiveOverlayProps) {
  const camera = useThree(s => s.camera);
  const size = useThree(s => s.size);
  const worldPoints = useScene3DStore(s => s.meshWrapWorldPoints);
  const unwrapped = useScene3DStore(s => s.meshWrapUnwrapped);

  // Per-face normal + centroid, recomputed only when the mesh itself changes (not every frame) --
  // the only thing that needs to happen every frame is the cheap camera-relative visibility test.
  const faceGeometry = useMemo(() => {
    if (!unwrapped) return null;
    const verts = unwrapped.vertices;
    const faces = unwrapped.faces;
    const normals: THREE.Vector3[] = [];
    const centroids: THREE.Vector3[] = [];
    for (const [a, b, c] of faces) {
      const va = new THREE.Vector3(...verts[a]);
      const vb = new THREE.Vector3(...verts[b]);
      const vc = new THREE.Vector3(...verts[c]);
      const normal = new THREE.Vector3().subVectors(vb, va).cross(new THREE.Vector3().subVectors(vc, va)).normalize();
      const centroid = new THREE.Vector3().add(va).add(vb).add(vc).multiplyScalar(1 / 3);
      normals.push(normal);
      centroids.push(centroid);
    }
    return { normals, centroids };
  }, [unwrapped]);

  const worldVec = useRef(new THREE.Vector3());
  const viewDir = useRef(new THREE.Vector3());

  // Camera-independent, so computed once per bake rather than every frame -- see
  // `computeGridCellAreaRatios`'s own doc comment.
  const gridRatios = useMemo(() => {
    if (!worldPoints?.gridResolution || !worldPoints.uvPoints) return null;
    return computeGridCellAreaRatios(worldPoints.uvPoints, worldPoints.worldPoints, worldPoints.valid, worldPoints.gridResolution);
  }, [worldPoints]);

  useFrame(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (canvas.width !== size.width || canvas.height !== size.height) {
      canvas.width = size.width;
      canvas.height = size.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (!worldPoints || !faceGeometry) return;
    const { normals, centroids } = faceGeometry;

    const isVisible = (faceIdx: number) => {
      if (faceIdx < 0 || faceIdx >= normals.length) return false;
      viewDir.current.subVectors(camera.position, centroids[faceIdx]);
      return normals[faceIdx].dot(viewDir.current) > 0;
    };

    const toPixel = (p: [number, number, number]): [number, number] | null => {
      worldVec.current.set(p[0], p[1], p[2]).project(camera);
      if (worldVec.current.z > 1) return null; // behind the camera / beyond the far plane
      const px = ((worldVec.current.x + 1) / 2) * canvas.width;
      const py = ((1 - worldVec.current.y) / 2) * canvas.height;
      return [px, py];
    };

    ctx.strokeStyle = '#2b6a8f';
    ctx.fillStyle = '#2b6a8f';
    ctx.lineWidth = 2;

    const ringLengths = worldPoints.ringLengths;
    if (ringLengths && ringLengths.length > 0) {
      let offset = 0;
      for (const len of ringLengths) {
        for (let k = 0; k < len; k++) {
          const i = offset + k;
          const j = offset + ((k + 1) % len);
          if (!worldPoints.valid[i] || !worldPoints.valid[j]) continue;
          if (!isVisible(worldPoints.faceIndices[i]) || !isVisible(worldPoints.faceIndices[j])) continue;
          const a = toPixel(worldPoints.worldPoints[i]);
          const b = toPixel(worldPoints.worldPoints[j]);
          if (!a || !b) continue;
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
          ctx.stroke();
        }
        offset += len;
      }
    } else if (worldPoints.gridResolution) {
      // Synthetic debug grid: real connected cells, filled and colored by area-ratio -- see
      // `computeGridCellAreaRatios`'s doc comment. Only the front-facing part shows at all, per
      // this overlay's own "no backface" design -- a cell is skipped entirely unless ALL 4 corners
      // are valid and on a visible face (a partially-off-mesh or partially-occluded cell has no
      // honest quad to draw).
      const res = worldPoints.gridResolution;
      const n = res + 1;
      for (let i = 0; i < res; i++) {
        for (let j = 0; j < res; j++) {
          const idx00 = i * n + j, idx10 = (i + 1) * n + j, idx11 = (i + 1) * n + (j + 1), idx01 = i * n + (j + 1);
          const idxs = [idx00, idx10, idx11, idx01];
          if (!idxs.every(idx => worldPoints.valid[idx] && isVisible(worldPoints.faceIndices[idx]))) continue;
          const corners = idxs.map(idx => toPixel(worldPoints.worldPoints[idx]));
          if (corners.some(c => !c)) continue;
          const ratio = gridRatios?.[i * res + j] ?? null;
          ctx.fillStyle = ratio !== null ? areaRatioColor(ratio) : '#2b6a8f';
          ctx.strokeStyle = 'rgba(0,0,0,0.25)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(corners[0]![0], corners[0]![1]);
          for (const c of corners.slice(1)) ctx.lineTo(c![0], c![1]);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }
    }
  });

  return null;
}

import * as THREE from 'three';

/** Extracts one mesh's live geometry as plain world-space vertex/face arrays (applying its current
 *  `matrixWorld`) -- the backend only understands plain numpy arrays, not `THREE.Mesh`es. Shared by
 *  `MeshPatternWrapHandler.tsx` (mesh-wrap merge) and `csgOps.ts` (boolean ops), both of which send
 *  live scene meshes to a backend route using this exact convention. */
export function meshToWorldSpaceArrays(mesh: THREE.Mesh): { vertices: number[][]; faces: number[][] } {
  const geometry = mesh.geometry;
  const positionAttr = geometry.getAttribute('position');
  const vertices: number[][] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < positionAttr.count; i++) {
    v.fromBufferAttribute(positionAttr, i);
    v.applyMatrix4(mesh.matrixWorld);
    vertices.push([v.x, v.y, v.z]);
  }
  const index = geometry.getIndex();
  const faces: number[][] = [];
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      faces.push([index.getX(i), index.getX(i + 1), index.getX(i + 2)]);
    }
  } else {
    // Non-indexed geometry -- every 3 consecutive positions are already one triangle.
    for (let i = 0; i < positionAttr.count; i += 3) faces.push([i, i + 1, i + 2]);
  }
  return { vertices, faces };
}

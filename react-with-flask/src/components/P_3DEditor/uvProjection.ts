import * as THREE from 'three';
import type { UvProjection } from './types';

/** Recomputes `geometry`'s 'uv' attribute in place from its own vertex positions per the chosen
 *  `UvProjection` -- a no-op for 'native' (leaves whatever UVs the geometry already has). Works on
 *  ANY geometry regardless of primitive type, which is the point: it lets e.g. a box be given a
 *  spherical wrap instead of its native per-face unwrap. See `types.ts`'s `UvProjection` doc
 *  comment for what each mode actually does and its distortion tradeoff. */
export function applyUvProjection(geometry: THREE.BufferGeometry, projection: UvProjection): void {
  if (projection === 'native') return;

  geometry.computeBoundingBox();
  const bbox = geometry.boundingBox!;
  const center = new THREE.Vector3();
  bbox.getCenter(center);
  const size = new THREE.Vector3();
  bbox.getSize(size);

  const positions = geometry.getAttribute('position');
  const uv = new Float32Array(positions.count * 2);
  const p = new THREE.Vector3();

  for (let i = 0; i < positions.count; i++) {
    p.fromBufferAttribute(positions, i);

    let u: number, v: number;
    if (projection === 'planar') {
      u = size.x > 0 ? (p.x - bbox.min.x) / size.x : 0.5;
      v = size.y > 0 ? (p.y - bbox.min.y) / size.y : 0.5;
    } else if (projection === 'cylindrical') {
      u = (Math.atan2(p.z - center.z, p.x - center.x) + Math.PI) / (2 * Math.PI);
      v = size.y > 0 ? (p.y - bbox.min.y) / size.y : 0.5;
    } else {
      // spherical: standard equirectangular lat-long from the bounding box's center.
      const rel = p.clone().sub(center);
      const len = rel.length() || 1;
      u = 0.5 + Math.atan2(rel.z, rel.x) / (2 * Math.PI);
      v = 0.5 - Math.asin(THREE.MathUtils.clamp(rel.y / len, -1, 1)) / Math.PI;
    }
    uv[i * 2] = u;
    uv[i * 2 + 1] = v;
  }

  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

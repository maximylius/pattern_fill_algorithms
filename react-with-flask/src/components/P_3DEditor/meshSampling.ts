/** Client-side port of `api/py_patterns/models/mesh_pattern_project.py`'s `sample_mesh_at_uv` --
 *  the UV-to-real-3D-surface barycentric mapping ("warp these flat pattern points onto the mesh's
 *  actual curved surface"). Ported deliberately, per the same reasoning that moved the camera
 *  projection to `MeshWrapLiveOverlay.tsx`: this is a per-point, INDEPENDENT lookup (find the
 *  containing triangle, interpolate its 3 known corners) -- not a global linear solve like LSCM or
 *  the area-distortion correction, which genuinely need `scipy`/`igl` and have no comparable JS
 *  equivalent, so those stay server-side. This one needs nothing the client doesn't already have
 *  (`unwrapped.vertices`/`faces`/`uv`, already shipped down after `/api/mesh-pattern/unwrap`), so
 *  running it here removes a backend round-trip entirely -- any future feature that needs to
 *  re-warp an arbitrary, changing list of coordinates (live drag/resize placement, a redrawn crop
 *  outline, padding adjustments) can call this directly and re-render instantly, no fetch involved.
 *
 *  Verified against the Python original's live output for identical inputs before being wired in
 *  (not just assumed equivalent from reading the source) -- see the session notes for the
 *  cross-check script and results. */

export interface SampleMeshAtUvResult {
  worldPoints: [number, number, number][];
  valid: boolean[];
  faceIndices: number[];
}

function triangleUvBounds(uv: [number, number][], faces: [number, number, number][]) {
  return faces.map(([a, b, c]) => {
    const xs = [uv[a][0], uv[b][0], uv[c][0]];
    const ys = [uv[a][1], uv[b][1], uv[c][1]];
    return {
      minX: Math.min(...xs), maxX: Math.max(...xs),
      minY: Math.min(...ys), maxY: Math.max(...ys),
    };
  });
}

/** Standard barycentric coordinates of 2D point `p` relative to triangle (a, b, c). Returns
 *  (-1, -1, -1) for a degenerate (zero-area) UV triangle -- never a valid containing match, same
 *  convention as the Python original. */
function barycentric(
  p: [number, number], a: [number, number], b: [number, number], c: [number, number],
): [number, number, number] {
  const v0x = b[0] - a[0], v0y = b[1] - a[1];
  const v1x = c[0] - a[0], v1y = c[1] - a[1];
  const v2x = p[0] - a[0], v2y = p[1] - a[1];
  const d00 = v0x * v0x + v0y * v0y;
  const d01 = v0x * v1x + v0y * v1y;
  const d11 = v1x * v1x + v1y * v1y;
  const d20 = v2x * v0x + v2y * v0y;
  const d21 = v2x * v1x + v2y * v1y;
  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < 1e-15) return [-1, -1, -1];
  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  const u = 1 - v - w;
  return [u, v, w];
}

/** Inserts extra points along each straight edge of a CLOSED ring (wraps last-to-first, unlike
 *  `pattern_projection.py`'s `subdivide_point_sequence`, which this otherwise directly mirrors --
 *  our pattern rings are closed polygons, not open sequences) so no resulting segment exceeds
 *  `maxSegmentLength`.
 *
 *  The real problem this fixes, caught live: `sampleMeshAtUv` answers any individual point exactly,
 *  but a straight edge between two ORIGINAL vector-shape vertices is drawn as one segment between
 *  them -- if one endpoint lands outside the mesh's actual UV footprint (e.g. a rectangular grid's
 *  corner, when the mesh's own UV shape is a circle that doesn't fill its square bounding box) and
 *  the other is inside, that WHOLE segment gets dropped (both endpoints must be valid to draw
 *  anything), instead of the line reading as clipped right at the boundary. Subdividing first means
 *  the boundary-crossing edge is now many short pieces, most of which land validly right up to the
 *  edge -- a good, cheap approximation of exact clipping without needing to compute the boundary's
 *  own curve. */
export function subdivideRing(points: [number, number][], maxSegmentLength: number): [number, number][] {
  if (!maxSegmentLength || maxSegmentLength <= 0 || points.length < 2) return points;
  const result: [number, number][] = [];
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[(i + 1) % n];
    result.push([x0, y0]);
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(segLen / maxSegmentLength));
    for (let step = 1; step < steps; step++) {
      const t = step / steps;
      result.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
    }
  }
  return result;
}

function polygonAreaUv(pts: [number, number][]): number {
  // Shoelace formula -- exact for a planar polygon.
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[(i + 1) % pts.length];
    area += x0 * y1 - x1 * y0;
  }
  return Math.abs(area) / 2;
}

function triangleArea3d(a: [number, number, number], b: [number, number, number], c: [number, number, number]): number {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
  const cx = aby * acz - abz * acy;
  const cy = abz * acx - abx * acz;
  const cz = abx * acy - aby * acx;
  return Math.sqrt(cx * cx + cy * cy + cz * cz) / 2;
}

/** Per-cell UV-vs-real-world area ratio for a `(gridResolution+1) x (gridResolution+1)` vertex
 *  lattice (see `MeshWrapProjectResult.gridResolution`'s doc comment for the indexing convention) --
 *  the same area-distortion metric measured server-side earlier this session (mean area ratio,
 *  CV, etc.), computed per-cell here so it can be drawn directly as a heatmap over the debug grid
 *  instead of only existing as aggregate numbers. A cell's real-world area is approximated by
 *  triangulating its (possibly non-planar, since the mesh may curve across it) 4 world-space
 *  corners into 2 triangles and summing their areas -- exact for a planar quad, a reasonable
 *  approximation for a curved one, better the finer the grid. Returns `null` for any cell with an
 *  invalid corner (outside the mesh's own UV footprint) -- nothing meaningful to color there. */
export function computeGridCellAreaRatios(
  uvPoints: [number, number][],
  worldPoints: [number, number, number][],
  valid: boolean[],
  gridResolution: number,
): (number | null)[] {
  const n = gridResolution + 1;
  const ratios: (number | null)[] = [];
  for (let i = 0; i < gridResolution; i++) {
    for (let j = 0; j < gridResolution; j++) {
      const idx00 = i * n + j;
      const idx10 = (i + 1) * n + j;
      const idx11 = (i + 1) * n + (j + 1);
      const idx01 = i * n + (j + 1);
      if (!valid[idx00] || !valid[idx10] || !valid[idx11] || !valid[idx01]) {
        ratios.push(null);
        continue;
      }
      const uvArea = polygonAreaUv([uvPoints[idx00], uvPoints[idx10], uvPoints[idx11], uvPoints[idx01]]);
      const worldArea = triangleArea3d(worldPoints[idx00], worldPoints[idx10], worldPoints[idx11])
        + triangleArea3d(worldPoints[idx00], worldPoints[idx11], worldPoints[idx01]);
      ratios.push(uvArea > 1e-12 ? worldArea / uvArea : null);
    }
  }
  return ratios;
}

/** Diverging heatmap color for an area ratio centered at 1.0 (true size): blue = shrunk (ratio <
 *  1, pattern denser here than intended), white = ~1 (true size), red = stretched (ratio > 1,
 *  pattern sparser than intended). Uses a log scale (`Math.log2`) since area ratios found in
 *  practice range from ~0.1 to ~10 (a linear scale would saturate almost everywhere except right
 *  next to a seam) -- clamped to +-2 (i.e. a 4x shrink or stretch) before mapping to color. */
export function areaRatioColor(ratio: number): string {
  const t = Math.max(-2, Math.min(2, Math.log2(ratio))) / 2; // -1..1
  if (t < 0) {
    const k = 1 + t; // 0 (fully blue) .. 1 (white)
    return `rgb(${Math.round(k * 255)}, ${Math.round(k * 255)}, 255)`;
  }
  const k = 1 - t; // 1 (white) .. 0 (fully red)
  return `rgb(255, ${Math.round(k * 255)}, ${Math.round(k * 255)})`;
}

export interface MlsControlPoint {
  original: [number, number];
  current: [number, number];
}

/** Moving Least Squares (MLS) image deformation, the AFFINE variant (Schaefer, McPhail & Warren,
 *  "Image Deformation Using Moving Least Squares", 2006) -- the closed-form math behind
 *  Photoshop's Puppet Warp and similar tools: given a sparse set of control points, each with an
 *  original position and a (possibly dragged) current one, smoothly deforms ANY other point
 *  accordingly, with points near a dragged control point moving with it and points far away barely
 *  affected. A control point whose `current` still equals its `original` (never dragged) acts as a
 *  natural anchor -- no separate "pinned" flag needed in the math, a UI can simply forbid dragging
 *  a control point it wants to treat as pinned.
 *
 *  Per-point closed form (no global solve needed, unlike ARAP): weight points by inverse-squared
 *  distance to the query point, take the weighted centroid of both original and current positions,
 *  then fit the single best 2x2 affine matrix mapping the (centroid-relative) originals to the
 *  (centroid-relative) currents in a weighted least-squares sense -- a small, closed-form 2x2
 *  linear solve per query point, done independently for every point (embarrassingly parallel,
 *  matches this pipeline's existing "one point at a time" sampling style). */
export function mlsAffineDeform(controlPoints: MlsControlPoint[], point: [number, number]): [number, number] {
  if (controlPoints.length === 0) return point;

  // If the query point coincides with a control point, return its current position directly --
  // the weight formula below would divide by zero there.
  for (const cp of controlPoints) {
    if (Math.abs(cp.original[0] - point[0]) < 1e-9 && Math.abs(cp.original[1] - point[1]) < 1e-9) {
      return cp.current;
    }
  }

  const weights = controlPoints.map(cp => {
    const dx = cp.original[0] - point[0];
    const dy = cp.original[1] - point[1];
    return 1 / (dx * dx + dy * dy);
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0);

  let pStarX = 0, pStarY = 0, qStarX = 0, qStarY = 0;
  for (let i = 0; i < controlPoints.length; i++) {
    pStarX += weights[i] * controlPoints[i].original[0];
    pStarY += weights[i] * controlPoints[i].original[1];
    qStarX += weights[i] * controlPoints[i].current[0];
    qStarY += weights[i] * controlPoints[i].current[1];
  }
  pStarX /= totalWeight; pStarY /= totalWeight;
  qStarX /= totalWeight; qStarY /= totalWeight;

  // A = sum(w_i * p_hat_i^T p_hat_i) (2x2, the weighted covariance of the centered originals),
  // B = sum(w_i * p_hat_i^T q_hat_i) (2x2) -- the best-fit affine matrix is M = A^-1 B, applied as
  // f(v) = (v - p*) M + q*.
  let a00 = 0, a01 = 0, a11 = 0; // A is symmetric, only need 3 entries
  let b00 = 0, b01 = 0, b10 = 0, b11 = 0;
  for (let i = 0; i < controlPoints.length; i++) {
    const phx = controlPoints[i].original[0] - pStarX;
    const phy = controlPoints[i].original[1] - pStarY;
    const qhx = controlPoints[i].current[0] - qStarX;
    const qhy = controlPoints[i].current[1] - qStarY;
    const w = weights[i];
    a00 += w * phx * phx;
    a01 += w * phx * phy;
    a11 += w * phy * phy;
    b00 += w * phx * qhx; b01 += w * phx * qhy;
    b10 += w * phy * qhx; b11 += w * phy * qhy;
  }
  const det = a00 * a11 - a01 * a01;
  if (Math.abs(det) < 1e-12) return point; // degenerate (e.g. all control points collinear) -- leave unchanged
  const inv00 = a11 / det, inv01 = -a01 / det, inv11 = a00 / det; // A^-1 (symmetric)

  // M = A^-1 B (2x2 * 2x2).
  const m00 = inv00 * b00 + inv01 * b10;
  const m01 = inv00 * b01 + inv01 * b11;
  const m10 = inv01 * b00 + inv11 * b10;
  const m11 = inv01 * b01 + inv11 * b11;

  const vx = point[0] - pStarX;
  const vy = point[1] - pStarY;
  return [qStarX + vx * m00 + vy * m10, qStarY + vx * m01 + vy * m11];
}

export function sampleMeshAtUv(
  vertices: [number, number, number][],
  faces: [number, number, number][],
  uv: [number, number][],
  queryPoints: [number, number][],
  tolerance = 1e-6,
): SampleMeshAtUvResult {
  const bounds = triangleUvBounds(uv, faces);
  const worldPoints: [number, number, number][] = [];
  const valid: boolean[] = [];
  const faceIndices: number[] = [];

  for (const p of queryPoints) {
    let found = false;
    for (let fIdx = 0; fIdx < faces.length; fIdx++) {
      const b = bounds[fIdx];
      if (p[0] < b.minX - tolerance || p[0] > b.maxX + tolerance) continue;
      if (p[1] < b.minY - tolerance || p[1] > b.maxY + tolerance) continue;

      const [i, j, k] = faces[fIdx];
      const [u, v, w] = barycentric(p, uv[i], uv[j], uv[k]);
      if (u >= -tolerance && v >= -tolerance && w >= -tolerance) {
        const a3 = vertices[i], b3 = vertices[j], c3 = vertices[k];
        worldPoints.push([
          u * a3[0] + v * b3[0] + w * c3[0],
          u * a3[1] + v * b3[1] + w * c3[1],
          u * a3[2] + v * b3[2] + w * c3[2],
        ]);
        valid.push(true);
        faceIndices.push(fIdx);
        found = true;
        break;
      }
    }
    if (!found) {
      worldPoints.push([0, 0, 0]);
      valid.push(false);
      faceIndices.push(-1);
    }
  }

  return { worldPoints, valid, faceIndices };
}

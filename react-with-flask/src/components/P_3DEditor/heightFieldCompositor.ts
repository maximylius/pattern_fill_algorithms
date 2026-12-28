import { computeHeightFieldClusters } from './heightFieldClusters';
import type { HeightFieldObjectBlendConfig } from './types';

/** One participating object's own independently depth-peeled height grid -- `NaN` at a cell means
 *  "this object has no surface here" (its footprint doesn't cover that cell), not height 0, so it
 *  can be told apart from a genuine zero-height hit during compositing. */
export interface HeightFieldObjectGrid {
  id: string;
  data: Float32Array;
}

// Inigo Quilez's polynomial smooth minimum -- same formula the SDF-blend proof of concept used
// (see ROADMAP_SDF_BLEND.md's historical section), reused here in plain height-value space instead
// of signed-distance space. HEIGHT is "closer to camera = larger value" (the opposite convention
// from an SDF's "closer to surface = smaller distance"), so blending toward the LARGER of two
// heights is the analogous smooth "union" -- smax, not smin. Implemented as -smin(-a, -b, k), the
// standard identity relating the two.
function smax(a: number, b: number, k: number): number {
  if (k <= 0) return Math.max(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
}

/** Composites every participating object's independently-captured height grid into ONE final
 *  grid, honoring the `HeightFieldCapture`'s blend graph -- see `ROADMAP_SDF_BLEND.md`'s "The new
 *  direction" section for the full design reasoning (locality falls out of only ever considering
 *  objects that are actually PRESENT at a given cell, not a spatial-zone or nearest-point trick).
 *
 *  Per cell: gather every object with a real (non-NaN) height there, group by blend cluster
 *  (`computeHeightFieldClusters`), fold each cluster's present members together via smooth-max (in
 *  array order -- same "not perfectly order-independent for 3+ inputs" accepted simplification the
 *  original SDF-blend design already carried), then combine DIFFERENT clusters (or a lone
 *  unconnected object) via a plain hard `Math.max` -- a real sharp seam, matching "by default all
 *  edges are sharp unless specified." A cell with no present objects at all gets height 0 (flat
 *  background), matching `GridHeight`'s own out-of-bounds convention on the backend.
 *
 *  NOT YET IMPLEMENTED: `symmetric: false` (one-sided blend) -- every edge is treated as a normal
 *  symmetric smooth-max regardless of its own `symmetric` flag. See `HeightFieldBlendEdge`'s own
 *  doc comment for why that needs a genuinely different formula, not a parameter tweak. */
export function compositeHeightFieldGrids(
  grids: HeightFieldObjectGrid[],
  objectBlendConfig: Record<string, HeightFieldObjectBlendConfig>,
  dims: [number, number],
): Float32Array {
  const [nx, ny] = dims;
  const allIds = grids.map(g => g.id);
  const { clusterOf, clusterWidth } = computeHeightFieldClusters(allIds, objectBlendConfig);
  const gridById = new Map(grids.map(g => [g.id, g.data]));

  const result = new Float32Array(nx * ny);

  for (let cell = 0; cell < nx * ny; cell++) {
    // Group this cell's PRESENT objects by cluster -- membership/width comes from the global
    // graph, but only objects that actually have a real height at this specific cell participate
    // in the fold here (this is exactly what makes locality fall out for free: an object with no
    // data at this cell simply never enters the fold, regardless of what it's declared to blend
    // with elsewhere).
    const byCluster = new Map<number, number[]>();
    for (const id of allIds) {
      const h = gridById.get(id)![cell];
      if (Number.isNaN(h)) continue;
      const cluster = clusterOf.get(id) ?? -1;
      const list = byCluster.get(cluster);
      if (list) list.push(h);
      else byCluster.set(cluster, [h]);
    }

    if (byCluster.size === 0) {
      result[cell] = 0;
      continue;
    }

    let combined = -Infinity;
    for (const [cluster, heights] of byCluster) {
      const width = Math.max(0, clusterWidth[cluster] ?? 0);
      let folded = heights[0];
      for (let i = 1; i < heights.length; i++) {
        folded = width > 0.0001 ? smax(folded, heights[i], width) : Math.max(folded, heights[i]);
      }
      combined = Math.max(combined, folded); // different clusters always combine via a hard seam
    }
    result[cell] = combined;
  }

  return result;
}

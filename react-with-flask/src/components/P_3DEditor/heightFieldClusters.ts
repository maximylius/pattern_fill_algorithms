import type { HeightFieldObjectBlendConfig } from './types';

export interface HeightFieldClusterInfo {
  /** Which cluster each object id belongs to. An id with no entry in `config` (the harmless
   *  default -- no declared edges) still gets its own singleton cluster here. */
  clusterOf: Map<string, number>;
  /** One representative blend width per cluster -- the average of every edge width actually
   *  traversed while building that cluster (same simplification the original SDF-blend design
   *  accepted for 3+ mutually-blending members: chaining pairwise smooth-min isn't perfectly
   *  order-independent, a single representative width per cluster is a deliberate approximation,
   *  not a precision bug). */
  clusterWidth: number[];
}

/** Same graph-walk semantics the original SDF-blend proof of concept established (see
 *  `ROADMAP_SDF_BLEND.md`'s historical section), just keyed by plain object/group id strings from
 *  a `HeightFieldCapture`'s `objectBlendConfig` instead of `SdfBlendMember` ids: a member's own
 *  directly-declared edges always connect it to their target, regardless of either endpoint's
 *  `propagation` flag -- but the walk only continues onward past a just-reached id (chasing THAT
 *  id's own further edges) if the id being expanded FROM is `'transitive'`. A `'direct'` id is a
 *  one-way barrier: things reach it and stop there, never relaying further through it.
 *
 *  Includes the same order-dependency fix the original algorithm needed: before minting a new
 *  cluster for a freshly-visited id, check whether ITS OWN edges already point at an
 *  already-visited id (if so, join that cluster instead of starting fresh); and whenever the walk
 *  discovers an edge into an id already in a DIFFERENT cluster, explicitly merge the two clusters
 *  rather than silently dropping the edge's effect. */
export function computeHeightFieldClusters(
  allIds: string[],
  config: Record<string, HeightFieldObjectBlendConfig>,
): HeightFieldClusterInfo {
  const getConfig = (id: string): HeightFieldObjectBlendConfig =>
    config[id] ?? { edges: [], propagation: 'transitive' };

  const clusterOf = new Map<string, number>();
  const clusters: ({ members: Set<string>; widthTotal: number; widthCount: number } | null)[] = [];

  const addWidth = (clusterIndex: number, width: number) => {
    const c = clusters[clusterIndex]!;
    c.widthTotal += width;
    c.widthCount += 1;
  };

  const mergeClusters = (intoIndex: number, fromIndex: number) => {
    if (intoIndex === fromIndex) return;
    const into = clusters[intoIndex]!;
    const from = clusters[fromIndex]!;
    for (const id of from.members) {
      into.members.add(id);
      clusterOf.set(id, intoIndex);
    }
    into.widthTotal += from.widthTotal;
    into.widthCount += from.widthCount;
    clusters[fromIndex] = null;
  };

  for (const startId of allIds) {
    if (clusterOf.has(startId)) continue;

    const startEdges = getConfig(startId).edges;
    const ownEdgeToVisited = startEdges.find(e => clusterOf.has(e.targetId));
    let clusterIndex: number;
    if (ownEdgeToVisited) {
      clusterIndex = clusterOf.get(ownEdgeToVisited.targetId)!;
      clusterOf.set(startId, clusterIndex);
      clusters[clusterIndex]!.members.add(startId);
      addWidth(clusterIndex, ownEdgeToVisited.width);
    } else {
      clusterIndex = clusters.length;
      clusters.push({ members: new Set([startId]), widthTotal: 0, widthCount: 0 });
      clusterOf.set(startId, clusterIndex);
    }

    const queue: string[] = [startId];
    while (queue.length > 0) {
      const curId = queue.shift()!;
      const curConfig = getConfig(curId);
      const curCluster = clusterOf.get(curId)!;
      for (const edge of curConfig.edges) {
        if (!allIds.includes(edge.targetId)) continue; // dangling reference -- ignore
        if (!clusterOf.has(edge.targetId)) {
          clusterOf.set(edge.targetId, curCluster);
          clusters[curCluster]!.members.add(edge.targetId);
          addWidth(curCluster, edge.width);
          if (curConfig.propagation === 'transitive') queue.push(edge.targetId);
        } else {
          const targetCluster = clusterOf.get(edge.targetId)!;
          if (targetCluster !== curCluster) mergeClusters(curCluster, targetCluster);
          addWidth(clusterOf.get(curId)!, edge.width);
        }
      }
    }
  }

  const finalWidths: number[] = [];
  const remap = new Map<number, number>();
  clusters.forEach((c, oldIndex) => {
    if (!c) return;
    remap.set(oldIndex, finalWidths.length);
    finalWidths.push(c.widthCount > 0 ? c.widthTotal / c.widthCount : 0);
  });
  for (const [id, oldIndex] of clusterOf) {
    clusterOf.set(id, remap.get(oldIndex)!);
  }

  return { clusterOf, clusterWidth: finalWidths };
}

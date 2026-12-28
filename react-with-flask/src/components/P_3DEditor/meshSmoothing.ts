/** Generic vertex-ring (umbrella) Laplacian smoothing over a triangle mesh's own index buffer --
 *  works on any indexed mesh, not just the blanket's grid (adjacency is derived from shared
 *  triangle edges, not an assumed regular ix/iy layout), so a "smooth this surface" control could
 *  be reused elsewhere later without needing the source mesh's original topology metadata.
 *  Deliberately render-time-only (called from a `useMemo` at render, not baked into stored data) so
 *  a smoothing-strength slider updates instantly without re-running whatever produced the base
 *  geometry (e.g. `blanketSim.ts`'s drape simulation). */

function buildVertexAdjacency(index: ArrayLike<number>, vertexCount: number): Int32Array[] {
  const sets: Set<number>[] = Array.from({ length: vertexCount }, () => new Set());
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i];
    const b = index[i + 1];
    const c = index[i + 2];
    sets[a].add(b); sets[a].add(c);
    sets[b].add(a); sets[b].add(c);
    sets[c].add(a); sets[c].add(b);
  }
  return sets.map(s => Int32Array.from(s));
}

/** `strength` (0-1) is how far each vertex moves toward its neighbors' average PER iteration; a
 *  fixed small iteration count (rather than a separately exposed knob) keeps this to one slider --
 *  `strength` alone already spans "barely softened" to "heavily relaxed" over that fixed count. */
const SMOOTH_ITERATIONS = 5;

export function smoothPositions(positions: ArrayLike<number>, index: ArrayLike<number> | undefined, strength: number): Float32Array {
  const out = Float32Array.from(positions);
  if (!index || index.length === 0 || strength <= 0) return out;
  const vertexCount = out.length / 3;
  const adjacency = buildVertexAdjacency(index, vertexCount);
  const clampedStrength = Math.min(1, Math.max(0, strength));

  let current = out;
  for (let iter = 0; iter < SMOOTH_ITERATIONS; iter++) {
    const next = Float32Array.from(current);
    for (let v = 0; v < vertexCount; v++) {
      const neighbors = adjacency[v];
      if (neighbors.length === 0) continue;
      let ax = 0, ay = 0, az = 0;
      for (let n = 0; n < neighbors.length; n++) {
        const ni = neighbors[n] * 3;
        ax += current[ni]; ay += current[ni + 1]; az += current[ni + 2];
      }
      const inv = 1 / neighbors.length;
      const vi = v * 3;
      next[vi] = current[vi] + (ax * inv - current[vi]) * clampedStrength;
      next[vi + 1] = current[vi + 1] + (ay * inv - current[vi + 1]) * clampedStrength;
      next[vi + 2] = current[vi + 2] + (az * inv - current[vi + 2]) * clampedStrength;
    }
    current = next;
  }
  return current;
}

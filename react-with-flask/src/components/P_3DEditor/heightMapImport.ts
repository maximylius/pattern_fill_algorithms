import type { CsgGeometryData } from './types';

/** Direct ask ("can you make it s.t. the height maps can be imported into the 3d scene" ->
 *  clarified: "the 3d scene has a button to say import height map") -- the "3D inspection" item
 *  ROADMAP_HEIGHTMAPS.md already sketched ("generate a real displaced mesh (grid of vertices, z =
 *  composited height, triangulated) and hand it to the existing 3D Editor as an importable
 *  object"). Turns a `POST /api/height-layers/preview` response's `heights` grid (row-major,
 *  row 0 = min_y, `null` = uncovered -- see that route's own doc comment in api.py) into a plain
 *  `CsgGeometryData` (position/index arrays), the exact same shape `csgOps.ts`'s boolean-op
 *  results already use -- so the 3D Editor's existing `csg` SceneObject kind and its
 *  `ObjectMesh.tsx` renderer need NO changes to display this; `computeVertexNormals()` already
 *  runs there whenever `normal` is omitted (see `CsgGeometry()`), so this doesn't compute normals
 *  itself either.
 *
 *  Ground plane convention matches every other object in this scene (`WaterSurface.tsx`/
 *  `ObjectMesh.tsx`'s own `PlaneGeometry` + `rotateX(-Math.PI/2)`): the 2D layer's own (x, y) maps
 *  to world (X, Z), and height maps to world Y (up).
 *
 *  Scale: the 2D editor's own shapes/bounds live in world units in the low thousands (this app's
 *  established scale convention -- see `HeightMapLabPanel.tsx`'s own doc comment on that), while
 *  this 3D scene's objects sit in a roughly single-digit-to-tens-of-meters range (`WaterWaveConfig`
 *  defaults to a 10-20m plane, primitives default to ~1-2 units). A raw 1:1 import would dwarf
 *  every other object, so the whole grid (x, y, AND height together, uniformly -- preserving the
 *  height field's real proportions rather than exaggerating/flattening it) is rescaled to fit a
 *  `targetSize`-wide footprint, centered at the local origin -- ordinary per-object `transform`
 *  (scale/position) already lets a user resize/reposition it further after import, same as any
 *  other object here. */
/** BUG FIX (live catch: "it seems like its inserted but its somehow invisible") -- shared by
 *  `buildHeightMapGeometryData` (rescale/center target) and `InsertMenu.tsx`'s import handler
 *  (decides whether to re-fetch a tighter preview -- see that file's own doc comment). Scans the
 *  grid's own covered cells and reports their world-space bounding box, or `null` if nothing is
 *  covered at all (an empty layer -- callers fall back to the full authoring `bounds` then). */
export function coveredWorldBounds(
    heights: (number | null)[][], gridWidth: number, gridHeight: number,
    bounds: { minX: number; minY: number; maxX: number; maxY: number },
): { minX: number; minY: number; maxX: number; maxY: number } | null {
    if (gridWidth < 2 || gridHeight < 2) return null;
    const boundsWidth = Math.max(bounds.maxX - bounds.minX, 1e-9);
    const boundsDepth = Math.max(bounds.maxY - bounds.minY, 1e-9);
    let minRow = Infinity, maxRow = -Infinity, minCol = Infinity, maxCol = -Infinity;
    for (let row = 0; row < gridHeight; row++) {
        for (let col = 0; col < gridWidth; col++) {
            if ((heights[row]?.[col] ?? null) === null) continue;
            minRow = Math.min(minRow, row); maxRow = Math.max(maxRow, row);
            minCol = Math.min(minCol, col); maxCol = Math.max(maxCol, col);
        }
    }
    if (minRow === Infinity) return null;
    return {
        minX: bounds.minX + (minCol / (gridWidth - 1)) * boundsWidth,
        maxX: bounds.minX + (maxCol / (gridWidth - 1)) * boundsWidth,
        minY: bounds.minY + (minRow / (gridHeight - 1)) * boundsDepth,
        maxY: bounds.minY + (maxRow / (gridHeight - 1)) * boundsDepth,
    };
}

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

/** Shared "fit into a `targetSize`-wide box, centered at local origin" rescale (see
 *  `buildHeightMapGeometryData`'s own doc comment on why -- this app's world units are in the low
 *  thousands, the 3D editor's own objects sit in single-digit-to-tens-of-meters range). Factored
 *  out so `stroke_to_sweep_mesh`'s server-side output (already real WORLD-space (x, height, z)
 *  triples, no grid/content-bbox involved) can go through the exact same scale-and-center step
 *  `buildHeightMapGeometryData` applies internally, rather than a second copy of this math. */
export function rescalePositionsToTarget(
    position: number[], content: Bounds, targetSize = 12,
): number[] {
    const contentWidth = Math.max(content.maxX - content.minX, 1e-9);
    const contentDepth = Math.max(content.maxY - content.minY, 1e-9);
    const unitScale = targetSize / Math.max(contentWidth, contentDepth);
    const centerWorldX = (content.minX + content.maxX) / 2;
    const centerWorldY = (content.minY + content.maxY) / 2;
    const out: number[] = new Array(position.length);
    for (let i = 0; i < position.length; i += 3) {
        out[i] = (position[i] - centerWorldX) * unitScale;
        out[i + 1] = position[i + 1] * unitScale;
        out[i + 2] = (position[i + 2] - centerWorldY) * unitScale;
    }
    return out;
}

/** BUG FIX (live catch: "i can click insert heightmap in the 3d editor and it seems like its
 *  inserted but its somehow invisible" -- second, deeper root cause found after the first
 *  content-bbox fix above still didn't help): sampling a fixed 96x96 grid across the layer's own
 *  400,000-unit-wide AUTHORING `bounds` (direct ask: "make the height layer apply everywhere by
 *  default... make it 100x bigger") puts grid vertices ~4166 units apart -- a ~1000-unit-wide
 *  shape can then fall entirely BETWEEN two adjacent vertices, so the sampled grid comes back with
 *  ZERO covered cells despite the shape being real and present. `coveredWorldBounds` (used to
 *  tighten a second fetch) can't rescue this: it only has something to tighten FROM if the first,
 *  coarse fetch found at least one covered cell -- with a shape smaller than one grid cell, it
 *  finds none, so there's no signal to react to at all.
 *
 *  The real fix skips sampling to find the content extent altogether: `entry.specs` (the wire-
 *  format layer list) already fully describes every shape's own footprint analytically, so this
 *  computes a bounding box straight from that -- no fetch, no grid, no luck-of-vertex-alignment
 *  involved -- and `InsertMenu.tsx` uses it directly as the fetch bounds (padded), the same "find
 *  the actual content, not the authoring canvas" idea `useFitToShapes.ts`'s own height-map branch
 *  already applies for the 2D editor's own "Fit to Shapes" button. Deliberately approximate for
 *  cases involving a per-layer `transform`'s rotation (treats the local footprint's half-diagonal
 *  as a safe circular radius around the transform's own translated center rather than computing an
 *  exact rotated bbox) -- this only needs to be a good-enough SAMPLING WINDOW, not a precise
 *  geometric bound. Returns `null` when `specs` is empty or every entry is an unrecognized shape
 *  (falls back to the authoring bounds then). */
export function estimateSpecsBounds(specs: Record<string, unknown>[]): Bounds | null {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const grow = (cx: number, cy: number, halfW: number, halfH: number) => {
        minX = Math.min(minX, cx - halfW); maxX = Math.max(maxX, cx + halfW);
        minY = Math.min(minY, cy - halfH); maxY = Math.max(maxY, cy + halfH);
    };
    for (const spec of specs) {
        const num = (k: string, fallback = 0) => typeof spec[k] === 'number' ? spec[k] as number : fallback;
        let localMinX = 0, localMinY = 0, localMaxX = 0, localMaxY = 0;
        if (spec.kind === 'preset') {
            const preset = spec.preset as string;
            const cx = num('centerX'), cy = num('centerY');
            if (preset === 'box' || preset === 'plane') {
                const hw = num('halfWidth', 50), hd = num('halfDepth', 50);
                localMinX = cx - hw; localMaxX = cx + hw; localMinY = cy - hd; localMaxY = cy + hd;
            } else if (preset === 'torus') {
                const r = num('majorRadius', 60) + num('tubeRadius', 20);
                localMinX = cx - r; localMaxX = cx + r; localMinY = cy - r; localMaxY = cy + r;
            } else {
                const r = num('radius', 100);
                localMinX = cx - r; localMaxX = cx + r; localMinY = cy - r; localMaxY = cy + r;
            }
        } else if (spec.kind === 'custom') {
            const exterior = (spec.footprint as { exterior?: [number, number][] } | undefined)?.exterior;
            if (!exterior || exterior.length === 0) continue;
            localMinX = Math.min(...exterior.map(p => p[0])); localMaxX = Math.max(...exterior.map(p => p[0]));
            localMinY = Math.min(...exterior.map(p => p[1])); localMaxY = Math.max(...exterior.map(p => p[1]));
        } else if (spec.kind === 'stroke') {
            const points = spec.points as [number, number][] | undefined;
            if (!points || points.length === 0) continue;
            const r = num('radius', 50);
            localMinX = Math.min(...points.map(p => p[0])) - r; localMaxX = Math.max(...points.map(p => p[0])) + r;
            localMinY = Math.min(...points.map(p => p[1])) - r; localMaxY = Math.max(...points.map(p => p[1])) + r;
        } else {
            continue;
        }
        const transform = spec.transform as { offsetX?: number; offsetY?: number; scaleX?: number; scaleY?: number } | undefined;
        const localCx = (localMinX + localMaxX) / 2, localCy = (localMinY + localMaxY) / 2;
        const halfDiag = Math.hypot(localMaxX - localMinX, localMaxY - localMinY) / 2;
        const scale = transform ? Math.max(transform.scaleX ?? 1, transform.scaleY ?? 1) : 1;
        const worldCx = localCx + (transform?.offsetX ?? 0), worldCy = localCy + (transform?.offsetY ?? 0);
        grow(worldCx, worldCy, halfDiag * scale, halfDiag * scale);
    }
    return minX === Infinity ? null : { minX, minY, maxX, maxY };
}

export function buildHeightMapGeometryData(
    heights: (number | null)[][], gridWidth: number, gridHeight: number,
    bounds: { minX: number; minY: number; maxX: number; maxY: number }, targetSize = 12,
): CsgGeometryData {
    if (gridWidth < 2 || gridHeight < 2 || heights.length === 0) {
        return { position: [], index: [] };
    }

    // BUG FIX (live catch: a real dome preset imported as a bizarre thin spike, not a hemisphere):
    // height VALUES come back in the same real 2D-editor world-unit system as `bounds` (this
    // app's "peak"/"radius" fields share one unit system -- see `HeightMapLabPanel.tsx`'s own doc
    // comment on that), so X/Z and height all need the SAME real-world-units -> target-units
    // scale factor. The original code scaled X/Z by a GRID-CELL-index factor
    // (`targetSize / gridWidth`) but scaled height by the RAW world-unit value directly -- since
    // one grid cell spans MANY world units (`(maxX-minX)/gridWidth`, e.g. ~42 for this app's
    // typical 4000-unit bounds at a 96-cell resolution), height came out ~40x too tall relative
    // to the footprint. Fixed by converting every axis into real world units FIRST (`worldX`/
    // `worldZ` from `bounds`, height already IS a world unit), then applying one single
    // `unitScale` to all three -- a proportion-preserving downscale, not a shape distortion.
    const boundsWidth = Math.max(bounds.maxX - bounds.minX, 1e-9);
    const boundsDepth = Math.max(bounds.maxY - bounds.minY, 1e-9);

    // `covered[row][col]` mirrors `heights`, but also doubles as each vertex's flat index into
    // `position` -- every grid cell gets a real vertex (even an uncovered one, at height 0) so
    // index math below stays a plain `row * gridWidth + col`; uncovered vertices simply never get
    // referenced by any triangle (see the index-building loop), so they render as nothing, not as
    // a spurious flat patch.
    const covered: boolean[] = new Array(gridWidth * gridHeight);
    for (let row = 0; row < gridHeight; row++) {
        for (let col = 0; col < gridWidth; col++) {
            covered[row * gridWidth + col] = (heights[row]?.[col] ?? null) !== null;
        }
    }
    // BUG FIX (live catch: "it seems like its inserted but its somehow invisible"): scaling
    // against the layer's own AUTHORING `bounds` (its sampling extent, not its actual content)
    // used to be harmless back when a fresh layer defaulted to a 4000-unit bounds roughly matching
    // real shape sizes -- but that default is now 400,000 units (direct ask: "make the height
    // layer apply everywhere by default... make it 100x bigger"), so a typical ~1000-unit-wide
    // shape is now a ~0.25%-of-bounds speck, imported as a sub-millimeter dot at this function's
    // usual `targetSize` scale. Fixed by scaling/centering against the COVERED cells' own
    // bounding box (the actual content) instead of the full authoring bounds. Falls back to the
    // full bounds when nothing is covered at all (an empty layer has no content box to use). This
    // alone isn't the full fix, though -- see `InsertMenu.tsx`'s two-pass fetch for why the GRID
    // ITSELF also needed to change, not just this rescale.
    const content = coveredWorldBounds(heights, gridWidth, gridHeight, bounds) ?? bounds;
    const contentWidth = Math.max(content.maxX - content.minX, 1e-9);
    const contentDepth = Math.max(content.maxY - content.minY, 1e-9);
    const unitScale = targetSize / Math.max(contentWidth, contentDepth);
    const centerWorldX = (content.minX + content.maxX) / 2;
    const centerWorldY = (content.minY + content.maxY) / 2;

    const position: number[] = [];
    for (let row = 0; row < gridHeight; row++) {
        for (let col = 0; col < gridWidth; col++) {
            const h = heights[row]?.[col] ?? null;
            const worldX = bounds.minX + (col / (gridWidth - 1)) * boundsWidth;
            const worldZ = bounds.minY + (row / (gridHeight - 1)) * boundsDepth;
            const localX = (worldX - centerWorldX) * unitScale;
            const localZ = (worldZ - centerWorldY) * unitScale;
            const localY = (h ?? 0) * unitScale;
            position.push(localX, localY, localZ);
        }
    }

    const index: number[] = [];
    for (let row = 0; row < gridHeight - 1; row++) {
        for (let col = 0; col < gridWidth - 1; col++) {
            const a = row * gridWidth + col;
            const b = a + 1;
            const c = a + gridWidth;
            const d = c + 1;
            // Only emit a quad's two triangles when all 4 corners are actually covered -- an
            // uncovered corner means "no height defined here" (e.g. outside a stroke's footprint,
            // or inside a torus-like hole), which must stay a real hole in the mesh, not get
            // silently bridged over at height 0.
            if (!covered[a] || !covered[b] || !covered[c] || !covered[d]) continue;
            // Winding chosen so the surface faces +Y (up) for a Y-increasing-with-row/col grid --
            // matches every other upward-facing plane in this scene (`rotateX(-Math.PI/2)` on a
            // default `PlaneGeometry` produces the same CCW-from-above winding).
            index.push(a, c, b, b, c, d);
        }
    }

    return { position, index };
}

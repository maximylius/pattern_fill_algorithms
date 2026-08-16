import type { Point, PolygonRings, ShapeRings } from '../../../types';

type CellPosition = [row: number, col: number, sub: number];

function pointInRing(px: number, py: number, ring: Point[]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}

function pointInPolygonRings(px: number, py: number, rings: PolygonRings): boolean {
    if (!pointInRing(px, py, rings.exterior)) return false;
    for (const hole of rings.holes) {
        if (pointInRing(px, py, hole)) return false;
    }
    return true;
}

function ringBounds(rings: PolygonRings) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of rings.exterior) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY };
}

export type LatticeCellIndex = {
    query(point: Point): CellPosition | null;
};

/**
 * Builds a uniform spatial hash grid over a lattice's cell polygons so "which cell contains this
 * point" can be answered in near-O(1) without giving every cell its own DOM element (or even its
 * own JS object) to hit-test against, and without assuming cells sit on a perfectly regular
 * row/col grid -- curvature/shear/wiggle can make a lattice's actual layout irregular or locally
 * overlapping, so the index is built purely from each cell's real bounding box plus a real
 * point-in-polygon test. The row/col/sub values are only ever used to label the answer, never to
 * compute it, so an irregular lattice is handled exactly as correctly as a perfectly regular one.
 */
export function buildLatticeCellIndex(rings: ShapeRings, positions: CellPosition[]): LatticeCellIndex {
    const n = Math.min(rings.length, positions.length);
    if (n === 0) return { query: () => null };

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const boxes: { minX: number; minY: number; maxX: number; maxY: number }[] = [];
    for (let i = 0; i < n; i++) {
        const b = ringBounds(rings[i]);
        boxes.push(b);
        if (b.minX < minX) minX = b.minX;
        if (b.minY < minY) minY = b.minY;
        if (b.maxX > maxX) maxX = b.maxX;
        if (b.maxY > maxY) maxY = b.maxY;
    }
    const width = Math.max(maxX - minX, 1e-6);
    const height = Math.max(maxY - minY, 1e-6);
    // Aim for roughly one cell per bucket on average.
    const gridSize = Math.max(1, Math.ceil(Math.sqrt(n)));
    const cellW = width / gridSize;
    const cellH = height / gridSize;
    const buckets = new Map<string, number[]>();
    const bucketKey = (bx: number, by: number) => `${bx},${by}`;
    const bucketRange = (b: { minX: number; minY: number; maxX: number; maxY: number }) => ({
        bx0: Math.max(0, Math.min(gridSize - 1, Math.floor((b.minX - minX) / cellW))),
        bx1: Math.max(0, Math.min(gridSize - 1, Math.floor((b.maxX - minX) / cellW))),
        by0: Math.max(0, Math.min(gridSize - 1, Math.floor((b.minY - minY) / cellH))),
        by1: Math.max(0, Math.min(gridSize - 1, Math.floor((b.maxY - minY) / cellH))),
    });
    for (let i = 0; i < n; i++) {
        const { bx0, bx1, by0, by1 } = bucketRange(boxes[i]);
        for (let bx = bx0; bx <= bx1; bx++) {
            for (let by = by0; by <= by1; by++) {
                const key = bucketKey(bx, by);
                let arr = buckets.get(key);
                if (!arr) { arr = []; buckets.set(key, arr); }
                arr.push(i);
            }
        }
    }

    const query = (point: Point): CellPosition | null => {
        const [px, py] = point;
        const bx = Math.max(0, Math.min(gridSize - 1, Math.floor((px - minX) / cellW)));
        const by = Math.max(0, Math.min(gridSize - 1, Math.floor((py - minY) / cellH)));
        // Check the point's own bucket plus its 8 neighbors -- a cell whose bbox straddles a
        // bucket boundary is registered in every bucket it overlaps, but the POINT itself hashes
        // to exactly one bucket, so a query right at a cell's edge needs the neighbor check to
        // still find it, without needing a bigger (slower) single bucket everywhere.
        const candidates = new Set<number>();
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                const nx = bx + dx, ny = by + dy;
                if (nx < 0 || nx >= gridSize || ny < 0 || ny >= gridSize) continue;
                const arr = buckets.get(bucketKey(nx, ny));
                if (!arr) continue;
                for (const i of arr) candidates.add(i);
            }
        }
        for (const i of candidates) {
            if (pointInPolygonRings(px, py, rings[i])) return positions[i];
        }
        return null;
    };

    return { query };
}

/** Convenience one-shot query (builds a throwaway index) for callers that don't need to query the
 *  same lattice repeatedly -- e.g. a single "where does this shape's centroid land" check. Prefer
 *  buildLatticeCellIndex directly and reuse the returned index for anything that queries
 *  repeatedly (e.g. hover tracking), since this rebuilds the whole spatial grid every call. */
export function findLatticeCellAtPoint(rings: ShapeRings, positions: CellPosition[], point: Point): CellPosition | null {
    return buildLatticeCellIndex(rings, positions).query(point);
}

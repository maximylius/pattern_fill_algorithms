import type { Point, ShapeRings, SvgShape } from '../../../types';

type BBox = { minX: number; maxX: number; minY: number; maxY: number };

// ROADMAP (direct ask: "store for each shape what its bounds are s.t. it does not have to be
// recomputed everytime... this bbox per shape info can also be used to make the freehand and
// rectangle selection more efficient"): caches a shape instance's bbox keyed by ITS OWN `.rings`
// array reference. Every mutation path in this codebase (drag, rotate/skew, bbox-resize, ring
// edits, undo/redo) replaces `shapeInstance.rings` with a brand-new array via `.plot(newRings)`
// rather than mutating an existing ring's points in place (confirmed by grep across
// `useBboxDragHandlers.ts`/`useTransformHandles.ts`/etc.) -- so comparing by reference identity is
// exactly equivalent to "has this shape's geometry changed since we last measured it", with no
// separate dirty-flag/invalidation bookkeeping needed, and it stays correct for a live per-frame
// drag (each mousemove tick calls `.plot()` with a fresh array, so the cache naturally
// recomputes once per real geometry change, never staying stale).
const bboxCache = new WeakMap<SvgShape, { rings: ShapeRings; bbox: BBox }>();

/** Bounding box of an already-placed shape's rings (exterior + holes) -- cached per shape
 *  instance (see `bboxCache` above), recomputed only when `.rings` has actually been replaced. */
export function getShapeBoundingBox(shape: SvgShape): BBox {
    const cached = bboxCache.get(shape);
    if (cached && cached.rings === shape.rings) return cached.bbox;

    const rings = shape.rings;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

    for (const ring of rings) {
        for (const [x, y] of ring.exterior) {
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
        }
        for (const hole of ring.holes) {
            for (const [x, y] of hole) {
                minX = Math.min(minX, x);
                maxX = Math.max(maxX, x);
                minY = Math.min(minY, y);
                maxY = Math.max(maxY, y);
            }
        }
    }
    const bbox: BBox = { minX, maxX, minY, maxY };
    bboxCache.set(shape, { rings, bbox });
    return bbox;
}

/** Bounding box of a raw point path (e.g. a live eraser/subtract stroke). */
export function getPathBoundingBox(path: Point[]): { minX: number; maxX: number; minY: number; maxY: number } {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of path) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
    }
    return { minX, maxX, minY, maxY };
}

export function boundingBoxesIntersect(a: { minX: number; maxX: number; minY: number; maxY: number }, b: { minX: number; maxX: number; minY: number; maxY: number }): boolean {
    return !(a.maxX < b.minX || b.maxX < a.minX || a.maxY < b.minY || b.maxY < a.minY);
}

/** Ray-casting point-in-polygon test for one ring (no hole awareness — see isPointInShape). */
export function isPointInRing(point: Point, ring: Point[]): boolean {
    const [px, py] = point;
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
            inside = !inside;
        }
    }
    return inside;
}

/** Point-in-shape test across every ring, respecting holes (a point inside a hole is outside). */
export function isPointInShape(point: Point, rings: ShapeRings): boolean {
    for (const ring of rings) {
        if (isPointInRing(point, ring.exterior)) {
            // Check if inside any hole
            for (const hole of ring.holes) {
                if (isPointInRing(point, hole)) return false;
            }
            return true;
        }
    }
    return false;
}

import type { Point, ShapeRings } from '../../../types';

/** Which edge / centre of a shape or group a shape is aligned by: along x `start` is the left edge and `end` the right one, along y `start` is the top and
 *  `end` the bottom (as drawn on the screen); `centre` is the middle of the bounding box, `centroid` the area centroid (holes count negative). */
export type AlignMode = 'start' | 'centre' | 'centroid' | 'end';
export type AlignAxis = 'x' | 'y';
/** `group`: every shape goes to the edge / centre of the whole selection. `first`: to the same edge / centre of the first selected shape (which stays). */
export type AlignReference = 'group' | 'first';

interface Metrics { minX: number; maxX: number; minY: number; maxY: number; area: number; cx: number; cy: number }

/** Bounding box and area centroid of a shape's rings (exteriors minus holes). A shape without area (a line) takes the mean of its points as centroid. */
export function shapeMetrics(rings: ShapeRings): Metrics {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let area = 0, sx = 0, sy = 0, mx = 0, my = 0, n = 0;
    const ring = (pts: Point[], sign: number) => {
        let a2 = 0, rx = 0, ry = 0;
        for (let i = 0; i < pts.length; i++) {
            const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
            const cross = x0 * y1 - x1 * y0;
            a2 += cross; rx += (x0 + x1) * cross; ry += (y0 + y1) * cross;
        }
        // orientation does not matter: the signed area is made positive for an exterior and negative for a hole
        const dir = Math.sign(a2) || 1;
        area += sign * Math.abs(a2) / 2; sx += sign * dir * rx / 6; sy += sign * dir * ry / 6;
    };
    for (const { exterior, holes } of rings) {
        for (const [x, y] of exterior) {
            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
            mx += x; my += y; n++;
        }
        if (exterior.length >= 3) ring(exterior, 1);
        for (const h of holes) if (h.length >= 3) ring(h, -1);
    }
    if (n === 0) return { minX: 0, maxX: 0, minY: 0, maxY: 0, area: 0, cx: 0, cy: 0 };
    const hasArea = Math.abs(area) > 1e-9;
    return { minX, maxX, minY, maxY, area, cx: hasArea ? sx / area : mx / n, cy: hasArea ? sy / area : my / n };
}

const valueOf = (m: Metrics, axis: AlignAxis, mode: AlignMode): number => {
    const lo = axis === 'x' ? m.minX : m.minY, hi = axis === 'x' ? m.maxX : m.maxY;
    if (mode === 'start') return lo;
    if (mode === 'end') return hi;
    if (mode === 'centroid') return axis === 'x' ? m.cx : m.cy;
    return (lo + hi) / 2;
};

/** The translation along `axis` that aligns each shape by `mode` to the `reference`; one entry per shape, in the order given. */
export function alignDeltas(shapes: ShapeRings[], axis: AlignAxis, mode: AlignMode, reference: AlignReference): number[] {
    if (shapes.length === 0) return [];
    const each = shapes.map(shapeMetrics);
    let target: number;
    if (reference === 'first') {
        target = valueOf(each[0], axis, mode);
    } else {
        const group = shapeMetrics(shapes.flat());
        // the centroid of the group is the area centroid of everything together, not the mean of the shapes' centroids
        target = valueOf(group, axis, mode);
    }
    return each.map(m => target - valueOf(m, axis, mode));
}

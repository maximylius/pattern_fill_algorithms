import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeRings } from '../../../types';

/** The cell of the Pattern Draw mode: a shape that tiles the plane by two translations. Only shapes where those translations are known
 *  without guessing are accepted: square, rectangle, rhombus (the parallelograms) and the centrally symmetric hexagon. */
export type PatternCellKind = 'square' | 'rectangle' | 'rhombus' | 'hexagon';

export const PATTERN_CELL_KINDS: { kind: PatternCellKind; label: string }[] = [
    { kind: 'square', label: 'Square' },
    { kind: 'rectangle', label: 'Rectangle' },
    { kind: 'rhombus', label: 'Rhombus' },
    { kind: 'hexagon', label: 'Hexagon' },
];

export interface PatternCell {
    kind: PatternCellKind;
    /** The cell outline (open ring: no repeated first point). */
    polygon: Point[];
    /** The two translations that tile the plane with it. */
    t1: Point;
    t2: Point;
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Is this shape usable as the cell? Returns the cell, or why not. */
export function detectPatternCell(rings: ShapeRings): { cell: PatternCell } | { error: string } {
    if (rings.length !== 1 || rings[0].holes.length > 0) return { error: 'The cell must be one simple shape (no holes, one part).' };
    let pts = rings[0].exterior;
    if (pts.length > 1 && dist(pts[0], pts[pts.length - 1]) < 1e-9) pts = pts.slice(0, -1);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const tol = Math.max(size * 1e-3, 1e-6);
    const fail = { error: 'The cell must be a square, rectangle, rhombus or hexagon (centrally symmetric).' };
    if (pts.length === 4) {
        const [p0, p1, p2, p3] = pts;
        if (Math.hypot(p0[0] + p2[0] - p1[0] - p3[0], p0[1] + p2[1] - p1[1] - p3[1]) > tol) return fail;
        const t1: Point = [p1[0] - p0[0], p1[1] - p0[1]], t2: Point = [p3[0] - p0[0], p3[1] - p0[1]];
        const l1 = Math.hypot(t1[0], t1[1]), l2 = Math.hypot(t2[0], t2[1]);
        if (l1 < tol || l2 < tol) return fail;
        const rightAngle = Math.abs(t1[0] * t2[0] + t1[1] * t2[1]) / (l1 * l2) < 0.01;
        const equal = Math.abs(l1 - l2) / Math.max(l1, l2) < 0.01;
        const kind: PatternCellKind | null = rightAngle && equal ? 'square' : rightAngle ? 'rectangle' : equal ? 'rhombus' : null;
        if (!kind) return fail;
        return { cell: { kind, polygon: pts, t1, t2 } };
    }
    if (pts.length === 6) {
        const cx = (pts[0][0] + pts[3][0]) / 2, cy = (pts[0][1] + pts[3][1]) / 2;
        for (let i = 0; i < 3; i++) {
            if (Math.hypot(pts[i][0] + pts[i + 3][0] - 2 * cx, pts[i][1] + pts[i + 3][1] - 2 * cy) > tol) return fail;
        }
        // the neighbour across side i sits at p_i + p_{i+1} - 2c; two of those tile the plane
        const t1: Point = [pts[0][0] + pts[1][0] - 2 * cx, pts[0][1] + pts[1][1] - 2 * cy];
        const t2: Point = [pts[1][0] + pts[2][0] - 2 * cx, pts[1][1] + pts[2][1] - 2 * cy];
        if (Math.abs(t1[0] * t2[1] - t1[1] * t2[0]) < tol * tol) return fail;
        return { cell: { kind: 'hexagon', polygon: pts, t1, t2 } };
    }
    return fail;
}

/** A cell outline of the given kind centred on (cx, cy); `size` is roughly its width in world units. */
export function makeCellPolygon(kind: PatternCellKind, cx: number, cy: number, size: number): Point[] {
    const at = (x: number, y: number): Point => [cx + x, cy + y];
    switch (kind) {
        case 'square': { const h = size / 2; return [at(-h, -h), at(h, -h), at(h, h), at(-h, h)]; }
        case 'rectangle': { const w = size * 0.8, h = size * 0.5; return [at(-w, -h), at(w, -h), at(w, h), at(-w, h)]; }
        case 'rhombus': {
            const a1: Point = [size, 0], a2: Point = [size / 2, size * Math.sqrt(3) / 2];
            const o: Point = [-(a1[0] + a2[0]) / 2, -(a1[1] + a2[1]) / 2];
            return [at(o[0], o[1]), at(o[0] + a1[0], o[1] + a1[1]), at(o[0] + a1[0] + a2[0], o[1] + a1[1] + a2[1]), at(o[0] + a2[0], o[1] + a2[1])];
        }
        case 'hexagon': {
            const R = size * 0.58; // pointy-top regular hexagon, about `size` wide
            return Array.from({ length: 6 }, (_, k) => at(R * Math.cos((Math.PI / 180) * (-90 + 60 * k)), R * Math.sin((Math.PI / 180) * (-90 + 60 * k))));
        }
    }
}

/** Fits the view to the cell with a 20% margin (same rule as the Shapes list's zoom). */
export function fitViewToCell(cell: PatternCell): void {
    const xs = cell.polygon.map(p => p[0]), ys = cell.polygon.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const maxDim = Math.max(maxX - minX, maxY - minY, 1);
    const { setZoom, setViewBoxCenter } = useEditorStore.getState();
    setZoom(Math.min(10000 / (maxDim * 1.2), 1e6));
    setViewBoxCenter({ x: (minX + maxX) / 2, y: (minY + maxY) / 2 });
}

import type { Point, DumbShapeKind, SelectionMode, ShapeRecord, SvgShape } from '../../../types';

/** Shared bbox + scale/translate computation for ghost overlay and insert. */
export function computeShapeTransform(polygons: number[][][][], zoom: number, viewBoxCenter: { x: number; y: number }) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    polygons.forEach(part => part[0].forEach(([x, y]) => {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }));
    const vbSize = 10000 / zoom;
    const scale = (vbSize * 0.4) / Math.max(maxX - minX, maxY - minY, 1);
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    return {
        scale,
        tx: viewBoxCenter.x - cx * scale,
        ty: viewBoxCenter.y - cy * scale,
        vbSize,
        vbX: viewBoxCenter.x - vbSize / 2,
        vbY: viewBoxCenter.y - vbSize / 2,
    };
}

// --- Point and rotation transforms ---

export function rotatePointsAround(points: Point[], angleDeg: number, cx: number, cy: number): Point[] {
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    return points.map(([x, y]) => [
        cx + (x - cx) * cos - (y - cy) * sin,
        cy + (x - cx) * sin + (y - cy) * cos,
    ]);
}

export function rotatePointsAroundCentroid(points: Point[], angleDeg: number): Point[] {
    if (points.length === 0) return points;
    const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
    const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
    return rotatePointsAround(points, angleDeg, cx, cy);
}

export function scalePointsAroundCentroid(points: Point[], xfact: number, yfact: number): Point[] {
    if (points.length === 0) return points;
    const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
    const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
    return points.map(([x, y]) => [cx + (x - cx) * xfact, cy + (y - cy) * yfact]);
}

export function skewPointsAroundCentroid(points: Point[], xsDeg: number, ysDeg: number): Point[] {
    if (points.length === 0) return points;
    const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
    const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
    const tanX = Math.tan((xsDeg * Math.PI) / 180);
    const tanY = Math.tan((ysDeg * Math.PI) / 180);
    return points.map(([x, y]) => [
        x + tanX * (y - cy),
        y + tanY * (x - cx),
    ]);
}

// --- Label generation ---

export function lowestUnusedLabel(base: string, existingLabels: string[]): string {
    if (!existingLabels.includes(base)) return base;
    const prefix = base + ' ';
    const used = new Set(
        existingLabels
            .filter(l => l.startsWith(prefix))
            .map(l => parseInt(l.slice(prefix.length)))
            .filter(n => Number.isInteger(n) && n > 0)
    );
    let i = 1;
    while (used.has(i)) i++;
    return `${base} ${i}`;
}

// --- Dumb shape point generation ---

/** Generate polygon points for a dumb shape from anchor to current cursor. */
export function dumbShapePoints(kind: DumbShapeKind, ax: number, ay: number, cx: number, cy: number): Point[] {
    if (kind === 'square') {
        const size = Math.min(Math.abs(cx - ax), Math.abs(cy - ay));
        const ex = ax + Math.sign(cx - ax) * size;
        const ey = ay + Math.sign(cy - ay) * size;
        return [[ax, ay], [ex, ay], [ex, ey], [ax, ey], [ax, ay]];
    }
    if (kind === 'circle') {
        const size = Math.min(Math.abs(cx - ax), Math.abs(cy - ay));
        const r = size / 2;
        const mx = ax + Math.sign(cx - ax) * r;
        const my = ay + Math.sign(cy - ay) * r;
        return Array.from({ length: 64 }, (_, i) => {
            const a = (i / 64) * Math.PI * 2;
            return [mx + Math.cos(a) * r, my + Math.sin(a) * r] as Point;
        });
    }
    if (kind === 'ellipse') {
        const rx = Math.abs(cx - ax) / 2;
        const ry = Math.abs(cy - ay) / 2;
        const mx = (ax + cx) / 2;
        const my = (ay + cy) / 2;
        return Array.from({ length: 64 }, (_, i) => {
            const a = (i / 64) * Math.PI * 2;
            return [mx + Math.cos(a) * rx, my + Math.sin(a) * ry] as Point;
        });
    }
    // rectangle
    return [[ax, ay], [cx, ay], [cx, cy], [ax, cy], [ax, ay]];
}

// --- Geometry helpers for selection hit-testing ---

export function pointInPolygon(px: number, py: number, polygon: Point[]): boolean {
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const [xi, yi] = polygon[i];
        const [xj, yj] = polygon[j];
        if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)
            inside = !inside;
    }
    return inside;
}

export function segmentsIntersect(
    ax: number, ay: number, bx: number, by: number,
    cx: number, cy: number, dx: number, dy: number,
): boolean {
    const d1x = bx - ax, d1y = by - ay;
    const d2x = dx - cx, d2y = dy - cy;
    const cross = d1x * d2y - d1y * d2x;
    if (Math.abs(cross) < 1e-10) return false;
    const t = ((cx - ax) * d2y - (cy - ay) * d2x) / cross;
    const u = ((cx - ax) * d1y - (cy - ay) * d1x) / cross;
    return t > 0 && t < 1 && u > 0 && u < 1;
}

export function polygonArea(poly: Point[]): number {
    let area = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
        area += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
    return Math.abs(area) / 2;
}

/** Sutherland-Hodgman: clip `polygon` against one half-plane defined by edge a→b */
function _clipByEdge(polygon: Point[], a: Point, b: Point): Point[] {
    const output: Point[] = [];
    const side = (p: Point) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
    const intersect = (p1: Point, p2: Point): Point => {
        const dx1 = p2[0] - p1[0], dy1 = p2[1] - p1[1];
        const dx2 = b[0] - a[0], dy2 = b[1] - a[1];
        const denom = dx1 * dy2 - dy1 * dx2;
        if (Math.abs(denom) < 1e-10) return p1;
        const t = ((a[0] - p1[0]) * dy2 - (a[1] - p1[1]) * dx2) / denom;
        return [p1[0] + t * dx1, p1[1] + t * dy1];
    };
    for (let i = 0; i < polygon.length; i++) {
        const curr = polygon[i];
        const prev = polygon[(i - 1 + polygon.length) % polygon.length];
        const currIn = side(curr) >= 0;
        const prevIn = side(prev) >= 0;
        if (currIn) {
            if (!prevIn) output.push(intersect(prev, curr));
            output.push(curr);
        } else if (prevIn) {
            output.push(intersect(prev, curr));
        }
    }
    return output;
}

export function intersectionArea(subject: Point[], clip: Point[]): number {
    let poly = [...subject];
    for (let i = 0; i < clip.length; i++) {
        if (poly.length === 0) return 0;
        poly = _clipByEdge(poly, clip[i], clip[(i + 1) % clip.length]);
    }
    return polygonArea(poly);
}

export function selectionHitTest(selPoly: Point[], shapePoly: Point[], mode: SelectionMode): boolean {
    if (shapePoly.length < 3) return false;
    if (mode === 'contained')
        return shapePoly.every(p => pointInPolygon(p[0], p[1], selPoly));
    if (mode === 'touched') {
        for (let i = 0; i < selPoly.length - 1; i++)
            for (let j = 0; j < shapePoly.length - 1; j++)
                if (segmentsIntersect(
                    selPoly[i][0], selPoly[i][1], selPoly[i + 1][0], selPoly[i + 1][1],
                    shapePoly[j][0], shapePoly[j][1], shapePoly[j + 1][0], shapePoly[j + 1][1],
                )) return true;
        return pointInPolygon(shapePoly[0][0], shapePoly[0][1], selPoly) ||
               pointInPolygon(selPoly[0][0], selPoly[0][1], shapePoly);
    }
    // majority
    const total = polygonArea(shapePoly);
    if (total < 1e-10) return false;
    return intersectionArea(shapePoly, selPoly) / total > 0.5;
}

// --- Shape utility functions ---

/** Returns all SVG shape instances belonging to a shape record. */
export function getAllInstances(record: ShapeRecord): SvgShape[] {
    return [record.shapeInstance];
}

/** Normalise any tool/type string to one of the three stored shape classes. */
export function toShapeClass(toolType: string): string {
    if (toolType === 'smart-shape') return 'smart-shape';
    if (toolType.includes('selection')) return 'selection';
    return 'dumb-shape';
}

/** Human-readable base label for auto-naming new shapes. */
export function toDefaultLabel(toolType: string): string {
    switch (toolType) {
        case 'freehand':            return 'Freehand';
        case 'click-poly':          return 'Click';
        case 'rectangle':           return 'Rectangle';
        case 'square':              return 'Square';
        case 'circle':              return 'Circle';
        case 'ellipse':             return 'Ellipse';
        case 'freehand-selection':
        case 'rectangle-selection':
        case 'click-only-selection': return 'Selection';
        default:                    return toolType;
    }
}

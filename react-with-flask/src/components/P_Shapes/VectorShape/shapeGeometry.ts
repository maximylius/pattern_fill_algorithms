import type { DumbShapeKind, Point, ShapeRings, SvgShape } from '../../../types';

/** Rotate `points` by `angleDeg` around `center`. No-op for angleDeg === 0. */
export function rotatePoints(points: Point[], angleDeg: number, center: Point): Point[] {
    if (!angleDeg) return points;
    const rad = (angleDeg * Math.PI) / 180;
    const cosA = Math.cos(rad), sinA = Math.sin(rad);
    const [ccx, ccy] = center;
    return points.map(([x, y]) => {
        const dx = x - ccx, dy = y - ccy;
        return [ccx + dx * cosA - dy * sinA, ccy + dx * sinA + dy * cosA] as Point;
    });
}

export function dumbShapePoints(kind: DumbShapeKind, ax: number, ay: number, cx: number, cy: number, nSegements: number = 64, rotationDeg: number = 0): Point[] {
    const points = dumbShapePointsUnrotated(kind, ax, ay, cx, cy, nSegements);
    return rotatePoints(points, rotationDeg, [(ax + cx) / 2, (ay + cy) / 2]);
}

export function dumbShapePointsUnrotated(kind: DumbShapeKind, ax: number, ay: number, cx: number, cy: number, nSegements: number = 64): Point[] {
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
        return Array.from({ length: nSegements }, (_, i) => {
            const a = (i / nSegements) * Math.PI * 2;
            return [mx + Math.cos(a) * r, my + Math.sin(a) * r] as Point;
        });
    }
    if (kind === 'ellipse') {
        const rx = Math.abs(cx - ax) / 2;
        const ry = Math.abs(cy - ay) / 2;
        const mx = (ax + cx) / 2;
        const my = (ay + cy) / 2;
        return Array.from({ length: nSegements }, (_, i) => {
            const a = (i / nSegements) * Math.PI * 2;
            return [mx + Math.cos(a) * rx, my + Math.sin(a) * ry] as Point;
        });
    }
    if (kind === 'triangle-eq') {
        // Equilateral triangle inscribed in the bounding box.
        // Base spans the full width at the bottom; apex at horizontal centre, top.
        const bx = (ax + cx) / 2;  // apex x (mid of bounding box)
        const h = Math.abs(cy - ay);
        // Equilateral height = side * √3/2  →  side = h * 2/√3  →  half-base = h/√3
        const halfBase = h / Math.sqrt(3);
        const signX = Math.sign(cx - ax) || 1;
        const baseY = cy;                          // bottom edge follows cursor
        const apexY = ay;
        return [
            [bx - signX * halfBase, baseY],
            [bx + signX * halfBase, baseY],
            [bx, apexY],
            [bx - signX * halfBase, baseY],
        ];
    }
    if (kind === 'triangle-right') {
        // Right-angle triangle: right angle at anchor (top-left), hypotenuse diagonal.
        return [[ax, ay], [cx, ay], [ax, cy], [ax, ay]];
    }
    if (kind === 'lozenge') {
        // Diamond touching the midpoint of each bounding-box edge (ROADMAP: browsable
        // simple-shapes -- distinct from a rotated square since it follows the box's own
        // width/height ratio rather than being forced square).
        const midX = (ax + cx) / 2, midY = (ay + cy) / 2;
        return [[midX, ay], [cx, midY], [midX, cy], [ax, midY], [midX, ay]];
    }
    // rectangle
    return [[ax, ay], [cx, ay], [cx, cy], [ax, cy], [ax, ay]];
}

/** Bounding box of an already-placed shape's rings (exterior + holes). */
export function getShapeBoundingBox(shape: SvgShape): { minX: number; maxX: number; minY: number; maxY: number } {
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
    return { minX, maxX, minY, maxY };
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

import type { Point } from '../../../types';

/** The brush tip catalog: the outlines a brush can stamp. The out-of-the-box ones are built here (circle, square and star are drawn natively by
 *  the brush; the triangles and the rest are plain polygons); every smart-shape generator contributes its default shape (fetched once from the
 *  backend). All of them are normalised to the unit circle, and a polygon is simplified to a few vertices when it is picked. */
export interface BrushTipEntry {
    id: string;
    label: string;
    tags: string[];
    /** circle / square / star are drawn by the brush itself (smooth, no points). */
    native?: 'circle' | 'square' | 'star';
    /** Outline in the unit circle (empty for native tips). */
    points: Point[];
}

/** Centre on the bbox centre and scale the farthest vertex to radius 1 (the same normalisation the brush expects). */
export function normalizeTipPoints(pts: Point[]): Point[] {
    if (pts.length === 0) return pts;
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const centered: Point[] = pts.map(([x, y]) => [x - cx, y - cy]);
    const maxR = Math.max(...centered.map(([x, y]) => Math.hypot(x, y)), 1e-9);
    return centered.map(([x, y]) => [x / maxR, y / maxR]);
}

function perpendicularDistance(p: Point, a: Point, b: Point): number {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]);
    return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
}

function douglasPeucker(pts: Point[], tolerance: number): Point[] {
    if (pts.length < 3) return pts;
    let maxDist = 0, index = 0;
    for (let i = 1; i < pts.length - 1; i++) {
        const d = perpendicularDistance(pts[i], pts[0], pts[pts.length - 1]);
        if (d > maxDist) { maxDist = d; index = i; }
    }
    if (maxDist <= tolerance) return [pts[0], pts[pts.length - 1]];
    const left = douglasPeucker(pts.slice(0, index + 1), tolerance);
    const right = douglasPeucker(pts.slice(index), tolerance);
    return [...left.slice(0, -1), ...right];
}

/** A closed outline with fewer vertices: Douglas-Peucker with `tolerance` (a fraction of the tip radius), split at the two farthest-apart vertices so
 *  the closing edge is simplified too; if it still has more than `maxVertices`, the tolerance grows until it fits. */
export function simplifyTip(points: Point[], tolerance: number, maxVertices: number): Point[] {
    if (points.length <= 3) return points;
    const ring = points.length > 1 && points[0][0] === points[points.length - 1][0] && points[0][1] === points[points.length - 1][1] ? points.slice(0, -1) : points;
    // Two far-apart anchors, so neither half is a (near-)loop.
    let a = 0, b = 0, best = -1;
    for (let i = 0; i < ring.length; i++) {
        const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
        if (d > best) { best = d; b = i; }
    }
    a = 0;
    if (a === b) return ring;
    const run = (tol: number): Point[] => {
        const first = douglasPeucker(ring.slice(a, b + 1), tol);
        const second = douglasPeucker([...ring.slice(b), ring[a]], tol);
        return [...first.slice(0, -1), ...second.slice(0, -1)];
    };
    let tol = Math.max(tolerance, 0), out = run(tol);
    for (let guard = 0; out.length > Math.max(3, maxVertices) && guard < 60; guard++) {
        tol = tol === 0 ? 0.002 : tol * 1.25;
        out = run(tol);
    }
    return out.length >= 3 ? out : ring;
}

const regular = (n: number, rotate = -Math.PI / 2): Point[] => Array.from({ length: n }, (_, i) => [Math.cos(rotate + (i * 2 * Math.PI) / n), Math.sin(rotate + (i * 2 * Math.PI) / n)] as Point);

/** The tips that need no backend. */
export const BUILTIN_TIPS: BrushTipEntry[] = [
    { id: 'builtin:circle', label: 'Circle', tags: ['basic', 'round'], native: 'circle', points: [] },
    { id: 'builtin:square', label: 'Square', tags: ['basic'], native: 'square', points: [] },
    { id: 'builtin:star', label: 'Star', tags: ['basic', 'symbol'], native: 'star', points: [] },
    { id: 'builtin:triangle-isosceles', label: 'Isosceles Triangle', tags: ['basic', 'triangle', 'polygon'], points: normalizeTipPoints([[0, -1], [0.8, 1], [-0.8, 1]]) },
    { id: 'builtin:triangle-right', label: 'Right Triangle', tags: ['basic', 'triangle', 'polygon'], points: normalizeTipPoints([[-1, -1], [-1, 1], [1, 1]]) },
    { id: 'builtin:triangle-equilateral', label: 'Equilateral Triangle', tags: ['basic', 'triangle', 'polygon'], points: normalizeTipPoints(regular(3)) },
    { id: 'builtin:diamond', label: 'Diamond', tags: ['basic', 'polygon', 'quadrilateral'], points: normalizeTipPoints([[0, -1], [0.7, 0], [0, 1], [-0.7, 0]]) },
    { id: 'builtin:hexagon', label: 'Hexagon', tags: ['basic', 'polygon'], points: normalizeTipPoints(regular(6, 0)) },
];

export const generatorTipId = (name: string) => `generator:${name}`;

// ---- generators' default shapes ------------------------------------------------------------------------------------------------------
const generatorCache = new Map<string, Promise<Point[] | null>>();

/** The default output of a smart-shape generator, as the outline of its largest part (normalised); null if it can't be generated. */
export function loadGeneratorTip(name: string, params: { name: string; default?: unknown }[]): Promise<Point[] | null> {
    let hit = generatorCache.get(name);
    if (!hit) {
        const args: Record<string, unknown> = {};
        for (const p of params) args[p.name] = p.default ?? null;
        hit = fetch('/api/load-interface/smart-shapes/generate', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ shape_name: name, args, channels: {} }),
        }).then(r => r.json()).then((d): Point[] | null => {
            const polys = d?.polygons as number[][][][] | undefined;
            if (!polys?.length) return null;
            const area = (ring: number[][]) => Math.abs(ring.reduce((s, [x, y], i) => { const [x2, y2] = ring[(i + 1) % ring.length]; return s + (x * y2 - x2 * y); }, 0)) / 2;
            const biggest = polys.map(p => p[0]).filter(r => r && r.length >= 3).sort((a, b) => area(b) - area(a))[0];
            return biggest ? normalizeTipPoints(biggest.map(([x, y]) => [x, y] as Point)) : null;
        }).catch(() => null);
        generatorCache.set(name, hit);
    }
    return hit;
}

// ---- remembered simplification settings -------------------------------------------------------------------------------------------------
export interface TipSimplify { tolerancePercent: number; maxVertices: number }
const SIMPLIFY_KEY = 'brushTipSimplify.v1';
export const DEFAULT_TIP_SIMPLIFY: TipSimplify = { tolerancePercent: 1.5, maxVertices: 32 };

export function loadTipSimplify(): TipSimplify {
    try {
        const raw = JSON.parse(localStorage.getItem(SIMPLIFY_KEY) ?? 'null');
        if (raw && typeof raw.tolerancePercent === 'number' && typeof raw.maxVertices === 'number') return raw as TipSimplify;
    } catch { /* defaults */ }
    return { ...DEFAULT_TIP_SIMPLIFY };
}
export function saveTipSimplify(s: TipSimplify) {
    try { localStorage.setItem(SIMPLIFY_KEY, JSON.stringify(s)); } catch { /* best effort */ }
}

/** The outline a tip gets with the given settings (native tips have none). */
export function simplifiedTipPoints(entry: BrushTipEntry, s: TipSimplify): Point[] {
    return entry.native ? [] : simplifyTip(entry.points, s.tolerancePercent / 100, s.maxVertices);
}

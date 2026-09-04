// ---------------------------------------------------------------------------
// SVG path 'd' → rings — used by P_Shapes insertTextShape(), TextToolPanel, and Font Creator's
// glyph-outline tracing (loadBaseFont.ts). Split into its own file (not exported from
// TextToolPanel.tsx) so that file only exports the component, keeping Fast Refresh working for it.
//
// Curves (C/Q/T) are FLATTENED into line segments (sampled points along the actual bezier), not
// just chorded from start to end anchor -- an earlier version kept only each curve's endpoint,
// discarding its control points entirely, which turned every curve into one straight line segment
// (visibly faceted/kinked outlines, most noticeable on round letters like "O"/"0"). 'S'/'A'
// commands are not specially handled (fall through as no-ops) -- opentype.js's own Path output
// (the only real source of curved paths flowing through this parser) only ever emits M/L/C/Q/Z,
// never smooth-shorthand or arc commands, so this is not a practical gap for that use case.
// ---------------------------------------------------------------------------

type Point = [number, number];
type Ring = Point[];

const CURVE_SEGMENTS = 16; // sample points per bezier curve -- smooth enough at any cell/preview size

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
    const mt = 1 - t;
    const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
    return [
        a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0],
        a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1],
    ];
}

function quadPoint(p0: Point, p1: Point, p2: Point, t: number): Point {
    const mt = 1 - t;
    const a = mt * mt, b = 2 * mt * t, c = t * t;
    return [a * p0[0] + b * p1[0] + c * p2[0], a * p0[1] + b * p1[1] + c * p2[1]];
}

export function svgPathDToRings(d: string): { exterior: Point[]; holes: Point[][] }[] {
    const rings: Ring[] = [];
    let current: Ring = [];
    let cx = 0, cy = 0;
    const tokens = d.match(/[MLHVCQTSAZmlhvcqtsaz]|[-+]?[0-9]*\.?[0-9]+(?:[eE][-+]?[0-9]+)?/g) ?? [];
    let i = 0;
    let cmd = '';
    let lastQuadCtrl: Point | null = null; // for T/t smooth-quadratic reflection
    const num = () => parseFloat(tokens[i++]);
    while (i < tokens.length) {
        const t = tokens[i];
        if (/[MLHVCQTSAZmlhvcqtsaz]/.test(t)) { cmd = t; i++; }
        if (cmd === 'M') { if (current.length > 0) rings.push(current); current = []; cx = num(); cy = num(); current.push([cx, cy]); cmd = 'L'; }
        else if (cmd === 'm') { if (current.length > 0) rings.push(current); current = []; cx += num(); cy += num(); current.push([cx, cy]); cmd = 'l'; }
        else if (cmd === 'L') { cx = num(); cy = num(); current.push([cx, cy]); lastQuadCtrl = null; }
        else if (cmd === 'l') { cx += num(); cy += num(); current.push([cx, cy]); lastQuadCtrl = null; }
        else if (cmd === 'H') { cx = num(); current.push([cx, cy]); lastQuadCtrl = null; }
        else if (cmd === 'h') { cx += num(); current.push([cx, cy]); lastQuadCtrl = null; }
        else if (cmd === 'V') { cy = num(); current.push([cx, cy]); lastQuadCtrl = null; }
        else if (cmd === 'v') { cy += num(); current.push([cx, cy]); lastQuadCtrl = null; }
        else if (cmd === 'C' || cmd === 'c') {
            const p0: Point = [cx, cy];
            let c1x = num(), c1y = num(), c2x = num(), c2y = num(), ex = num(), ey = num();
            if (cmd === 'c') { c1x += cx; c1y += cy; c2x += cx; c2y += cy; ex += cx; ey += cy; }
            const p1: Point = [c1x, c1y], p2: Point = [c2x, c2y], p3: Point = [ex, ey];
            for (let s = 1; s <= CURVE_SEGMENTS; s++) current.push(cubicPoint(p0, p1, p2, p3, s / CURVE_SEGMENTS));
            cx = ex; cy = ey; lastQuadCtrl = null;
        }
        else if (cmd === 'Q' || cmd === 'q') {
            const p0: Point = [cx, cy];
            let c1x = num(), c1y = num(), ex = num(), ey = num();
            if (cmd === 'q') { c1x += cx; c1y += cy; ex += cx; ey += cy; }
            const p1: Point = [c1x, c1y], p2: Point = [ex, ey];
            for (let s = 1; s <= CURVE_SEGMENTS; s++) current.push(quadPoint(p0, p1, p2, s / CURVE_SEGMENTS));
            lastQuadCtrl = p1;
            cx = ex; cy = ey;
        }
        else if (cmd === 'T' || cmd === 't') {
            const p0: Point = [cx, cy];
            const p1: Point = lastQuadCtrl ? [2 * cx - lastQuadCtrl[0], 2 * cy - lastQuadCtrl[1]] : [cx, cy];
            let ex = num(), ey = num();
            if (cmd === 't') { ex += cx; ey += cy; }
            const p2: Point = [ex, ey];
            for (let s = 1; s <= CURVE_SEGMENTS; s++) current.push(quadPoint(p0, p1, p2, s / CURVE_SEGMENTS));
            lastQuadCtrl = p1;
            cx = ex; cy = ey;
        }
        else if (cmd === 'Z' || cmd === 'z') { if (current.length > 0) rings.push(current); current = []; lastQuadCtrl = null; }
        else { i++; }
    }
    if (current.length > 0) rings.push(current);
    return rings.filter(r => r.length >= 3).map(r => ({ exterior: r, holes: [] }));
}

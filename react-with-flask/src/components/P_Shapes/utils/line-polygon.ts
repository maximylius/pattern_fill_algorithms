import type { Point, ShapeRings } from '../../../types';

type DashElement = {
    length: number;       // Anteil an der Gesamtlänge
    round_start: number;  // 0 bis 1
    round_end: number;    // 0 bis 1
    space_after: number;  // Lücke danach
};

export type LineStyleOptions = {
    type: 'solid' | 'dashed' | 'dotted' | 'dashed-dotted' | 'custom';
    totalPatternLength: number; // Skalierungsfaktor für das gesamte Muster (z.B. 10.0)
    customElements: DashElement[];
};

export type LinePenOptions = {
    penScaleX: number;
    // Y scale relative to X (100 = same as width), NOT an absolute value — so changing the
    // width alone never silently changes the tip's proportions; only touching this does.
    penScaleYPercent: number;
    tipShape: 'circle' | 'square' | 'star' | 'custom';
    // ROADMAP: "rotation vs angle" naming -- renamed from tipRotation. "Rotation" is reserved
    // for whole-shape/whole-layer transforms elsewhere in this app (bbox rotate handle,
    // ImageLayer.rotation, SmartShapeForm's rotation param); "Angle" is the term other drawing
    // tools (Photoshop, etc.) use for a brush tip's own orientation, and disambiguates this from
    // those whole-object transforms. See normalizeLinePenOptions below for the backward-compat
    // read of the old key name from already-saved shape origins/projects.
    tipAngle: number;
    pressureDynamics: number;
    taperStart: number;         
    taperEnd: number;           
    tipShapePoints?: Point[];   
    tipShapeLabel?: string;     
    
    // Neue Linienstil-Optionen
    lineStyle: LineStyleOptions;

    // Post-processing
    smoothOnCreate: boolean;           
    smoothSimplifyTolerance: number;   
    smoothBufferDistance: number;      
};

export const DEFAULT_PEN_OPTIONS: LinePenOptions = {
    penScaleX: 100,
    penScaleYPercent: 100,
    tipShape: 'circle',
    tipAngle: 0,
    pressureDynamics: 0.5,
    taperStart: 0.5,
    taperEnd: 0.5,
    smoothOnCreate: true,
    smoothSimplifyTolerance: 2,
    smoothBufferDistance: 10,
    lineStyle: {
        type: 'solid',
        totalPatternLength: 200,
        customElements: [{ length: 100, round_start: 0, round_end: 0, space_after: 50 }]
    },
};

/** ROADMAP "rotation vs angle" naming fix: `tipRotation` -> `tipAngle`. A line shape's pen
 *  options get persisted verbatim as `ShapeOriginData.lineParams` (project files, undo/redo
 *  history) -- a saved shape from before this rename would still carry the old key name, so
 *  reading `lineParams` back into a real `LinePenOptions` needs to accept either, same
 *  backward-compat pattern used for the earlier frequency -> wavelength rename. Apply this at
 *  every point a stored/serialized record gets read back as `LinePenOptions` (currently just
 *  ShapePropsPanel.tsx's line-shape reload). */
export function normalizeLinePenOptions(raw: Record<string, unknown>): LinePenOptions {
    const legacy = raw as { tipRotation?: number };
    return {
        ...DEFAULT_PEN_OPTIONS,
        ...raw,
        tipAngle: (raw.tipAngle as number | undefined) ?? legacy.tipRotation ?? DEFAULT_PEN_OPTIONS.tipAngle,
    } as LinePenOptions;
}

/**
 * Normalize a polygon's points to be centered at the centroid with max radius = 1.
 * Used to create a tip shape from an arbitrary dumb shape.
 */
export function normalizeShapePoints(pts: Point[]): Point[] {
    if (pts.length === 0) return pts;
    const cx = pts.reduce((s, [x]) => s + x, 0) / pts.length;
    const cy = pts.reduce((s, [, y]) => s + y, 0) / pts.length;
    const centered: Point[] = pts.map(([x, y]) => [x - cx, y - cy]);
    const maxR = Math.max(...centered.map(([x, y]) => Math.sqrt(x * x + y * y)), 1);
    return centered.map(([x, y]) => [x / maxR, y / maxR]);
}

/**
 * Compute the polygon outline of a brush stroke.
 * Returns polygon exterior points.
 * TODO this is now down within useEffect in P_Shapes remove duplications
 */ 


export const getScaledAndRotatedTip = (opts: any): Point[] => {
    const { tipShape, penScaleX, penScaleYPercent, tipAngle } = opts;
    const penScaleY = penScaleX * (penScaleYPercent / 100);
    const rad = (tipAngle * Math.PI) / 180;
    let basePoints: Point[] = [];
    if (tipShape === 'star') {
        for (let i = 0; i < 10; i++) {
            const r = i % 2 === 0 ? 1 : 0.4;
            const a = (i * Math.PI) / 5;
            basePoints.push([Math.cos(a) * r, Math.sin(a) * r]);
        }
    } else if (tipShape === 'circle') {
        for (let i = 0; i < 48; i++) {
            const a = (i * Math.PI) / 24;
            basePoints.push([Math.cos(a), Math.sin(a)]);
        }
    } else if (tipShape === 'custom') {
        basePoints = opts.tipShapePoints || [];
    } else {
        basePoints = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    }
    return basePoints.map(([x, y]) => {
        const sx = x * penScaleX;
        const sy = y * penScaleY;
        return [
            sx * Math.cos(rad) - sy * Math.sin(rad),
            sx * Math.sin(rad) + sy * Math.cos(rad)
        ] as Point;
    });
};


export function getPreparedTip(opts: any, tipCacheRef: any): { tipPoints: Point[], lut: { leftIdx: number, rightIdx: number }[] } {
    const optsKey = JSON.stringify({ 
        shape: opts.tipShape, 
        sx: opts.penScaleX,
        syPct: opts.penScaleYPercent,
        rot: opts.tipAngle
    });

    // Cache-Check
    if (tipCacheRef.current.lastOpts === optsKey && tipCacheRef.current.prepared.tipPoints.length > 0) {
        return tipCacheRef.current.prepared;
    }

    // Falls kein Cache: Neu berechnen
    const rawTip = getScaledAndRotatedTip(opts);
    const lut = new Array(360).fill(0).map((_, degree) => {
        const rad = (degree * Math.PI) / 180;
        const dirV = [Math.cos(rad), Math.sin(rad)];
        const leftV = [-dirV[1], dirV[0]]; 

        let minVal = Infinity, maxVal = -Infinity;
        let leftIdx = 0, rightIdx = 0;

        rawTip.forEach((p, i) => {
            const dot = p[0] * leftV[0] + p[1] * leftV[1];
            if (dot > maxVal) { maxVal = dot; leftIdx = i; }
            if (dot < minVal) { minVal = dot; rightIdx = i; }
        });
        return { leftIdx, rightIdx };
    });

    // In den Ref-Cache schreiben
    tipCacheRef.current = { lastOpts: optsKey, prepared: { tipPoints: rawTip, lut } };
    return tipCacheRef.current.prepared;
};

function interpolateSubPath(
    path: Point[], 
    ts: number[], 
    distances: number[], 
    startDist: number, 
    endDist: number
): { path: Point[], ts: number[] } {
    const subPath: Point[] = [];
    const subTs: number[] = [];

    // Hilfsfunktion zum Finden der Position auf dem Pfad
    const getPointAt = (d: number) => {
        // Finde das Segment, in dem die Distanz d liegt
        let i = 1;
        while (i < distances.length && distances[i] < d) i++;
        
        const d0 = distances[i - 1];
        const d1 = distances[i];
        const t = (d - d0) / (d1 - d0); // Normalisierter Faktor (0-1) im Segment

        const p0 = path[i - 1];
        const p1 = path[i];
        const t0 = ts[i - 1];
        const t1 = ts[i];

        const interpolatedPoint: Point = [
            p0[0] + (p1[0] - p0[0]) * t,
            p0[1] + (p1[1] - p0[1]) * t
        ];
        const interpolatedTs = t0 + (t1 - t0) * t;

        return { p: interpolatedPoint, t: interpolatedTs, index: i };
    };

    // 1. Startpunkt des Dash-Segments hinzufügen
    const start = getPointAt(startDist);
    subPath.push(start.p);
    subTs.push(start.t);

    // 2. Alle Originalpunkte hinzufügen, die zwischen Start und Ende liegen
    for (let i = 1; i < distances.length; i++) {
        if (distances[i] > startDist && distances[i] < endDist) {
            subPath.push(path[i]);
            subTs.push(ts[i]);
        }
    }

    // 3. Endpunkt des Dash-Segments hinzufügen
    const end = getPointAt(endDist);
    subPath.push(end.p);
    subTs.push(end.t);

    return { path: subPath, ts: subTs };
}


function getDashSegments(path: Point[], ts: number[], style: LineStyleOptions): {path: Point[], ts: number[], roundStart: number, roundEnd: number}[] {
    if (style.type === 'solid') return [{ path, ts, roundStart: 0, roundEnd: 0 }];
    // Zero-length segments would also make `distances` contain repeated values below, which can
    // produce a NaN interpolation factor `t` in interpolateSubPath's getPointAt -- dedupe first.
    ({ path, ts } = dedupePath(path, ts));

    // 1. Muster definieren
    let elements: DashElement[] = [];
    if (style.type === 'dashed') {
        elements = [{ length: 100, round_start: 0, round_end: 0, space_after: 50 }];
    } else if (style.type === 'dotted') {
        // Same round-capped short element "dashed-dotted"'s dot half uses, repeated alone
        // (no long dash in between) -- a plain dotted line.
        elements = [{ length: 20, round_start: 1, round_end: 1, space_after: 40 }];
    } else if (style.type === 'dashed-dotted') {
        elements = [
            { length: 100, round_start: 0, round_end: 0, space_after: 40 },
            { length: 20, round_start: 1, round_end: 1, space_after: 40 }
        ];
    } else {
        elements = style.customElements || [];
    }

    // Skalierung anwenden
    const totalUnitLength = elements.reduce((acc, el) => acc + el.length + el.space_after, 0);
    const scale = style.totalPatternLength / totalUnitLength;

    // 2. Pfad-Länge berechnen
    const distances: number[] = [0];
    for (let i = 1; i < path.length; i++) {
        distances.push(distances[i-1] + Math.hypot(path[i][0]-path[i-1][0], path[i][1]-path[i-1][1]));
    }
    const totalPathLen = distances[distances.length - 1];

    const segments = [];
    let currentDist = 0;
    let elementIdx = 0;

    // 3. Entlang des Pfades wandern und Segmente schneiden
    while (currentDist < totalPathLen) {
        const el = elements[elementIdx % elements.length];
        const dashLen = el.length * scale;
        const gapLen = el.space_after * scale;

        if (dashLen > 0) {
            const start = currentDist;
            const end = Math.min(currentDist + dashLen, totalPathLen);
            
            // Punkte für dieses Segment extrahieren (Interpolation)
            const subPath = interpolateSubPath(path, ts, distances, start, end);
            if (subPath.path.length >= 2) {
                segments.push({
                    path: subPath.path,
                    ts: subPath.ts,
                    roundStart: el.round_start,
                    roundEnd: el.round_end
                });
            }
        }
        currentDist += dashLen + gapLen;
        elementIdx++;
    }
    return segments;
}

// Rapid mousemove/click events (the "overwhelming the system with too many clicks" report) can
// hand us consecutive path points that are identical or a fraction of a pixel apart (duplicate
// coordinates from stacked/coalesced events, or two clicks landing on the same pixel). A
// zero-length segment makes Math.atan2(0, 0) return 0 -- NOT NaN/undefined, but a perfectly valid
// yet totally arbitrary "pointing right" direction that has nothing to do with the stroke's real
// heading. That bogus angle gets looked up in `lut`, injecting a random leftIdx/rightIdx pair into
// the middle of an otherwise-smooth index walk, which corrupts `lastIdx` for the next real segment
// and for the end cap -- producing spiky/self-intersecting geometry right where the round tip
// should be, i.e. exactly the "missing rounded tip under rapid clicks" symptom. Filtering
// near-duplicate points out before any angle math runs removes the bad input at the source.
const MIN_SEGMENT_DIST = 1e-6;
function dedupePath(path: Point[], ts: number[]): { path: Point[], ts: number[] } {
    if (path.length < 2) return { path, ts };
    const outPath: Point[] = [path[0]];
    const outTs: number[] = [ts[0]];
    for (let i = 1; i < path.length; i++) {
        const prev = outPath[outPath.length - 1];
        const dist = Math.hypot(path[i][0] - prev[0], path[i][1] - prev[1]);
        if (dist > MIN_SEGMENT_DIST) {
            outPath.push(path[i]);
            outTs.push(ts[i]);
        }
    }
    return { path: outPath, ts: outTs };
}

const getArc = (center: Point, tip: Point[], start: number, end: number, cw: boolean, n: number): Point[] => {
    const seg: Point[] = [];
    let curr = start;
    let count = 0;
    while (curr !== end && count < n) {
        seg.push([center[0] + tip[curr][0], center[1] + tip[curr][1]] as Point);
        curr = cw ? (curr + 1) % n : (curr - 1 + n) % n;
        count++;
    }
    seg.push([center[0] + tip[end][0], center[1] + tip[end][1]] as Point);
    return seg;
};

// 2. getCap nutzt nun auch n für den Aufruf von getArc
const getCap = (p: Point, tip: Point[], startIdx: number, endIdx: number, roundFactor: number, n: number): Point[] => {
    if (roundFactor <= 0) {
        return [[p[0] + tip[startIdx][0], p[1] + tip[startIdx][1]] as Point, 
                [p[0] + tip[endIdx][0], p[1] + tip[endIdx][1]] as Point];
    }

    // n wird hier an getArc weitergereicht
    const arcPoints = getArc(p, tip, startIdx, endIdx, true, n);
    
    const midX = (tip[startIdx][0] + tip[endIdx][0]) / 2;
    const midY = (tip[startIdx][1] + tip[endIdx][1]) / 2;

    return arcPoints.map(pt => {
        const vx = pt[0] - p[0];
        const vy = pt[1] - p[1];
        const rx = midX + (vx - midX) * roundFactor;
        const ry = midY + (vy - midY) * roundFactor;
        return [p[0] + rx, p[1] + ry] as Point;
    });
};
    
export function computeLinePolygon(path: Point[], ts: number[], opts: any, tipCacheRef: any): Point[] {
    // See MIN_SEGMENT_DIST / dedupePath comment above -- strip zero/near-zero-length segments
    // (duplicate consecutive points from rapid mousemove/click events) before any angle math runs.
    ({ path, ts } = dedupePath(path, ts));
    if (path.length < 2) return [];

    const { tipPoints: baseTip, lut } = getPreparedTip(opts, tipCacheRef);
    const n = baseTip.length;
    const dynamics = opts.pressureDynamics ?? 0.5; 
    const smoothingFactor = 0.3;

    // --- 1. Vorberechnung der geglätteten Skalierung ---
    let runningScale = 1.0;
    const rawScales = path.map((_, i) => {
        if (i === 0) return 1.0;
        const dist = Math.hypot(path[i][0] - path[i-1][0], path[i][1] - path[i-1][1]);
        const time = Math.max(ts[i] - ts[i-1], 5);
        const speed = dist / time;

        const target = Math.max(0.3, Math.min(1.5, 1.2 - Math.pow(speed * 0.12, 0.8)));
        runningScale = (target * smoothingFactor) + (runningScale * (1 - smoothingFactor));
        return runningScale;
    });

    // --- 2. Tapering ---
    // taperStart/taperEnd were declared on LinePenOptions and exposed as sliders in both
    // ShapeToolbar.tsx (live brush options) and ShapePropsPanel.tsx (editing a placed line), but
    // this function used to ignore both entirely and always fade over a hardcoded 5-point window
    // at each end -- so moving either slider visibly did nothing ("zero effect" bug report).
    // Treat each as a fraction of the stroke's point count to fade over at that end (0 = no taper
    // at all, 1 = fade across the whole half of the stroke); clamp so the two fade windows can't
    // individually exceed half the path (a slider value above 1, allowed by ShapeToolbar's 0-2
    // range, still just means "fade across the whole available half").
    const maxFade = Math.max(1, (path.length - 1) / 2);
    const fadeRangeStart = Math.min(maxFade, Math.max(0, (opts.taperStart ?? 0.5) * (path.length - 1)));
    const fadeRangeEnd = Math.min(maxFade, Math.max(0, (opts.taperEnd ?? 0.5) * (path.length - 1)));
    const finalScales = rawScales.map((s, i) => {
        let taper = 1.0;
        if (i < fadeRangeStart) taper = i / fadeRangeStart;
        if (i > path.length - 1 - fadeRangeEnd) taper = Math.min(taper, (path.length - 1 - i) / fadeRangeEnd);

        const dynamicS = s * Math.max(0.1, taper);
        return 1.0 * (1 - dynamics) + dynamicS * dynamics;
    });

    const getTransformedTip = (p: Point, scale: number) => 
        baseTip.map(([tx, ty]) => [tx * scale, ty * scale] as Point);

    let rightSide: Point[] = [];
    let leftSide: Point[] = [];
    let lastIdx: any = null;

    for (let i = 0; i < path.length - 1; i++) {
        const pA = path[i], pB = path[i+1];
        const scaleA = finalScales[i];
        const scaleB = finalScales[i+1];
        
        const angle = Math.atan2(pB[1] - pA[1], pB[0] - pA[0]);
        const deg = (Math.round(angle * 180 / Math.PI) + 360) % 360;
        const curIdx = lut[deg];
        
        const tipA = getTransformedTip(pA, scaleA);
        const tipB = getTransformedTip(pB, scaleB);

        if (lastIdx) {
            // Übergabe von n als letztes Argument
            rightSide.push(...getArc(pA, tipA, lastIdx.rightIdx, curIdx.rightIdx, true, n));
            leftSide.push(...getArc(pA, tipA, lastIdx.leftIdx, curIdx.leftIdx, false, n));
        }

        rightSide.push([pB[0] + tipB[curIdx.rightIdx][0], pB[1] + tipB[curIdx.rightIdx][1]]);
        leftSide.push([pB[0] + tipB[curIdx.leftIdx][0], pB[1] + tipB[curIdx.leftIdx][1]]);
        lastIdx = curIdx;
    }

    // --- Caps ---
    const startTip = getTransformedTip(path[0], finalScales[0]);
    const endTip = getTransformedTip(path[path.length-1], finalScales[path.length-1]);
    const startAngle = Math.atan2(path[1][1]-path[0][1], path[1][0]-path[0][0]);
    const startExt = lut[(Math.round(startAngle * 180 / Math.PI) + 360) % 360];

    // Solid strokes (the default lineStyle) never go through getDashSegments -- drawStyledLine's
    // solid branch calls computeLinePolygon directly, so opts.roundStart/roundEnd are simply never
    // set for them (only per-dash-segment options set these, for dashed/dashed-dotted/custom line
    // styles). That left every solid-line brush stroke with a hard-flat cap regardless of tipShape,
    // which reads as "the round tip randomly doesn't show up" since it's actually never showing up
    // for the (default) solid case at all -- default to a fully round cap (1) instead of flat (0)
    // so a round tipShape actually renders round-capped, matching what a "brush" tip implies.
    const rStart = opts.roundStart ?? 1;
    const rEnd = opts.roundEnd ?? 1;

    // KORREKTUR: Reihenfolge der Argumente prüfen (muss zur Definition von getCap passen)
    // Wenn getCap so definiert ist: (p, tip, start, end, factor, isStart, n)
    const startCap = getCap(path[0], startTip, startExt.leftIdx, startExt.rightIdx, rStart, true, n);
    const endCap = getCap(path[path.length-1], endTip, lastIdx.rightIdx, lastIdx.leftIdx, rEnd, false, n);

    return [...rightSide, ...endCap, ...leftSide.reverse(), ...startCap];
}

export function drawStyledLine(path: Point[], ts: number[], opts: any, tipCacheRef: any): Point[][] {
    // Falls Solid ausgewählt ist: Ein Array mit einem Polygon zurückgeben
    if (!opts.lineStyle || opts.lineStyle.type === 'solid') {
        const poly = computeLinePolygon(path, ts, opts, tipCacheRef);
        return poly.length > 0 ? [poly] : [];
    }

    // Für gestrichelte/gepunktete Linien: Ein Array mit mehreren Polygonen
    const dashSegments = getDashSegments(path, ts, opts.lineStyle);
    return dashSegments.map(segment => {
        const segmentOpts = { ...opts, roundStart: segment.roundStart, roundEnd: segment.roundEnd };
        return computeLinePolygon(segment.path, segment.ts, segmentOpts, tipCacheRef);
    });
}






/**
 * Clip a polygon exterior ring to a half-plane defined by lineStart → lineEnd.
 * Keeps points on the left side (positive = true) or right side (positive = false).
 */
function clipPolygonToHalfPlane(
    polygon: Point[],
    lineStart: Point,
    lineEnd: Point,
    positive: boolean
): Point[] {
    const [x1, y1] = lineStart;
    const [x2, y2] = lineEnd;
    const a = y2 - y1, b = x1 - x2;
    const c = x2 * y1 - x1 * y2;
    const side = (p: Point) => a * p[0] + b * p[1] + c;

    const output: Point[] = [];
    for (let i = 0; i < polygon.length; i++) {
        const curr = polygon[i];
        const next = polygon[(i + 1) % polygon.length];
        const sc = side(curr);
        const sn = side(next);
        const currIn = positive ? sc >= 0 : sc <= 0;
        const nextIn = positive ? sn >= 0 : sn <= 0;
        if (currIn) output.push(curr);
        if (currIn !== nextIn) {
            const t = Math.abs(sc) / (Math.abs(sc) + Math.abs(sn));
            output.push([
                curr[0] + t * (next[0] - curr[0]),
                curr[1] + t * (next[1] - curr[1]),
            ]);
        }
    }
    return output;
}

/**
 * Split a ShapeRings into two parts along a cutting line.
 * Returns [part1Rings, part2Rings] or null if line doesn't cross the shape.
 */
export function splitShapeByLine(
    rings: ShapeRings,
    lineStart: Point,
    lineEnd: Point
): [ShapeRings, ShapeRings] | null {
    const exterior = rings[0]?.exterior;
    if (!exterior || exterior.length < 3) return null;

    const part1Ext = clipPolygonToHalfPlane(exterior, lineStart, lineEnd, true);
    const part2Ext = clipPolygonToHalfPlane(exterior, lineStart, lineEnd, false);

    if (part1Ext.length < 3 || part2Ext.length < 3) return null;

    // Distribute holes by centroid side
    const [x1, y1] = lineStart;
    const [x2, y2] = lineEnd;
    const a = y2 - y1, b = x1 - x2, c_val = x2 * y1 - x1 * y2;
    const sideOfPt = (p: Point) => a * p[0] + b * p[1] + c_val;

    const holes1: Point[][] = [];
    const holes2: Point[][] = [];
    for (const hole of (rings[0]?.holes ?? [])) {
        if (hole.length === 0) continue;
        const s = sideOfPt(hole[0]);
        (s >= 0 ? holes1 : holes2).push(hole);
    }

    const rings1: ShapeRings = [{ exterior: part1Ext, holes: holes1 }];
    const rings2: ShapeRings = [{ exterior: part2Ext, holes: holes2 }];

    // Additional polygon parts go to the larger-side part
    for (let i = 1; i < rings.length; i++) {
        const s = sideOfPt(rings[i].exterior[0] ?? [0, 0]);
        (s >= 0 ? rings1 : rings2).push(rings[i]);
    }

    return [rings1, rings2];
}

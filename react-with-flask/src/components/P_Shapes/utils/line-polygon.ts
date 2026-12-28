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
    // Y scale relative to X (100 = same as width), not absolute, so changing width keeps the tip's proportions.
    penScaleYPercent: number;
    tipShape: 'circle' | 'square' | 'star' | 'custom';
    // Renamed from tipRotation ("rotation" is reserved for whole-shape transforms); see normalizeLinePenOptions.
    tipAngle: number;
    pressureDynamics: number;
    // Divides the measured speed before the speed->width curve: <1 reads as faster, >1 as slower.
    // Default 1 is the unscaled calibration.
    referenceSpeed: number;
    taperStart: number;
    taperEnd: number;
    // Shape half of `simplifyStrokeForFidelity`: a point survives if the direction change across it
    // exceeds this many degrees (the width half has its own fixed tolerance). Lower keeps more points.
    shapeAngleToleranceDeg: number;
    tipShapePoints?: Point[];   
    tipShapeLabel?: string;     
    
    // Neue Linienstil-Optionen
    lineStyle: LineStyleOptions;

    // Live jitter filter: EMA time constant tau in ms, `filtered += (raw - filtered) * (1 - exp(-dt/tau))`.
    // Time-based so smoothing is independent of sample density. 0 disables it. Separate from the
    // post-process smooth pass below, which still runs for larger kinks.
    jitterFilterMs: number;

    // Post-processing always runs; `smoothBufferDistance: 0` gives raw geometry (see the Pencil preset).
    smoothSimplifyTolerance: number;
    smoothBufferDistance: number;
};

export const DEFAULT_PEN_OPTIONS: LinePenOptions = {
    penScaleX: 100,
    penScaleYPercent: 100,
    tipShape: 'circle',
    tipAngle: 0,
    pressureDynamics: 0.5,
    referenceSpeed: 1,
    taperStart: 0.5,
    taperEnd: 0.5,
    // 0 = off: reduceCollinearPoints and the backend smooth_geom/open_geom both skip the simplify
    // step entirely at 0. (Outline's own Simplify is `smoothSimplifyTolerance`, in %.)
    shapeAngleToleranceDeg: 0,
    jitterFilterMs: 30,
    smoothSimplifyTolerance: 0,
    smoothBufferDistance: 10,
    lineStyle: {
        type: 'solid',
        totalPatternLength: 200,
        customElements: [{ length: 100, round_start: 0, round_end: 0, space_after: 50 }]
    },
};

/** Reads persisted `lineParams` back as `LinePenOptions`, accepting the legacy `tipRotation` key.
 *  Apply wherever a stored record is read back (currently ShapePropsPanel.tsx's line-shape reload). */
export function normalizeLinePenOptions(raw: Record<string, unknown>): LinePenOptions {
    const legacy = raw as { tipRotation?: number };
    return {
        ...DEFAULT_PEN_OPTIONS,
        ...raw,
        tipAngle: (raw.tipAngle as number | undefined) ?? legacy.tipRotation ?? DEFAULT_PEN_OPTIONS.tipAngle,
    } as LinePenOptions;
}

/** Live low-pass filter state shared by Brush, Outline and Vector Path. Each tool reads its own
 *  store slot (`linePenOptions`/`outlineLinePenOptions`/`vectorPathLinePenOptions`); only the mechanism is shared. */
export interface JitterFilterState {
    filteredPt: Point | null;
    lastFilterTime: number;
}

export function applyJitterFilter(rawPt: Point, state: JitterFilterState, jitterFilterMs: number): Point {
    if (jitterFilterMs <= 0 || !state.filteredPt) {
        state.filteredPt = rawPt;
        state.lastFilterTime = Date.now();
        return rawPt;
    }
    const now = Date.now();
    const dt = Math.max(now - state.lastFilterTime, 1);
    const alpha = 1 - Math.exp(-dt / jitterFilterMs);
    state.filteredPt = [
        state.filteredPt[0] + (rawPt[0] - state.filteredPt[0]) * alpha,
        state.filteredPt[1] + (rawPt[1] - state.filteredPt[1]) * alpha,
    ];
    state.lastFilterTime = now;
    return state.filteredPt;
}

/** The jitter filter lags the cursor, so a stroke ends short of the release point. Mutates `points`
 *  in place, appending the raw end only when it is meaningfully far from the last point. */
const JITTER_ENDPOINT_SNAP_MIN_DIST = 1e-3;
export function snapJitteredEndpoint(points: Point[], rawEnd: Point): void {
    if (points.length === 0) { points.push(rawEnd); return; }
    const last = points[points.length - 1];
    const dist = Math.hypot(rawEnd[0] - last[0], rawEnd[1] - last[1]);
    if (dist > JITTER_ENDPOINT_SNAP_MIN_DIST) points.push(rawEnd);
}

/** Vector Path's "Simplify": angle-collinearity reducer with no width data (unlike
 *  `simplifyStrokeForFidelity`). A point survives if removing it bends the line by more than
 *  `angleToleranceDeg`; endpoints are kept. Safe on open paths, unlike the backend `smooth_geom`
 *  closing pipeline, which assumes a closed ring. */
export function reduceCollinearPoints(points: Point[], angleToleranceDeg: number): Point[] {
    if (angleToleranceDeg <= 0 || points.length < 3) return points;
    const result: Point[] = [points[0]];
    for (let i = 1; i < points.length - 1; i++) {
        const prev = result[result.length - 1];
        const cur = points[i];
        const next = points[i + 1];
        const a1 = Math.atan2(cur[1] - prev[1], cur[0] - prev[0]);
        const a2 = Math.atan2(next[1] - cur[1], next[0] - cur[0]);
        let diff = Math.abs(a1 - a2) * 180 / Math.PI;
        if (diff > 180) diff = 360 - diff;
        if (diff > angleToleranceDeg) result.push(cur);
    }
    result.push(points[points.length - 1]);
    return result;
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


/** Convex hull (Andrew's monotone chain) as CCW INDICES into `points`. `getArc` walks hull order,
 *  not raw index order: for a star tip the raw walk passes through concave inner points and bites
 *  notches into curved strokes (a moving tip's envelope is its hull; only the stationary start/end
 *  caps keep concave detail). No-op for convex tips. */
function convexHullIndices(points: Point[]): number[] {
    const n = points.length;
    if (n < 3) return points.map((_, i) => i);
    const order = points.map((_, i) => i).sort((a, b) => points[a][0] - points[b][0] || points[a][1] - points[b][1]);
    const cross = (o: number, a: number, b: number) =>
        (points[a][0] - points[o][0]) * (points[b][1] - points[o][1]) - (points[a][1] - points[o][1]) * (points[b][0] - points[o][0]);
    const lower: number[] = [];
    for (const i of order) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], i) <= 0) lower.pop();
        lower.push(i);
    }
    const upper: number[] = [];
    for (let k = order.length - 1; k >= 0; k--) {
        const i = order[k];
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], i) <= 0) upper.pop();
        upper.push(i);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
}

export function getPreparedTip(opts: any, tipCacheRef: any): {
    tipPoints: Point[], lut: { leftIdx: number, rightIdx: number }[],
    hullOrder: number[], rawToHullPos: Map<number, number>,
} {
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

    const hullOrder = convexHullIndices(rawTip);
    const rawToHullPos = new Map(hullOrder.map((rawIdx, pos) => [rawIdx, pos]));

    // In den Ref-Cache schreiben
    tipCacheRef.current = { lastOpts: optsKey, prepared: { tipPoints: rawTip, lut, hullOrder, rawToHullPos } };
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

// Duplicate points (coalesced events, same-pixel clicks) give a zero-length segment, where
// atan2(0, 0) = 0 is a bogus "pointing right" angle. It corrupts the `lut` index walk and `lastIdx`,
// causing spiky geometry and missing round tips. Filter them before any angle math.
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

/** Turning angle at `b`, in degrees (0 = straight through, up to 180 = doubling back), from the
 *  triplet a->b->c. Always computed against the full pre-segmentation sequence. */
export function turningAngleDeg(a: Point, b: Point, c: Point): number {
    const v1x = b[0] - a[0], v1y = b[1] - a[1];
    const v2x = c[0] - b[0], v2y = c[1] - b[1];
    const len1 = Math.hypot(v1x, v1y), len2 = Math.hypot(v2x, v2y);
    if (len1 === 0 || len2 === 0) return 0;
    const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (len1 * len2)));
    return Math.acos(cos) * 180 / Math.PI;
}

/** Splits a point sequence where the RUNNING SUM of turning angles since the last split exceeds
 *  `thresholdDeg` (cumulative, so spirals and corners smeared over several vertices still split).
 *  Used to segment the brush's morph-filter smoothing so sharp corners aren't smoothed across.
 *  The split vertex is shared by both neighbours so the segments meet with no gap when unioned.
 *  Returns inclusive [start, end] index pairs; a run under 2 points merges into the previous one. */
export function splitPathByAngle(pts: Point[], thresholdDeg: number): [number, number][] {
    if (pts.length < 3) return [[0, pts.length - 1]];
    const segments: [number, number][] = [];
    let segStart = 0;
    let cumulativeAngle = 0;
    for (let i = 1; i < pts.length - 1; i++) {
        cumulativeAngle += turningAngleDeg(pts[i - 1], pts[i], pts[i + 1]);
        if (cumulativeAngle > thresholdDeg) {
            segments.push([segStart, i]);
            segStart = i;
            cumulativeAngle = 0;
        }
    }
    segments.push([segStart, pts.length - 1]);
    const merged: [number, number][] = [];
    for (const seg of segments) {
        if (seg[1] - seg[0] + 1 < 2 && merged.length > 0) {
            merged[merged.length - 1][1] = seg[1];
        } else {
            merged.push(seg);
        }
    }
    return merged;
}

/** Speed-driven width curve plus start/end taper. Compute it once against the full raw stream,
 *  before simplification (see `simplifyStrokeForFidelity`), and pass it to `computeLinePolygon`
 *  via `opts.__precomputedFinalScales`. */
export function computeFinalScales(path: Point[], ts: number[], opts: any): number[] {
    const dynamics = opts.pressureDynamics ?? 0.5;
    const WIDTH_SMOOTHING_TAU_MS = 60;

    let runningScale = 1.0;
    const rawScales = path.map((_, i) => {
        if (i === 0) return 1.0;
        const dist = Math.hypot(path[i][0] - path[i-1][0], path[i][1] - path[i-1][1]);
        const time = Math.max(ts[i] - ts[i-1], 5);
        const speed = (dist / time) / (opts.referenceSpeed || 1);
        const target = Math.max(0.3, Math.min(1.5, 1.2 - Math.pow(speed * 0.12, 0.8)));
        const alpha = 1 - Math.exp(-time / WIDTH_SMOOTHING_TAU_MS);
        runningScale = (target * alpha) + (runningScale * (1 - alpha));
        return runningScale;
    });

    // Taper is time-based (seconds, matching the UI unit), not a fraction of point count, which
    // would resize already-drawn segments during live preview.
    // - START is anchored to `ts[0]`, so it is stable live.
    // - END is anchored to the current last timestamp; a fixed small window only re-guesses the
    //   trailing tip during preview.
    const taperStartMs = Math.max(0, (opts.taperStart ?? 0.5) * 1000);
    const taperEndMs = Math.max(0, (opts.taperEnd ?? 0.5) * 1000);
    return rawScales.map((s, i) => {
        const elapsedFromStart = ts[i] - ts[0];
        const remainingToEnd = ts[path.length - 1] - ts[i];
        let taper = 1.0;
        // Combining the two independent mins also handles strokes shorter than both windows.
        if (taperStartMs > 0) taper = Math.min(taper, Math.min(1, elapsedFromStart / taperStartMs));
        if (taperEndMs > 0) taper = Math.min(taper, Math.min(1, remainingToEnd / taperEndMs));
        // Leave `taper` unclamped: a floor here makes a flat plateau at the stroke ends. The final
        // scale is floored below instead.
        const dynamicS = s * taper;
        // Floor the blend above zero: with pressureDynamics > ~1 it can go negative near the tip,
        // mirroring the tip through its center and pinching an "x" before the cap.
        return Math.max(0.05, 1.0 * (1 - dynamics) + dynamicS * dynamics);
    });
}

/** Reduces point count without losing width fidelity; keep/drop is decided independently for two reasons.
 *  1. Shape: angle-only collinearity; a point survives if removing it changes the geometry beyond `angleToleranceDeg`.
 *  2. Width: `computeFinalScales` runs first on the full raw stream (source of truth). A point not
 *     kept for shape is still kept if its true width deviates from a time-based interpolation of its
 *     surviving neighbours by more than `widthTolerance`. */
const FIDELITY_ANGLE_TOLERANCE_DEG = 2;
const FIDELITY_WIDTH_TOLERANCE = 0.05;
export function simplifyStrokeForFidelity(
    points: Point[], timestamps: number[], opts: any,
    angleToleranceDeg = FIDELITY_ANGLE_TOLERANCE_DEG, widthTolerance = FIDELITY_WIDTH_TOLERANCE,
): { points: Point[]; timestamps: number[]; finalScales: number[] } {
    const fullScales = computeFinalScales(points, timestamps, opts);
    if (points.length < 3) return { points, timestamps, finalScales: fullScales };

    // Pass 1: shape. Track original indices so pass 2 can look up widths in `fullScales`.
    const entries = points.map((p, i) => ({ i, p }));
    let k = 1;
    while (k < entries.length - 1) {
        const a = entries[k - 1].p, b = entries[k].p, c = entries[k + 1].p;
        const d1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const d2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
        if (d1 === 0 || d2 === 0) { entries.splice(k, 1); if (k > 1) k--; continue; }
        const angle1 = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const angle2 = Math.atan2(c[1] - b[1], c[0] - b[0]);
        let angleDiffDeg = Math.abs(angle1 - angle2) * 180 / Math.PI;
        if (angleDiffDeg > 180) angleDiffDeg = 360 - angleDiffDeg;
        if (angleDiffDeg <= angleToleranceDeg) {
            entries.splice(k, 1);
            if (k > 1) k--;
        } else {
            k++;
        }
    }

    // Pass 2: width. Re-admit raw points inside each gap that deviate from the endpoint blend.
    const keptIndices = new Set(entries.map(e => e.i));
    for (let e = 0; e < entries.length - 1; e++) {
        const aIdx = entries[e].i, bIdx = entries[e + 1].i;
        if (bIdx - aIdx < 2) continue; // nothing in between
        const tA = timestamps[aIdx], tB = timestamps[bIdx];
        const wA = fullScales[aIdx], wB = fullScales[bIdx];
        const span = Math.max(tB - tA, 1e-6);
        for (let orig = aIdx + 1; orig < bIdx; orig++) {
            const frac = (timestamps[orig] - tA) / span;
            const expected = wA + (wB - wA) * frac;
            if (Math.abs(fullScales[orig] - expected) > widthTolerance) keptIndices.add(orig);
        }
    }

    const sorted = [...keptIndices].sort((x, y) => x - y);
    return {
        points: sorted.map(idx => points[idx]),
        timestamps: sorted.map(idx => timestamps[idx]),
        finalScales: sorted.map(idx => fullScales[idx]),
    };
}

/** Walks tip index `start` to `end`. With `hull`, steps through hull positions (mid-stroke join
 *  arcs); omitted for caps, which keep the tip's concave detail. */
const getArc = (center: Point, tip: Point[], start: number, end: number, cw: boolean, n: number, hull?: { order: number[]; rawToPos: Map<number, number> }): Point[] => {
    const seg: Point[] = [];
    if (hull) {
        const m = hull.order.length;
        let curr = hull.rawToPos.get(start) ?? 0;
        const endPos = hull.rawToPos.get(end) ?? 0;
        let count = 0;
        while (curr !== endPos && count < m) {
            seg.push([center[0] + tip[hull.order[curr]][0], center[1] + tip[hull.order[curr]][1]] as Point);
            curr = cw ? (curr + 1) % m : (curr - 1 + m) % m;
            count++;
        }
        seg.push([center[0] + tip[end][0], center[1] + tip[end][1]] as Point);
        return seg;
    }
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
    // Strip duplicate points before any angle math (see dedupePath).
    ({ path, ts } = dedupePath(path, ts));
    if (path.length === 0) return [];
    if (path.length === 1) {
        // Zero-movement press: stamp the full tip silhouette (no sweep direction exists).
        const { tipPoints } = getPreparedTip(opts, tipCacheRef);
        return tipPoints.map(([tx, ty]) => [path[0][0] + tx, path[0][1] + ty] as Point);
    }

    const { tipPoints: baseTip, lut, hullOrder, rawToHullPos } = getPreparedTip(opts, tipCacheRef);
    const n = baseTip.length;
    const hull = { order: hullOrder, rawToPos: rawToHullPos };

    // Prefer the curve precomputed on the full raw stream (`opts.__precomputedFinalScales`); a
    // thinned `path` can't recompute it accurately. Live preview and dashed segments compute fresh.
    const finalScales: number[] = Array.isArray(opts.__precomputedFinalScales) && opts.__precomputedFinalScales.length === path.length
        ? opts.__precomputedFinalScales
        : computeFinalScales(path, ts, opts);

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
            // Hull-order walk: the swept envelope must not step through concave tip points.
            rightSide.push(...getArc(pA, tipA, lastIdx.rightIdx, curIdx.rightIdx, true, n, hull));
            leftSide.push(...getArc(pA, tipA, lastIdx.leftIdx, curIdx.leftIdx, false, n, hull));
        }

        rightSide.push([pB[0] + tipB[curIdx.rightIdx][0], pB[1] + tipB[curIdx.rightIdx][1]]);
        leftSide.push([pB[0] + tipB[curIdx.leftIdx][0], pB[1] + tipB[curIdx.leftIdx][1]]);
        lastIdx = curIdx;
    }

    // --- Caps ---
    const startTip = getTransformedTip(path[0], finalScales[0]);
    const endTip = getTransformedTip(path[path.length-1], finalScales[path.length-1]);
    // Must use the same path[0]->path[1] direction as rightSide[0]/leftSide[0], else the cap and
    // side edges disagree on tip indices and leave a seam gap.
    const startAngle = Math.atan2(path[1][1]-path[0][1], path[1][0]-path[0][0]);
    const startExt = lut[(Math.round(startAngle * 180 / Math.PI) + 360) % 360];

    // Solid strokes never set roundStart/roundEnd (only dash segments do); default to round (1) so
    // the tip shape shows.
    const rStart = opts.roundStart ?? 1;
    const rEnd = opts.roundEnd ?? 1;

    // `endCap` uses `lastIdx`, the index the final loop iteration placed the side points with
    // (same flush-seam reason as `startExt`).
    const startCap = getCap(path[0], startTip, startExt.leftIdx, startExt.rightIdx, rStart, n);
    const endCap = getCap(path[path.length-1], endTip, lastIdx.rightIdx, lastIdx.leftIdx, rEnd, n);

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

/** Point equality within float noise; detects a line-shape that is a closed ring drawn as an open path. */
const POINT_EQ_TOLERANCE = 1e-9;
export function pointsEqual(a: Point, b: Point): boolean {
    return Math.abs(a[0] - b[0]) < POINT_EQ_TOLERANCE && Math.abs(a[1] - b[1]) < POINT_EQ_TOLERANCE;
}

function nearestPointOnSegment(p: Point, a: Point, b: Point): { point: Point; dist: number } {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq : 0;
    t = Math.max(0, Math.min(1, t));
    const point: Point = [a[0] + t * dx, a[1] + t * dy];
    return { point, dist: Math.hypot(p[0] - point[0], p[1] - point[1]) };
}

/** Chebyshev distance (a square's "radius") from `p` to the segment a-b: the distance function is convex along the
 *  segment, so a ternary search finds its minimum. */
function chebyshevDistanceToSegment(p: Point, a: Point, b: Point): number {
    const at = (t: number) => Math.max(Math.abs(a[0] + t * (b[0] - a[0]) - p[0]), Math.abs(a[1] + t * (b[1] - a[1]) - p[1]));
    let lo = 0, hi = 1;
    for (let i = 0; i < 28; i++) {
        const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
        if (at(m1) < at(m2)) hi = m2; else lo = m1;
    }
    return at((lo + hi) / 2);
}

/** Nearest edge (`pts[i]` to `pts[i+1]`) to `point` within `tolerance`, for the Eraser's `edges`
 *  mode. Returns its segment index, or `null`. With `square` the distance is measured as a square's half-size
 *  (an edge is hit when it enters the axis-aligned square around `point`). */
export function findNearestEdge(pts: Point[], point: Point, tolerance: number, square = false): { segIdx: number; dist: number } | null {
    let best: { segIdx: number; dist: number } | null = null;
    for (let i = 0; i < pts.length - 1; i++) {
        const dist = square ? chebyshevDistanceToSegment(point, pts[i], pts[i + 1]) : nearestPointOnSegment(point, pts[i], pts[i + 1]).dist;
        if (dist <= tolerance && (!best || dist < best.dist)) best = { segIdx: i, dist };
    }
    return best;
}

/** Removes edge `segIdx` from a line (used by the Eraser's `edges` mode and `usePerformLineSplit.ts`).
 *  - A closed loop (`pts[0] === pts[last]`) opens into ONE piece starting after the removed edge.
 *  - An open path splits into TWO pieces.
 *  Pieces under 2 points are the caller's job to drop. */
export function removeEdgeFromLine(pts: Point[], segIdx: number): Point[][] {
    const n = pts.length;
    const closed = n >= 2 && pointsEqual(pts[0], pts[n - 1]);
    if (closed) {
        // pts[n-1] === pts[0] is the duplicated seam point, so resume from pts[1].
        return [[...pts.slice(segIdx + 1), ...pts.slice(1, segIdx + 1)]];
    }
    return [pts.slice(0, segIdx + 1), pts.slice(segIdx + 1)];
}

/** Segment-segment intersection point plus `t` along a->b, or null if out of bounds or
 *  parallel/collinear (no clean crossing, matching the backend's `_open_ring`). */
function segmentIntersection(a: Point, b: Point, c: Point, d: Point): { point: Point; t: number } | null {
    const r0x = b[0] - a[0], r0y = b[1] - a[1];
    const r1x = d[0] - c[0], r1y = d[1] - c[1];
    const denom = r0x * r1y - r0y * r1x;
    if (Math.abs(denom) < 1e-12) return null; // parallel/collinear
    const t = ((c[0] - a[0]) * r1y - (c[1] - a[1]) * r1x) / denom;
    const u = ((c[0] - a[0]) * r0y - (c[1] - a[1]) * r0x) / denom;
    const EPS = 1e-9;
    if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return null;
    const tc = Math.max(0, Math.min(1, t));
    return { point: [a[0] + tc * r0x, a[1] + tc * r0y], t: tc };
}

/** Breaks line `targetPts` at every crossing with `cutPts`, returning N+1 pieces (the original
 *  when there are none). Client-side, no Shapely round-trip; closed polygons use `usePerformPathSplit.ts`. */
export function splitLineAtCrossings(targetPts: Point[], cutPts: Point[]): Point[][] {
    if (targetPts.length < 2 || cutPts.length < 2) return [targetPts];

    type Crossing = { segIdx: number; t: number; point: Point };
    const crossings: Crossing[] = [];
    for (let i = 0; i < targetPts.length - 1; i++) {
        const a = targetPts[i], b = targetPts[i + 1];
        for (let j = 0; j < cutPts.length - 1; j++) {
            const hit = segmentIntersection(a, b, cutPts[j], cutPts[j + 1]);
            if (hit) crossings.push({ segIdx: i, t: hit.t, point: hit.point });
        }
    }
    if (crossings.length === 0) return [targetPts];

    // Dedupe crossings landing on (almost) the same segment position -- a multi-segment cutting
    // path can graze the same spot on the target more than once.
    crossings.sort((x, y) => x.segIdx - y.segIdx || x.t - y.t);
    const deduped: Crossing[] = [];
    for (const c of crossings) {
        const prev = deduped[deduped.length - 1];
        if (prev && prev.segIdx === c.segIdx && Math.abs(prev.t - c.t) < 1e-6) continue;
        deduped.push(c);
    }

    const pieces: Point[][] = [];
    let current: Point[] = [targetPts[0]];
    let ci = 0;
    for (let i = 0; i < targetPts.length - 1; i++) {
        const segCrossings: Crossing[] = [];
        while (ci < deduped.length && deduped[ci].segIdx === i) segCrossings.push(deduped[ci++]);
        for (const cr of segCrossings) {
            current.push(cr.point);
            pieces.push(current);
            current = [cr.point];
        }
        current.push(targetPts[i + 1]);
    }
    pieces.push(current);
    return pieces;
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

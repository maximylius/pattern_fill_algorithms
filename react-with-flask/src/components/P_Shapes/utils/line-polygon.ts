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
    // Recalibrates what counts as "fast" for the speed-driven pressure dynamics above, so someone
    // who naturally draws slowly/carefully can still get the full dynamic width range at THEIR
    // own comfortable pace, rather than needing to draw fast to ever reach the thin end of it (or
    // conversely, someone who draws fast everywhere can raise it so their normal pace reads as
    // "medium" instead of always maxed-out thin). Divides the raw measured speed before it feeds
    // the existing speed->width curve: lower than 1 makes a given real speed read as FASTER
    // (more dynamic effect at a slower actual pace); higher than 1 makes it read as slower.
    // Default 1 reproduces the exact original, unscaled calibration.
    referenceSpeed: number;
    taperStart: number;
    taperEnd: number;
    // The SHAPE half of `simplifyStrokeForFidelity`'s point-count reduction (line-polygon.ts) --
    // a captured point survives if the direction change across it exceeds this many degrees (the
    // WIDTH half is a separate, unrelated check on its own fixed tolerance, unaffected by this).
    // Lower = keeps more points = truer to the raw captured curve but less reduction; higher =
    // more aggressive simplification, more likely to visibly flatten a genuine curve into facets.
    // Exposed as a real slider specifically to let curve smoothness be tuned/debugged directly.
    shapeAngleToleranceDeg: number;
    tipShapePoints?: Point[];   
    tipShapeLabel?: string;     
    
    // Neue Linienstil-Optionen
    lineStyle: LineStyleOptions;

    // Live jitter filter (time-based low-pass, applied to raw mouse samples AS they're captured,
    // not a post-process) -- the time constant tau in ms of an exponential moving average:
    // `filtered += (raw - filtered) * (1 - exp(-dt/tau))`. Time-based rather than a fixed
    // per-sample blend ratio so the filter's effective smoothing strength stays consistent
    // regardless of how densely points get sampled (a fast/laggy stretch and a slow/dense one get
    // the same PHYSICAL smoothing, not one dominated by however many raw samples happened to land
    // there). 0 disables filtering entirely (raw points used as-is). Separate from the
    // post-processing smooth/simplify pass below -- this runs live during the stroke and only
    // reduces positional noise; the closing/simplify round-trip still runs afterward for larger
    // real kinks/self-crossings a jitter filter alone wouldn't resolve.
    jitterFilterMs: number;

    // Post-processing -- ROADMAP: "every shape shall be smooth" -- always runs now, no opt-out
    // toggle (removed `smoothOnCreate`). `smoothBufferDistance: 0` is the equivalent of the old
    // "off" state for anyone who genuinely wants raw, unsmoothed geometry (see the Pencil preset).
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
    // ROADMAP ("decrease default simplify to 1°..." then "make default simplify 0 instead"):
    // final value is 0 (off) -- this is Vector Path's own "Simplify" default directly
    // (degree-based); Outline's own "Simplify" is the differently-unitted
    // `smoothSimplifyTolerance` (%) below, set to match. Both `reduceCollinearPoints`
    // (utils/line-polygon.ts, Vector Path) and the backend's `smooth_geom`/`open_geom`
    // (api/py_patterns/geom_helpers/smooth.py) already no-op the simplify step entirely at 0 --
    // verified, not just assumed -- so 0 genuinely means "skip the work", not "simplify with a
    // tiny tolerance".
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

/** ROADMAP ("the draw outline tool and vector path tool shall also inherit the applicable config
 *  options from the brush tool... like jitter filter"): shared live low-pass filter state/logic,
 *  extracted verbatim out of `useLineBrushDrawing.ts`'s own inline `handleMouseMove` so Outline's
 *  freehand drag and Vector Path's draw-drag variant can apply the EXACT SAME smoothing (reading
 *  the same shared `linePenOptions.jitterFilterMs` Brush's own config menu already writes to,
 *  literally the "inherit ... config" the ask asked for, not a parallel/duplicated setting). */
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

/** BUG FIX ("the jitter filter automatically removes the last x seconds from that line"): the
 *  filter above lags behind the true cursor position BY DESIGN (that's what smoothing means) --
 *  without this, releasing the mouse mid-motion ends the stroke short of where the cursor actually
 *  stopped, reading as the tail of the line getting silently cut off. `useLineBrushDrawing.ts` was
 *  already snapping to the true (unfiltered) release position as the final point; Outline/Vector
 *  Path's own drag capture (`useOutlineVectorPathDrawing.ts`) inherited the jitter filter itself
 *  but NOT this endpoint fix when it was first wired in -- extracted here so both call sites share
 *  the identical fix instead of drifting. Mutates `points` in place (matches the two call sites'
 *  own array-mutation convention) only when the raw release point is meaningfully far from the
 *  last (filtered) point already pushed.
 */
const JITTER_ENDPOINT_SNAP_MIN_DIST = 1e-3;
export function snapJitteredEndpoint(points: Point[], rawEnd: Point): void {
    if (points.length === 0) { points.push(rawEnd); return; }
    const last = points[points.length - 1];
    const dist = Math.hypot(rawEnd[0] - last[0], rawEnd[1] - last[1]);
    if (dist > JITTER_ENDPOINT_SNAP_MIN_DIST) points.push(rawEnd);
}

/** ROADMAP (same item as `applyJitterFilter` above) -- Vector Path's own "Simplify": a plain,
 *  width-fidelity-free angle-collinearity point reducer (unlike Brush's `simplifyStrokeForFidelity`
 *  below, which is tightly coupled to preserving pressure/taper width data that a thin, non-tapered
 *  Vector/Outline line has none of -- reusing that function here would need faking a whole
 *  finalScales curve for no real benefit). A captured point survives if removing it would bend the
 *  line by more than `angleToleranceDeg` at that point; the two endpoints are always kept. Safe to
 *  run on an OPEN path (unlike the backend `smooth_geom` morphological-closing pipeline Outline's
 *  own "Simplify"+"Morph Filter" use below, which assumes/produces a closed ring) -- this is why
 *  Vector Path gets this lighter, path-preserving reducer instead of the backend pipeline Outline
 *  uses, per the explicit "outline draw should get the morph filter" scoping (Vector Path doesn't). */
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


/** Convex hull of a small 2D point set (Andrew's monotone chain), returned as INDICES into
 *  `points`, in CCW rotational order. BUG FIX ("star tip produces indents mimicking the shape
 *  instead of a smooth swept outline, worst noticeably during curves"): a support-mapping search
 *  (max/min dot product against a direction, as `getPreparedTip`'s own `lut` already does below)
 *  only ever returns points ON this hull -- a star tip's concave inner points can never win that
 *  search at any direction -- but `getArc`'s WALK between two consecutive winning indices used to
 *  step through the tip's raw point array in index order, which for a star interleaves each pair
 *  of outer spike tips with exactly one concave inner point sitting physically between them. That
 *  meant every time a curve's direction change was enough to hand the "contact point" from one
 *  spike to the next, the join arc walked straight through the concave dip on the way there,
 *  biting a visible notch into what should be a smooth swept outline (a perfect circular stroke
 *  drawn with a star tip should sweep out a perfect circular RING, exactly like a round tip would
 *  -- a moving tip's envelope is its convex hull in the direction of travel, full stop; the
 *  concave detail only belongs on a single stationary stamp, i.e. the start/end caps, which don't
 *  go through this hull-order walk). For an already-convex tip (circle, square) the hull IS every
 *  point, in the same order, so this is a no-op there. */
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

/** Turning angle at `b`, in degrees (0 = straight through, up to 180 = doubling back), from the
 *  triplet a->b->c. Used by `splitPathByAngle` below -- always computed against the FULL,
 *  pre-segmentation point sequence, never re-derived inside an already-cut segment. */
export function turningAngleDeg(a: Point, b: Point, c: Point): number {
    const v1x = b[0] - a[0], v1y = b[1] - a[1];
    const v2x = c[0] - b[0], v2y = c[1] - b[1];
    const len1 = Math.hypot(v1x, v1y), len2 = Math.hypot(v2x, v2y);
    if (len1 === 0 || len2 === 0) return 0;
    const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (len1 * len2)));
    return Math.acos(cos) * 180 / Math.PI;
}

/** Splits a point sequence into segments wherever the path's own turning angle at a vertex
 *  exceeds `thresholdDeg` -- used to segment the brush's morphological-filter smoothing step
 *  (see useLineBrushDrawing.ts's finishDrawing) so a genuinely sharp corner the user drew becomes
 *  a hard segment boundary (never smoothed across by the filter's buffer) while noise/wobble
 *  WITHIN an otherwise-straight run still gets cleaned up. The split vertex is SHARED by both
 *  neighboring segments (the last point of one, the first point of the next) rather than
 *  excluded from either -- each segment still needs a well-formed line through its own points,
 *  and sharing the corner is what lets the two independently-filtered segments meet exactly at
 *  that point with no gap once unioned back together server-side. Returns inclusive [start, end]
 *  index pairs covering the whole array; a run shorter than 2 points gets absorbed into the
 *  previous segment rather than emitted as its own degenerate sliver.
 *  BUG FIX ("not the difference between adjacent vertices, the CUMULATIVE turn across all of a
 *  segment's own lines" -- a spiral has no sharp single-vertex turn anywhere, ~29deg/vertex at
 *  most, yet two of its loops pass close together in space): splits once the RUNNING SUM of every
 *  vertex's own turning angle since the last split exceeds `thresholdDeg`, not once any single
 *  vertex's own turn does. This also incidentally fixes an earlier, narrower bug ("too few
 *  segments" for a hand-drawn sharp corner that point-simplification had spread across 2-3
 *  surviving points, each individually under threshold) for free -- summing consecutive small
 *  turns naturally recovers the true total rotation across a smeared corner without needing a
 *  separate look-ahead/look-behind window. */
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

/** The speed-driven width curve (`computeLinePolygon`'s own "1. Vorberechnung"/"2. Tapering"
 *  steps, extracted verbatim so it can be computed ONCE against the FULL raw point stream before
 *  any position simplification runs -- see `simplifyStrokeForFidelity`'s own doc comment for why
 *  that ordering matters). Pass the result back into `computeLinePolygon` via
 *  `opts.__precomputedFinalScales` to skip recomputing it there. */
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

    // BUG FIX ("taper reaches into the middle of the stroke, not just the ends" / "parts drawn
    // seconds ago keep changing width"): taper used to be a FRACTION of the stroke's own POINT
    // COUNT (`taperStart * (path.length-1)`), matching neither its own UI label (`unit="s"` in
    // ShapeToolbar.tsx -- always said "seconds", never actually meant it) nor a stable notion of
    // "the start/end of the stroke": with the 0.5/0.5 defaults, each fade window ate up to HALF
    // the entire stroke, so there was rarely any full-width plateau left in the middle at all, and
    // during live preview `path.length` itself kept growing, retroactively re-sizing both windows
    // and re-thinning/un-thinning already-drawn segments (see the two BUG FIX notes this replaces).
    // Now genuinely time-based, in real seconds, matching the label that was already there:
    // - START taper is anchored to `ts[0]` (a fixed reference the instant drawing began) -- its
    //   window size never depends on the stroke's eventual total length, so it's fully STABLE to
    //   compute live, no skip-during-preview flag needed at all for this side.
    // - END taper is anchored to `ts[path.length-1]` (the CURRENT last timestamp) -- unavoidably a
    //   moving target during live preview, since the true end isn't known until the mouse
    //   releases, but the window is now a small FIXED absolute duration (e.g. 0.5s) rather than a
    //   fraction of the whole stroke -- so showing it live only ever "guesses and corrects" a
    //   small trailing window near the current tip (a reasonable, expected live preview of "what
    //   this would look like if you stopped right now"), never a growing fraction of the entire
    //   drawn history the way the old fraction-based version did.
    const taperStartMs = Math.max(0, (opts.taperStart ?? 0.5) * 1000);
    const taperEndMs = Math.max(0, (opts.taperEnd ?? 0.5) * 1000);
    return rawScales.map((s, i) => {
        const elapsedFromStart = ts[i] - ts[0];
        const remainingToEnd = ts[path.length - 1] - ts[i];
        let taper = 1.0;
        // A stroke shorter than the sum of both windows never reaches a full-width plateau at all
        // -- each fade is still measured from its own fixed end (start/end), so combining the two
        // independent mins naturally bounds taper correctly without needing the total duration
        // explicitly: a point near the start of a SHORT stroke is also close to the end, so the
        // end-window's own check already pulls its taper down too.
        if (taperStartMs > 0) taper = Math.min(taper, Math.min(1, elapsedFromStart / taperStartMs));
        if (taperEndMs > 0) taper = Math.min(taper, Math.min(1, remainingToEnd / taperEndMs));
        // BUG FIX ("taper stays at the same minimum width for a while instead of naturally
        // narrowing all the way in"): `taper` itself used to be floored at 0.1 here, so for
        // roughly the first/last 10% of a fade window's duration -- where the raw taper value is
        // naturally between 0 and 0.1 -- it got clamped FLAT to 0.1 instead of continuing to
        // shrink, producing a visible plateau at that pinned minimum before the real narrowing
        // (mirrored at the end too). Using `taper` unclamped here lets it reach all the way to 0
        // at the true start/end, giving a smooth, continuous narrowing with no flat spot; the
        // "never truly vanish" concern that floor existed for is now handled once, properly, by
        // flooring the FINAL returned scale below (0.05) instead of the intermediate multiplier.
        const dynamicS = s * taper;
        // BUG FIX ("the stroke looks like ===x) at the end -- crosses/twists right at the tip"):
        // this blend was never clamped against going NEGATIVE. With `pressureDynamics` above
        // roughly 1, `1*(1-dynamics)` is already a sizeable negative number, and near the very tip
        // (where taper legitimately drives `dynamicS` down toward its floor) the `+ dynamicS *
        // dynamics` term isn't big enough to bring the sum back above zero. A NEGATIVE scale
        // multiplies the tip's own offset vectors by a negative number, mirroring it through the
        // center point -- the left/right edges swap sides exactly where the scale crosses zero,
        // which is visually a self-crossing pinch (an "x") right before the (now-mirrored) cap.
        // Floor it at a small positive value so the tip can shrink arbitrarily close to a point
        // but never flip through it.
        return Math.max(0.05, 1.0 * (1 - dynamics) + dynamicS * dynamics);
    });
}

/** Reduces a captured stroke's point count WITHOUT losing width fidelity, by deciding "keep or
 *  drop" independently for two entirely different reasons rather than coupling them into one
 *  speed-tolerance gate (the earlier approach here, which lost real dynamics information whenever
 *  removal happened to chain across several individually-small-enough speed steps, and coupled
 *  point-count reduction to width preservation in a way that made the two fight each other).
 *
 *  1. **Shape**: plain angle-only collinearity (no speed condition at all) -- a point survives if
 *     removing it would visibly change the LINE'S OWN geometry beyond `angleToleranceDeg`.
 *  2. **Width fidelity**: the speed/pressure/taper curve (`computeFinalScales`) is computed ONCE
 *     against the FULL, unthinned raw point stream FIRST -- this is the permanent source of
 *     truth, so simplifying positions afterward can never silently erase a real width event the
 *     way coupling removal to a live pairwise speed check used to. For every point NOT already
 *     kept for shape reasons, compare its true recorded width (from that full-resolution curve)
 *     to a straight TIME-based interpolation between its two surviving neighbors' widths -- if
 *     the gap exceeds `widthTolerance`, keep it anyway, purely to preserve that width detail.
 *
 *  This also answers "sudden vs. gradual" for free, with no separate rule needed: a genuinely
 *  sudden real speed change has NOTHING between the two raw samples that recorded it (nothing to
 *  even run the width check against), so it renders as the sharp step it actually was; a gradual
 *  change has real in-between samples whose widths deviate from a straight blend, so enough of
 *  them survive to render the ramp faithfully. */
const FIDELITY_ANGLE_TOLERANCE_DEG = 2;
const FIDELITY_WIDTH_TOLERANCE = 0.05;
export function simplifyStrokeForFidelity(
    points: Point[], timestamps: number[], opts: any,
    angleToleranceDeg = FIDELITY_ANGLE_TOLERANCE_DEG, widthTolerance = FIDELITY_WIDTH_TOLERANCE,
): { points: Point[]; timestamps: number[]; finalScales: number[] } {
    const fullScales = computeFinalScales(points, timestamps, opts);
    if (points.length < 3) return { points, timestamps, finalScales: fullScales };

    // --- Pass 1: shape (position-only, no speed condition) -- track ORIGINAL indices through the
    // removal so pass 2 can still look up each surviving point's true width from `fullScales`.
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

    // --- Pass 2: width fidelity -- for each gap between two surviving (shape-kept) points, check
    // every ORIGINAL raw point that fell inside it against a time-based straight-line blend of the
    // two endpoints' true widths; re-admit any that deviate too much.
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

/** Walks from tip index `start` to tip index `end`, pushing every point in between. `hull`, when
 *  given, makes the walk step through HULL POSITIONS instead of raw array indices (see
 *  `convexHullIndices`' own doc comment) -- used for the mid-stroke JOIN arcs (main loop below),
 *  where a swept tip's envelope should only ever trace its convex hull. Omitted for the start/end
 *  CAPS (`getCap`'s own callers pass no `hull`), which show the tip's true, single-stamp
 *  silhouette including any concave detail -- unaffected by this fix, exactly as before. */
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
    // See MIN_SEGMENT_DIST / dedupePath comment above -- strip zero/near-zero-length segments
    // (duplicate consecutive points from rapid mousemove/click events) before any angle math runs.
    ({ path, ts } = dedupePath(path, ts));
    if (path.length === 0) return [];
    if (path.length === 1) {
        // A mousedown+mouseup with no movement in between (draw-brush) used to just drop the
        // stroke entirely -- a leftover from when draw-brush needed to distinguish itself from a
        // plain "click" gesture. Click-brush is now its own separate tool mode, so that
        // distinction no longer needs draw-brush to silently no-op on a zero-movement press;
        // stamp the tip's own shape at that single point instead (no sweep direction exists for a
        // single point, so there's nothing to compute a hull-walked envelope over -- the tip's
        // full silhouette, concave detail included, is exactly right here, same as a start/end cap).
        const { tipPoints } = getPreparedTip(opts, tipCacheRef);
        return tipPoints.map(([tx, ty]) => [path[0][0] + tx, path[0][1] + ty] as Point);
    }

    const { tipPoints: baseTip, lut, hullOrder, rawToHullPos } = getPreparedTip(opts, tipCacheRef);
    const n = baseTip.length;
    const hull = { order: hullOrder, rawToPos: rawToHullPos };

    // The width/taper curve (speed dynamics + start/end fade) -- `computeFinalScales`'s own doc
    // comment. `simplifyStrokeForFidelity` (finishDrawing's caller) computes this ONCE against the
    // FULL raw point stream, before any position simplification, and threads it through here via
    // `opts.__precomputedFinalScales` so a since-thinned `path` never has to (and can't accurately)
    // recompute it from sparse survivors alone -- taper especially depends on the TRUE total point
    // count, which a reduced `path.length` no longer reflects. Falls back to computing it fresh
    // against whatever `path` was actually given (the live-preview call site, and the dashed-line
    // per-segment path, neither of which go through that pre-simplification step).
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
            // hull-order walk (see getArc/convexHullIndices docs) -- a swept tip's envelope
            // between two direction-change contact points must only trace the tip's convex hull,
            // never step through a concave point sitting between them in the raw point array.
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
    // Must use the SAME raw path[0]->path[1] direction rightSide[0]/leftSide[0] were placed with
    // (the main loop's own i=0 `curIdx`, computed from that identical single segment) -- anything
    // else (e.g. a smoothed/chord-based direction) would make the start cap's own left/right tip
    // indices disagree with the indices the adjacent side edges already used, opening a visible
    // seam gap right at the cap-to-side join instead of a flush connection. (A genuinely noisy
    // first/last segment is a real, separate concern -- see the raw-point jitter-filter discussion
    // in CHANGELOG/ROADMAP, which would smooth the INPUT once for every downstream consumer,
    // sides and caps alike, rather than patching the cap's direction alone here.)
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

    // BUG FIX: this used to pass an extra `true`/`false` argument that getCap's real 6-param
    // signature (p, tip, startIdx, endIdx, roundFactor, n) has no slot for -- it silently bound to
    // `n` (corrupting getArc's modulo index-walk and loop bound, since `n=true`/`false` coerces to
    // 1/0) while the REAL `n` argument after it was simply dropped (JS ignores extra args). That
    // degenerated every rounded cap's arc into a flat 2-point chord instead of walking around the
    // tip outline -- invisible when the required arc span was already tiny (dense, smooth
    // sampling), but a visibly flat/missing tip whenever the true start/end direction jump was
    // larger (sparse points from a fast or laggy draw). `endCap` keeps using `lastIdx` (the SAME
    // index the main loop's own final iteration placed rightSide/leftSide's last points with) for
    // the identical flush-seam reason `startExt` above must match rightSide[0]/leftSide[0].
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

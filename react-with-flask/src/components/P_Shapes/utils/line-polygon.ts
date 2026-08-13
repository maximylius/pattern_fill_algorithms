import type { Point, ShapeRings } from '../../../types';

type DashElement = {
    length: number;       // Anteil an der Gesamtlänge
    round_start: number;  // 0 bis 1
    round_end: number;    // 0 bis 1
    space_after: number;  // Lücke danach
};

export type LineStyleOptions = {
    type: 'solid' | 'dashed' | 'dashed-dotted' | 'custom';
    totalPatternLength: number; // Skalierungsfaktor für das gesamte Muster (z.B. 10.0)
    customElements: DashElement[];
};

export type LinePenOptions = {
    penScaleX: number;
    // Y scale relative to X (100 = same as width), NOT an absolute value — so changing the
    // width alone never silently changes the tip's proportions; only touching this does.
    penScaleYPercent: number;
    tipShape: 'circle' | 'square' | 'star' | 'custom';
    tipRotation: number;        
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
    tipRotation: 0,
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

/** Support function of rotated ellipse (a, b) at angle alpha in direction (dx, dy). */
function ellipseSupport(a: number, b: number, alpha: number, dx: number, dy: number): number {
    const cos = Math.cos(alpha), sin = Math.sin(alpha);
    const u = cos * dx + sin * dy;
    const v = -sin * dx + cos * dy;
    return Math.sqrt((a * u) ** 2 + (b * v) ** 2);
}

/**
 * Support function of a normalized polygon tip (pts centered, max-radius = 1)
 * rotated by alpha radians and scaled by `scale`, in direction (dx, dy).
 */
function polygonSupport(pts: Point[], alpha: number, scale: number, dx: number, dy: number): number {
    const cos = Math.cos(alpha), sin = Math.sin(alpha);
    let maxDot = 0;
    for (const [x, y] of pts) {
        // rotate point by alpha
        const rx = cos * x - sin * y;
        const ry = sin * x + cos * y;
        maxDot = Math.max(maxDot, rx * dx + ry * dy);
    }
    return maxDot * scale;
}

/** Arc points from angle a0 toward angle passThroughAngle on the way to a1, radius r, n interior points. */
function arcBetween(
    cx: number, cy: number, r: number,
    a0: number, a1: number, passThroughAngle: number,
    n: number
): Point[] {
    const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const s = norm(a0), e = norm(a1), m = norm(passThroughAngle);
    const ccwSpan = e >= s ? e - s : e + 2 * Math.PI - s;
    const mInCcw = m >= s ? m - s <= ccwSpan : m + 2 * Math.PI - s <= ccwSpan;
    const da = mInCcw ? ccwSpan : -(2 * Math.PI - ccwSpan);
    const pts: Point[] = [];
    for (let k = 1; k < n; k++) {
        const a = a0 + da * k / n;
        pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
    return pts;
}

/**
 * Compute the polygon outline of a brush stroke.
 * Returns polygon exterior points.
 * TODO this is now down within useEffect in P_Shapes remove duplications
 */ 


const getScaledAndRotatedTip = (opts: any): Point[] => {
    const { tipShape, penScaleX, penScaleYPercent, tipRotation } = opts;
    const penScaleY = penScaleX * (penScaleYPercent / 100);
    const rad = (tipRotation * Math.PI) / 180;
    let basePoints: Point[] = [];
    if (tipShape === 'star') {
        console.log("drawing star")
        for (let i = 0; i < 10; i++) {
            const r = i % 2 === 0 ? 1 : 0.4;
            const a = (i * Math.PI) / 5;
            basePoints.push([Math.cos(a) * r, Math.sin(a) * r]);
        }
    } else if (tipShape === 'circle') {
        console.log("drawing circle")
        for (let i = 0; i < 48; i++) {
            const a = (i * Math.PI) / 24;
            basePoints.push([Math.cos(a), Math.sin(a)]);
        }
    } else if (tipShape === 'custom') {
        console.log("drawing custom")
        basePoints = opts.tipShapePoints || [];
    } else {
        console.log("drawing default")
        basePoints = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    }
    console.log("penScale",penScaleX,penScaleY)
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
        rot: opts.tipRotation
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

    // 1. Muster definieren
    let elements: DashElement[] = [];
    if (style.type === 'dashed') {
        elements = [{ length: 100, round_start: 0, round_end: 0, space_after: 50 }];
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
    const finalScales = rawScales.map((s, i) => {
        let taper = 1.0;
        const fadeRange = 5;
        if (i < fadeRange) taper = i / fadeRange;
        if (i > path.length - 1 - fadeRange) taper = (path.length - 1 - i) / fadeRange;
        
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

    const rStart = opts.roundStart ?? 0;
    const rEnd = opts.roundEnd ?? 0;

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



// Hilfsfunktion: Wandelt ein Punkt-Array in einen SVG-Pfad-String um
function pointsToPathData(points: Point[]): string {
    if (points.length < 2) return "";
    const [first, ...rest] = points;
    return `M ${first[0]},${first[1]} ` + 
           rest.map(p => `L ${p[0]},${p[1]}`).join(' ') + 
           ' Z'; // Z schließt die Fläche, damit sie gefüllt wird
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

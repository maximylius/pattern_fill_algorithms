import { useRef, useState } from 'react';

export type CurvePoint = [number, number]; // [t, heightFraction], both 0..1

/** Direct ask ("for the custom height Profil: the best is to be able to let the user define a
 *  custom curve. From 100% to 0%. The user should be able adjust that line or curve freely. This
 *  is for sure a feature that is used in many Apps where the user can control points and
 *  curvature and so"): a compact draggable-control-point curve editor, X = distance from
 *  centerline (0 = center, 1 = edge), Y = height fraction (1 = 100% of peak, 0 = 0%). Evaluated
 *  via a uniform Catmull-Rom spline -- passes exactly through every point (these are literally
 *  "drag me" points, not fitted/approximated), matching `_eval_curve`'s EXACT math in
 *  `height_layer.py` so this preview never disagrees with what the real height map renders.
 *  Endpoints (t=0 and t=1) always exist and can't be removed (a profile needs SOME value at both
 *  ends), only dragged vertically; interior points are added by clicking empty curve space,
 *  dragged freely, and removed via a small × that appears on hover. */
export function evalCurve(points: CurvePoint[], t: number): number {
    const pts = [...points].sort((a, b) => a[0] - b[0]);
    const n = pts.length;
    if (n === 0) return 0;
    if (n === 1) return pts[0][1];
    const tc = Math.min(Math.max(t, pts[0][0]), pts[n - 1][0]);
    for (let i = 0; i < n - 1; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
        const isLast = i === n - 2;
        if (tc >= x0 && (isLast ? tc <= x1 : tc < x1)) {
            const segLen = Math.max(x1 - x0, 1e-9);
            const u = (tc - x0) / segLen;
            const p0 = i > 0 ? pts[i - 1][1] : y0;
            const p1 = y0, p2 = y1;
            const p3 = i + 2 < n ? pts[i + 2][1] : y1;
            const u2 = u * u, u3 = u2 * u;
            const v = 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2 + (-p0 + 3 * p1 - 3 * p2 + p3) * u3);
            return Math.min(Math.max(v, 0), 1);
        }
    }
    return pts[n - 1][1];
}

const W = 220, H = 110, PAD = 8;
const toPx = (t: number, v: number): [number, number] => [PAD + t * (W - 2 * PAD), PAD + (1 - v) * (H - 2 * PAD)];
const fromPx = (px: number, py: number): CurvePoint => [
    Math.min(Math.max((px - PAD) / (W - 2 * PAD), 0), 1),
    Math.min(Math.max(1 - (py - PAD) / (H - 2 * PAD), 0), 1),
];

export function CurveEditor({ value, onChange }: { value: CurvePoint[]; onChange: (points: CurvePoint[]) => void }) {
    const svgRef = useRef<SVGSVGElement>(null);
    const [dragIdx, setDragIdx] = useState<number | null>(null);
    const points = value.length >= 2 ? value : [[0, 1], [1, 0]] as CurvePoint[];
    const sorted = [...points].map((p, i) => ({ p, i })).sort((a, b) => a.p[0] - b.p[0]);

    const pathD = (() => {
        const steps = 40;
        const d: string[] = [];
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const v = evalCurve(points, t);
            const [x, y] = toPx(t, v);
            d.push(`${i === 0 ? 'M' : 'L'} ${x},${y}`);
        }
        return d.join(' ');
    })();

    const svgPointFromEvent = (e: React.MouseEvent): CurvePoint | null => {
        const svg = svgRef.current;
        if (!svg) return null;
        const rect = svg.getBoundingClientRect();
        const px = ((e.clientX - rect.left) / rect.width) * W;
        const py = ((e.clientY - rect.top) / rect.height) * H;
        return fromPx(px, py);
    };

    const handlePointDown = (idx: number) => (e: React.MouseEvent) => {
        e.stopPropagation();
        setDragIdx(idx);
    };

    const handleMouseMove = (e: React.MouseEvent) => {
        if (dragIdx === null) return;
        const pt = svgPointFromEvent(e);
        if (!pt) return;
        const isEndpoint = points[dragIdx][0] <= 0 || points[dragIdx][0] >= 1;
        const next = points.map((p, i) => i === dragIdx
            ? (isEndpoint ? [p[0], pt[1]] as CurvePoint : pt)
            : p);
        onChange(next);
    };

    const handleMouseUp = () => setDragIdx(null);

    const handleBackgroundClick = (e: React.MouseEvent) => {
        if (dragIdx !== null) return;
        const pt = svgPointFromEvent(e);
        if (!pt) return;
        onChange([...points, pt]);
    };

    const removePoint = (idx: number) => (e: React.MouseEvent) => {
        e.stopPropagation();
        const t = points[idx][0];
        if (t <= 0 || t >= 1) return; // endpoints aren't removable
        onChange(points.filter((_, i) => i !== idx));
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
            <svg ref={svgRef} width={W} height={H} viewBox={`0 0 ${W} ${H}`}
                style={{ border: '1px solid #ccc', borderRadius: '3px', background: '#fff', cursor: 'crosshair' }}
                onMouseMove={handleMouseMove} onMouseUp={handleMouseUp} onMouseLeave={handleMouseUp}
                onClick={handleBackgroundClick}>
                {/* Direct follow-up ("its lacking a clear 100% and 0% vertical lines though"):
                    clear, labeled boundary reference lines at the TOP (100%) and BOTTOM (0%) of
                    the plot, distinct from the plain 25/50/75% gridlines below -- a darker stroke
                    plus a text label, since the plot's own edge alone didn't read as "this is
                    exactly 100%/0%" clearly enough. */}
                <line x1={PAD} x2={W - PAD} y1={PAD} y2={PAD} stroke="#bbb" strokeDasharray="3,2" />
                <text x={W - PAD - 2} y={PAD - 2} textAnchor="end" fontSize={8} fill="#999">100%</text>
                <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} stroke="#bbb" strokeDasharray="3,2" />
                <text x={W - PAD - 2} y={H - PAD - 2} textAnchor="end" fontSize={8} fill="#999">0%</text>
                {/* Light 25/50/75% gridlines -- purely a visual reference, no interaction. */}
                {[0.25, 0.5, 0.75].map(f => (
                    <line key={`h${f}`} x1={PAD} x2={W - PAD} y1={PAD + f * (H - 2 * PAD)} y2={PAD + f * (H - 2 * PAD)} stroke="#eee" />
                ))}
                {[0.25, 0.5, 0.75].map(f => (
                    <line key={`v${f}`} x1={PAD + f * (W - 2 * PAD)} x2={PAD + f * (W - 2 * PAD)} y1={PAD} y2={H - PAD} stroke="#eee" />
                ))}
                <path d={pathD} fill="none" stroke="#f89441" strokeWidth={2} />
                {sorted.map(({ p, i }) => {
                    const [x, y] = toPx(p[0], p[1]);
                    const removable = p[0] > 0 && p[0] < 1;
                    return (
                        <g key={i} onMouseDown={handlePointDown(i)} onClick={e => e.stopPropagation()} style={{ cursor: 'grab' }}>
                            <circle cx={x} cy={y} r={5} fill="#fff" stroke="#f89441" strokeWidth={2} />
                            {removable && (
                                <text x={x} y={y - 8} textAnchor="middle" fontSize={9} fill="#c00"
                                    style={{ cursor: 'pointer', opacity: 0.7 }}
                                    onMouseDown={e => e.stopPropagation()} onClick={removePoint(i)}>×</text>
                            )}
                        </g>
                    );
                })}
            </svg>
            <div style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.45)' }}>
                Click to add a point, drag to move, × to remove. Left = centerline (100%), right = edge (0%).
            </div>
        </div>
    );
}

import { useRef } from 'react';

interface RadialMinMaxSliderProps {
  min: number;
  max: number;
  value: number;
  range: number; // full slider range is [-range, +range]
  size?: number;
  onChangeMin: (min: number) => void;
  onChangeMax: (max: number) => void;
}

/** Compact dual-handle randomization-range control: a circle split into an upper half (drag to
 *  set "max") and a lower half (drag to set "min"), with a straight radial line marking the
 *  current base value (set elsewhere, by the plain dx/dy slider -- this widget only edits the
 *  min/max randomization bounds around it). First-pass design per the "split the slider into two,
 *  upper half is one value, lower half the other, half line is where the value is set" idea --
 *  angle-to-value mapping: left edge = -range, right edge = +range, top/bottom = 0, so dragging
 *  along the upper arc sweeps max from -range (left) to +range (right) through the top, and the
 *  lower arc sweeps min the same way through the bottom. */
export default function RadialMinMaxSlider({ min, max, value, range, size = 90, onChangeMin, onChangeMax }: RadialMinMaxSliderProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const r = size / 2 - 4;
  const cx = size / 2, cy = size / 2;

  const angleToValue = (angle: number) => {
    // angle: 0 = left (-range), PI = right (+range), measured over the half circle being dragged
    return -range + (angle / Math.PI) * (2 * range);
  };
  const valueToAngleUpper = (v: number) => Math.PI * ((v + range) / (2 * range)); // 0..PI, left..right through top
  const valueToAngleLower = (v: number) => Math.PI * ((v + range) / (2 * range));

  const pointFromAngle = (angleFromLeft: number, upper: boolean) => {
    // angleFromLeft in [0, PI]; upper half sweeps through top (angle 180-0 in standard coords), lower through bottom
    const theta = upper ? Math.PI - angleFromLeft : Math.PI + angleFromLeft;
    return [cx + r * Math.cos(theta), cy - r * Math.sin(theta)] as const;
  };

  const handleDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = e.clientX - rect.left - cx;
    const y = e.clientY - rect.top - cy;
    const upper = y < 0;
    let theta = Math.atan2(-y, x); // standard math angle, CCW from +x axis
    if (upper) {
      // theta in [0, PI] already for upper half
      theta = Math.max(0, Math.min(Math.PI, theta));
      const angleFromLeft = Math.PI - theta;
      onChangeMax(Math.round(angleToValue(angleFromLeft)));
    } else {
      // lower half: theta in [-PI, 0] -> map to [0, PI] from left
      let t = theta < 0 ? -theta : Math.PI - theta;
      t = Math.max(0, Math.min(Math.PI, t));
      onChangeMin(Math.round(angleToValue(t)));
    }
  };

  const [maxX, maxY] = pointFromAngle(valueToAngleUpper(max), true);
  const [minX, minY] = pointFromAngle(valueToAngleLower(min), false);
  const valueTheta = Math.PI * ((value + range) / (2 * range));
  const valuePt = [cx + r * Math.cos(Math.PI - valueTheta), cy - r * Math.sin(Math.PI - valueTheta)] as const;

  return (
    <svg ref={svgRef} width={size} height={size}
      onPointerDown={e => { (e.target as Element).setPointerCapture(e.pointerId); handleDrag(e); }}
      onPointerMove={e => { if (e.buttons === 1) handleDrag(e); }}
      style={{ cursor: 'pointer', touchAction: 'none' }}>
      <circle cx={cx} cy={cy} r={r} fill="none" stroke="#ddd" strokeWidth={2} />
      <line x1={4} y1={cy} x2={size - 4} y2={cy} stroke="#eee" strokeWidth={1} />
      {/* upper arc = max handle */}
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`} fill="none" stroke="#fd7e14" strokeWidth={3} opacity={0.4} />
      {/* lower arc = min handle */}
      <path d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 0 ${cx + r} ${cy}`} fill="none" stroke="#0d6efd" strokeWidth={3} opacity={0.4} />
      <circle cx={maxX} cy={maxY} r={6} fill="#fd7e14" />
      <circle cx={minX} cy={minY} r={6} fill="#0d6efd" />
      {/* base-value marker line */}
      <line x1={cx} y1={cy} x2={valuePt[0]} y2={valuePt[1]} stroke="#6f42c1" strokeWidth={2} />
      <circle cx={cx} cy={cy} r={2} fill="#6f42c1" />
    </svg>
  );
}

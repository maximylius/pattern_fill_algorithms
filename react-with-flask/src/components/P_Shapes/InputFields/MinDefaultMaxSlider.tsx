import { useRef, useState } from 'react';
import { Form } from 'react-bootstrap';

interface Props {
  label: string;
  unit?: string;
  /** Track bounds -- purely for the drag-to-position visualization, not a hard clamp on typed
   *  values (the number inputs accept anything). */
  min: number;
  max: number;
  step?: number;
  detail: number;
  default: number;
  smooth: number;
  onChange: (patch: { detail?: number; default?: number; smooth?: number }) => void;
  /** Blur has no independently-editable neutral handle (see DetailMapPanel.tsx's own doc comment
   *  for why) -- when false, only the Detail/Smooth handles + inputs render, and the track shows
   *  `default` as a plain fixed reference tick instead of a draggable handle. */
  showDefaultHandle?: boolean;
}

const HANDLES = [
  { key: 'detail' as const, color: '#dc3545', label: 'Detail' },
  { key: 'default' as const, color: '#6c757d', label: 'Default' },
  { key: 'smooth' as const, color: '#0d6efd', label: 'Smooth' },
];

/** ROADMAP: "a slider but with 3 parts, a min, a default and a max... visible up as the default
 *  parameter matter without detail maps already" -- one always-visible 3-handle slider per
 *  pipeline parameter, replacing the old split between a plain single-value field (used when no
 *  detail map is painted) and a separate, differently-unitted range editor hidden inside the
 *  Detail Map tabs (the "why does Min Area look different in two places" you noticed -- those
 *  were genuinely two different controls for related values). The middle handle IS the plain
 *  value used when nothing is painted; the outer two are the extremes reached at full detail/
 *  smooth paint. Named by what they DO (Detail/Default/Smooth) rather than "min/max", since for
 *  these parameters the value at full "detail" paint is consistently the smaller number and
 *  "smooth" the larger one -- "min" meaning "smooth" and "max" meaning "detail" would read
 *  backwards next to a physically left-to-right ordered track.
 *
 *  Deliberately a LINEAR track (not log-scale), even though these parameters' useful range spans
 *  orders of magnitude (e.g. min-area's multiplier from 0.01 to 50) -- a log-scale track would
 *  need special-casing for `simplify`'s legitimate 0 values (log(0) is undefined), and the
 *  precise number input next to each handle already covers exact entry regardless of how coarse
 *  the drag resolution gets at extreme values. */
export function MinDefaultMaxSlider({
  label, unit = '', min, max, step = 0.01, detail, default: defaultVal, smooth, onChange, showDefaultHandle = true,
}: Props) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<'detail' | 'default' | 'smooth' | null>(null);

  const values = { detail, default: defaultVal, smooth };
  const toFrac = (v: number) => Math.min(1, Math.max(0, (v - min) / Math.max(1e-9, max - min)));

  const valueFromClientX = (clientX: number) => {
    const track = trackRef.current;
    if (!track) return null;
    const rect = track.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const raw = min + frac * (max - min);
    return Math.round(raw / step) * step;
  };

  const startDrag = (key: 'detail' | 'default' | 'smooth') => (e: React.PointerEvent) => {
    e.preventDefault();
    setDragging(key);
    const onMove = (ev: PointerEvent) => {
      const v = valueFromClientX(ev.clientX);
      if (v !== null) onChange({ [key]: v });
    };
    const onUp = () => {
      setDragging(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const visibleHandles = HANDLES.filter(h => showDefaultHandle || h.key !== 'default');

  return (
    <div className="mb-2">
      <div style={{ fontSize: '0.68rem', color: '#666', marginBottom: 2 }}>{label}</div>
      <div ref={trackRef} style={{ position: 'relative', height: 20, margin: '0 8px 4px' }}>
        <div style={{ position: 'absolute', top: 9, left: 0, right: 0, height: 2, background: '#ddd', borderRadius: 1 }} />
        {!showDefaultHandle && (
          <div title={`Default (fixed): ${defaultVal}${unit}`}
            style={{
              position: 'absolute', top: 6, left: `${toFrac(defaultVal) * 100}%`, transform: 'translateX(-50%)',
              width: 2, height: 8, background: '#aaa',
            }} />
        )}
        {visibleHandles.map(h => (
          <div key={h.key}
            onPointerDown={startDrag(h.key)}
            title={`${h.label}: ${values[h.key]}${unit}`}
            style={{
              position: 'absolute', top: 3, left: `${toFrac(values[h.key]) * 100}%`, transform: 'translateX(-50%)',
              width: 14, height: 14, borderRadius: '50%', background: h.color,
              border: '2px solid white', boxShadow: '0 0 0 1px rgba(0,0,0,0.25)',
              cursor: 'grab', touchAction: 'none',
              outline: dragging === h.key ? '2px solid rgba(0,0,0,0.3)' : undefined,
            }} />
        ))}
      </div>
      <div className="d-flex gap-1">
        {visibleHandles.map(h => (
          <div key={h.key} className="d-flex align-items-center gap-1" style={{ flex: 1 }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: h.color, flexShrink: 0 }} />
            <span style={{ fontSize: '0.6rem', color: '#888', flexShrink: 0 }}>{h.label}</span>
            <Form.Control size="sm" type="number" step={step}
              value={values[h.key]}
              onChange={e => {
                const raw = e.target.value;
                if (raw === '') return;
                const n = Number(raw);
                if (!Number.isNaN(n)) onChange({ [h.key]: n });
              }}
              style={{ fontSize: '0.62rem', padding: '1px 3px', minWidth: 0 }} />
          </div>
        ))}
      </div>
    </div>
  );
}

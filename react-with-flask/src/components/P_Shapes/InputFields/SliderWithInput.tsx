import { FormControl } from '../../ui/FormControl';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  labelWidth?: string;
}

/** Label + range slider + editable number input, one row. ROADMAP ask: "in the image tab there
 *  are loads of sliders - their value shall also be able to be set via the input field" -- these
 *  used to show the current value as a plain read-only `<span>`, no way to type an exact number.
 *  Genuinely context-free (no smart-shape-param coupling), the first real member of the
 *  `InputFields` category `../../../CLAUDE.md` describes as not existing yet -- created here since
 *  this is exactly that "something truly context-free" it was waiting for. Reusable beyond
 *  `ImageLayerPanel.tsx` (its first caller) wherever a plain slider-plus-readout row shows up. */
export function SliderWithInput({ label, value, min, max, step = 1, unit = '', onChange, labelWidth = '3.5rem' }: Props) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', marginBottom: '0.25rem' }}>
      <span style={{ fontSize: '0.68rem', color: '#666', width: labelWidth, flexShrink: 0 }}>{label}</span>
      <input type="range" min={min} max={max} step={step}
        value={value}
        onChange={e => onChange(Number(e.target.value))}
        style={{ flex: 1 }} />
      <FormControl size="sm" type="number" min={min} max={max} step={step}
        value={value}
        onChange={e => {
          const raw = e.target.value;
          if (raw === '') return;
          const n = Number(raw);
          if (Number.isNaN(n)) return;
          onChange(Math.max(min, Math.min(max, n)));
        }}
        style={{ fontSize: '0.68rem', width: '3.6rem', flexShrink: 0, padding: '2px 4px' }} />
      {unit && <span style={{ fontSize: '0.65rem', color: '#888', flexShrink: 0 }}>{unit}</span>}
    </div>
  );
}

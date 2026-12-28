import { NumericInput } from './ParameterRenderer';

/** A parameter with a fixed range (a share between 0 and 1, a count from 1 to 6, ...): a plain slider that spans exactly that range plus the editable
 *  number, instead of the zoom (joystick) slider, which is for values with no upper bound that grow and shrink by factors. */
export function BoundedSlider({ value, onChange, min, max, integer, defaultValue }: {
    value: unknown; onChange: (v: number | null) => void; min: number; max: number; integer: boolean; defaultValue: number | null;
}) {
    const span = max - min;
    const step = integer ? 1 : Math.pow(10, Math.floor(Math.log10(Math.max(span, 1e-9) / 100)));
    const current = typeof value === 'number' ? value : (defaultValue ?? min);
    return (
        <div className="d-flex align-items-center gap-1" style={{ minWidth: 0, width: '100%', maxWidth: '100%' }}>
            <input type="range" style={{ flex: '1 1 0', width: 0, minWidth: 0 }} min={min} max={max} step={step} value={Math.min(max, Math.max(min, current))}
                onChange={e => onChange(integer ? Math.round(Number(e.target.value)) : Number(e.target.value))} />
            <div style={{ width: '4.4rem', flexShrink: 0 }}>
                <NumericInput value={value} onChange={onChange} isFloat={!integer} defaultValue={defaultValue} min={min} max={max} step={step} />
            </div>
        </div>
    );
}

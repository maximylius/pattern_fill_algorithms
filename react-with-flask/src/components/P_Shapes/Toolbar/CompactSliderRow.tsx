import { Tip, TipText } from '../../ui/Tooltip';

/** One-line label + slider + editable number readout sharing the slider's `onChange`. `unit` is an
 *  overlay span (an `<input>` can't render trailing text), `pointerEvents: 'none'` so clicks reach the input. */
export function CompactSliderRow({ label, tip, value, unit = '', displayValue, ...rangeProps }: {
    label: string;
    /** Tooltip of the label. */
    tip?: React.ReactNode;
    value: number;
    unit?: string;
    /** Override what's shown next to the slider (e.g. a % readout) when it differs from `value`. */
    displayValue?: string | number;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value'>) {
    const shownValue = displayValue ?? value;
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            {tip
                ? <Tip side="top" content={<TipText title={label}>{tip}</TipText>}><label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0, minWidth: '4.2rem' }}>{label}</label></Tip>
                : <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0, minWidth: '4.2rem' }}>{label}</label>}
            <input type="range" value={value} style={{ flex: 1, width: 'auto' }} {...rangeProps} />
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flexShrink: 0, width: '3.6rem' }}>
                <input type="number" value={shownValue} step={rangeProps.step} min={rangeProps.min} max={rangeProps.max}
                    onChange={rangeProps.onChange as React.ChangeEventHandler<HTMLInputElement>}
                    style={{ display: 'block', boxSizing: 'border-box', fontSize: '0.72rem', width: '100%', padding: '1px 2px', paddingRight: unit ? '1.1rem' : '2px', border: '1px solid #ccc', borderRadius: '3px', textAlign: 'right' }} />
                {unit && (
                    <span style={{ position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)', fontSize: '0.65rem', color: '#0008', pointerEvents: 'none' }}>
                        {unit}
                    </span>
                )}
            </div>
        </div>
    );
}

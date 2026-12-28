import type { ParamInfo } from '../../../parameterHelpers';
import { useState } from 'react';
import { GlassTextarea } from '../GlassForm/GlassInput';
import { ListEditor } from './ListEditor';
import { NumericInput } from './NumericInput';

/** Backward-compat alias — use ListEditor instead for new code. */
export function ChipListEditor({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
    return <ListEditor value={value} onChange={onChange} />;
}

// ---------------------------------------------------------------------------
// TupleEditor
// ---------------------------------------------------------------------------

export function TupleEditor({ value, info, onChange }: { value: unknown; info: ParamInfo; onChange: (v: unknown) => void }) {
    const def = Array.isArray(info.default) ? info.default as number[] : [];
    const n = def.length || 2;
    const items: unknown[] = Array.isArray(value) && (value as unknown[]).length === n
        ? (value as unknown[])
        : def.length > 0 ? [...def] : Array(n).fill(0);

    const update = (i: number, v: number | null) => {
        const next = [...items];
        next[i] = v;
        onChange(next);
    };

    return (
        <div className="d-flex gap-1">
            {items.map((item, i) => (
                <div key={i} style={{ flex: 1, minWidth: 0 }}>
                    <NumericInput value={item} onChange={v => update(i, v)} isFloat={true}
                        defaultValue={typeof def[i] === 'number' ? def[i] : null} step="any" />
                </div>
            ))}
        </div>
    );
}

// ---------------------------------------------------------------------------
// DictEditor
// ---------------------------------------------------------------------------

export function DictEditor({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
    const [raw, setRaw] = useState(() => {
        try { return JSON.stringify(value ?? {}, null, 0); } catch { return '{}'; }
    });
    const [error, setError] = useState(false);

    const handleChange = (s: string) => {
        setRaw(s);
        try {
            const parsed = JSON.parse(s);
            setError(false);
            onChange(parsed);
        } catch {
            setError(true);
        }
    };

    return (
        <GlassTextarea rows={2}
            value={raw}
            onChange={e => handleChange(e.target.value)}
            style={{
                fontFamily: 'monospace',
                borderColor: error ? '#dc3545' : undefined,
            }}
        />
    );
}

// ---------------------------------------------------------------------------
// BoolListEditor — dedicated non-typing editor for list[bool] params (e.g. keep_nth-adjacent
// per-element toggles), separate from the generic ListEditor above rather than adding a bool
// special-case into that already-large component. A row of ON/OFF toggle chips, click to flip,
// "+" appends a new one (defaulting to the last item's own value, so a run of the same choice is
// one click away rather than needing to flip a fresh default every time).
// ---------------------------------------------------------------------------
export function BoolListEditor({ value, onChange, paramDefault }: {
    value: unknown;
    onChange: (v: unknown) => void;
    paramDefault?: unknown;
}) {
    const items: boolean[] = Array.isArray(value) ? value.map(Boolean) : [];
    const seedDefault = Array.isArray(paramDefault) && typeof paramDefault[0] === 'boolean' ? paramDefault[0] as boolean : true;

    const toggleAt = (i: number) => onChange(items.map((v, idx) => idx === i ? !v : v));
    const removeAt = (i: number) => onChange(items.filter((_, idx) => idx !== i));
    const addOne = () => onChange([...items, items.length > 0 ? items[items.length - 1] : seedDefault]);

    return (
        <div className="d-flex align-items-center flex-wrap gap-1">
            {/* BUG FIX (direct catch: "i still see buttons that are blue when pressed in the
                floating panel. they should match our glass conventions"): the ON chip used to fill
                solid Bootstrap blue (`#0d6efd`) -- now the same neutral raised-glass background in
                both states as every other toggle here (`.glass-switch`), with only the text color
                switching `--glass-icon-grey` (off) / the panel's own darker accent blue (on),
                matching the exact convention settled on for `.glass-check.glass-switch`. */}
            {items.map((v, i) => (
                <span key={i}
                    onClick={() => toggleAt(i)}
                    title={`Item ${i + 1}: ${v ? 'ON' : 'OFF'} — click to flip`}
                    style={{
                        display: 'inline-flex', alignItems: 'center', gap: '3px',
                        cursor: 'pointer', userSelect: 'none',
                        fontSize: '0.72rem', fontFamily: 'monospace', fontWeight: 600,
                        padding: '1px 6px', borderRadius: '10px',
                        border: '1px solid var(--glass-form-border)',
                        background: 'var(--glass-form-bg)',
                        boxShadow: v
                            ? 'inset 0.5px 1px 1px rgba(0,0,0,0.3), inset -0.5px -0.5px 0 rgba(255,255,255,0.3)'
                            : 'inset 0.5px 1px 0 rgba(255,255,255,0.6), inset -0.5px -1px 0 rgba(0,0,0,0.25)',
                        color: v ? 'rgb(var(--glass-accent-rgb))' : 'var(--glass-icon-grey)',
                    }}>
                    {v ? 'ON' : 'OFF'}
                    <button type="button" onClick={e => { e.stopPropagation(); removeAt(i); }}
                        title="Remove"
                        style={{
                            background: 'none', border: 'none', padding: 0, lineHeight: 1,
                            fontSize: '0.7rem', color: 'inherit', opacity: 0.6, cursor: 'pointer',
                        }}>×</button>
                </span>
            ))}
            <button type="button" onClick={addOne} title="Add item"
                style={{
                    fontSize: '0.72rem', padding: '1px 6px', borderRadius: '10px',
                    border: '1px dashed var(--glass-form-border)', background: 'none', color: 'var(--glass-form-text-muted)', cursor: 'pointer',
                }}>+</button>
        </div>
    );
}

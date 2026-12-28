import { useState, useEffect, useRef } from 'react';
import { GlassInput } from '../GlassForm/GlassInput';

// ---------------------------------------------------------------------------
// NumericInput — local string state, deferred validation, red border on invalid
// ---------------------------------------------------------------------------

export function NumericInput({
    value,
    onChange,
    isFloat,
    defaultValue,
    min,
    max,
    step,
    disabled,
    allowNull,
    id,
}: {
    value: unknown;
    onChange: (v: number | null) => void;
    isFloat: boolean;
    defaultValue?: number | null;
    min?: number;
    max?: number;
    step?: number | string;
    disabled?: boolean;
    allowNull?: boolean;
    /** ROADMAP ("every interactable item needs a real id"): stable, kebab-case, e.g.
     *  `param-n-segments` -- optional since this component is also used for context-free callers
     *  (list-item editors, randomizer sub-forms) that don't have one real param name to key off. */
    id?: string;
}) {
    const parse = (s: string): number | null => {
        // Accept both '.' and ',' as decimal separator
        const normalized = s.replace(',', '.');
        const n = isFloat ? parseFloat(normalized) : parseInt(normalized, 10);
        if (isNaN(n)) return null;
        if (min !== undefined && n < min) return null;
        if (max !== undefined && n > max) return null;
        return n;
    };

    const numVal = typeof value === 'number' ? value : (typeof value === 'string' ? parse(value as string) : null);
    const [raw, setRaw] = useState(() => numVal !== null ? String(numVal) : '');
    const [invalid, setInvalid] = useState(false);
    const lastValidRef = useRef<number | null>(numVal);

    // Sync when external value changes (e.g. preset load)
    useEffect(() => {
        const n = typeof value === 'number' ? value : (value === null && allowNull ? null : null);
        if (value === null && allowNull) {
            lastValidRef.current = null;
            setRaw('');
            setInvalid(false);
        } else if (n !== null && n !== lastValidRef.current) {
            lastValidRef.current = n;
            setRaw(String(n));
            setInvalid(false);
        }
    }, [value]);  // eslint-disable-line react-hooks/exhaustive-deps

    const handleChange = (s: string) => {
        setRaw(s);
        if (s.trim() === '') {
            if (allowNull) {
                lastValidRef.current = null;
                setInvalid(false);
                onChange(null);
            } else {
                setInvalid(true);
            }
            return;
        }
        // Allow in-progress decimal typing: trailing dot, leading minus
        if (s === '-' || s.endsWith('.') || s.endsWith(',')) {
            setInvalid(true);
            return;
        }
        const n = parse(s);
        if (n !== null) {
            lastValidRef.current = n;
            setInvalid(false);
            onChange(n);
        } else {
            setInvalid(true);
            // Still fire onChange with last valid so preview stays live
            if (lastValidRef.current !== null) onChange(lastValidRef.current);
        }
    };

    const handleBlur = () => {
        if (invalid) {
            if (allowNull && raw.trim() === '') {
                setInvalid(false);
            } else if (lastValidRef.current !== null) {
                setRaw(String(lastValidRef.current));
                setInvalid(false);
            }
        }
    };

    const placeholder = allowNull
        ? 'None'
        : (defaultValue !== null && defaultValue !== undefined ? `Default: ${defaultValue}` : undefined);

    // Plain type="text" (not type="number") so mid-typing states like a trailing "." or a lone
    // "-" don't get silently truncated by the browser -- see handleChange/parse above -- which
    // also means no native spinner arrows. Small +/- stepper buttons instead (postponed-roadmap
    // ask, picked up), incrementing/decrementing by `step` (default 1) and clamped to `min`, so
    // a shape's own "n" (or any other bounded int/float param) can't be stepped below its
    // minimum.
    const bump = (dir: 1 | -1) => {
        const cur = lastValidRef.current ?? (typeof defaultValue === 'number' ? defaultValue : 0);
        const delta = (typeof step === 'number' ? step : 1) * dir;
        let next = cur + delta;
        if (min !== undefined) next = Math.max(min, next);
        if (max !== undefined) next = Math.min(max, next);
        handleChange(String(next));
    };
    const atMin = min !== undefined && lastValidRef.current !== null && lastValidRef.current <= min;
    const atMax = max !== undefined && lastValidRef.current !== null && lastValidRef.current >= max;

    // Arrows overlaid INSIDE the input's own box (like a native number spinner) rather than as a
    // separate bordered button segment appended after it (the previous InputGroup layout) --
    // user feedback: the button-after-the-field look read as a separate control, not part of the
    // input. `position: relative` wrapper + absolutely-positioned arrow column on the input's
    // right edge; the input gets right-padding so typed text never runs under the arrows.
    return (
        <div style={{ position: 'relative', display: 'inline-block', width: '100%' }}>
            <GlassInput
                id={id}
                data-testid={id}
                size="sm"
                type="text"
                inputMode={isFloat ? 'decimal' : 'numeric'}
                value={raw}
                onChange={e => handleChange(e.target.value)}
                onBlur={handleBlur}
                placeholder={placeholder}
                invalid={invalid}
                min={min}
                max={max}
                step={step}
                disabled={disabled}
                style={{
                    fontFamily: 'monospace',
                    paddingRight: '1.1rem',
                }}
            />
            {/* BUG FIX (direct ask: "the nudge buttons for numerical inputs... shall be like the
                vertical grouped glass buttons (but in tiny)"): was two separate borderless
                `GlassButton variant="link"` -- now one shared `.glass-nudge-group` raised glass
                surface (glass-forms.css) split into flush up/down halves, matching the toolbar's
                own vertical button-group convention at a tiny scale. */}
            <div className="glass-nudge-group"
                style={{ position: 'absolute', top: 1, bottom: 1, right: 1, width: '1rem' }}>
                <button type="button" className="glass-nudge-btn" disabled={disabled || atMax} onClick={() => bump(1)}
                    tabIndex={-1} title="Increase">▲</button>
                <button type="button" className="glass-nudge-btn" disabled={disabled || atMin} onClick={() => bump(-1)}
                    tabIndex={-1} title="Decrease">▼</button>
            </div>
        </div>
    );
}

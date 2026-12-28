import { useEffect, useRef, useState, useCallback, memo, type ReactNode } from 'react';
import { Tip, TipText } from '../../ui/Tooltip';
import './JoystickSlider.css';

// Generic joystick-style rate slider, mirroring `ZoomTools/ZoomInput.tsx`'s rAF/ref-based
// mechanic (multiplicative-per-frame scaling so the perceived rate is sensible across a wide
// log-scale range) without touching that already-tested zoom control. Center-snap-on-release,
// drag away from center to keep scaling `value` up/down at a rate proportional to deflection.
interface JoystickSliderProps {
    value: number;
    onChange: (value: number) => void;
    /** Called once when the joystick returns to center (drag released) -- use for undo-commit. */
    onCommit?: () => void;
    min: number;
    max: number;
    /** Doublings-per-second of `value` at full joystick deflection. */
    maxDoublingsPerSec?: number;
    label?: string;
    /** Tooltip of the label. */
    tip?: ReactNode;
    unit?: string;
    /** Single-line layout (label left, track center, value right) instead of the default
     *  stacked label-above/value-below -- opt-in so the one other caller (ShapePropsPanel's
     *  "Edit Line" section) keeps its existing stacked layout untouched. */
    inline?: boolean;
    /** ROADMAP: "joystick sliders with the alternative option to input the number directly" --
     *  opt-in (inline layout only) so the existing read-only value label stays unchanged for
     *  callers that don't need this. Renders the value as a real number input instead of a plain
     *  span; typing a value calls both `onChange` and `onCommit` (a direct edit is a complete,
     *  committable action, same as releasing the joystick back to center). */
    editable?: boolean;
    /** Units/sec at full joystick deflection, ADDITIVE (`value + t*rate*dt`) instead of the
     *  default multiplicative `value *= 2^(t*maxDoublingsPerSec*dt)` scaling. Required for any
     *  value that can legitimately be 0 or negative (e.g. letter-spacing) -- multiplicative
     *  scaling can never move a value away from exactly 0 (`0 * factor` stays 0 forever), so it
     *  only makes sense for a strictly-positive magnitude like font size. */
    additiveRatePerSec?: number;
    /** Angle-style wrap-around instead of hard clamping at min/max -- dragging past `max` wraps to
     *  `min` and continues (358, 359, 0, 1, ...) rather than sticking at the boundary. Only makes
     *  sense for a true full-circle value (rotation, cut_axis, a Rotate transform-step's angle);
     *  left off (clamped) for anything else, including skew, which isn't a full-circle quantity in
     *  the same sense even though it's also expressed in degrees. */
    wrap?: boolean;
    /** ROADMAP (direct ask: "design a version of the zoom slider thats a bit smaller [vertically]
     *  than our main zoom slider"): opt-in compact variant, see `zoom-slider.css`'s own
     *  `.zoom-slider-sm` doc comment. Defaults to the original full size, unchanged. */
    size?: 'md' | 'sm';
    /** Whole-number value: every emitted value is an integer, while the drag itself runs on a hidden float so a slow
     *  rate still gets across the rounding steps (at 4, one frame of x1.01 would otherwise round straight back to 4
     *  and the slider would never leave it). */
    integer?: boolean;
}

/** Wraps `next` into `[min, max)` instead of clamping -- e.g. min=0,max=360: 361 -> 1, -1 -> 359. */
function wrapValue(next: number, min: number, max: number): number {
    const range = max - min;
    if (range <= 0) return next;
    return ((((next - min) % range) + range) % range) + min;
}

const JOYSTICK_RANGE = 50;

// ROADMAP ("the values that are created with the slider input shall be rounded to a reasonable
// precision -- ie 11.312 -> 11.3, 11312 -> 11300, ~1% error budget, as few significant decimal
// places as possible"). Pure, exported for direct probing. Tries coarser and coarser roundings
// (fewest decimal places first, starting from rounding to the single leading digit) and returns
// the coarsest one whose relative error from the raw value stays within `relErrorBudget`. `0`
// (and non-finite input) pass through unchanged -- a relative-error check is undefined at 0.
export function roundToSignificantPrecision(value: number, relErrorBudget = 0.01): number {
    if (!isFinite(value) || value === 0) return value;
    const abs = Math.abs(value);
    const magnitude = Math.floor(Math.log10(abs)); // 11.312 -> 1, 11312 -> 4, 0.005 -> -3
    for (let p = -magnitude; p <= 15; p++) {
        const scale = Math.pow(10, p);
        const rounded = Math.round(value * scale) / scale;
        if (Math.abs(rounded - value) / abs <= relErrorBudget) return rounded;
    }
    return value;
}

export const JoystickSlider = memo(function JoystickSlider({
    value, onChange, onCommit, min, max, maxDoublingsPerSec = 2, label, tip, unit = '', inline = false,
    editable = false, additiveRatePerSec, wrap = false, size = 'md', integer = false,
}: JoystickSliderProps) {
    const [joystickValue, setJoystickValue] = useState(0);
    const joystickValueRef = useRef(0);
    const valueRef = useRef(value);
    // Unrounded value of the running drag (integer mode only); cleared on release.
    const accumulatorRef = useRef<number | null>(null);
    valueRef.current = value;
    const rafRef = useRef<number | null>(null);
    const lastTimeRef = useRef<number>(0);
    const tickRef = useRef<(time: number) => void>(() => {});

    const stopLoop = useCallback(() => {
        if (rafRef.current != null) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        lastTimeRef.current = 0;
    }, []);

    const tick = useCallback((time: number) => {
        if (lastTimeRef.current) {
            const dt = (time - lastTimeRef.current) / 1000;
            const t = joystickValueRef.current / JOYSTICK_RANGE; // -1..1
            if (t !== 0) {
                const current = integer ? (accumulatorRef.current ?? valueRef.current) : valueRef.current;
                const next = additiveRatePerSec != null
                    ? current + t * additiveRatePerSec * dt
                    : current * Math.pow(2, t * maxDoublingsPerSec * dt);
                const bounded = wrap ? wrapValue(next, min, max) : Math.max(min, Math.min(max, next));
                // ROADMAP correction: "the rounding shall be applied on the values before they make
                // their way to the input field... the slider output shall be rounded already, not
                // rounded afterwards" -- round every tick's OUTPUT value, not just once at release.
                // Each tick still computes `next` from the previous (now-rounded) `valueRef.current`,
                // so the running value stays a clean number throughout the drag instead of only at
                // the very end. Wrap-around bypasses significant-precision rounding at the exact
                // wrap instant would be fine either way -- roundToSignificantPrecision is a no-op
                // concern here since wrapValue's output is already a plain arithmetic result.
                if (integer) {
                    accumulatorRef.current = bounded;
                    const whole = Math.round(bounded);
                    if (whole !== valueRef.current) onChange(whole);
                } else {
                    onChange(roundToSignificantPrecision(bounded));
                }
            }
        }
        lastTimeRef.current = time;
        rafRef.current = requestAnimationFrame(tickRef.current);
    }, [onChange, min, max, maxDoublingsPerSec, additiveRatePerSec, wrap, integer]);

    useEffect(() => { tickRef.current = tick; }, [tick]);
    useEffect(() => stopLoop, [stopLoop]);

    const startLoop = useCallback(() => {
        if (rafRef.current == null) {
            rafRef.current = requestAnimationFrame(tickRef.current);
        }
    }, []);

    const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const newValue = parseFloat(e.currentTarget.value);
        joystickValueRef.current = newValue;
        setJoystickValue(newValue);
        if (newValue !== 0) startLoop(); else stopLoop();
    }, [startLoop, stopLoop]);

    const handleRelease = useCallback(() => {
        const wasActive = joystickValueRef.current !== 0;
        joystickValueRef.current = 0;
        accumulatorRef.current = null;
        setJoystickValue(0);
        stopLoop();
        if (wasActive) {
            // Every tick's `onChange` already rounds its own output (see `tick` above) -- nothing
            // left to round here, just commit the (already-clean) current value.
            onCommit?.();
        }
    }, [stopLoop, onCommit, onChange]);

const track = (
    <div
        className={'zoom-slider-container' + (size === 'sm' ? ' zoom-slider-sm' : '')}
    >
        <input
            type="range"
            min={-JOYSTICK_RANGE}
            max={JOYSTICK_RANGE}
            step="1"
            value={joystickValue}
            onChange={handleChange}
            onMouseUp={handleRelease}
            onTouchEnd={handleRelease}
            onPointerUp={handleRelease}
            onKeyUp={handleRelease}
            className="zoom-slider zoom-joystick-slider"
            title={`Drag away from center to adjust (rate scales with deflection), release to stop. Current: ${value.toFixed(2)}${unit}`}
        />
        {/* KORREKTUR: Kein Inline-Hintergrund-Style mehr! Das Design kommt jetzt zu 100% sauber aus dem CSS */}
        <div className="zoom-slider-track" />
    </div>
);


    if (inline) {
        return (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {label && (tip
                    ? <Tip side="top" content={<TipText title={label}>{tip}</TipText>}><label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0, width: '4.2rem', whiteSpace: 'nowrap' }}>{label}</label></Tip>
                    : <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0, width: '4.2rem', whiteSpace: 'nowrap' }}>{label}</label>)}
                <div style={{ flex: 1 }}>{track}</div>
                {editable ? (
                    <input
                        type="number"
                        className="joystick-slider-value-input"
                        value={value}
                        onChange={e => {
                            const n = parseFloat(e.target.value);
                            if (!isNaN(n)) {
                                // ROADMAP correction: rounding must apply only to values the SLIDER
                                // itself generates (handleRelease above) -- a value the user directly
                                // TYPES here must be preserved exactly as entered, no rounding, so the
                                // user can still dial in an exact size the coarse rounding would hide.
                                const bounded = wrap ? wrapValue(n, min, max) : Math.max(min, Math.min(max, n));
                                onChange(bounded);
                                onCommit?.();
                            }
                        }}
                        style={{ fontSize: '0.72rem', flexShrink: 0, width: '3.6rem', padding: '0 2px' }}
                    />
                ) : (
                    <span style={{ fontSize: '0.72rem', flexShrink: 0, minWidth: '2.6rem', textAlign: 'right' }}>{value.toFixed(value < 10 ? 2 : 0)}{unit}</span>
                )}
            </div>
        );
    }

    return (
        <div>
            {label && <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>{label}</label>}
            {track}
            <div style={{ fontSize: '0.72rem', textAlign: 'center' }}>{value.toFixed(value < 10 ? 2 : 0)}{unit}</div>
        </div>
    );
});

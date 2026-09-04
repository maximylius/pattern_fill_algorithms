import { useEffect, useRef, useState, useCallback, memo } from 'react';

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
}

const JOYSTICK_RANGE = 50;

export const JoystickSlider = memo(function JoystickSlider({
    value, onChange, onCommit, min, max, maxDoublingsPerSec = 2, label, unit = '', inline = false,
    editable = false, additiveRatePerSec,
}: JoystickSliderProps) {
    const [joystickValue, setJoystickValue] = useState(0);
    const joystickValueRef = useRef(0);
    const valueRef = useRef(value);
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
                const next = additiveRatePerSec != null
                    ? valueRef.current + t * additiveRatePerSec * dt
                    : valueRef.current * Math.pow(2, t * maxDoublingsPerSec * dt);
                onChange(Math.max(min, Math.min(max, next)));
            }
        }
        lastTimeRef.current = time;
        rafRef.current = requestAnimationFrame(tickRef.current);
    }, [onChange, min, max, maxDoublingsPerSec, additiveRatePerSec]);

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
        setJoystickValue(0);
        stopLoop();
        if (wasActive) onCommit?.();
    }, [stopLoop, onCommit]);

    const track = (
        <div className="zoom-slider-container">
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
            <div className="zoom-slider-track" style={{
                background: joystickValue === 0
                    ? '#e9ecef'
                    : joystickValue > 0
                        ? `linear-gradient(to right, #e9ecef 0%, #e9ecef 50%, #6c757d 50%, #6c757d ${50 + (joystickValue / JOYSTICK_RANGE) * 50}%, #e9ecef ${50 + (joystickValue / JOYSTICK_RANGE) * 50}%, #e9ecef 100%)`
                        : `linear-gradient(to right, #e9ecef 0%, #e9ecef ${50 + (joystickValue / JOYSTICK_RANGE) * 50}%, #6c757d ${50 + (joystickValue / JOYSTICK_RANGE) * 50}%, #6c757d 50%, #e9ecef 50%, #e9ecef 100%)`
            }} />
        </div>
    );

    if (inline) {
        return (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                {label && <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0 }}>{label}</label>}
                <div style={{ flex: 1 }}>{track}</div>
                {editable ? (
                    <input
                        type="number"
                        value={value}
                        onChange={e => {
                            const n = parseFloat(e.target.value);
                            if (!isNaN(n)) { onChange(Math.max(min, Math.min(max, n))); onCommit?.(); }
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

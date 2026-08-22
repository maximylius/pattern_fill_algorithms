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
}

const JOYSTICK_RANGE = 50;

export const JoystickSlider = memo(function JoystickSlider({
    value, onChange, onCommit, min, max, maxDoublingsPerSec = 2, label, unit = '',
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
                const factor = Math.pow(2, t * maxDoublingsPerSec * dt);
                onChange(Math.max(min, Math.min(max, valueRef.current * factor)));
            }
        }
        lastTimeRef.current = time;
        rafRef.current = requestAnimationFrame(tickRef.current);
    }, [onChange, min, max, maxDoublingsPerSec]);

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

    return (
        <div>
            {label && <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>{label}</label>}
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
            <div style={{ fontSize: '0.72rem', textAlign: 'center' }}>{value.toFixed(value < 10 ? 2 : 0)}{unit}</div>
        </div>
    );
});

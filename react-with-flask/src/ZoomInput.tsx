import { useEffect, useState, useRef, ReactNode, memo, useCallback, useMemo } from 'react';
import { OverlayTrigger, Tooltip, Button } from 'react-bootstrap';
import { FaExpand } from 'react-icons/fa';
import { ZoomContext, useZoom, type ZoomContextType } from './zoomContext';

/** ZoomProvider mounts inside ShapeFooter, below the canvas in the component tree -- P_Shapes.tsx
 *  itself can't call useZoom() directly since it isn't a descendant. Rendered as a ShapeFooter
 *  `children` (which ShapeFooter mounts INSIDE ZoomProvider), this bridges the context's real
 *  setZoom back up to P_Shapes via a plain callback ref, so e.g. a canvas wheel-zoom handler can
 *  drive the same single source of truth the zoom slider uses instead of fighting it. */
export function ZoomBridge({ onReady }: { onReady: (setZoom: ZoomContextType['setZoom']) => void }) {
    const { setZoom } = useZoom();
    useEffect(() => { onReady(setZoom); }, [setZoom, onReady]);
    return null;
}

interface ZoomProviderProps {
    children: ReactNode;
    onZoomChange?: (zoom: number) => void;
}

export default function ZoomProvider({ children, onZoomChange }: ZoomProviderProps) {
    const [zoom, setZoomState] = useState<number>(4);

    // Update --zoom CSS variable when zoom changes
    useEffect(() => {
        document.documentElement.style.setProperty('--zoom', String(zoom));
        onZoomChange?.(zoom);
    }, [zoom, onZoomChange]);

    // Stable setZoom function using useCallback to prevent context value recreation on every render
    const setZoom = useCallback((newZoom: number | ((prev: number) => number)) => {
        setZoomState(prev => {
            const nextZoom = typeof newZoom === 'function' ? newZoom(prev) : newZoom;
            return nextZoom;
        });
    }, []);

    // Memoize context value to prevent unnecessary re-renders of consumers
    const contextValue = useMemo(() => ({ zoom, setZoom }), [zoom, setZoom]);

    return (
        <ZoomContext.Provider value={contextValue}>
            {children}
        </ZoomContext.Provider>
    );
}

// Zoom bounds for the joystick-style rate slider (log-scale range: 0.01x - 100x).
const ZOOM_MIN = 0.01;
const ZOOM_MAX = 100;
// Doublings-per-second of zoom at full joystick deflection (+/-50). Exponential/multiplicative
// scaling per frame keeps the perceived rate sensible across the whole 0.01x-100x log range.
const JOYSTICK_MAX_DOUBLINGS_PER_SEC = 3;
const JOYSTICK_RANGE = 50;

export const ZoomInputUI = memo(function ZoomInputUI({ onFitToShapes }: { onFitToShapes: () => void }) {
    const { zoom, setZoom } = useZoom();
    const [inputValue, setInputValue] = useState<string>('');
    const [joystickValue, setJoystickValue] = useState<number>(0);

    // Mutable refs so the rAF loop always reads the latest joystick position / timestamp
    // without needing to be restarted on every change.
    const joystickValueRef = useRef(0);
    const rafRef = useRef<number | null>(null);
    const lastTimeRef = useRef<number>(0);

    const stopLoop = useCallback(() => {
        if (rafRef.current != null) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        lastTimeRef.current = 0;
    }, []);

    // tickRef lets the rAF loop re-schedule itself without `tick` needing to reference itself
    // before it's declared (and without restarting the loop when `setZoom` identity changes).
    const tickRef = useRef<(time: number) => void>(() => {});

    const tick = useCallback((time: number) => {
        if (lastTimeRef.current) {
            const dt = (time - lastTimeRef.current) / 1000;
            const t = joystickValueRef.current / JOYSTICK_RANGE; // -1..1
            if (t !== 0) {
                const factor = Math.pow(2, t * JOYSTICK_MAX_DOUBLINGS_PER_SEC * dt);
                setZoom(prev => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, prev * factor)));
            }
        }
        lastTimeRef.current = time;
        rafRef.current = requestAnimationFrame(tickRef.current);
    }, [setZoom]);

    useEffect(() => { tickRef.current = tick; }, [tick]);

    const startLoop = useCallback(() => {
        if (rafRef.current == null) {
            rafRef.current = requestAnimationFrame(tickRef.current);
        }
    }, []);

    // Stop the loop on unmount.
    useEffect(() => stopLoop, [stopLoop]);

    const handleJoystickChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const newValue = parseFloat(e.currentTarget.value);
        joystickValueRef.current = newValue;
        setJoystickValue(newValue);
        if (newValue !== 0) {
            startLoop();
        } else {
            stopLoop();
        }
    }, [startLoop, stopLoop]);

    // Snap back to 0 and stop the rAF loop on release, regardless of where the pointer was
    // dragged to (mouse or touch).
    const handleJoystickRelease = useCallback(() => {
        joystickValueRef.current = 0;
        setJoystickValue(0);
        stopLoop();
    }, [stopLoop]);

    const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        setInputValue(e.target.value);
    }, []);

    const handleInputBlur = useCallback((e: React.FocusEvent<HTMLInputElement>) => {
        const v = parseFloat(e.target.value);
        if (!isNaN(v)) setZoom(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, v)));
        setInputValue('');
    }, [setZoom]);

    const handleInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            (e.target as HTMLInputElement).blur();
        }
    }, []);

    return (
        <>
            <div className="vr" />

            <OverlayTrigger placement="top" overlay={<Tooltip>Zoom Out</Tooltip>}>
                <Button variant="outline-secondary" size="sm" onClick={() => setZoom(Math.max(ZOOM_MIN, zoom * 0.9))}>−</Button>
            </OverlayTrigger>
            <div className="zoom-slider-container">
                <input
                    type="range"
                    min={-JOYSTICK_RANGE}
                    max={JOYSTICK_RANGE}
                    step="1"
                    value={joystickValue}
                    onChange={handleJoystickChange}
                    onMouseUp={handleJoystickRelease}
                    onTouchEnd={handleJoystickRelease}
                    onPointerUp={handleJoystickRelease}
                    onKeyUp={handleJoystickRelease}
                    className="zoom-slider zoom-joystick-slider"
                    title={`Zoom rate: ${joystickValue > 0 ? '+' : ''}${joystickValue} (drag away from 0 to zoom, release to stop; current zoom ${zoom.toFixed(2)}x)`}
                />
                <div className="zoom-slider-track" style={{
                    background: joystickValue === 0
                        ? '#e9ecef'
                        : joystickValue > 0
                            ? `linear-gradient(to right, #e9ecef 0%, #e9ecef 50%, #6c757d 50%, #6c757d ${50 + (joystickValue / JOYSTICK_RANGE) * 50}%, #e9ecef ${50 + (joystickValue / JOYSTICK_RANGE) * 50}%, #e9ecef 100%)`
                            : `linear-gradient(to right, #e9ecef 0%, #e9ecef ${50 + (joystickValue / JOYSTICK_RANGE) * 50}%, #6c757d ${50 + (joystickValue / JOYSTICK_RANGE) * 50}%, #6c757d 50%, #e9ecef 50%, #e9ecef 100%)`
                }} />
            </div>
            <OverlayTrigger placement="top" overlay={<Tooltip>Zoom In</Tooltip>}>
                <Button variant="outline-secondary" size="sm" onClick={() => setZoom(Math.min(ZOOM_MAX, zoom * 1.1))}>+</Button>
            </OverlayTrigger>
            <input
                type="number"
                value={inputValue || zoom.toFixed(2)}
                onChange={handleInputChange}
                onBlur={handleInputBlur}
                onKeyDown={handleInputKeyDown}
                className="form-control form-control-sm"
                style={{ width: '64px' }}
                step="any"
            />
            <OverlayTrigger placement="top" overlay={<Tooltip>Fit to Shapes</Tooltip>}>
                <Button variant="outline-secondary" size="sm" onClick={onFitToShapes}><FaExpand /></Button>
            </OverlayTrigger>
        </>
    );
});

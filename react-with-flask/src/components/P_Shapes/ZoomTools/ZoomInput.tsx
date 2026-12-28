import { useEffect, useState, useRef, memo, useCallback } from 'react';
import { OverlayTrigger, Tooltip } from 'react-bootstrap';
import { FaExpand } from 'react-icons/fa';
import { useEditorStore } from '../../../stores/editorStore';
import { ZOOM_MIN, ZOOM_MAX, roundZoomSigFigs } from './zoomBounds';
import { GlassKey } from '../Toolbar/GlassKey';
// Doublings-per-second of zoom at full joystick deflection (+/-50). Exponential/multiplicative
// scaling per frame keeps the perceived rate sensible across the whole 0.01x-100x log range.
const JOYSTICK_MAX_DOUBLINGS_PER_SEC = 3;
const JOYSTICK_RANGE = 50;

export const ZoomInputUI = memo(function ZoomInputUI({ onFitToShapes }: { onFitToShapes: () => void }) {
    const zoom = useEditorStore(s => s.zoom);
    const setZoom = useEditorStore(s => s.setZoom);
    const [inputValue, setInputValue] = useState<string>('');
    const [joystickValue, setJoystickValue] = useState<number>(0);
    // BUG FIX/FEATURE ("show three digits [after the decimal point]... make the decimal digits a
    // lighter shade of grey so they're not so annoying to look at"): a native <input type="number">
    // can't style part of its own text differently -- fixed by overlaying a styled, non-interactive
    // display (integer part normal, decimal part greyed) on top of the real input WHILE IT'S NOT
    // FOCUSED, and showing the plain editable input (unstyled, since it's live text being typed)
    // once focused. `isZoomInputFocused` drives which of the two is shown.
    const [isZoomInputFocused, setIsZoomInputFocused] = useState(false);

    // svg_grid.tsx and every other --zoom-dependent CSS effect (grid dot size, tick opacity,
    // hatch pattern scale) reads this as a plain CSS var, not through React -- keep it synced
    // here since this component is always mounted alongside the canvas.
    useEffect(() => {
        document.documentElement.style.setProperty('--zoom', String(zoom));
    }, [zoom]);

    // ZOOM_MIN/ZOOM_MAX are constants, but this component may mount after CSS has already been
    // evaluated once -- set them once on mount so CSS-only consumers never see the initial
    // (unset) state.
    useEffect(() => {
        document.documentElement.style.setProperty('--min-zoom-level', String(ZOOM_MIN));
        document.documentElement.style.setProperty('--max-zoom-level', String(ZOOM_MAX));
    }, []);

    // Mutable refs so the rAF loop always reads the latest joystick position / timestamp
    // without needing to be restarted on every change.
    const joystickValueRef = useRef(0);
    const rafRef = useRef<number | null>(null);
    const lastTimeRef = useRef<number>(0);
    // DIAGNOSTIC ("its real and affecting the visible zoom the same way... make some form which
    // you can track it... include timestamps"): the zoom field visibly moves in "continuous, then
    // pause, then jump" waves. Logs every tick with a frame counter, elapsed time since the drag
    // started, this frame's own dt, the before/after zoom value, and flags any frame whose dt is
    // more than ~1.5x a normal 60Hz frame (25ms) as a likely dropped-frame stall (console.warn, so
    // it visually stands out from the normal console.log lines in the browser's own color-coding).
    const loopStartRef = useRef(0);
    const frameCountRef = useRef(0);
    // BUG FIX (confirmed live via the diagnostic log: "=== loop started ===" firing MULTIPLE
    // times within one continuous drag, each restart immediately followed by a severe stall --
    // reproduced identically with the grid hidden, ruling out the grid/canvas work entirely as
    // the cause). Root cause: the native <input type="range"> fires spurious value=0 events
    // mid-drag, triggering `stopLoop()`+`startLoop()` in quick succession -- but the OLD `tick`
    // unconditionally rescheduled itself at its own end (`rafRef.current =
    // requestAnimationFrame(tickRef.current)`) regardless of whether `stopLoop` had just nulled
    // `rafRef` out from under it. `cancelAnimationFrame` only prevents a callback that hasn't
    // started yet from firing -- if a `tick` invocation was already executing when `stopLoop` ran,
    // it would finish and reschedule itself anyway, becoming an orphaned extra chain. If
    // `startLoop` then ran again before that orphan noticed, `rafRef.current == null` was true
    // (stopLoop had just cleared it) so a SECOND chain got scheduled on top of the still-alive
    // orphan -- multiple concurrent chains, each independently calling `setZoom` every frame,
    // compounding the effective update rate. Fixed with a generation counter: every `startLoop`
    // call gets its own generation id, and a chain only reschedules itself if it's still the
    // CURRENT generation -- any orphaned chain from a superseded start/stop cycle sees its
    // generation has moved on and self-terminates instead of continuing to run.
    const generationRef = useRef(0);

    const stopLoop = useCallback(() => {
        generationRef.current++; // invalidate any in-flight chain, including ones already dispatched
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
                // BUG FIX ("still changing very fast when using the slider close to the middle"):
                // `t` used to feed straight into the rate formula linearly, so even a slight tilt
                // away from center already produced a noticeable zoom rate. Cubing the magnitude
                // (keeping the sign) reshapes the response curve to stay gentle near the center
                // and ramp up steeply only near full deflection -- full deflection (t=+/-1) still
                // reaches the exact same max rate as before (1^3 = 1), only the in-between feel
                // changes.
                const shapedT = Math.sign(t) * Math.pow(Math.abs(t), 3);
                const factor = Math.pow(2, shapedT * JOYSTICK_MAX_DOUBLINGS_PER_SEC * dt);
                const prevZoom = useEditorStore.getState().zoom;
                // BUG FIX/REVERT: see zoomBounds.ts's own comment -- ZOOM_MAX is a real clamp
                // again (raised to 1e9, not removed) after a live repro found the browser's own
                // SVG rendering breaks down around zoom=1e10-1e11.
                const nextZoom = roundZoomSigFigs(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, prevZoom * factor)));

                const frameIdx = ++frameCountRef.current;
                const elapsedMs = time - loopStartRef.current;
                const dtMs = dt * 1000;
                const isStall = dtMs > 25; // > ~1.5x a normal 60Hz (16.7ms) frame
                const line = `[zoom] #${String(frameIdx).padStart(4)}  t=${elapsedMs.toFixed(0).padStart(6)}ms`
                    + `  dt=${dtMs.toFixed(1).padStart(6)}ms  zoom ${prevZoom.toFixed(4)} -> ${nextZoom.toFixed(4)}`
                    + (isStall ? `  <-- STALL (${(dtMs / 16.67).toFixed(1)}x a normal frame)` : '');
                (isStall ? console.warn : console.log)(line);

                // DIAGNOSTIC ("untie the zoom slider from actually affecting the grid to try
                // exclude that possibility"): flip to `true` to skip the real setZoom call
                // entirely -- nothing downstream (SVG viewbox update, grid redraw, P_Shapes
                // re-render) will ever react to this loop while this is on. If the stalls/warning
                // STILL happen with this flag on, that proves the cause is NOT anything reacting
                // to zoom changes at all (rules out the SVG/grid/P_Shapes entirely). If they
                // disappear, that confirms it IS something downstream of setZoom.
                const DIAGNOSTIC_SKIP_REAL_SETZOOM = false;
                if (!DIAGNOSTIC_SKIP_REAL_SETZOOM) {
                    setZoom(nextZoom);
                }
            }
        }
        lastTimeRef.current = time;
        // Rescheduling itself is now the caller's (startLoop's) job -- see the generation-counter
        // fix above. `tick` just does one frame's worth of work and returns.
    }, [setZoom]);

    const startLoop = useCallback(() => {
        if (rafRef.current != null) return; // already running
        const myGeneration = ++generationRef.current;
        loopStartRef.current = performance.now();
        frameCountRef.current = 0;
        console.log(`%c[zoom] === loop started (gen ${myGeneration}) ===`, 'color:#888; font-weight:bold');

        const step = (time: number) => {
            // Superseded by a newer start/stop cycle -- self-terminate instead of rescheduling,
            // so a stray in-flight frame from a stopped loop can never keep running forever or
            // pile up as a duplicate concurrent chain (see the BUG FIX comment above).
            if (generationRef.current !== myGeneration) return;
            tick(time);
            if (generationRef.current === myGeneration) {
                rafRef.current = requestAnimationFrame(step);
            }
        };
        rafRef.current = requestAnimationFrame(step);
    }, [tick]);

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

    const handleInputFocus = useCallback(() => {
        setIsZoomInputFocused(true);
    }, []);

    const handleInputBlur = useCallback((e: React.FocusEvent<HTMLInputElement>) => {
        const v = parseFloat(e.target.value);
        if (!isNaN(v)) setZoom(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, v)));
        setInputValue('');
        setIsZoomInputFocused(false);
    }, [setZoom]);

    const handleInputKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === 'Enter') {
            (e.target as HTMLInputElement).blur();
        }
    }, []);

    return (
        <>
            {/* ROADMAP (direct ask: "format the zoom out button and the zoom in button as the
                start and end of that button group respectively"): both converted from plain
                react-bootstrap `Button`s to real glass keys, bracketing the (unchanged, still
                plain) joystick slider as one visual group. */}
            <div style={{ display: 'flex', alignItems: 'center' }}>
            {/* BUG FIX (direct catch: "the zoom + and - buttons dont get the same treatment as all
                the other button icons strokes. it should. and the - minus should be disabled when
                zoomed to global min zoom and the plus should be disabled when zoomed to global max
                zoom"): (1) `.glass-indented-button svg, .glass-indented-button > *` (glass.css) only
                matches real child ELEMENTS -- these glyphs were bare text with no wrapping element,
                so neither selector ever matched and they never got the shared icon-grey color/
                drop-shadow treatment every icon-based key gets. Wrapped in a `<span>` so they're a
                real matched child now. (2) `disabled` wired to the actual zoom bound. */}
            <OverlayTrigger placement="top" overlay={<Tooltip>Zoom Out</Tooltip>}>
                <GlassKey size="1.8rem" group="first-h" disabled={zoom <= ZOOM_MIN}
                    onClick={() => setZoom(roundZoomSigFigs(Math.max(ZOOM_MIN, zoom * 0.9)))}><span>−</span></GlassKey>
            </OverlayTrigger>
            <div className="zoom-slider-container" style={{ width: 210, flex: "none" }}>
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
                <GlassKey size="1.8rem" group="last-h" disabled={zoom >= ZOOM_MAX}
                    onClick={() => setZoom(roundZoomSigFigs(Math.min(ZOOM_MAX, zoom * 1.1)))}><span>+</span></GlassKey>
            </OverlayTrigger>
            </div>
            <div style={{ position: 'relative', width: '80px' }}>
                <input
                    type="number"
                    value={inputValue || zoom.toFixed(3)}
                    onChange={handleInputChange}
                    onFocus={handleInputFocus}
                    onBlur={handleInputBlur}
                    onKeyDown={handleInputKeyDown}
                    className="zoom-value-input"
                    style={{ width: '80px', color: isZoomInputFocused ? undefined : 'transparent' }}
                    step="any"
                />
                {!isZoomInputFocused && (() => {
                    const [intPart, decPart] = zoom.toFixed(3).split('.');
                    return (
                        <div className="zoom-value-display" aria-hidden="true">
                            <span>{intPart}</span>
                            <span className="zoom-value-decimals">.{decPart}</span>
                        </div>
                    );
                })()}
            </div>
            <OverlayTrigger placement="top" overlay={<Tooltip>Fit to Shapes</Tooltip>}>
                {/* BUG FIX (ROADMAP: "'fit to shapes' button seems not be working"): `onClick={onFitToShapes}`
                    passed React's click MouseEvent straight through as `fitToShapes`'s own optional
                    `explicitIds?: string[]` parameter -- truthy, so `explicitIds ?? selectedShapeIds.map(...)`
                    picked the event object instead of falling back, then crashed on `.filter is not
                    a function` before ever computing a new zoom/viewBoxCenter. Confirmed live via a
                    Playwright probe (console: `TypeError: (explicitIds ?? ...).filter is not a
                    function`) -- wrapping in a plain arrow function that calls with no arguments
                    fixes it. */}
                <GlassKey size="1.8rem" onClick={() => onFitToShapes()}><FaExpand /></GlassKey>
            </OverlayTrigger>
        </>
    );
});

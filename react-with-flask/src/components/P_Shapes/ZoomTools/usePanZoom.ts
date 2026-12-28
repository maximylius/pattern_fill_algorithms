import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { useEditorStore } from '../../../stores/editorStore';
import { ZOOM_MIN, ZOOM_MAX, roundZoomSigFigs } from './zoomBounds';

/** Wires middle-drag/`pan`-tool panning and wheel-zoom on the drawing area onto the shared
 *  editor store (viewBoxCenter via setters, isPanning) -- extracted verbatim from P_Shapes.tsx's
 *  former inline "Pan and zoom" effect. Reads shapeType from the store directly rather than
 *  taking it as a param, since it's already store-backed and this hook has no other reason to
 *  need a prop from its caller.
 *
 *  BUG FIX ("move that logic outside of P_Shapes" -- a captured performance trace showed the
 *  zoom-joystick's ~200-300ms-per-frame stalls were pure React render/commit cost, not any real
 *  work): this hook is called directly inside `P_Shapes.tsx`'s own function body, not from a
 *  separate component -- a hook has no render scope of its own, so subscribing to `zoom`/
 *  `viewBoxCenter` HERE forced the entire ~4,400-line `P_Shapes.tsx` tree to re-render on every
 *  60Hz zoom tick, same as if the subscription had been written directly in `P_Shapes.tsx`. The
 *  only consumer of those two values was the SVG-viewbox-sync effect below (every other handler
 *  in this file reads `drawInstance.current.viewbox()` imperatively, never the closure values) --
 *  moved out into `SvgViewboxSync.tsx`, a tiny real component with its own subscription, rendered
 *  once from `P_Shapes.tsx`'s JSX instead of called as a hook from its body. */
export function usePanZoom(drawingAreaRef: RefObject<HTMLDivElement | null>, drawInstance: RefObject<Svg | null>) {
    const isPanning = useEditorStore(s => s.isPanning);
    const setIsPanning = useEditorStore(s => s.setIsPanning);
    const setViewBoxCenter = useEditorStore(s => s.setViewBoxCenter);
    const setZoom = useEditorStore(s => s.setZoom);
    const shapeType = useEditorStore(s => s.shapeType);
    // Draw owns the left-drag on the canvas for the smart-shape tool; Manual and Stamp leave it to panning (Stamp
    // only reacts to a clean click, see useShapeInsertGestures.ts).
    const smartDrivesCanvas = useEditorStore(s => s.shapeInsertMode === 'draw');
    const panStartRef = useRef<{ x: number; y: number } | null>(null);
    // ROADMAP ("lets add the pinch gesture for zooming... prevent the default behavior for the
    // pinch gesture"): two-finger touch state -- the distance between the two touches drives zoom
    // (same "zoom around a fixed screen point" math the wheel handler's ctrl+scroll branch already
    // uses, just re-anchored every frame at the CURRENT pinch midpoint), and the midpoint's own
    // movement between frames rides along for free as a side effect of always pivoting around the
    // live midpoint -- no separate two-finger-pan branch needed, matching how a mouse-wheel-zoom
    // tick already both zooms AND implicitly re-centers on wherever the cursor currently is.
    const lastPinchDistRef = useRef<number | null>(null);
    // ROADMAP (direct ask, pan-mode redesign: "how do other softwares implement it... i want to
    // pan mid-edit... but this interferes with draw tools... how can users without a mouse pan"):
    // held-Space temporary pan, the industry-standard solution (Photoshop/Illustrator/Figma/
    // Blender all use it) -- works with any pointer (mouse, trackpad, pen, touch) since it's
    // keyboard-gated, not device-gated, and it's a MODAL OVERRIDE rather than a tool switch, so it
    // never touches `shapeType` and can't disturb whatever tool/mid-edit-state was active.
    // Deliberately only takes effect when the mouse is NOT already down (matches Illustrator, not
    // Photoshop's "space mid-drag" variant) -- simpler and unambiguous: an in-progress draw/vertex/
    // handle drag's own mousemove math is never asked to also account for a live pan happening
    // underneath it.
    const isSpacePressedRef = useRef(false);

    useEffect(() => {
        const isTypingTarget = (target: EventTarget | null): boolean => {
            const el = target as HTMLElement | null;
            if (!el) return false;
            const tag = el.tagName;
            return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
        };
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.code !== 'Space' || e.repeat || isTypingTarget(e.target)) return;
            e.preventDefault(); // stop the page from scrolling
            isSpacePressedRef.current = true;
            // ROADMAP (direct ask: "make that cursor change"): reactive (not just the ref above)
            // so P_Shapes.tsx's cursor style can show "grab" the instant Space is held, before the
            // drag even starts -- same signal `isPanning`/"grabbing" already gives once it does.
            useEditorStore.getState().setIsSpacePanArmed(true);
        };
        const handleKeyUp = (e: KeyboardEvent) => {
            if (e.code !== 'Space') return;
            isSpacePressedRef.current = false;
            useEditorStore.getState().setIsSpacePanArmed(false);
        };
        window.addEventListener('keydown', handleKeyDown);
        window.addEventListener('keyup', handleKeyUp);
        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            window.removeEventListener('keyup', handleKeyUp);
        };
    }, []);

    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;

        // Held-Space pan needs to preempt whatever tool-specific mousedown handler would otherwise
        // fire for the SAME gesture (draw tools, vertex/handle drags, ...) -- registered in the
        // CAPTURE phase (fires before any bubble-phase listener on this element or its
        // descendants) with `stopPropagation`, so it wins regardless of the other handlers' own
        // registration order, without needing to touch any of them individually.
        const handleSpacePanMouseDown = (e: MouseEvent) => {
            if (!isSpacePressedRef.current || e.button !== 0) return;
            if (useEditorStore.getState().isPaintingDetailMap) return;
            e.preventDefault();
            e.stopPropagation();
            setIsPanning(true);
            panStartRef.current = { x: e.clientX, y: e.clientY };
        };
        drawingArea.addEventListener('mousedown', handleSpacePanMouseDown, { capture: true });

        const handleMouseDown = (e: MouseEvent) => {
            if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
            const isMiddleButton = e.button === 1;
            // ROADMAP ("when [Smart Shape/Module/Lattice/Pattern/Text, i.e. P_Shapes.tsx's
            // PANEL_TOOL_KINDS] are active that do not have canvas interaction, the pan tool
            // shall become active"): these 5 "panel tool" shapeTypes have no canvas drag
            // interaction of their own (config-panel-only) -- left-drag now pans for them too,
            // same as if Pan were literally selected, without actually reassigning `shapeType`
            // away from whichever panel tool is tracked as active (that tracking is read
            // elsewhere -- panel visibility gating, `lastRealToolRef` -- and must stay accurate).
            const isPanelToolWithNoCanvasInteraction = ['smart', 'module', 'pattern', 'text-tool'].includes(shapeType)
                && !(shapeType === 'smart' && smartDrivesCanvas);
            const shouldPan = isMiddleButton || shapeType === 'pan' || isPanelToolWithNoCanvasInteraction;
            // ROADMAP: Detail Map painted directly on the main canvas -- panning must stay off
            // while actively painting, or a stray middle-click/Pan-tool drag mid-stroke would
            // yank the canvas out from under the brush.
            if (!shouldPan || useEditorStore.getState().isPaintingDetailMap) return;
            e.preventDefault();
            setIsPanning(true);
            panStartRef.current = { x: e.clientX, y: e.clientY };
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (!isPanning || !panStartRef.current) return;
            const rect = drawingArea.getBoundingClientRect();
            const vb = drawInstance.current!.viewbox();
            const deltaX = e.clientX - panStartRef.current.x;
            const deltaY = e.clientY - panStartRef.current.y;
            setViewBoxCenter(prev => ({
                x: prev.x - (deltaX / rect.width) * vb.width,
                y: prev.y - (deltaY / rect.height) * vb.height,
            }));
            panStartRef.current = { x: e.clientX, y: e.clientY };
        };

        const handleMouseUp = () => {
            setIsPanning(false);
            panStartRef.current = null;
        };

        // ROADMAP (pan-mode redesign, direct ask -- confirmed via discussion: "is flipping plain-
        // scroll-to-pan acceptable... yes, adopt the Figma convention"): plain wheel now PANS
        // (reads BOTH deltaX and deltaY, so a horizontal two-finger trackpad swipe works too --
        // the old handler only ever read deltaY, silently dropping any horizontal component);
        // ctrl/cmd+scroll ZOOMS (unchanged zoom math otherwise). Matches Figma/Illustrator/
        // Photoshop and every browser's own native scroll-vs-ctrl+scroll-zoom split -- deliberately
        // NOT trying to detect "is this actually a trackpad" (unreliable across browsers/OS, and
        // unnecessary once the convention no longer depends on knowing).
        // Shared "zoom by `factor`, pivoted around the screen point (clientX, clientY)" math --
        // the wheel handler's ctrl+scroll branch and the two-finger pinch handler below both pivot
        // around a live screen point every tick/frame, just with a different factor source (wheel
        // delta vs. touch-distance ratio).
        const zoomAroundPoint = (factor: number, clientX: number, clientY: number) => {
            const rect = drawingArea.getBoundingClientRect();
            const vb = drawInstance.current!.viewbox();
            // Derived from the SVG's own live viewbox (vbSize = 10000 / zoom, same relationship
            // used everywhere else) rather than the --zoom CSS var, so this stays correct even if
            // a render hasn't flushed the CSS var write yet.
            const currentZoom = 10000 / vb.width;
            // BUG FIX ("max zoom is still 1k not 100k... there should be one single JS constant
            // that informs both the CSS and the zoom controls"): this used to hardcode its OWN
            // separate copy of the bounds (0.01/1000), stale ever since ZoomInput.tsx's own
            // ZOOM_MIN/ZOOM_MAX had already moved past those values -- the scroll wheel silently
            // couldn't reach the manual zoom input's own max. Now imports the shared
            // `zoomBounds.ts` constants directly, the only real fix for "one single source of
            // truth" (a comment claiming they "match" isn't the same as actually sharing one
            // constant -- this file's copy had already drifted out of sync once before this fix).
            // BUG FIX/REVERT: see zoomBounds.ts's own comment -- ZOOM_MAX is a real clamp again
            // (raised to 1e9, not removed).
            const newZoom = roundZoomSigFigs(Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, currentZoom * factor)));
            const newVbSize = 10000 / newZoom;
            const mouseX = clientX - rect.left;
            const mouseY = clientY - rect.top;
            const svgMouseX = vb.x + (mouseX / rect.width) * vb.width;
            const svgMouseY = vb.y + (mouseY / rect.height) * vb.height;
            const newCenter = {
                x: svgMouseX + newVbSize * (0.5 - mouseX / rect.width),
                y: svgMouseY + newVbSize * (0.5 - mouseY / rect.height),
            };
            setViewBoxCenter(newCenter);
            // zoom lives in the shared editor store now, so this single setZoom call is picked
            // up by the viewbox-sync effect in P_Shapes.tsx, the zoom slider, and every
            // --zoom-dependent CSS effect (grid dot size, tick opacity, hatch pattern scale) --
            // one source of truth, no separate bridge needed.
            setZoom(newZoom);
        };

        const handleWheel = (e: WheelEvent) => {
            e.preventDefault();
            if (!e.ctrlKey && !e.metaKey) {
                // Plain scroll = pan. World-units-per-screen-pixel from the CURRENT viewbox (vb is
                // always square in this app -- vbSize used for both width/height -- so one ratio
                // would do, but computed per-axis for clarity/robustness regardless). Sign matches
                // ordinary page-scroll semantics (scroll down/right reveals content below/to the
                // right), not the "grab and drag" sign `handleMouseMove` above uses.
                const rect = drawingArea.getBoundingClientRect();
                const vb = drawInstance.current!.viewbox();
                const worldPerPxX = vb.width / rect.width;
                const worldPerPxY = vb.height / rect.height;
                setViewBoxCenter(prev => ({
                    x: prev.x + e.deltaX * worldPerPxX,
                    y: prev.y + e.deltaY * worldPerPxY,
                }));
                return;
            }
            zoomAroundPoint(Math.pow(1.1, -e.deltaY / 100), e.clientX, e.clientY);
        };

        // Two-finger touch pinch = zoom, pivoted around the pinch midpoint every frame (see
        // `zoomAroundPoint`'s own doc comment for why that also covers panning the pinch performs
        // by moving its midpoint, with no separate branch needed). `touchmove`'s `preventDefault`
        // is the actual fix for the direct ask ("prevent the default behavior for the pinch
        // gesture") -- without it, the BROWSER's own native page-zoom pinch fires alongside this
        // one, fighting it and zooming the whole page instead of just the canvas.
        const touchDist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
        const touchMid = (t: TouchList) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
        const handleTouchStart = (e: TouchEvent) => {
            if (e.touches.length !== 2) return;
            e.preventDefault();
            lastPinchDistRef.current = touchDist(e.touches);
        };
        const handleTouchMove = (e: TouchEvent) => {
            if (e.touches.length !== 2 || lastPinchDistRef.current === null) return;
            e.preventDefault();
            const newDist = touchDist(e.touches);
            const factor = newDist / lastPinchDistRef.current;
            lastPinchDistRef.current = newDist;
            const mid = touchMid(e.touches);
            zoomAroundPoint(factor, mid.x, mid.y);
        };
        const handleTouchEnd = (e: TouchEvent) => {
            if (e.touches.length < 2) lastPinchDistRef.current = null;
        };

        // BUG FIX (direct ask: "when i pan and i have pop up windows in the way and i hold mouse
        // down over the canvas and mouseup when over a pop up then the end of the pan movement is
        // not registering... also when panning with mouse down on canvas and mouse move over the
        // pop up it does not register"): `mousemove`/`mouseup` used to be scoped to `drawingArea`
        // -- a floating panel is a SIBLING of the canvas div, not a descendant, so once the cursor
        // crosses onto one mid-drag, the canvas element never receives the event at all: the pan
        // silently freezes mid-drag, and releasing the button over a panel leaves `isPanning`
        // stuck true forever (no mouseup ever reaches the canvas to clear it). `window` receives
        // the event regardless of which element it's currently over. `mousedown` correctly stays
        // canvas-scoped -- a pan must still only START on the actual canvas.
        drawingArea.addEventListener('mousedown', handleMouseDown);
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
        drawingArea.addEventListener('wheel', handleWheel, { passive: false });
        drawingArea.addEventListener('touchstart', handleTouchStart, { passive: false });
        drawingArea.addEventListener('touchmove', handleTouchMove, { passive: false });
        drawingArea.addEventListener('touchend', handleTouchEnd);
        drawingArea.addEventListener('touchcancel', handleTouchEnd);

        return () => {
            drawingArea.removeEventListener('mousedown', handleSpacePanMouseDown, { capture: true });
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            drawingArea.removeEventListener('wheel', handleWheel);
            drawingArea.removeEventListener('touchstart', handleTouchStart);
            drawingArea.removeEventListener('touchmove', handleTouchMove);
            drawingArea.removeEventListener('touchend', handleTouchEnd);
            drawingArea.removeEventListener('touchcancel', handleTouchEnd);
        };
    }, [isPanning, shapeType, smartDrivesCanvas, setIsPanning, setViewBoxCenter, setZoom, drawingAreaRef, drawInstance]);
}

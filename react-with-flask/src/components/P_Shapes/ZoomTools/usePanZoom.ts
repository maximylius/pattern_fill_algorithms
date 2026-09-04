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
    const panStartRef = useRef<{ x: number; y: number } | null>(null);

    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;

        const handleMouseDown = (e: MouseEvent) => {
            if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
            const isMiddleButton = e.button === 1;
            const shouldPan = isMiddleButton || shapeType === 'pan';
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

        const handleWheel = (e: WheelEvent) => {
            e.preventDefault();
            const factor = Math.pow(1.1, -e.deltaY / 100);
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
            const mouseX = e.clientX - rect.left;
            const mouseY = e.clientY - rect.top;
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

        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('mousemove', handleMouseMove);
        drawingArea.addEventListener('mouseup', handleMouseUp);
        drawingArea.addEventListener('wheel', handleWheel, { passive: false });

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            drawingArea.removeEventListener('mousemove', handleMouseMove);
            drawingArea.removeEventListener('mouseup', handleMouseUp);
            drawingArea.removeEventListener('wheel', handleWheel);
        };
    }, [isPanning, shapeType, setIsPanning, setViewBoxCenter, setZoom, drawingAreaRef, drawInstance]);
}

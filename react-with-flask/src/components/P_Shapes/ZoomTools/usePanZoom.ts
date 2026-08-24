import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { useEditorStore } from '../../../stores/editorStore';

/** Wires middle-drag/`pan`-tool panning and wheel-zoom on the drawing area onto the shared
 *  editor store (zoom, viewBoxCenter, isPanning) -- extracted verbatim from P_Shapes.tsx's
 *  former inline "Pan and zoom" effect. Reads shapeType from the store directly rather than
 *  taking it as a param, since it's already store-backed and this hook has no other reason to
 *  need a prop from its caller. */
export function usePanZoom(drawingAreaRef: RefObject<HTMLDivElement | null>, drawInstance: RefObject<Svg | null>) {
    const zoom = useEditorStore(s => s.zoom);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const isPanning = useEditorStore(s => s.isPanning);
    const setIsPanning = useEditorStore(s => s.setIsPanning);
    const setViewBoxCenter = useEditorStore(s => s.setViewBoxCenter);
    const setZoom = useEditorStore(s => s.setZoom);
    const shapeType = useEditorStore(s => s.shapeType);
    const panStartRef = useRef<{ x: number; y: number } | null>(null);

    // Keeps the SVG's actual viewbox in sync with the store's zoom/viewBoxCenter -- the single
    // source of truth every other zoom/pan consumer (this hook's own handlers, the zoom slider,
    // fit-to-shapes, ...) writes to instead of touching the viewbox imperatively themselves.
    useEffect(() => {
        if (drawInstance.current) {
            const vbSize = 10000 / zoom;
            drawInstance.current.viewbox(
                viewBoxCenter.x - vbSize / 2,
                viewBoxCenter.y - vbSize / 2,
                vbSize,
                vbSize,
            );
        }
    }, [zoom, viewBoxCenter, drawInstance]);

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
            // Bounds match ZoomInput.tsx's ZOOM_MIN/ZOOM_MAX (0.01/1000) -- this used to clamp to
            // a much lower 20 here, an inconsistency where the scroll wheel couldn't even reach
            // the manual zoom input's own max.
            const newZoom = Math.max(0.01, Math.min(1000, currentZoom * factor));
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

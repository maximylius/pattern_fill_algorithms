import { useEffect, useRef, useState } from 'react';
import type { Svg } from '@svgdotjs/svg.js';

/** Mechanical extraction out of `P_Shapes.tsx` (ROADMAP: "continue refactoring P_Shapes into
 *  smaller components") -- the two "click the canvas to pick a world-space point" interactions
 *  (custom rotation-center pick for the Transform bbox overlay, and the generic anchor-pick used
 *  by `SmartShapeForm`/lattice/module panels via `onStartAnchorPick`) share the identical
 *  mechanism: arm a one-shot capture-phase click listener on the drawing area, convert the click
 *  through the SVG's own `getScreenCTM()` inverse (works correctly regardless of pan/zoom, since
 *  pan is a viewBox shift, not a transform on the shapes), deliver the point, then disarm. No
 *  behavior change from the original inline effects -- same event capture/priority, same cursor
 *  handling, same one-shot semantics. */
export function useCanvasPointPick(
    drawInstance: React.MutableRefObject<Svg | null>,
    drawingAreaRef: React.RefObject<HTMLDivElement | null>,
    onPickRotCenter: (pt: [number, number]) => void,
) {
    const [pickingRotCenter, setPickingRotCenter] = useState(false);
    const [pickingAnchor, setPickingAnchor] = useState(false);
    const anchorPickCallbackRef = useRef<((x: number, y: number) => void) | null>(null);

    // SVG click handler for picking a custom rotation center
    useEffect(() => {
        if (!pickingRotCenter || !drawInstance.current || !drawingAreaRef.current) return;
        const svgEl = drawInstance.current.node as SVGSVGElement;
        const drawingArea = drawingAreaRef.current;
        const handler = (e: MouseEvent) => {
            e.stopPropagation();
            e.preventDefault();
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgPt = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            onPickRotCenter([svgPt.x, svgPt.y]);
            setPickingRotCenter(false);
        };
        // Use capture so we intercept before any bubbling handlers (selection, drawing, etc.)
        drawingArea.addEventListener('click', handler, { capture: true, once: true });
        return () => drawingArea.removeEventListener('click', handler, { capture: true });
    }, [pickingRotCenter, drawInstance, drawingAreaRef, onPickRotCenter]);

    // SVG click handler for picking an anchor point for SmartShapeForm
    useEffect(() => {
        if (!pickingAnchor || !drawInstance.current || !drawingAreaRef.current) return;
        const svgEl = drawInstance.current.node as SVGSVGElement;
        const drawingArea = drawingAreaRef.current;
        drawingArea.style.cursor = 'crosshair';
        const handler = (e: MouseEvent) => {
            e.stopPropagation();
            e.preventDefault();
            drawingArea.style.cursor = '';
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            // Pan is implemented by shifting the <svg>'s own viewBox attribute (not a transform on
            // the shapes), so getScreenCTM().inverse() already resolves the click to the correct
            // absolute world coordinate -- shapes' own rings/anchor live in that same persistent
            // world space regardless of pan. Subtracting viewBoxCenter here (as this used to)
            // double-corrected for the pan offset: clicking the true world origin (0,0) after
            // panning away from center computed (-viewBoxCenter.x, -viewBoxCenter.y) instead of
            // (0,0) -- exactly the reported "treats canvas-middle as (0,0) regardless of pan" bug.
            const svgPt = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            anchorPickCallbackRef.current?.(
                Math.round(svgPt.x),
                Math.round(svgPt.y),
            );
            anchorPickCallbackRef.current = null;
            setPickingAnchor(false);
        };
        drawingArea.addEventListener('click', handler, { capture: true, once: true });
        return () => {
            drawingArea.removeEventListener('click', handler, { capture: true });
            drawingArea.style.cursor = '';
        };
    }, [pickingAnchor, drawInstance, drawingAreaRef]);

    const onStartAnchorPick = (callback: (x: number, y: number) => void) => {
        anchorPickCallbackRef.current = callback;
        setPickingAnchor(true);
    };
    // ROADMAP: clicking a "Pick" button a second time (while it reads "picking…") should cancel
    // pick mode instead of silently re-arming an equivalent listener -- previously there was no
    // way to back out of pick mode at all short of actually clicking the canvas.
    const onCancelAnchorPick = () => {
        anchorPickCallbackRef.current = null;
        setPickingAnchor(false);
    };

    return {
        pickingRotCenter, onStartPickCenter: () => setPickingRotCenter(true),
        pickingAnchor, onStartAnchorPick, onCancelAnchorPick,
    };
}

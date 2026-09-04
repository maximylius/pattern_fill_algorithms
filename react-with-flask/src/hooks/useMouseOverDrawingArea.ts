import { useEffect, useRef, useState, type RefObject } from 'react';

/** Tracks whether the mouse is currently over the drawing area. Returns a REF (no re-render --
 *  consumed by arrow-key shape-nudge/canvas-pan logic elsewhere in P_Shapes.tsx) as the primary
 *  value, plus a reactive `boolean` twin for consumers that DO need to re-render on hover change
 *  (e.g. `BrushTipPreviewOverlay.tsx` hiding itself while the mouse is over the canvas -- ROADMAP:
 *  "that preview shall only be shown we the mouse is not hovering over the canvas anyway"). Both
 *  update from the exact same listeners on the drawing-area DIV (not the inner `<svg>`, whose own
 *  `pointer-events` gets toggled to `none` while a draw tool is active -- listening there instead
 *  would silently stop firing exactly when a tool like Brush is in use, the main case this exists
 *  for). Extracted verbatim out of P_Shapes.tsx as part of the "pull inline state/handlers out
 *  into category folders" pass; kept in `hooks/` (not a category folder) since it's a generic
 *  canvas-interaction concern, same precedent as `useCanvasPointPick.ts`. */
export function useMouseOverDrawingArea(drawingAreaRef: RefObject<HTMLElement | null>) {
    const mouseOverDrawingArea = useRef(false);
    const [mouseOverDrawingAreaState, setMouseOverDrawingAreaState] = useState(false);
    useEffect(() => {
        const el = drawingAreaRef.current;
        if (!el) return;
        const enter = () => { mouseOverDrawingArea.current = true; setMouseOverDrawingAreaState(true); };
        const leave = () => { mouseOverDrawingArea.current = false; setMouseOverDrawingAreaState(false); };
        el.addEventListener('mouseenter', enter);
        el.addEventListener('mouseleave', leave);
        return () => {
            el.removeEventListener('mouseenter', enter);
            el.removeEventListener('mouseleave', leave);
        };
    }, [drawingAreaRef]);
    return { ref: mouseOverDrawingArea, isOver: mouseOverDrawingAreaState };
}

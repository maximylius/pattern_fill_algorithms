import { useEffect } from 'react';
import type { Svg } from '@svgdotjs/svg.js';

/** Mechanical extraction out of `P_Shapes.tsx` (ROADMAP: "continue refactoring P_Shapes into
 *  smaller components") -- tracks the cursor's SVG-space coordinates and writes them directly
 *  into a `<span>` ref's `textContent`, bypassing React state/re-render entirely since this needs
 *  to update on every `mousemove` (`ShapeFooter.tsx`'s coordinate readout). No behavior change
 *  from the original inline effect. */
export function useCursorPositionDisplay(
    drawingAreaRef: React.RefObject<HTMLDivElement | null>,
    drawInstance: React.MutableRefObject<Svg | null>,
    cursorPosRef: React.RefObject<HTMLSpanElement | null>,
) {
    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;
        const handler = (e: MouseEvent) => {
            const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
            if (!svgEl || !cursorPosRef.current) return;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgPt = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            cursorPosRef.current.textContent = `${Math.round(svgPt.x)}, ${Math.round(svgPt.y)}`;
        };
        const clearHandler = () => { if (cursorPosRef.current) cursorPosRef.current.textContent = ''; };
        drawingArea.addEventListener('mousemove', handler);
        drawingArea.addEventListener('mouseleave', clearHandler);
        return () => {
            drawingArea.removeEventListener('mousemove', handler);
            drawingArea.removeEventListener('mouseleave', clearHandler);
        };
    }, [drawingAreaRef, drawInstance, cursorPosRef]);
}

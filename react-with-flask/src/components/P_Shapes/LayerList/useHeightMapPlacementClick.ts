import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { useHeightMapAddLayerRequests } from '../../../stores/heightMapAddLayerRequests';
import { snapPointToGrid } from '../utils/snapToGrid';

/** Direct ask ("currently the insert shape in the heighmap inserts it automatically but instead
 *  the user should select a shape and then insert it by clicking onto the canvas"): while
 *  `heightMapAddLayerRequests.ts`'s `armedPlacement` is set (a "+ Sphere"/etc. button was clicked
 *  in the separate Add-Shape panel), arms a one-shot capture-phase click listener on the drawing
 *  area -- same "arm once, resolve on the next real click, disarm" shape `useChainShapePicker.ts`
 *  already uses for picking an EXISTING shape, just resolving a raw world COORDINATE here instead
 *  of walking the DOM to find a shape id (getCoords mirrors `useHeightBrushDrawing.ts`'s own
 *  identical SVG-point conversion). Lives in `P_Shapes.tsx`'s own tree (not the Add-Shape panel
 *  itself) because that's the one place with real `drawingAreaRef`/`drawInstance` access -- the
 *  Add-Shape panel is a separate `FloatingPanel` instance with no canvas access of its own. */
export function useHeightMapPlacementClick(
    drawingAreaRef: RefObject<HTMLDivElement | null>,
    drawInstance: RefObject<Svg | null>,
) {
    const armedPlacement = useHeightMapAddLayerRequests(s => s.armedPlacement);
    const clearArmedPlacement = useHeightMapAddLayerRequests(s => s.clearArmedPlacement);
    const requestAddLayer = useHeightMapAddLayerRequests(s => s.requestAddLayer);

    useEffect(() => {
        if (!armedPlacement || !drawingAreaRef.current || !drawInstance.current) return;
        const drawingArea = drawingAreaRef.current;
        const { compositeId, kind, preset, sizeOverrides, transform } = armedPlacement;

        const handler = (e: MouseEvent) => {
            e.stopPropagation();
            e.preventDefault();
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX; pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            const [x, y] = snapPointToGrid([svgP.x, svgP.y]) as [number, number];
            requestAddLayer(compositeId, kind, preset, { x, y }, sizeOverrides, transform);
            clearArmedPlacement();
        };
        drawingArea.addEventListener('click', handler, { capture: true, once: true });
        return () => drawingArea.removeEventListener('click', handler, { capture: true });
    }, [armedPlacement, drawingAreaRef, drawInstance, requestAddLayer, clearArmedPlacement]);
}

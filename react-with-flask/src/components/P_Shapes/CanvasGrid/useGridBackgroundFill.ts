import { useEffect, type RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';

/** Toggles the drawing SVG's own background fill (white when the grid is hidden, none/transparent
 *  when it's shown so the grid overlay canvas underneath is visible) -- extracted verbatim out of
 *  P_Shapes.tsx as part of the "pull inline state/handlers out into category folders" pass. */
export function useGridBackgroundFill(drawInstance: RefObject<Svg | null>, showGrid: boolean) {
    useEffect(() => {
        if (!drawInstance.current) return;
        if (!showGrid) {
            drawInstance.current.fill('#ffffff');
        } else {
            drawInstance.current.fill('none');
        }
    }, [drawInstance, showGrid]);
}

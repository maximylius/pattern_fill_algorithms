import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { useEditorStore } from '../../../stores/editorStore';

interface SvgViewboxSyncProps {
    drawInstance: RefObject<Svg | null>;
}

/** Keeps the SVG's actual viewbox in sync with the store's zoom/viewBoxCenter -- the single
 *  source of truth every other zoom/pan consumer (usePanZoom.ts's own handlers, the zoom slider,
 *  fit-to-shapes, ...) writes to instead of touching the viewbox imperatively themselves.
 *
 *  BUG FIX ("move that logic outside of P_Shapes"): this effect used to live inside
 *  `usePanZoom.ts`, a hook called directly from `P_Shapes.tsx`'s own function body -- since a
 *  hook has no render scope of its own, subscribing to `zoom`/`viewBoxCenter` there forced the
 *  entire ~4,400-line `P_Shapes.tsx` tree to re-render on every 60Hz zoom-joystick tick (confirmed
 *  via a captured Chrome performance trace: ~200-300ms of pure React render/commit cost per tick,
 *  while this SVG.js `.viewbox()` call itself measured ~0.1ms). A real, separate component with
 *  its own subscription re-renders in isolation -- rendered once from `P_Shapes.tsx`'s JSX,
 *  returns null (no visual output, this is a pure side-effect component). Named
 *  performance.mark()/measure() calls kept from the original diagnostic pass -- harmless and
 *  still useful if this ever needs re-profiling. */
export default function SvgViewboxSync({ drawInstance }: SvgViewboxSyncProps) {
    const zoom = useEditorStore(s => s.zoom);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);

    useEffect(() => {
        if (drawInstance.current) {
            performance.mark('svg-viewbox-update-start');
            const vbSize = 10000 / zoom;
            drawInstance.current.viewbox(
                viewBoxCenter.x - vbSize / 2,
                viewBoxCenter.y - vbSize / 2,
                vbSize,
                vbSize,
            );
            performance.mark('svg-viewbox-update-end');
            performance.measure('svg-viewbox-update', 'svg-viewbox-update-start', 'svg-viewbox-update-end');
        }
    }, [zoom, viewBoxCenter, drawInstance]);

    return null;
}

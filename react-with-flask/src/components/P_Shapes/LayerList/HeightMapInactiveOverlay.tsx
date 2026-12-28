import { createPortal } from 'react-dom';
import { useLayoutEffect, useRef } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { CHECKERBOARD_STYLE } from '../../ColorSwatchPicker';

interface Props {
    svgRef: SVGSVGElement;
    bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

/** Direct ask ("when the height layer is active: we need to see where the height layer is active.
 *  for this purpose when active it should show a grey checkerboard pattern over the area where
 *  its not active"), corrected per direct follow-up ("we have the checkerboard pattern option
 *  available as the shapes layer background already. cant you reuse that?") -- an earlier version
 *  hand-rolled its own SVG `<pattern>` checkerboard (and got the tile-size math wrong to boot, see
 *  git history); this reuses `ColorSwatchPicker.tsx`'s existing `CHECKERBOARD_STYLE` (the same
 *  grey/white CSS checkerboard already used for "this color is transparent" swatches) directly, as
 *  a plain HTML div positioned over the drawing area rather than a second implementation.
 *
 *  Positioned as `position: fixed` (not a portal into the SVG itself, since `CHECKERBOARD_STYLE`
 *  is a CSS `background-image`, not SVG paint), sized to the SVG's own live `getBoundingClientRect`
 *  so it never paints over the header/toolbar chrome outside the actual canvas, with a `clip-path`
 *  polygon (evenodd fill rule) punching out exactly the active layer's own `bounds` rect (converted
 *  to screen space via `getScreenCTM`, the same technique every drag handler / `BoundingBoxOverlay`
 *  here already uses) -- so the checkerboard only ever covers the area OUTSIDE that rect. Recomputed
 *  in a `useLayoutEffect` keyed on zoom/viewBoxCenter, same "read the CTM after the tick's real DOM
 *  write, not during render" convention `useLiveScreenHandles.ts` documents the reasoning for. */
export default function HeightMapInactiveOverlay({ svgRef, bounds }: Props) {
    const zoom = useEditorStore(s => s.zoom);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const divRef = useRef<HTMLDivElement | null>(null);

    useLayoutEffect(() => {
        const el = divRef.current;
        const ctm = svgRef.getScreenCTM();
        if (!el || !ctm) return;
        const canvasRect = svgRef.getBoundingClientRect();
        const pt = svgRef.createSVGPoint();
        const toScreen = (x: number, y: number) => { pt.x = x; pt.y = y; return pt.matrixTransform(ctm); };
        const p1 = toScreen(bounds.minX, bounds.minY);
        const p2 = toScreen(bounds.maxX, bounds.maxY);
        const x1 = Math.min(p1.x, p2.x) - canvasRect.left, x2 = Math.max(p1.x, p2.x) - canvasRect.left;
        const y1 = Math.min(p1.y, p2.y) - canvasRect.top, y2 = Math.max(p1.y, p2.y) - canvasRect.top;
        el.style.left = `${canvasRect.left}px`;
        el.style.top = `${canvasRect.top}px`;
        el.style.width = `${canvasRect.width}px`;
        el.style.height = `${canvasRect.height}px`;
        el.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, `
            + `${x1}px ${y1}px, ${x1}px ${y2}px, ${x2}px ${y2}px, ${x2}px ${y1}px, ${x1}px ${y1}px)`;
    }, [zoom, viewBoxCenter, bounds, svgRef]);

    return createPortal(
        <div ref={divRef} style={{ position: 'fixed', pointerEvents: 'none', zIndex: 1, ...CHECKERBOARD_STYLE }} />,
        document.body
    );
}

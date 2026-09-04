import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { getPreparedTip, type LinePenOptions } from '../utils/line-polygon';

interface BrushTipPreviewOverlayProps {
    svgRef: SVGSVGElement;
    show: boolean;
    center: { x: number; y: number };
    linePenOptions: LinePenOptions;
}

/** ROADMAP: "when the mouse is in the brush tool configuration panel the current brush tip shall
 *  be visible in the center of the svg s.t. you can immediately see how its size etc changes" --
 *  a static preview of the brush tip centered on the canvas while the brush config menu is open.
 *  Not a live cursor-follow preview (that's a different, bigger ask) — just enough to see
 *  size/shape/rotation changes immediately without having to draw a test stroke.
 *
 *  BUG FIX ("when the tip is super tiny compared to zoom level it starts to fill the full screen
 *  in the edgecolor... more consistent if the preview tip just looks like the tip does when using
 *  it (same yellow style)"): this used to render a dashed blue outline sized via
 *  `calc(2px / var(--zoom, 1))` -- a CONSTANT on-screen pixel width, deliberately independent of
 *  the tip's own geometry so the dashed border stays visible at any zoom. That's exactly backwards
 *  for a tiny tip at extreme zoom: the tip's own SVG-space size shrinks with the view like any
 *  real geometry, but this stroke's world-space width does NOT shrink the same way, so at the
 *  zoom/size combination the ROADMAP item describes, the border's own width can end up many times
 *  larger than the tip polygon it's meant to outline. Switched to matching the ACTUAL live
 *  cursor-follow tip preview drawn during a real brush stroke (`useLineBrushDrawing.ts`'s
 *  `tipPreviewCursor`: plain `fill('rgba(255, 255, 0, 0.5)')` + `stroke({ color: '#ffd700', width: 1 })`,
 *  both in real SVG user-space units) -- a stroke that scales WITH the tip's own geometry can
 *  never exceed it regardless of zoom.
 *
 *  FOLLOW-UP FIX ("it feels like you have not reused that brush tip logic. it looks slightly
 *  different in the preview than it does when hovering over the canvas with the brush tool
 *  active"): confirmed true -- the live cursor preview builds its polygon via `getPreparedTip`
 *  (the convex-hull-swept outline, fixed earlier this session so a star/concave tip doesn't bite
 *  notches into curved strokes), but this overlay was still calling the older, simpler
 *  `getScaledAndRotatedTip` directly -- the raw, un-hulled tip points, a visibly different shape
 *  for any concave tip. Switched to `getPreparedTip` (with its own small local cache ref, same
 *  shape the hook expects, since this component has no reason to share the live-drawing hook's
 *  own cache) so both previews now render from the exact same geometry function.
 *
 *  FOLLOW-UP FIX ("that preview shall only be shown we the mouse is not hovering over the canvas
 *  anyway"): while the mouse IS over the canvas, the real cursor-follow preview already shows the
 *  tip at the actual cursor position -- showing this static center preview at the same time was
 *  redundant. Tried a `mouseenter`/`mouseleave` listener directly on `svgRef` first, but the SVG
 *  root's own `pointer-events` gets set to `none` while a draw tool (Brush included) is active --
 *  exactly the case this needs to work for -- so the SVG never receives hover events at all in
 *  that state. Fixed properly one level up: `P_Shapes.tsx` now passes
 *  `show={brushMenuOpen && !mouseOverDrawingAreaReactive}`, using
 *  `hooks/useMouseOverDrawingArea.ts`'s reactive twin (listens on the outer drawing-area DIV,
 *  unaffected by the SVG's own pointer-events toggling) -- this component just renders whatever
 *  `show` says. */
export default function BrushTipPreviewOverlay({ svgRef, show, center, linePenOptions }: BrushTipPreviewOverlayProps) {
    const tipCacheRef = useRef<{ lastOpts: string; prepared: { tipPoints: [number, number][]; lut: { leftIdx: number; rightIdx: number }[] } }>({
        lastOpts: '', prepared: { tipPoints: [], lut: [] },
    });

    if (!show) return null;

    const { tipPoints } = getPreparedTip(linePenOptions, tipCacheRef);
    if (tipPoints.length === 0) return null;

    const pointsAttr = tipPoints.map(([x, y]) => `${center.x + x},${center.y + y}`).join(' ');

    return createPortal(
        <polygon
            className="brush-tip-preview"
            points={pointsAttr}
            fill="rgba(255, 255, 0, 0.5)"
            stroke="#ffd700"
            strokeWidth={1}
            style={{ pointerEvents: 'none' }}
        />,
        svgRef
    );
}

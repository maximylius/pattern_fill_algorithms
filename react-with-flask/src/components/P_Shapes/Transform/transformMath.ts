import type { Point } from '../../../types';
import { useEditorStore } from '../../../stores/editorStore';
import { minMax } from '../../../utils/mathUtils';

export function rotatePointsAround(points: Point[], angleDeg: number, cx: number, cy: number): Point[] {
    const rad = (angleDeg * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    return points.map(([x, y]) => [
        cx + (x - cx) * cos - (y - cy) * sin,
        cy + (x - cx) * sin + (y - cy) * cos,
    ]);
}

export function rotatePointsAroundCentroid(points: Point[], angleDeg: number): Point[] {
    if (points.length === 0) return points;
    const cx = points.reduce((s, [x]) => s + x, 0) / points.length;
    const cy = points.reduce((s, [, y]) => s + y, 0) / points.length;
    return rotatePointsAround(points, angleDeg, cx, cy);
}

export function getOriginForPoints(points: Point[], origin: string | [number, number]): [number, number] {
    if (Array.isArray(origin)) return origin;
    if (points.length === 0) return [0, 0];
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    // BUG FIX ("RangeError: Maximum call stack size exceeded"): `Math.min(...xs)`-style spreads
    // have a per-call argument limit a large enough point set (e.g. a lattice-bound module, a
    // multi-select spanning many shapes) can exceed. `minMax` has no such limit.
    const [minX, maxX] = minMax(xs);
    const [minY, maxY] = minMax(ys);
    switch (origin) {
        case 'centroid': return [xs.reduce((a, b) => a + b, 0) / xs.length, ys.reduce((a, b) => a + b, 0) / ys.length];
        case 'bottom-left':  return [minX, minY];
        case 'bottom-right': return [maxX, minY];
        case 'top-left':     return [minX, maxY];
        case 'top-right':    return [maxX, maxY];
        default:             return [(minX + maxX) / 2, (minY + maxY) / 2]; // 'center'
    }
}

/** Fixed screen-pixel pushes -- MUST match BoundingBoxOverlay.tsx's own
 *  RESIZE_HANDLE_PUSH_PX_EDGE/_CORNER/ROTATE_ZONE_PUSH_PX/TRANSFORM_HANDLE_PUSH_PX exactly, since
 *  this function only repositions already-rendered elements during a live drag: a mismatch here
 *  would make a handle visibly jump the instant a drag starts (reading the true render-time value)
 *  and jump back when the drag ends and React re-renders it via useLiveScreenHandles. */
const BBOX_STROKE_WIDTH_PX = 2.7;
const BBOX_HANDLE_SIZE_PX = 8;
const RESIZE_PUSH_EDGE = BBOX_HANDLE_SIZE_PX / 2;
const RESIZE_PUSH_CORNER = (BBOX_HANDLE_SIZE_PX / 2) * Math.SQRT2;
const ROTATE_PUSH = 8;
const TRANSFORM_PUSH = 22;

/**
 * Repositions the BoundingBoxOverlay's already-rendered SVG bbox rect AND its HTML handles to
 * match a new bbox, via direct DOM writes instead of a React re-render — used during rotate/skew
 * handle drags, which already mutate shape geometry the same imperative way via .plot() each
 * frame. Going through setState/props here instead was tried first: it forced a full re-render of
 * the whole (huge) P_Shapes tree on every mousemove during the drag, slow enough that the browser
 * stopped responding to further input mid-drag.
 *
 * The handles themselves are plain HTML (`position: fixed`, portaled to `document.body` --
 * BoundingBoxOverlay.tsx's own doc comment on why), so unlike the bbox rect (still real SVG
 * geometry, updated via plain `setAttribute`) they need a WORLD-to-SCREEN conversion via
 * `svgEl.getScreenCTM()` before writing `style.transform` -- safe to call fresh here (unlike a
 * component's own RENDER-time CTM read, the whole reason this bug existed in the first place) since
 * this runs from a live mousemove handler, strictly after any pending layout effect for the
 * current frame has already flushed the SVG's viewBox attribute.
 */
export function updateBboxOverlayDom(svgEl: SVGSVGElement, minX: number, maxX: number, minY: number, maxY: number) {
    const rect = svgEl.querySelector('.selected-shapes-bbox .bbox-rect:not(.bbox-rect-old)');
    if (rect) {
        // BUG FIX (direct correction: "the bounding box shall be so that the inner edge of the
        // border is the bounding box"): must match BoundingBoxOverlay.tsx's own `bboxRectMargin`
        // formula exactly (half the stroke width, converted from constant screen px into world
        // units via the live zoom) -- otherwise the rect would snap between an unmargined box
        // during a live drag and the correctly-margined one the instant React re-renders it.
        const zoom = useEditorStore.getState().zoom || 1;
        const margin = (BBOX_STROKE_WIDTH_PX / 2) / zoom;
        rect.setAttribute('x', String(minX - margin));
        rect.setAttribute('y', String(minY - margin));
        rect.setAttribute('width', String(maxX - minX + margin * 2));
        rect.setAttribute('height', String(maxY - minY + margin * 2));
    }

    const ctm = svgEl.getScreenCTM();
    if (!ctm) return;
    const pt = svgEl.createSVGPoint();
    const toScreen = (x: number, y: number) => {
        pt.x = x; pt.y = y;
        const p = pt.matrixTransform(ctm);
        return { x: p.x, y: p.y };
    };
    const centerX = (minX + maxX) / 2, centerY = (minY + maxY) / 2;
    const fromScreen = toScreen(centerX, centerY);
    const setHandle = (selector: string, worldX: number, worldY: number, pushPx: number) => {
        const el = document.querySelector(selector) as HTMLElement | null;
        if (!el) return;
        const to = toScreen(worldX, worldY);
        let x = to.x, y = to.y;
        if (pushPx !== 0) {
            const dx = to.x - fromScreen.x, dy = to.y - fromScreen.y;
            const len = Math.hypot(dx, dy);
            if (len > 0.001) { x = to.x + (dx / len) * pushPx; y = to.y + (dy / len) * pushPx; }
        }
        el.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
    };

    const corners: [string, number, number][] = [
        ['nw', minX, minY], ['ne', maxX, minY], ['sw', minX, maxY], ['se', maxX, maxY],
    ];
    for (const [pos, x, y] of corners) {
        setHandle(`.bbox-resize-html.${pos}`, x, y, RESIZE_PUSH_CORNER);
        setHandle(`.bbox-rotate-html.${pos}`, x, y, ROTATE_PUSH);
    }
    setHandle('.bbox-resize-html.n', (minX + maxX) / 2, minY, RESIZE_PUSH_EDGE);
    setHandle('.bbox-resize-html.s', (minX + maxX) / 2, maxY, RESIZE_PUSH_EDGE);
    setHandle('.bbox-resize-html.e', maxX, (minY + maxY) / 2, RESIZE_PUSH_EDGE);
    setHandle('.bbox-resize-html.w', minX, (minY + maxY) / 2, RESIZE_PUSH_EDGE);

    const bboxWidth = maxX - minX;
    setHandle('.transform-handle-html.buffer', minX + bboxWidth * 0.25, minY, TRANSFORM_PUSH);
    setHandle('.transform-handle-html.skew', (minX + maxX) / 2, maxY, TRANSFORM_PUSH);
    // The pivot marker's own position only moves when the user drags it directly (its far end
    // isn't derived from the bbox at all, unlike the handle it's anchored near) -- left untouched
    // here, same as the old SVG pivot-line's "handle-end follows, pivot-end doesn't" comment.
}

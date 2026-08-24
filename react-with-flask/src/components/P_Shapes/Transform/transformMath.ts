import type { Point } from '../../../types';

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
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    switch (origin) {
        case 'centroid': return [xs.reduce((a, b) => a + b, 0) / xs.length, ys.reduce((a, b) => a + b, 0) / ys.length];
        case 'bottom-left':  return [minX, minY];
        case 'bottom-right': return [maxX, minY];
        case 'top-left':     return [minX, maxY];
        case 'top-right':    return [maxX, maxY];
        default:             return [(minX + maxX) / 2, (minY + maxY) / 2]; // 'center'
    }
}

/**
 * Repositions the BoundingBoxOverlay's already-rendered SVG elements to match a new bbox,
 * via direct setAttribute calls instead of a React re-render — used during rotate/skew handle
 * drags, which already mutate shape geometry the same imperative way via .plot() each frame.
 * Going through setState/props here instead was tried first: it forced a full re-render of the
 * whole (huge) P_Shapes tree on every mousemove during the drag, slow enough that the browser
 * stopped responding to further input mid-drag. The math (handle positions/fractions/stick
 * length) must stay in sync with BoundingBoxOverlay.tsx's own render logic — this only updates
 * existing elements' attributes, it never adds/removes DOM nodes, so it's safe to call even if
 * some elements aren't present (e.g. no selection).
 */
export function updateBboxOverlayDom(svgEl: SVGSVGElement, minX: number, maxX: number, minY: number, maxY: number, zoom: number) {
    const group = svgEl.querySelector('.selected-shapes-bbox');
    if (!group) return;
    const rect = group.querySelector('.bbox-rect:not(.bbox-rect-old)');
    if (rect) {
        rect.setAttribute('x', String(minX));
        rect.setAttribute('y', String(minY));
        rect.setAttribute('width', String(maxX - minX));
        rect.setAttribute('height', String(maxY - minY));
    }
    const setHandle = (pos: string, cx: number, cy: number) => {
        const el = group.querySelector(`.bbox-handle.${pos}`);
        if (el) { el.setAttribute('cx', String(cx)); el.setAttribute('cy', String(cy)); }
    };
    setHandle('nw', minX, minY); setHandle('ne', maxX, minY);
    setHandle('sw', minX, maxY); setHandle('se', maxX, maxY);
    setHandle('n', (minX + maxX) / 2, minY); setHandle('s', (minX + maxX) / 2, maxY);
    setHandle('e', maxX, (minY + maxY) / 2); setHandle('w', minX, (minY + maxY) / 2);

    const topY = minY;
    const bottomY = maxY;
    const bboxWidth = maxX - minX;
    // Must match BoundingBoxOverlay.tsx's own stickLen exactly (same fixed screen-space distance,
    // clearing both the bbox resize handle's 180px hit-radius and the rotate/skew handle's own
    // 150px hit-radius) -- this function only re-positions already-rendered elements during a live
    // drag, so a mismatched formula here would make the stick jump the instant a drag starts
    // (previously bbox-size-relative, not zoom-aware at all, which was the root cause of the
    // handles overlapping/feeling "too tight" independent of actual on-screen space available).
    const stickLen = 370 / zoom;
    const handleTopY = topY - stickLen;
    const handleBottomY = bottomY + stickLen;
    (['buffer', 'rotate', 'skew'] as const).forEach((kind) => {
        const xFraction = kind === 'buffer' ? 0.25 : 0.5;
        const handleGroup = group.querySelector(`.transform-handle.${kind}`);
        if (!handleGroup) return;
        const onEdge = kind === 'buffer';
        const edgeY = kind === 'skew' ? bottomY : topY;
        const hx = minX + bboxWidth * xFraction;
        const hy = onEdge ? edgeY : (kind === 'skew' ? handleBottomY : handleTopY);
        const hit = handleGroup.querySelector('.transform-handle-hit');
        if (hit) { hit.setAttribute('cx', String(hx)); hit.setAttribute('cy', String(hy)); }
        const text = handleGroup.querySelector('.transform-handle-symbol');
        if (text) { text.setAttribute('x', String(hx)); text.setAttribute('y', String(hy)); }
        // The pivot line's handle-end follows the handle; its far end (the pivot itself) only
        // moves when the user drags the pivot marker/line directly, so it's left untouched here.
        // Both the visible dashed line and its wide invisible hit-line move together.
        for (const cls of ['.pivot-line', '.pivot-line-hit']) {
            const pivotLine = handleGroup.querySelector(cls);
            if (pivotLine) { pivotLine.setAttribute('x1', String(hx)); pivotLine.setAttribute('y1', String(hy)); }
        }
    });
}

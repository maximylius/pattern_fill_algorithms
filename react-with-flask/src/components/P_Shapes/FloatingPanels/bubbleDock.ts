import { getChromeVerticalBounds } from './glassZoom';

export type BubbleEdge = 'left' | 'right' | 'top' | 'bottom';

export const BUBBLE_SIZE = 40;
/** Corner radius of the bubble (and of the panel's morph target); BUBBLE_SIZE / 2 = circle. */
export const BUBBLE_RADIUS_PX = BUBBLE_SIZE / 2;
/** Space between a docked bubble and the screen edge. */
export const BUBBLE_EDGE_GAP = 3;
/** Space kept between two bubbles docked on the same edge. */
export const BUBBLE_STACK_GAP = 8;
/** A bubble released farther than this from every edge regrows into a panel. */
export const BUBBLE_REGROW_DISTANCE = BUBBLE_SIZE * 2.5;
/** Distance from the edge at which a pulled bubble starts to grow into its panel (before that it only moves, so
 *  re-arranging bubbles along the edge doesn't make them flicker into panels). Full size is reached at the regrow distance. */
export const BUBBLE_GROW_START_DISTANCE = BUBBLE_SIZE * 1.5;

/** Usable screen rectangle for bubbles: between header, footer and the toolbar's right edge. */
function bubbleBounds() {
    const { top, bottom, left } = getChromeVerticalBounds();
    return { top, bottom, left, right: window.innerWidth };
}

/** `along` values are measured from the top-left corner of the usable frame (between header,
 *  footer and toolbar), not the window, so a bubble keeps its place relative to the frame when the
 *  chrome resizes. Clamps one to the usable range (y for left/right edges, x for top/bottom). */
export function clampBubbleAlong(edge: BubbleEdge, along: number): number {
    const b = bubbleBounds();
    const verticalEdge = edge === 'left' || edge === 'right';
    const extent = verticalEdge ? b.bottom - b.top : b.right - b.left;
    const min = BUBBLE_EDGE_GAP;
    const max = Math.max(min, extent - BUBBLE_SIZE - BUBBLE_EDGE_GAP);
    return Math.min(Math.max(along, min), max);
}

/** Screen position (top-left) of a bubble docked at `edge`/`along`. */
export function bubbleDockPosition(edge: BubbleEdge, along: number): { x: number; y: number } {
    const b = bubbleBounds();
    const a = clampBubbleAlong(edge, along);
    switch (edge) {
        case 'right': return { x: b.right - BUBBLE_SIZE - BUBBLE_EDGE_GAP, y: b.top + a };
        case 'left': return { x: b.left + BUBBLE_EDGE_GAP, y: b.top + a };
        case 'top': return { x: b.left + a, y: b.top + BUBBLE_EDGE_GAP };
        case 'bottom': return { x: b.left + a, y: b.bottom - BUBBLE_SIZE - BUBBLE_EDGE_GAP };
    }
}

/** Dock for a screen point: the right edge, its distance and the point's along-edge coordinate
 *  (already centred on the bubble). */
export function nearestBubbleDock(px: number, py: number): { edge: BubbleEdge; along: number; distance: number } {
    const b = bubbleBounds();
    // Bubbles dock to the right screen edge only.
    const best = { edge: 'right' as BubbleEdge, distance: b.right - px, along: py - b.top - BUBBLE_SIZE / 2 };
    return { ...best, along: clampBubbleAlong(best.edge, best.along) };
}

/** Lays out the right-edge bubble train. Every bubble keeps its own `home` position in mind and is
 *  only displaced while another bubble wants its spot, so it glides back when room frees up again.
 *  The bubble being dragged (`drag`) or, failing that, the most recently placed one (highest `stamp`)
 *  is the anchor: it keeps its place and the others make way, in a chain. Bubbles that were above
 *  the anchor are pushed up, those below are pushed down (never past the anchor). If a side is full
 *  (n bubbles x step > room), the anchor itself is nudged toward the other side so the whole train
 *  fits. Returns the along position to display for each id. */
export function layoutBubbles(
    items: { id: string; home: number; stamp: number }[],
    drag: { id: string; along: number } | null,
): Record<string, number> {
    const step = BUBBLE_SIZE + BUBBLE_STACK_GAP;
    const min = clampBubbleAlong('right', -1e9), max = clampBubbleAlong('right', 1e9);
    const list = items.map(i => ({ id: i.id, home: i.home, stamp: i.stamp }));
    if (drag) {
        const existing = list.find(i => i.id === drag.id);
        if (existing) existing.home = drag.along;
        else list.push({ id: drag.id, home: drag.along, stamp: Infinity });
    }
    const out: Record<string, number> = {};
    if (list.length === 0) return out;
    const anchorId = drag?.id ?? list.reduce((m, c) => (c.stamp > m.stamp ? c : m)).id;
    // Ties: the anchor goes below, so the bubbles already there are the ones that move up.
    list.sort((x, y) => x.home - y.home || (x.id === anchorId ? 1 : y.id === anchorId ? -1 : x.stamp - y.stamp));
    const n = list.length;
    const ai = list.findIndex(i => i.id === anchorId);
    const pos: number[] = new Array(n);
    pos[ai] = Math.min(Math.max(list[ai].home, min + ai * step), max - (n - 1 - ai) * step);
    for (let i = ai - 1; i >= 0; i--) pos[i] = Math.min(list[i].home, pos[i + 1] - step);
    for (let i = ai + 1; i < n; i++) pos[i] = Math.max(list[i].home, pos[i - 1] + step);
    list.forEach((item, i) => { out[item.id] = pos[i]; });
    return out;
}

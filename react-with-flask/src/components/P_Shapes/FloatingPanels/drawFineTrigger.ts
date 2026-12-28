import { projectWorldRectToScreen, getLiveDrawingSvg } from './svgLensSnapshot';
import { getChromeVerticalBounds } from './glassZoom';

/** ROADMAP (glass-backdrop perf follow-up, direct ask): "for the outline draw tool it can be very
 *  well that the mouse... is outside of the svg area... or if the mouse during the last draw tick
 *  was outside... clear? but the criterion [for brush/vector-path] should instead be the bbox of
 *  the still non static part of the preview shapes... not inside the svg."
 *
 *  Shared cross-hook signal: any live draw-tool preview (Outline/Brush/Vector-Path, in
 *  `useOutlineVectorPathDrawing.ts`/`useLineBrushDrawing.ts`) that determines -- using its own
 *  cheap, tool-appropriate local check -- that its current live preview is near/over the chrome
 *  frame calls `markDrawFineRefresh()`; `GlassBackdropSync.tsx` polls and clears it once per rAF
 *  tick, same "consumed regardless of whether the level actually captured this tick, the next real
 *  trigger picks it up again" convention already used there for `shapesDirty`/`fineOnlyDirty`.
 *
 *  Plain module-level mutable state, not Zustand -- this gets written on every mousemove tick of
 *  an active draw (up to 60+/sec), and nothing else ever needs to react to it, so routing it
 *  through a store subscription would add re-render/notification overhead for zero benefit (same
 *  reasoning `src/CLAUDE.md` already gives for keeping a hook's own hot-path ref local). */
let dirty = false;

export function markDrawFineRefresh(): void {
    dirty = true;
}

export function peekAndClearDrawFineRefresh(): boolean {
    const d = dirty;
    dirty = false;
    return d;
}

// Shared by `GlassBackdropSync.tsx` (selection/hover proximity) and, below, ghost-preview overlays
// (dumb/smart/lattice/pattern insert previews) -- "is this WORLD-space bbox near/under the chrome
// frame" via the same live-CTM projection + real chrome-extent query every other proximity check
// in this feature already uses.
const FRAME_PROXIMITY_PX = 80;
export function bboxNearFrame(svg: SVGSVGElement, bbox: { minX: number; maxX: number; minY: number; maxY: number }): boolean {
    const screen = projectWorldRectToScreen(svg, { x: bbox.minX, y: bbox.minY, w: bbox.maxX - bbox.minX, h: bbox.maxY - bbox.minY });
    if (!screen) return false;
    const { top, bottom, left } = getChromeVerticalBounds();
    const p = FRAME_PROXIMITY_PX;
    return screen.top <= top + p || screen.bottom >= bottom - p
        || screen.left <= left + p || screen.right >= window.innerWidth - p;
}

// ROADMAP (direct ask, layers-list color/opacity redesign follow-up: "the layer opacity change
// and any layer color change needs to trigger the background image update"): a shapes-layer's own
// opacity/fill/edge/background color/border-visibility all live in `useUnifiedLayers.ts`'s plain
// React state, NOT the Zustand `editorStore` -- `GlassBackdropSync.tsx`'s existing `shapesDirty`
// trigger only subscribes to `shapesPerLayer` (individual shape geometry commits), so a pure
// layer-appearance change was invisible to it entirely, a real gap flagged (not fixed) earlier in
// this same performance work. Fixed the same way as `markDrawFineRefresh` above -- a shared,
// non-Zustand flag -- but drives BOTH backdrop levels (like a real shape commit), not just FINE,
// since a layer-wide opacity/color change visibly changes the "big picture" the same way an actual
// shape insertion does, not just a small local interaction detail.
let backdropAppearanceDirty = false;

export function markBackdropAppearanceDirty(): void {
    backdropAppearanceDirty = true;
}

export function peekAndClearBackdropAppearanceDirty(): boolean {
    const d = backdropAppearanceDirty;
    backdropAppearanceDirty = false;
    return d;
}

/** Ghost/drag-preview overlays (`useGhostPreviewOverlay.ts`) call this directly with their own
 *  already-computed WORLD-space bbox (post the same viewBoxCenter-translation the preview itself
 *  renders with) -- part of the original ask's scope ("...and simple/smart-shape/module/lattice/
 *  pattern ghost PREVIEWS should ALSO trigger a fine-level refresh, but only when... the preview's
 *  own bounding box... is actually near/under the frame"). */
export function checkGhostPreviewFrameProximity(bbox: { minX: number; maxX: number; minY: number; maxY: number }): void {
    const svg = getLiveDrawingSvg();
    if (!svg) return;
    if (bboxNearFrame(svg, bbox)) markDrawFineRefresh();
}

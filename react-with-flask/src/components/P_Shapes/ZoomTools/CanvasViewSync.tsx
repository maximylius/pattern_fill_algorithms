import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { useEditorStore } from '../../../stores/editorStore';
import { checkGhostPreviewFrameProximity } from '../FloatingPanels/drawFineTrigger';
import type { GhostBounds } from '../VectorShape/useGhostPreviewOverlay';

interface CanvasViewSyncProps {
    drawInstance: RefObject<Svg | null>;
    ghostGroupRef: RefObject<SVGGElement | null>;
    /** Written by `useGhostPreviewOverlay`'s build effect -- the ghost's raw (pre-viewBoxCenter,
     *  pre-ghostExtraScale) bbox. `null` whenever there's no ghost to position. */
    bboxRef: RefObject<GhostBounds | null>;
    /** Stable `<g>` (owned by P_Shapes.tsx, created lazily here on first use and never destroyed)
     *  that the insert-mode ghost's cut/ring/offset drag handles portal into (via `transformTarget`
     *  on CutOverlay/RingHandleOverlay/OffsetPointsOverlay) so they move/scale in perfect lockstep
     *  with the ghost preview itself -- this component applies the IDENTICAL transform string to
     *  it as to `ghostGroupRef.current`, in the same synchronous effect, right below. */
    ghostHandlesGroupRef: { current: SVGGElement | null };
    /** Not read directly -- present purely so this component's positioning effect re-runs
     *  immediately after `useGhostPreviewOverlay`'s build effect writes a fresh `bboxRef`/
     *  `ghostGroupRef` (both plain refs, whose mutation alone triggers no re-render here). */
    ghostPolygons: number[][][][] | null;
    ghostColors?: (string | undefined)[] | null;
    ghostTextPathD: string | null;
    ghostTextPositionOffset?: { x: number; y: number } | null;
    /** `false` renders the ghost group completely untransformed, at its own literal absolute
     *  coordinates -- for a preview of an operation on an ALREADY-PLACED shape (e.g. the buffer-
     *  handle drag preview, see useTransformHandles.ts), whose backend response already IS the
     *  shape's real world-space geometry and must not be recentered to the current view or
     *  rescaled by "size follows camera" (see P_Shapes.tsx's own doc comment on `ghostRecenter`).
     *  Default `true` (the recenter-to-viewBoxCenter behavior every insert-mode ghost already had)
     *  when omitted. */
    ghostRecenter?: boolean;
    /** Where the user dragged the anchor marker (raw shape frame): the preview stays that far from the camera centre, so
     *  the offset survives panning and zooming. Zero otherwise. */
    ghostAnchorOffsetRef?: { current: { x: number; y: number } };
    /** See P_Shapes.tsx's own doc comment on these two -- owned there (needed for the one-shot
     *  insert-time centering in useSmartShapeInsertion.ts), passed down as plain props so there is
     *  exactly one frozen-center value in the whole app, never two independently-captured
     *  snapshots that could drift apart. */
    positionFollowsCamera: boolean;
    frozenViewCenter: { x: number; y: number } | null;
    /** While following the camera the ghost sits this far from the view's centre (what it had when following was switched on); zero = the middle. */
    followOffset?: { x: number; y: number };
    /** Set while a Stamp/Draw gesture owns the ghost's placement (`useShapeInsertGestures.ts`): used instead of
     *  the camera-based placement, so a rebuilt ghost stays under the mouse. */
    ghostOverrideRef?: { current: { cx: number; cy: number; sx: number; sy: number } | null };
    /** True while Stamp/Draw keeps the ghost hidden (it isn't being used); re-applied here because each ghost
     *  rebuild creates a fresh `<g>` that would otherwise show up at the camera centre. */
    ghostHiddenRef?: { current: boolean };
}

/** Single merged sync point for "does pan/zoom affect the ghost preview at the EXACT SAME MOMENT
 *  as the main canvas" (direct ask, after a first pass using two independently-subscribed
 *  `useLayoutEffect`s in separate components turned out to still visibly lag under fast dragging).
 *  Two separate effects reacting to the same store change are *usually* batched into the same
 *  commit, but that's an implementation detail of React's scheduler, not a guarantee this
 *  component enforces -- this replaces both `SvgViewboxSync`'s old job and
 *  `GhostPreviewOverlaySync`'s old positioning job with ONE `useLayoutEffect`, ONE store
 *  subscription, updating the main SVG's viewbox and the ghost's `transform` back-to-back in the
 *  SAME synchronous function call. There is no scheduling question left to ask.
 *
 *  Ghost CONTENT (rebuilding the `<g>`/`<path>` elements from ghostPolygons/ghostColors/
 *  ghostTextPathD) is unrelated to zoom/pan and stays in `useGhostPreviewOverlay` -- called
 *  directly from wherever owns that data (P_Shapes.tsx's own body), no live subscription needed
 *  there since it doesn't depend on zoom/viewBoxCenter at all. */
export default function CanvasViewSync({
    drawInstance, ghostGroupRef, bboxRef, ghostHandlesGroupRef, ghostPolygons, ghostColors, ghostTextPathD, ghostTextPositionOffset,
    ghostRecenter = true, positionFollowsCamera, frozenViewCenter, followOffset, ghostOverrideRef, ghostHiddenRef, ghostAnchorOffsetRef,
}: CanvasViewSyncProps) {
    const zoom = useEditorStore(s => s.zoom);
    const liveViewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const ghostExtraScale = useEditorStore(s => s.ghostExtraScale);
    // BUG FIX (real, confirmed regression -- direct report: "the toggle has no effect... shapes
    // drawn with the brush also follow the camera... toggling makes everything jump"): this used
    // to compute ONE `viewBoxCenter` (toggle-aware) and use it for BOTH the real SVG's own viewbox
    // AND the ghost's transform -- freezing the toggle-aware value also froze the REAL CANVAS
    // itself while OFF (every shape, not just the ghost, stopped visually panning), while
    // usePanZoom.ts kept writing real pan deltas into the store the whole time regardless, so
    // toggling back ON snapped the whole canvas to the fully-accumulated live position all at
    // once. The real viewbox must ALWAYS reflect the true live camera, unconditionally --
    // `positionFollowsCamera`/`frozenViewCenter` may ONLY ever affect where the ghost renders,
    // never the shared SVG viewbox every already-inserted shape's own visual position depends on.
    const ghostTargetCenter = positionFollowsCamera
        ? { x: liveViewBoxCenter.x + (followOffset?.x ?? 0), y: liveViewBoxCenter.y + (followOffset?.y ?? 0) }
        : (frozenViewCenter ?? liveViewBoxCenter);

    useLayoutEffect(() => {
        // 1. Main SVG viewbox -- ALWAYS the true live camera, exactly SvgViewboxSync.tsx's old
        // body, completely unaware this toggle even exists.
        if (drawInstance.current) {
            const vbSize = 10000 / zoom;
            drawInstance.current.viewbox(
                liveViewBoxCenter.x - vbSize / 2,
                liveViewBoxCenter.y - vbSize / 2,
                vbSize,
                vbSize,
            );
        }

        // Lazily create the stable handles group once (never destroyed/rebuilt) -- appended
        // straight to the root SVG node so `getScreenCTM()` on it picks up only ITS OWN transform
        // (applied identically to ghostGroupRef's below), matching how ghostGroupRef itself is a
        // direct SVG child. Appending on every effect run is a cheap no-op once already attached
        // (appendChild of an existing child is a same-parent move, not a re-insert).
        if (drawInstance.current && !ghostHandlesGroupRef.current) {
            const created = document.createElementNS('http://www.w3.org/2000/svg', 'g') as SVGGElement;
            created.setAttribute('class', 'ghost-handles-layer');
            ghostHandlesGroupRef.current = created;
        }
        const handlesGroup = ghostHandlesGroupRef.current;
        if (handlesGroup && drawInstance.current && handlesGroup.parentNode !== drawInstance.current.node) {
            drawInstance.current.node.appendChild(handlesGroup);
        }

        // 2. Ghost transform -- SAME synchronous call, right after, no separate effect/component
        // involved. Exactly useGhostPreviewOverlay's old positioning-effect body. Applied
        // IDENTICALLY to `handlesGroup` right alongside `g` so the ghost's cut/ring/offset drag
        // handles (portaled into `handlesGroup` via `transformTarget`) move/scale in perfect
        // lockstep with the ghost preview itself.
        const g = ghostGroupRef.current;
        const bbox = bboxRef.current;
        if (!g || !bbox) return;
        if (!ghostRecenter) {
            // Already-placed-shape operation preview (e.g. buffer-handle drag): the backend
            // response is real absolute world coordinates -- leave completely untransformed rather
            // than recentering to viewBoxCenter or applying ghostExtraScale.
            g.removeAttribute('transform');
            handlesGroup?.removeAttribute('transform');
            return;
        }
        if (ghostHiddenRef) {
            const v = ghostHiddenRef.current ? 'hidden' : '';
            g.style.visibility = v;
            if (handlesGroup) handlesGroup.style.visibility = v;
        }
        const override = ghostOverrideRef?.current;
        if (override && !ghostTextPathD) {
            const ocx = (bbox.minX + bbox.maxX) / 2, ocy = (bbox.minY + bbox.maxY) / 2;
            const t = `translate(${override.cx},${override.cy}) scale(${override.sx},${override.sy}) translate(${-ocx},${-ocy})`;
            g.setAttribute('transform', t);
            handlesGroup?.setAttribute('transform', t);
            return;
        }
        const hasTextPath = !!ghostTextPathD;
        if (hasTextPath) {
            const targetX = ghostTargetCenter.x + (ghostTextPositionOffset?.x ?? 0);
            const targetY = ghostTargetCenter.y + (ghostTextPositionOffset?.y ?? 0);
            const pw = bbox.maxX - bbox.minX || 1, ph = bbox.maxY - bbox.minY || 1;
            const tx = targetX - (bbox.minX + pw / 2), ty = targetY - (bbox.minY + ph / 2);
            const textPath = g.querySelector('path');
            textPath?.setAttribute('transform', `translate(${tx},${ty})`);
            handlesGroup?.setAttribute('transform', `translate(${tx},${ty})`);
            checkGhostPreviewFrameProximity({ minX: bbox.minX + tx, maxX: bbox.maxX + tx, minY: bbox.minY + ty, maxY: bbox.maxY + ty });
            return;
        }
        const cx = (bbox.minX + bbox.maxX) / 2, cy = (bbox.minY + bbox.maxY) / 2;
        // "Size follows camera": `ghostExtraScale` rescales AROUND the shape's own bbox center
        // (not the origin) -- composed right-to-left, this reads as "move bbox center to origin,
        // scale around it, then move to ghostTargetCenter," i.e.
        // final = ghostTargetCenter + ghostExtraScale * (point - bboxCenter). 1 (the default) makes
        // this an exact no-op, identical to a plain recenter translate. `ghostTargetCenter` (NOT
        // the real live viewBoxCenter used for the actual SVG viewbox above) is what
        // `positionFollowsCamera` governs -- see this component's own doc comment.
        // The dragged anchor offset is added on top of the camera centre (scaled like the shape), so the preview keeps that
        // offset from the camera as it moves; without it the recentering would cancel the drag.
        const ao = ghostAnchorOffsetRef?.current;
        const tx = ghostTargetCenter.x + ghostExtraScale * (ao?.x ?? 0), ty = ghostTargetCenter.y + ghostExtraScale * (ao?.y ?? 0);
        const transformStr = `translate(${tx},${ty}) scale(${ghostExtraScale}) translate(${-cx},${-cy})`;
        g.setAttribute('transform', transformStr);
        handlesGroup?.setAttribute('transform', transformStr);
        // The lattice preview fills the view by design (it is always near/under the frame), so this check would mark the glass for a
        // refresh on every single frame of every pan/zoom; the canvas moving under the frame is already covered elsewhere.
        if (!g.classList.contains('lattice-ghost')) checkGhostPreviewFrameProximity({
            minX: tx + ghostExtraScale * (bbox.minX - cx), maxX: tx + ghostExtraScale * (bbox.maxX - cx),
            minY: ty + ghostExtraScale * (bbox.minY - cy), maxY: ty + ghostExtraScale * (bbox.maxY - cy),
        });
    // `bboxRef.current`/`ghostGroupRef.current` are refs (mutated, not replaced) -- this effect
    // re-runs whenever anything that could have changed WHAT they point at or WHERE it should go
    // changes: the view itself, or the ghost's own text-position offset. A fresh ghost build
    // (useGhostPreviewOverlay) doesn't change any of these dependency values by itself, so this
    // component also re-renders whenever `ghostTextPathD`/`ghostTextPositionOffset` do (a rebuild
    // trigger) to re-position a freshly-built ghost immediately rather than waiting for the next
    // unrelated pan/zoom tick.
    }, [zoom, liveViewBoxCenter, ghostTargetCenter, ghostExtraScale, ghostRecenter, ghostPolygons, ghostColors, ghostTextPathD, ghostTextPositionOffset, drawInstance, ghostGroupRef, bboxRef]);

    return null;
}

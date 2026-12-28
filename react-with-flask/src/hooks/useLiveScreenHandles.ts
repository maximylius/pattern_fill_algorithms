import { useLayoutEffect, useRef } from 'react';
import { useEditorStore } from '../stores/editorStore';

/** One HTML handle's world-space placement. Rendered "pushed outward" rather than centered on its
 *  own `toX,toY` point (direct ask: "many elements need to be positioned s.t. they are outside of
 *  their anchor coordinate to not overlap the shape") -- extended `pushPx` SCREEN pixels further
 *  from `fromX,fromY` along the from→to direction, so the handle sits clearly outside the geometry
 *  it controls instead of directly on top of it. `pushPx` 0 (or `fromX,fromY === toX,toY`) renders
 *  centered on `toX,toY`, unchanged from the old behavior. */
export interface ScreenHandleSpec {
    key: string;
    fromX: number; fromY: number;
    toX: number; toY: number;
    pushPx?: number;
}

/** Keeps a set of plain HTML handle elements' on-screen position in sync with the live camera
 *  (pan/zoom) and, for the not-yet-inserted smart-shape ghost, its own camera-lock transform --
 *  via direct DOM writes only, exactly like CanvasViewSync.tsx's own imperative convention, so
 *  this never forces a React re-render on a pure pan/zoom tick. This is the position half of the
 *  "handles are UI elements, not shapes" fix (direct ask) -- HTML elements sized in plain constant
 *  CSS px need no inverse-scale tracking at all (unlike the SVG circles they replace), only their
 *  SCREEN POSITION needs to stay live, which this hook owns centrally so every handle overlay
 *  (SmartShape's CutOverlay/RingHandleOverlay/OffsetPointsOverlay, Transform's
 *  BoundingBoxOverlay) shares one implementation rather than each keeping its own copy.
 *
 *  Also the fix for a separate, previously-diagnosed bug class ("handles keep growing when
 *  zooming out"): computing a live scale/position from `ctmSource.getScreenCTM()` DURING RENDER
 *  (as BoundingBoxOverlay used to) reads the SVG's viewBox attribute BEFORE CanvasViewSync's own
 *  `useLayoutEffect` has actually written that tick's new value -- render always runs before any
 *  of that commit's layout effects, so a render-time CTM read is structurally one tick stale,
 *  compounding visibly over a fast zoom gesture. Reading it here, inside a `useLayoutEffect` of
 *  its own (ordered after CanvasViewSync's, since CanvasViewSync is declared earlier in the tree),
 *  reads the CTM AFTER the real DOM mutation for that same tick, so it can never drift.
 *
 *  `ctmSource`'s `getScreenCTM()` already maps straight into `clientX`/`clientY` space (same
 *  technique every drag handler using it already uses for its own `toSvgPoint`), so handles are
 *  meant to be rendered as `position: fixed` and positioned via this hook's returned ref callback
 *  alone -- no container offset math needed. */
export function useLiveScreenHandles(ctmSource: SVGGraphicsElement | null, specs: ScreenHandleSpec[]) {
    const elementsRef = useRef<Map<string, HTMLElement>>(new Map());
    const specsRef = useRef(specs);
    specsRef.current = specs;

    const zoom = useEditorStore(s => s.zoom);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const ghostExtraScale = useEditorStore(s => s.ghostExtraScale);

    const reposition = () => {
        if (!ctmSource) return;
        const ctm = ctmSource.getScreenCTM();
        // The ROOT <svg> element's own `ownerSVGElement` is always null per spec (it has no
        // ancestor svg) -- `ctmSource` is frequently the root itself (any handle overlay with no
        // camera-locked ghost transform to nest inside), so this can't just be
        // `ctmSource.ownerSVGElement`.
        const svg = ctmSource instanceof SVGSVGElement ? ctmSource : ctmSource.ownerSVGElement;
        if (!ctm || !svg) return;
        const pt = svg.createSVGPoint();
        const toScreen = (x: number, y: number) => {
            pt.x = x; pt.y = y;
            const p = pt.matrixTransform(ctm);
            return { x: p.x, y: p.y };
        };
        for (const spec of specsRef.current) {
            const el = elementsRef.current.get(spec.key);
            if (!el) continue;
            const from = toScreen(spec.fromX, spec.fromY);
            const to = toScreen(spec.toX, spec.toY);
            let x = to.x, y = to.y;
            const push = spec.pushPx ?? 0;
            if (push !== 0) {
                const dx = to.x - from.x, dy = to.y - from.y;
                const len = Math.hypot(dx, dy);
                if (len > 0.001) {
                    x = to.x + (dx / len) * push;
                    y = to.y + (dy / len) * push;
                }
            }
            el.style.transform = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
        }
    };

    useLayoutEffect(() => {
        reposition();
    // `specs` is a fresh array/object literal every render (built from live marker data) --
    // intentionally NOT memoized by the caller, since a genuine marker-data change (a drag, a
    // param edit) must reposition immediately regardless of identity; `zoom`/`viewBoxCenter`/
    // `ghostExtraScale` cover the pure pan/zoom/camera-lock case where `specs` itself doesn't
    // change at all.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [zoom, viewBoxCenter, ghostExtraScale, specs, ctmSource]);

    /** Spread onto a handle's DOM node as `ref={refFor(key)}`. Also positions immediately on
     *  mount/key-change, rather than waiting for the next store tick. */
    const refFor = (key: string) => (el: HTMLElement | null) => {
        if (el) {
            elementsRef.current.set(key, el);
            reposition();
        } else {
            elementsRef.current.delete(key);
        }
    };

    return refFor;
}

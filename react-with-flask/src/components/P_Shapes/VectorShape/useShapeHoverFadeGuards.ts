import type { RefObject } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import type { ShapeId, ShapeRecord, SvgShape } from '../../../types';

export interface UseShapeHoverFadeGuardsArgs {
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    hiddenShapeIdsRef: RefObject<Set<ShapeId>>;
}

/** Three small, previously-inline `P_Shapes.tsx` functions, extracted verbatim -- despite living
 *  next to `performHoleSubtraction` (which genuinely does need later-defined state), none of
 *  these three actually depend on anything not available at `hiddenShapeIdsRef`'s own declaration
 *  point (`elementToShapeIdRef`/`hiddenShapeIdsRef` are both refs, `useEditorStore.getState()` is
 *  always safe) -- confirmed by reading each body before moving, not assumed from their old
 *  neighboring comment. Callers still use the same `fadeOutAndRemoveRef`/
 *  `isShapeExemptFromSubtractEraseRef` forward-ref pattern as before (those two are consumed by a
 *  hook registered earlier in the component than this one's own textual position), just assigned
 *  from these extracted functions instead of locally-defined ones. */
export function useShapeHoverFadeGuards({ elementToShapeIdRef, hiddenShapeIdsRef }: UseShapeHoverFadeGuardsArgs) {
    // Just registers the DOM-node -> shapeId mapping; hover/click themselves are handled by ONE
    // delegated listener set on the SVG root instead of 3 listeners per shape (mouseenter/
    // mouseleave/click) -- with potentially hundreds of shapes on canvas, that's hundreds of DOM
    // listeners for something a single root-level listener handles just as precisely, since a
    // bubbled event's e.target is always the actual element under the cursor regardless of where
    // the listener is attached.
    const addHoverListeners = (shape: SvgShape, id: ShapeId) => {
        elementToShapeIdRef.current.set(shape.node, id);
    };

    // Fade out a temporary substract-mode shape and remove it once the fade animation genuinely
    // finishes, instead of guessing its duration with a fixed setTimeout — which can fire late (or
    // very late) if the tab loses focus, since browsers throttle JS timers in background tabs but
    // keep CSS animations running normally, leaving the element visibly stuck. The timeout is kept
    // only as a fallback (e.g. reduced-motion disabling the animation).
    const fadeOutAndRemove = (node: Element) => {
        node.classList.add('fade-out');
        let removed = false;
        const remove = () => {
            if (removed) return;
            removed = true;
            node.remove();
        };
        node.addEventListener('animationend', remove, { once: true });
        setTimeout(remove, 1200);
    };

    // Shapes subtract/erase should never touch, regardless of whether their bounding box/point
    // happens to intersect the eraser path:
    //  - Hidden shapes (toggled off via the Shapes List's own eye icon) — the user can't see this
    //    geometry, so cutting/erasing it is confusing and almost certainly not what they meant.
    //  - Lattice background/center elements — decorative and typically much larger than the
    //    shapes a user actually means to hit — unless explicitly selected via the Shapes List
    //    first (a hidden lattice shape is still skipped even then; hidden always wins).
    // NOTE (ROADMAP, Vector Path/Split Path/Join Path/Eraser cluster): this predicate used to also
    // blanket-exempt every 1D LineString (line-shape) here -- true back when nothing in this app
    // could actually DO anything useful with a line-shape target (no area to subtract/hole-cut,
    // no area to Split-Path-area-split, no vertex/edge-aware erase modes yet). That's no longer
    // true: Vector Path + Substract now cuts a line-shape target into multiple pieces
    // (`usePerformLineSplit.ts`), and the Eraser's `vertices`/`edges` modes both operate on line-
    // shapes directly. Blanket-exempting them here would silently exclude them from ALL of that
    // new handling too, not just the old AREA-based operations that genuinely don't apply to an
    // open path. The AREA-based operations that still don't make sense for a line-shape (hole
    // subtraction, and the Eraser's whole-shape `shapes`/`polygons` point-in-shape hit test) now
    // guard against `isLine` locally, right where they actually do that area-shaped work
    // (`usePerformHoleSubtraction.ts`'s own shapeIds filter; `useEraserTool.ts`'s
    // `handleRemoveShapes`) -- narrower and co-located with the reason, rather than a blanket rule
    // here that would also block the NEW line-shape-aware paths.
    const isShapeExemptFromSubtractErase = (shapeId: ShapeId, shapeRecord: ShapeRecord): boolean => {
        if (hiddenShapeIdsRef.current.has(shapeId)) return true;
        if (!(shapeRecord.shapeInstance.node as Element).classList.contains('lattice-shape')) return false;
        return !useEditorStore.getState().selectedShapeIds.some(([id]) => id === shapeId);
    };

    return { addHoverListeners, fadeOutAndRemove, isShapeExemptFromSubtractErase };
}

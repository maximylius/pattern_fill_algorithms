import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import type { ShapeId, ShapesDict, SelectedShapeEntry } from '../../../types';
import { useEditorStore } from '../../../stores/editorStore';

// Every CSS custom property a shape's own fill/opacity can depend on, all of them set ONLY on its
// layer's `<g class="shapes-layer">` (useShapesLayerGroups.ts), never any higher ancestor -- see
// `promoteSelectedShapes`'s own doc comment below for why this list needs to be frozen onto a
// promoted shape's node directly rather than relied on to keep inheriting normally.
const LAYER_INHERITED_VARS = [
    '--layer-opacity',
    '--layer-color-dumb', '--layer-simple-dumb', '--layer-text-dumb',
    '--layer-color-smart', '--layer-color-chain', '--layer-color-selection', '--layer-color-line-preview',
];

/** Owns the DOM-side effects of shape hover/selection state: hover highlighting (`.hovered`
 *  class), hidden-shape visibility toggling, z-order promotion of selected shapes above the bbox
 *  overlay (with
 *  restoration to their original DOM position on deselect), the `.selected` class sync, and the
 *  SVG-root pointer-events interactivity toggle (off while a draw tool/Pan is active or a shape
 *  is being dragged). Extracted verbatim from P_Shapes.tsx.
 *
 *  Returns `promoteSelectedShapes`, called from inside BoundingBoxOverlay's own positioning
 *  effect (via its `onPromoteShapes` prop) rather than from a separate effect here -- see the
 *  z-order comment inside this file for why a separately-timed effect can't reliably win that
 *  race. */
export function useSelectionRendering(
    shapes: ShapesDict,
    hoveredShapeId: ShapeId | number,
    selectedShapeIds: SelectedShapeEntry[],
    hiddenShapeIds: Set<ShapeId>,
    shapesRef: RefObject<ShapesDict>,
    drawInstance: RefObject<Svg | null>,
    shapeType: string,
    shapesInteractable: boolean,
    svgIsReady: boolean,
) {
    // `.selected` class sync
    useEffect(() => {
        Object.entries(shapes).forEach(([_shapeId, shape]) => {
            if (shape.shapeInstance) {
                try {
                    if (selectedShapeIds.map(([id]) => id).includes(shape.id)) {
                        shape.shapeInstance.node.classList.add('selected');
                    } else {
                        shape.shapeInstance.node.classList.remove('selected');
                    }
                } catch (_err) {
                    console.warn("Konnte Stroke nicht anwenden für Shape:", shape.shapeInstance.node.classList);
                }
            }
        });
    }, [selectedShapeIds, shapes]);

    // Turn off pointer-events when selected or when busy, or while the Pan tool is active
    // (ROADMAP: "when the pan tool is active it shall disable interactions with the shapes" --
    // panning itself is handled by drawingAreaRef's own listener on the wrapping div, not the SVG
    // root, so making the SVG non-interactive here doesn't block the pan gesture, only shape
    // clicks/hovers/drags underneath it, same as the existing manual shapesInteractable toggle).
    // ROADMAP: "when using the drawing tool (outline, brush, vector, simple shapes) we want to
    // disable the ability to select a shape" -- same isDrawToolActive classification ShapeToolbar.tsx
    // uses to grey out its own Draw-only controls (Add/Substract/Erase, Auto-merge, ...), so a shape
    // can't get accidentally selected (popping its bbox handle) mid-draw.
    useEffect(() => {
        if (svgIsReady && drawInstance.current) {
            // Draw and Stamp own the canvas clicks for the smart-shape tool: no selecting shapes mid-gesture.
            const dumbActive = shapeType === 'smart' && useEditorStore.getState().shapeInsertMode !== 'manual';
            const outlineActive = shapeType === 'freehand' || shapeType === 'click-poly';
            const brushActive = shapeType === 'draw-brush' || shapeType === 'click-brush';
            const vectorPathActive = shapeType === 'vector-path' || shapeType === 'draw-vector-path';
            const isDrawToolActive = outlineActive || brushActive || vectorPathActive || dumbActive;
            const interactable = shapesInteractable && shapeType !== 'pan' && !isDrawToolActive;
            drawInstance.current.node.style.setProperty('pointer-events', interactable ? 'auto' : 'none');
        }
    }, [shapesInteractable, shapeType, svgIsReady, drawInstance]);

    // Hover highlighting
    useEffect(() => {
        Object.entries(shapes).forEach(([_id, shape]) => {
            if (shape.shapeInstance) {
                try {
                    if (shape.id === hoveredShapeId) {
                        shape.shapeInstance.node.classList.add('hovered');
                    } else {
                        shape.shapeInstance.node.classList.remove('hovered');
                    }
                } catch (_err) {
                    console.warn("Konnte Stroke nicht anwenden für Shape:", shape.shapeInstance.node.classList);
                }
            }
        });
    }, [hoveredShapeId, shapes]);

    // ROADMAP (direct ask: "please remove this flash animation that happens when selecting a
    // shape"): the one-shot `.select-flash` border-glow effect that used to live here (added on
    // newly-selected shapes, auto-removed after ~1s) is gone -- the new hover/selected outline
    // overlay (`useHoverSelectOutlineOverlay.ts`) is now the sole visual signal for selection.

    // Visibility toggling
    useEffect(() => {
        Object.entries(shapes).forEach(([id, shape]) => {
            const hidden = hiddenShapeIds.has(id);
            const display = hidden ? 'none' : '';
            (shape.shapeInstance.node as SVGElement).style.display = display;
        });
    }, [hiddenShapeIds, shapes]);

    // Background Element visual indicator (ROADMAP: "the convert to Background element toggle
    // does not seem to have any effect") -- the toggle's actual interaction gating (click/hover
    // pass-through, P_Shapes.tsx's delegated SVG click/hover handlers) was already working and
    // confirmed live, but `isBackground` was never reflected on the shape's own DOM node, so
    // toggling it produced no visible change at all -- indistinguishable from "did nothing" even
    // though the click-through logic was firing correctly underneath. Adds a `.background-shape`
    // class (dimmed + desaturated, `index.css`) purely as feedback that the flag actually took.
    useEffect(() => {
        Object.values(shapes).forEach(shape => {
            (shape.shapeInstance.node as SVGElement).classList.toggle('background-shape', !!shape.isBackground);
        });
    }, [shapes]);

    // Selected-shape z-order: promote each selected shape's own node to be the last child of the
    // SVG root, so it paints (and hit-tests) above the bbox overlay -- SVG has no z-index, paint
    // order is DOM order, and normally a shape lives inside its shapes-layer <g>, well before the
    // bbox overlay's own group (which is portaled straight into the SVG root). BoundingBoxOverlay
    // re-asserts ITSELF as the SVG root's last child in its own useLayoutEffect on every one of
    // its renders (no dependency array -- fires on unrelated re-renders too, e.g. hover), so
    // trying to win a "who's last" race from a separate, less-frequently-firing effect here is
    // fundamentally unreliable. Instead, the actual DOM move happens from INSIDE that same
    // effect via the onPromoteShapes callback below, guaranteed to run immediately after
    // BoundingBoxOverlay positions itself, every time -- no race. This function only does the
    // bookkeeping (recording each shape's original {parent, nextSibling} so deselecting can put
    // it back exactly where it came from) and the actual appendChild.
    const promotedShapeSlotsRef = useRef<Map<ShapeId, { parent: Node; nextSibling: Node | null }>>(new Map());
    // drawInstance/shapesRef are refs owned by P_Shapes.tsx, passed in as params rather than
    // created locally here -- the React Compiler can prove a *locally-created* ref is stable
    // across renders (safe to omit from deps) but can't prove that for a ref received as a
    // parameter, hence it wants `drawInstance.current?.node` itself as the dependency instead of
    // the ref object. That's not achievable here (the callback re-reads `.current` fresh on
    // every invocation, by design, since it's called from BoundingBoxOverlay's own effect after
    // that ref settles) without breaking the actual intent, so this one callback opts out of the
    // compiler's memoization-preservation check rather than restructuring around a false warning.
    // eslint-disable-next-line react-hooks/preserve-manual-memoization
    const promoteSelectedShapes = useCallback((selectedIds: ShapeId[]) => {
        const svgRoot = drawInstance.current?.node as SVGSVGElement | undefined;
        if (!svgRoot) return;
        const slots = promotedShapeSlotsRef.current;
        for (const id of selectedIds) {
            const node = shapesRef.current[id]?.shapeInstance.node as Element | undefined;
            if (!node || !node.parentNode) continue;
            if (!slots.has(id) && node.parentNode !== svgRoot) {
                slots.set(id, { parent: node.parentNode, nextSibling: node.nextSibling });
                // BUG FIX (reported live: "the selected shape still changes its fill opacity
                // (forced to 1). is that intended?" -- no): `--layer-opacity`/`--layer-color-*`
                // are only ever SET on the layer's own `<g class="shapes-layer">` (see
                // useShapesLayerGroups.ts) -- CSS custom properties are inherited, so a shape
                // normally picks them up from that ancestor. Reparenting the shape to be a direct
                // child of the SVG root (below, for z-order) escapes that ancestor entirely, so
                // `var(--layer-opacity, 1)`/`var(--layer-color-*, default)` silently fall back to
                // their bare CSS defaults the instant a shape is promoted -- i.e. exactly while
                // selected, which is also exactly when a user is most likely to notice. Freeze
                // the CURRENT resolved values as inline overrides directly on the shape's own
                // node before moving it -- inline custom properties on the element itself always
                // win regardless of where it sits in the DOM, so this survives the move.
                const cs = getComputedStyle(node.parentNode as Element);
                for (const varName of LAYER_INHERITED_VARS) {
                    const val = cs.getPropertyValue(varName);
                    if (val) (node as SVGElement).style.setProperty(varName, val);
                }
            }
            if (svgRoot.lastElementChild !== node) svgRoot.appendChild(node);
        }
    }, [drawInstance, shapesRef]);

    // Restoration: whenever a shape drops OUT of the selection, put it back exactly where it was
    // (a regular useEffect is fine here -- unlike promotion, this only needs to happen once per
    // actual deselection, not race against anything that re-fires every render).
    useEffect(() => {
        const slots = promotedShapeSlotsRef.current;
        const selectedIds = new Set(selectedShapeIds.map(([id]) => id));
        for (const [id, slot] of [...slots.entries()]) {
            if (selectedIds.has(id)) continue;
            const node = shapesRef.current[id]?.shapeInstance.node as Element | undefined;
            // `slot.nextSibling`/`slot.parent` were recorded when this shape was promoted -- if
            // anything else reshuffled the DOM in between (e.g. a cut+paste moving shapes between
            // layers/groups), the recorded sibling may no longer actually be a child of the
            // recorded parent, and `insertBefore` throws NotFoundError for that ("Failed to
            // execute 'insertBefore' ... not a child of this node"). Fall back to appending at the
            // end of the recorded parent (still a valid, connected position) instead of crashing;
            // skip entirely if the recorded parent itself is no longer in the document.
            if (node && node.parentNode && document.contains(slot.parent)) {
                const validNextSibling = slot.nextSibling && slot.nextSibling.parentNode === slot.parent
                    ? slot.nextSibling : null;
                slot.parent.insertBefore(node, validNextSibling);
                // Clear the inline `--layer-*` overrides frozen at promotion time -- the shape is
                // back under its real layer group now, so it should go back to naturally
                // INHERITING those values again (a stale frozen value would otherwise silently
                // stick even if the layer's own opacity/color changes later while deselected).
                for (const varName of LAYER_INHERITED_VARS) {
                    (node as SVGElement).style.removeProperty(varName);
                }
            }
            slots.delete(id);
        }
    }, [selectedShapeIds, shapesRef]);

    return promoteSelectedShapes;
}

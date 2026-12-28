import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import type { ShapeId, ShapesDict, SelectedShapeEntry } from '../../../types';
import { useEditorStore } from '../../../stores/editorStore';

/** Owns the ONE delegated hover/click/dblclick listener set on the SVG root (instead of 3
 *  listeners per shape) that drives hover highlighting, click-to-select, the Color Fill tool's
 *  click-to-paint behavior, and double-click-to-focus. Extracted verbatim out of P_Shapes.tsx.
 *
 *  `selectShapes`, `applyStyleToIds` and `fitToShapes` are passed in as refs (not plain function
 *  params) because the underlying effect only re-registers when `svgIsReady` flips, so a plain
 *  closure over them would go stale the moment any of those three functions gets redefined on a
 *  later render (they aren't memoized) -- same ref-sync convention `applyStyleToIdsRef`/
 *  `fitToShapesRef` already used in P_Shapes.tsx before this extraction. */
export function useShapeHoverAndClick(
    drawInstance: RefObject<Svg | null>,
    svgIsReady: boolean,
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>,
    shapesRef: RefObject<ShapesDict>,
    setHoveredShapeId: (id: ShapeId | number) => void,
    selectShapes: (e: MouseEvent, selectedShapeIdPoints: SelectedShapeEntry[]) => void,
    /** Color Fill tool's click-to-paint -- bound to the currently-configured fill/border (see
     *  `useColorFillApply.ts`) by the caller, so this hook only ever needs to invoke it with the
     *  clicked shape id. Async (Dynamic mode needs a backend round-trip to resolve a channel
     *  binding), but this listener fires it and moves on -- no need to await a paint click. */
    applyColorFillRef: RefObject<(id: ShapeId) => void>,
    fitToShapesRef: RefObject<(explicitIds?: string[]) => void>,
) {
    const selectShapesRef = useRef(selectShapes);
    selectShapesRef.current = selectShapes;

    useEffect(() => {
        const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
        if (!svgEl || !svgIsReady) return;

        const resolveShape = (target: EventTarget | null): { id: ShapeId; el: Element } | null => {
            let el = target as Element | null;
            while (el && el !== svgEl) {
                const id = elementToShapeIdRef.current.get(el);
                if (id) return { id, el };
                el = el.parentElement;
            }
            return null;
        };

        const handleOver = (e: MouseEvent) => {
            const hit = resolveShape(e.target);
            if (hit && !shapesRef.current[hit.id]?.isBackground) setHoveredShapeId(hit.id);
        };
        const handleOut = (e: MouseEvent) => {
            const leaving = resolveShape(e.target);
            if (!leaving) return;
            const entering = resolveShape(e.relatedTarget as Element | null);
            if (entering?.id !== leaving.id) setHoveredShapeId(-1);
        };
        const handleClick = (e: MouseEvent) => {
            const hit = resolveShape(e.target);
            if (!hit) return;
            // Lattice background/center elements are decorative, not selectable shapes.
            if (hit.el.classList.contains('lattice-shape')) return;
            // ROADMAP "Background Element" -- click-through, same as the lattice-shape guard above.
            if (shapesRef.current[hit.id]?.isBackground) return;
            // Color Fill tool: paint the clicked shape with the currently-configured style
            // instead of selecting it -- lets you click through several shapes in sequence,
            // painting each, without the normal select-tool behavior (single-select, opens the
            // Style panel, etc.) getting in the way.
            if (useEditorStore.getState().shapeType === 'color-fill') {
                e.preventDefault();
                applyColorFillRef.current(hit.id);
                return;
            }
            // ROADMAP: "while the eraser tool is active you shouldn't be able to select shapes" --
            // the Eraser tool has its own dedicated click handling (useEraserTool.ts), so a plain
            // select here would fight with it.
            if (useEditorStore.getState().shapeType === 'eraser') return;
            // ROADMAP ("the click-select mode should also receive ... a 'Select All' option that
            // selects everything at that position as if the click passed through every shape"):
            // `hit` above is already exactly "Select Top" (the browser's own native hit-testing on
            // `e.target` naturally resolves to the topmost element) -- "Select All" instead walks
            // EVERY element stacked at this screen point (`elementsFromPoint`, not just the one the
            // click actually landed on) and resolves each to its own shape id, deduping. Only takes
            // effect for the dedicated "Select (Click)" tool -- every other selection-capable tool
            // (plain click during Rectangle/Freehand select, Color Fill already returned above,
            // etc.) keeps single-topmost behavior regardless of this setting.
            if (useEditorStore.getState().shapeType === 'click-only-selection'
                && useEditorStore.getState().clickSelectMode === 'all') {
                const stackedIds = new Set<ShapeId>();
                for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
                    const stackedHit = resolveShape(el);
                    if (!stackedHit) continue;
                    if (stackedHit.el.classList.contains('lattice-shape')) continue;
                    if (shapesRef.current[stackedHit.id]?.isBackground) continue;
                    stackedIds.add(stackedHit.id);
                }
                if (stackedIds.size > 0) {
                    selectShapesRef.current(e, [...stackedIds].map(id => [id, [], []] as const));
                    return;
                }
            }
            selectShapesRef.current(e, [[hit.id, [], []]]);
        };
        // Double-click a shape to focus/zoom onto it (roadmap ask). Reuses the same "Fit to
        // Shapes" zoom logic the footer button already calls, just scoped to this one shape
        // instead of the current selection/everything.
        const handleDblClick = (e: MouseEvent) => {
            const hit = resolveShape(e.target);
            if (!hit) return;
            if (hit.el.classList.contains('lattice-shape')) return;
            if (shapesRef.current[hit.id]?.isBackground) return;
            fitToShapesRef.current([hit.id]);
        };

        svgEl.addEventListener('mouseover', handleOver);
        svgEl.addEventListener('mouseout', handleOut);
        svgEl.addEventListener('click', handleClick);
        svgEl.addEventListener('dblclick', handleDblClick);
        return () => {
            svgEl.removeEventListener('mouseover', handleOver);
            svgEl.removeEventListener('mouseout', handleOut);
            svgEl.removeEventListener('click', handleClick);
            svgEl.removeEventListener('dblclick', handleDblClick);
        };
    }, [svgIsReady, drawInstance, elementToShapeIdRef, shapesRef, setHoveredShapeId, applyColorFillRef, fitToShapesRef]);
}

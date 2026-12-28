import { schedulePatternWrap } from '../PatternDraw/patternDrawWrap';
import type { RefObject } from 'react';
import { createSvgShape, ringsFromExterior, applyShapeStyleOverride } from './svg_shape';
import { nextShapeLabel, toDefaultLabel } from '../../../utils/shapeLabels';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeId, ShapeOriginData, ShapeObjItem, ShapesDict, SvgShape, SvgPolygon, OriginType,
    ShapeStyleOverride, ShapeGrouping, GroupColorRule,
} from '../../../types';

// Module-level counter, not per-call -- `Date.now()` alone collides whenever more than one
// id:'' shape is created in the same synchronous batch (e.g. insertStencilLayers building one
// shape per color layer in a single createShapes() call): a tight loop easily produces several
// iterations within the same millisecond, so multiple shapes ended up with the IDENTICAL id and
// silently overwrote each other in the `updatedShapes[id] = {...}` assignment below -- only the
// last one of the batch survived in state (found live: "4 color layers extracted, only 1 shows
// up"). Appending an always-incrementing counter guarantees uniqueness regardless of timing.
let _newShapeIdCounter = 0;
const newShapeId = () => `${Date.now()}_${++_newShapeIdCounter}`;

export interface UseCreateShapesArgs {
    shapesRef: RefObject<ShapesDict>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drawInstance/getActiveContainer
    // return untyped svg.js instances, matching svg_shape.ts's own established convention for
    // this library (see its ~25 deliberate any casts).
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    uniActiveIdRef: RefObject<string>;
    autoMergeOnDrawRef: RefObject<boolean>;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
    sendSvgToBackend: (shapeObjArr: ShapeObjItem[]) => Promise<void>;
    // Optional 2nd param: write into that layer's own shapesPerLayer bucket instead of whichever
    // layer is currently active -- see this same param's own doc comment on P_Shapes.tsx's
    // `setShapes` definition for why this exists (createShapes' own `layerId` param, threaded
    // through below, was previously recorded on each ShapeRecord but never actually respected by
    // the state write itself).
    setShapes: (updater: (prev: ShapesDict) => ShapesDict, targetLayerId?: string) => void;
    setCurrentShape: (shape: SvgPolygon | null) => void;
    // Ref-indirected (not a plain function prop) because deleteShapes is defined ~1300 lines
    // later in P_Shapes.tsx than createShapes' own call site — a plain closure captured at hook-
    // call time would be stale forever (always the initial no-op). The ref is kept pointed at the
    // real, current deleteShapes on every render (`deleteShapesRef.current = deleteShapes`, a
    // plain assignment right where deleteShapes is itself defined) — safe because this is only
    // ever actually invoked later, from an undo callback fired by a user action well after the
    // full component has finished its first render.
    deleteShapesRef: RefObject<(ids: ShapeId[], originType?: OriginType) => void>;
    discardCreatedShapes: (createdShapeObjArr: Array<{ shapeInstance: { remove(): void }; id: ShapeId }>) => void;
    tryAutoMergeNewShape: (args: { id: ShapeId; label: string; layerId?: string; shapeInstance: SvgShape }) => void | Promise<void>;
    selectShapesLocally: (e: MouseEvent, shapeInstance: SvgPolygon) => void;
    /** ROADMAP 45: "apply to future dumb/smart/module shapes" persistent-default-store -- a style
     *  override to merge onto every NEWLY CREATED shape of that class, set via the Style panel's
     *  "apply to future" checkboxes (`ShapePropsPanel.tsx`). Read here (not the Zustand store --
     *  it's plain per-session local state in P_Shapes.tsx, mirrored into a ref for the same
     *  stale-closure reason every other ref in this file exists) since this is the one real
     *  choke point every new shape passes through. An explicit per-shape `styleOverride` (e.g.
     *  Extract Stencil Layers' per-color fill) still wins over the class default where they
     *  overlap -- the default only fills in fields the caller didn't already set. */
    defaultStyleByClassRef: RefObject<Record<'dumb' | 'smart' | 'module', ShapeStyleOverride>>;
}

/** `shapeClass` strings (dumb-shape/simple-shape/text-shape/smart-shape/module-shape/chain-shape)
 *  collapsed to the three buckets the "apply to future" checkboxes offer. */
function styleDefaultBucket(shapeClass: string): 'dumb' | 'smart' | 'module' | null {
    if (shapeClass === 'smart-shape') return 'smart';
    if (shapeClass === 'module-shape' || shapeClass === 'chain-shape') return 'module';
    if (shapeClass === 'dumb-shape' || shapeClass === 'simple-shape' || shapeClass === 'text-shape') return 'dumb';
    return null;
}

/** Finalizes one or more in-progress draw shapes (or a batch of already-built shapes, e.g. a
 *  redo/paste) into real, stored `ShapeRecord`s: converts an in-progress svg.js draw-polygon into
 *  a plain shape instance, assigns ids/auto-labels, registers hover listeners, syncs to the
 *  backend, updates React state, and (for a genuine user action) records one `CREATE_SHAPES` undo
 *  entry covering the whole batch — or, for a lone still-in-progress selection-mode polygon,
 *  routes to local selection instead of ever becoming a stored shape. Extracted verbatim from
 *  `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up opportunistically whenever a
 *  handler is touched/self-contained). */
export function useCreateShapes(args: UseCreateShapesArgs) {
    const {
        shapesRef, getActiveContainer, uniActiveIdRef, autoMergeOnDrawRef, addHoverListeners,
        sendSvgToBackend, setShapes, setCurrentShape,
        deleteShapesRef, discardCreatedShapes, tryAutoMergeNewShape, selectShapesLocally,
        defaultStyleByClassRef,
    } = args;

    const createShapes = (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType: OriginType = 'action', layerId?: string, allowAutoMerge: boolean = false) => {
        if (shapeObjArr.length === 0) return;
        if (shapeObjArr.length > 1 || !shapeObjArr[0].shapeClass.includes('selection')) {
            if (originType === 'action') {
                useEditorStore.getState().cleanRedoStack();
            }
            // Phase 1: All DOM mutations and side effects BEFORE setShapes.
            // React StrictMode double-invokes state setter callbacks in development,
            // so createSvgShape/addHoverListeners must NOT run inside setShapes.
            type PreparedShape = { finalInstance: SvgShape; shapeClass: string; id: ShapeId; label: string; origin?: ShapeOriginData; skeleton?: { path: Point[]; timestamps: number[] }; styleOverride?: ShapeStyleOverride; isBackground?: boolean; grouping?: ShapeGrouping; groupColorRule?: GroupColorRule; resolvedColors?: Record<string, string>; positionOffset?: { x: number; y: number }; anchorFromBox?: { x: number; y: number } };
            const preparedShapes: PreparedShape[] = [];
            const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');
            for (const { shapeInstance, shapeClass, id, label, labelBase, origin, skeleton, styleOverride, isBackground, grouping, groupColorRule, resolvedColors, positionOffset, anchorFromBox } of shapeObjArr) {
                if (!shapeInstance) continue;
                let finalInstance: SvgShape;
                if (typeof (shapeInstance as SvgPolygon).draw === 'function') {
                    const drawPoly = shapeInstance as SvgPolygon;
                    drawPoly.draw('done');
                    drawPoly.draw('stop');
                    const pts: Point[] = Array.from(drawPoly.node.points).map(p => [p.x, p.y] as Point);
                    const cssClasses = Array.from(drawPoly.node.classList);
                    // Use native DOM removal — svg.js remove() may silently fail after draw('stop')
                    // detaches the element from svg.js's internal parent tracking.
                    (drawPoly.node as unknown as Element).remove();
                    finalInstance = createSvgShape(getActiveContainer(), ringsFromExterior(pts), shapeClass === 'line-shape');
                    cssClasses.forEach(cls => (finalInstance.node as SVGElement).classList.add(cls));
                } else {
                    finalInstance = shapeInstance as SvgShape;
                }
                const currentId = id === '' ? newShapeId() : id;
                const autoLabel = label ?? nextShapeLabel(labelBase ?? toDefaultLabel(shapeClass), usedLabels);
                usedLabels.push(autoLabel);
                if (originType === 'action') {
                    addHoverListeners(finalInstance, currentId);
                } else {
                    finalInstance.show();
                }
                // Optional initial style (e.g. Extract Stencil Layers' per-color-layer fill) --
                // applied here rather than left to the raw `fill`/`fill-rule` DOM attributes a
                // caller might otherwise set directly, so it participates in the same
                // styleOverride system the Style panel/Color Fill tool read and edit (undoable,
                // survives re-renders via applyShapeStyleOverride, not just a one-off attribute).
                // ROADMAP 45: merged with this shape-class's "apply to future" default (if any) --
                // the explicit per-shape styleOverride above still wins field-by-field where both
                // set the same key.
                const bucket = styleDefaultBucket(shapeClass);
                const classDefault = bucket ? defaultStyleByClassRef.current[bucket] : undefined;
                // ROADMAP ("the color fill tool shall be reused... any drawing tool and shape
                // insertion shall receive the color fill while that toggle is on"): same
                // "fills in only where the caller/class-default didn't already set a value"
                // priority as the class default above, but keyed off `colorFillStickyMode`
                // instead of shape class, and applies across EVERY shape class (not bucketed).
                // Only the STATIC (plain hex / 'transparent') half of `colorFillConfig` can be
                // applied synchronously here -- a Dynamic (channel-bound) Fill/Border needs an
                // async resolve (`useColorFillApply.ts`'s existing `applyColorFill`) against a
                // shape that's already committed to `shapes` state, which this creation choke
                // point runs before; skipped here rather than guessed at (a real, separate gap,
                // not silently faked).
                const colorFillSticky = useEditorStore.getState().colorFillStickyMode
                    ? useEditorStore.getState().colorFillConfig : undefined;
                const colorFillStyleOverride: ShapeStyleOverride | undefined = colorFillSticky ? {
                    ...(typeof colorFillSticky.color === 'string' ? { color: colorFillSticky.color } : {}),
                    ...(typeof colorFillSticky.edgecolor === 'string' ? { edgecolor: colorFillSticky.edgecolor } : {}),
                } : undefined;
                const effectiveStyleOverride: ShapeStyleOverride | undefined =
                    (classDefault && Object.keys(classDefault).length > 0) ||
                    (colorFillStyleOverride && Object.keys(colorFillStyleOverride).length > 0) || styleOverride
                        ? { ...classDefault, ...colorFillStyleOverride, ...styleOverride }
                        : undefined;
                if (effectiveStyleOverride) applyShapeStyleOverride(finalInstance.node as SVGElement, effectiveStyleOverride, false, finalInstance.isLine);
                preparedShapes.push({ finalInstance, shapeClass, id: currentId, label: autoLabel, origin, skeleton, styleOverride: effectiveStyleOverride, isBackground, grouping, groupColorRule, resolvedColors, positionOffset, anchorFromBox });
            }
            sendSvgToBackend(preparedShapes.map(({ finalInstance, shapeClass, id, label }) => ({ shapeInstance: finalInstance, shapeClass, id, label })));
            // Phase 2: Pure state update — no DOM mutations or side effects.
            setShapes(prev => {
                const updatedShapes = { ...prev };
                for (const { finalInstance, shapeClass, id, label, origin, skeleton, styleOverride, isBackground, grouping, groupColorRule, resolvedColors, positionOffset, anchorFromBox } of preparedShapes) {
                    updatedShapes[id] = {
                        id,
                        shapeClass,
                        shapeInstance: finalInstance,
                        label,
                        layerId: layerId ?? uniActiveIdRef.current,
                        ...(origin ? { origin } : {}),
                        ...(skeleton ? { skeleton } : {}),
                        ...(styleOverride ? { styleOverride } : {}),
                        ...(isBackground ? { isBackground } : {}),
                        ...(grouping ? { grouping } : {}),
                        ...(groupColorRule ? { groupColorRule } : {}),
                        ...(resolvedColors ? { resolvedColors } : {}),
                        ...(positionOffset ? { positionOffset } : {}),
                        ...(anchorFromBox ? { anchorFromBox } : {}),
                        // ROADMAP: shape creation-date tracking -- this is the one real choke
                        // point every new shape passes through (dumb, smart, chain), so it's set
                        // here rather than scattered across each drawing tool's own commit path.
                        createdAt: new Date().toISOString(),
                    };
                }
                return updatedShapes;
            }, layerId);

            // Pattern Draw: fold the new shapes into the cell (no-op unless the mode is on and has a cell).
            if (originType === 'action') {
                schedulePatternWrap(
                    preparedShapes.map(p => ({ id: p.id, instance: p.finalInstance, isLine: !!p.finalInstance.isLine, shapeClass: p.shapeClass, label: p.label })),
                    {
                        setShapes: updater => setShapes(updater, layerId),
                        createExtraLine: (rings, cls, lineLabel) => createShapes(e, [{ shapeInstance: createSvgShape(getActiveContainer(), rings, true), shapeClass: cls, id: '', label: lineLabel }], 'action', layerId),
                    },
                );
            }

            if (originType === 'action') {
                // Push preparedShapes (real generated ids + finalized instances), not the raw
                // input shapeObjArr — new shapes are created with id: '' and only get their
                // real id assigned above, so pushing the input verbatim breaks undo/redo lookup.
                const finalizedShapeObjArr: ShapeObjItem[] = preparedShapes.map(({ finalInstance, shapeClass, id, label, origin, skeleton, isBackground, grouping, groupColorRule, resolvedColors, positionOffset, anchorFromBox }) => ({
                    shapeInstance: finalInstance, shapeClass, id, label, origin, skeleton, isBackground, grouping, groupColorRule, resolvedColors, positionOffset, anchorFromBox,
                }));
                useEditorStore.getState().pushUndoableAction({
                    label: 'CREATE_SHAPES',
                    undo: () => deleteShapesRef.current(finalizedShapeObjArr.map(s => s.id), 'undo'),
                    // `e` is createShapes' own parameter, already in scope here — redoLast used to
                    // thread its own click/keyboard event through for this, but createShapes never
                    // actually reads `e` on this (non-selection) code path, so reusing the
                    // original triggering event is behaviorally identical. `layerId` must be
                    // passed through explicitly too -- omitting it would silently redo the
                    // shapes into whatever layer happens to be active at REDO time instead of
                    // the original target layer, same class of bug as the setShapes fix above.
                    redo: () => createShapes(e, finalizedShapeObjArr, 'redo', layerId),
                    discard: () => discardCreatedShapes(finalizedShapeObjArr),
                });
                if (allowAutoMerge && autoMergeOnDrawRef.current && preparedShapes.length === 1 && preparedShapes[0].shapeClass === 'dumb-shape') {
                    const { finalInstance, id, label } = preparedShapes[0];
                    void tryAutoMergeNewShape({ id, label, layerId: layerId ?? uniActiveIdRef.current, shapeInstance: finalInstance });
                }
            }
            setCurrentShape(null);
        } else {
            const { shapeInstance, shapeClass: _shapeClass } = shapeObjArr[0];
            const drawPoly = shapeInstance as SvgPolygon;
            if (typeof drawPoly.draw === 'function') {
                drawPoly.draw('done');
                drawPoly.draw('stop');
            }
            // Selection shapes are not stored
            selectShapesLocally(e as MouseEvent, drawPoly);
            drawPoly.animate(300).opacity(0).after(() => drawPoly.remove());
        }
    };

    return createShapes;
}

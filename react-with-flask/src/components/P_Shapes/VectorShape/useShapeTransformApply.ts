import { useCallback } from 'react';
import { cloneRings, backendPolygonsToRings } from './svg_shape';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeId, ShapeRecord, ShapeRings, ShapesDict, ShapeObjItem, SelectedShapeEntry, OriginType,
    TextShapeParams,
} from '../../../types';

/** An anchor-free / own-center-relative transform op, worth remembering onto a text shape's
 *  `textParams.postOps` so re-editing the text later can replay it -- see that field's own doc
 *  comment in types.ts for exactly which cases qualify. */
type RecordableOp = NonNullable<TextShapeParams['postOps']>[number];

export interface UseShapeTransformApplyArgs {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    sendSvgToBackend: (shapeObjArr: ShapeObjItem[]) => Promise<void>;
    updateShapes: (shapeUpdateArr: ShapeObjItem[], originType?: OriginType) => void;
}

/** The three small "act on the current selection" primitives that
 *  `useShapeOperationHandlers` (rotate/scale/skew/buffer/simplify/etc.) is built on top of, plus
 *  the plain clipboard-copy handler -- extracted verbatim from P_Shapes.tsx (ROADMAP's ongoing
 *  P_Shapes refactor item). `applyTransformToSelected` and `applyRingsMapToShapes` are both
 *  undo-aware label-preserving shape-point mutators (the former takes a client-side point
 *  transform, the latter applies a rings map already computed by the backend); `handleCopySelected`
 *  is the plain clipboard copy used by both the Ctrl+C keyboard shortcut area and the Shapes panel's
 *  Copy button. All three are consumed as args by `useShapeOperationHandlers`, so this hook's call
 *  site in P_Shapes.tsx must stay positioned before that one (same order as before extraction).
 *  `applyTransformToSelected` also still has one direct caller left in P_Shapes.tsx itself (the
 *  arrow-key nudge handler), and `handleCopySelected` is also wired directly to the Shapes panel's
 *  onCopy prop -- both confirmed via grep before this extraction. */
export function useShapeTransformApply(args: UseShapeTransformApplyArgs) {
    const { shapes, selectedShapeIds, setShapes, sendSvgToBackend, updateShapes } = args;

    /** Apply a point transform to all currently selected shapes (undo-aware, label-preserving).
     *  `recordOp`, when given, is also appended onto `textParams.postOps` for any selected shape
     *  whose origin is a text shape (see that field's doc comment) -- pass it only from a call site
     *  that used an anchor-free / own-center-relative transform, so it composes correctly on replay. */
    const applyTransformToSelected = useCallback((getNewPts: (pts: Point[]) => Point[], recordOp?: RecordableOp) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const oldShapeArr: ShapeRecord[] = [];
        const shapeUpdateArr: ShapeObjItem[] = [];
        setShapes(prev => {
            const updated = { ...prev };
            for (const id of ids) {
                if (id in prev) {
                    oldShapeArr.push({ ...prev[id] });
                    const newRings: ShapeRings = prev[id].shapeInstance.rings.map(({ exterior, holes }) => ({
                        exterior: getNewPts(exterior),
                        holes: holes.map(h => getNewPts(h)),
                    }));
                    prev[id].shapeInstance.plot(newRings);
                    let newOrigin = prev[id].origin;
                    if (recordOp && newOrigin?.type === 'text') {
                        newOrigin = { ...newOrigin, textParams: { ...newOrigin.textParams, postOps: [...(newOrigin.textParams.postOps ?? []), recordOp] } };
                        prev[id].origin = newOrigin;
                    }
                    shapeUpdateArr.push({ id, shapeInstance: prev[id].shapeInstance, shapeClass: prev[id].shapeClass, label: prev[id].label, origin: newOrigin });
                    updated[id] = { ...prev[id] };
                }
            }
            sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
            return updated;
        });
        useEditorStore.getState().pushUndoableAction({
            label: 'UPDATE_SHAPES',
            undo: () => updateShapes(oldShapeArr, 'undo'),
            redo: () => updateShapes(shapeUpdateArr, 'redo'),
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see P_Shapes.tsx's own
    // ref/functional-setState note near shapesRef; mirrors the original inline deps exactly.
    }, [selectedShapeIds, shapes]);

    /** Apply a rings map (from API result) to shapes — label-preserving. */
    const applyRingsMapToShapes = useCallback((ringsMap: Record<ShapeId, number[][][][]>) => {
        const oldShapeArr: ShapeRecord[] = [];
        const shapeUpdateArr: ShapeObjItem[] = [];
        setShapes(prev => {
            const updated = { ...prev };
            for (const [id, backendPolys] of Object.entries(ringsMap)) {
                if (id in prev) {
                    oldShapeArr.push({ ...prev[id] });
                    const newRings = backendPolygonsToRings(backendPolys);
                    prev[id].shapeInstance.plot(newRings);
                    shapeUpdateArr.push({ id, shapeInstance: prev[id].shapeInstance, shapeClass: prev[id].shapeClass, label: prev[id].label });
                    updated[id] = { ...prev[id] };
                }
            }
            sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
            return updated;
        });
        useEditorStore.getState().pushUndoableAction({
            label: 'UPDATE_SHAPES',
            undo: () => updateShapes(oldShapeArr, 'undo'),
            redo: () => updateShapes(shapeUpdateArr, 'redo'),
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see P_Shapes.tsx's own
    // ref/functional-setState note near shapesRef; mirrors the original inline deps exactly.
    }, [shapes]);

    const handleCopySelected = useCallback(() => {
        const items = selectedShapeIds
            .filter(([id]) => id in shapes)
            .map(([id]) => ({
                rings: cloneRings(shapes[id].shapeInstance.rings),
                shapeClass: shapes[id].shapeClass,
                label: shapes[id].label,
            }));
        if (items.length > 0) useEditorStore.getState().setClipboard(items);
    }, [selectedShapeIds, shapes]);

    return { applyTransformToSelected, applyRingsMapToShapes, handleCopySelected };
}

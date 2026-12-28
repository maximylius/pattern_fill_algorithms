import { useCallback } from 'react';
import { applyShapeStyleOverride } from './svg_shape';
import { useEditorStore } from '../../../stores/editorStore';
import type { ShapeId, ShapeRecord, ShapesDict, ShapeObjItem, ShapeStyleOverride, SelectedShapeEntry, OriginType } from '../../../types';

export interface UseShapeStylingArgs {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    updateShapes: (shapeUpdateArr: ShapeObjItem[], originType?: OriginType) => void;
}

/** Style-override application (ROADMAP 2.20) and the "Background Element" toggle -- extracted
 *  verbatim from P_Shapes.tsx (ROADMAP.md's "continue the P_Shapes refactor" ask). Both are pure
 *  client-side (no backend round-trip): patch `styleOverride`/`isBackground` on shapes and apply
 *  as inline CSS/flag immediately, undo-aware via `pushUndoableAction` (read via
 *  `useEditorStore.getState()` here, same pattern as the other already-extracted VectorShape
 *  hooks in this category). `applyStyleToIds` is used both by the Style panel's "apply to
 *  selection" (via `handleApplyStyle`) and the Color Fill tool (which targets an explicit clicked
 *  shape id, not the current selection) -- P_Shapes.tsx still keeps its own `applyStyleToIdsRef`
 *  mirror for that second, earlier-defined consumer; this hook only owns the function body. */
export function useShapeStyling(args: UseShapeStylingArgs) {
    const { shapes, selectedShapeIds, setShapes, updateShapes } = args;

    const applyStyleToIds = useCallback((ids: ShapeId[], patch: Partial<ShapeStyleOverride>) => {
        const validIds = ids.filter(id => id in shapes);
        if (validIds.length === 0) return;
        const oldShapeArr: ShapeRecord[] = [];
        const shapeUpdateArr: ShapeObjItem[] = [];
        setShapes(prev => {
            const next = { ...prev };
            for (const id of validIds) {
                oldShapeArr.push(prev[id]);
                const mergedOverride: ShapeStyleOverride = { ...prev[id].styleOverride };
                for (const [k, v] of Object.entries(patch)) {
                    const key = k as keyof ShapeStyleOverride;
                    if (v === undefined) delete mergedOverride[key];
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- assigning a
                    // known-matching value back onto its own key, generic over ShapeStyleOverride's
                    // several distinct field types
                    else (mergedOverride as any)[key] = v;
                }
                const hasAnyOverride = Object.keys(mergedOverride).length > 0;
                const newRecord: ShapeRecord = { ...prev[id], styleOverride: hasAnyOverride ? mergedOverride : undefined, updatedAt: new Date().toISOString() };
                next[id] = newRecord;
                applyShapeStyleOverride(newRecord.shapeInstance.node as SVGElement, newRecord.styleOverride, false, newRecord.shapeInstance.isLine);
                shapeUpdateArr.push({
                    id, shapeInstance: newRecord.shapeInstance, shapeClass: newRecord.shapeClass,
                    label: newRecord.label, styleOverride: newRecord.styleOverride,
                });
            }
            return next;
        });
        useEditorStore.getState().pushUndoableAction({
            label: 'APPLY_STYLE',
            undo: () => updateShapes(oldShapeArr.map(r => ({ id: r.id, shapeInstance: r.shapeInstance, shapeClass: r.shapeClass, label: r.label, styleOverride: r.styleOverride })), 'undo'),
            redo: () => updateShapes(shapeUpdateArr, 'redo'),
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see P_Shapes.tsx's own
    // ref/functional-setState note near shapesRef; mirrors the original inline deps exactly.
    }, [shapes]);

    const handleApplyStyle = useCallback((patch: Partial<ShapeStyleOverride>) => {
        applyStyleToIds(selectedShapeIds.map(([id]) => id), patch);
    }, [selectedShapeIds, applyStyleToIds]);

    // ROADMAP "Background Element" -- toggles `isBackground` on every currently-selected shape.
    // Same undo/redo shape as applyStyleToIds just above, minus the merge-vs-clear complexity
    // (isBackground is a plain boolean, not a partial-patch object).
    const handleToggleBackground = useCallback((checked: boolean) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length === 0) return;
        const oldShapeArr: ShapeRecord[] = [];
        setShapes(prev => {
            const next = { ...prev };
            for (const id of ids) {
                oldShapeArr.push(prev[id]);
                next[id] = { ...prev[id], isBackground: checked };
            }
            return next;
        });
        useEditorStore.getState().pushUndoableAction({
            label: 'TOGGLE_BACKGROUND',
            undo: () => setShapes(prev => {
                const next = { ...prev };
                for (const r of oldShapeArr) if (r.id in next) next[r.id] = { ...next[r.id], isBackground: r.isBackground };
                return next;
            }),
            redo: () => setShapes(prev => {
                const next = { ...prev };
                for (const id of ids) if (id in next) next[id] = { ...next[id], isBackground: checked };
                return next;
            }),
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see P_Shapes.tsx's own
    // ref/functional-setState note near shapesRef; mirrors the original inline deps exactly.
    }, [selectedShapeIds, shapes]);

    return { applyStyleToIds, handleApplyStyle, handleToggleBackground };
}

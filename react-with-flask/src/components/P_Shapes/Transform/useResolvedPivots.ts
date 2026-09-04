import { useEffect, useMemo, type RefObject } from 'react';
import type { ShapesDict, SelectedShapeEntry } from '../../../types';
import { useEditorStore } from '../../../stores/editorStore';
import { allExteriorPoints } from '../VectorShape/svg_shape';
import { getOriginForPoints } from './transformMath';

/** Resolves the rotate/skew handles' current pivot points from the live selection + the store's
 *  `rotCenterMode`/`customRotCenter`/`skewPivot`, and mirrors each into the ref P_Shapes.tsx
 *  passes to `useTransformHandles.ts` (which needs a non-stale read inside drag-gesture
 *  closures). Extracted verbatim out of P_Shapes.tsx as part of the "pull inline state/handlers
 *  out into category folders" pass. */
export function useResolvedPivots(
    shapes: ShapesDict,
    selectedShapeIds: SelectedShapeEntry[],
    resolvedRotatePivotRef: RefObject<[number, number] | null>,
    resolvedSkewPivotRef: RefObject<[number, number] | null>,
) {
    const rotCenterMode = useEditorStore(s => s.rotCenterMode);
    const customRotCenter = useEditorStore(s => s.customRotCenter);
    const skewPivot = useEditorStore(s => s.skewPivot);

    /** Where the on-canvas rotate handle currently pivots around — drawn as a dashed line +
     *  draggable marker in BoundingBoxOverlay. null when rotCenterMode is 'shape' (the default)
     *  with more than one shape selected, since each shape then spins around its own separate
     *  centroid and there's no single point to show. */
    const resolvedRotatePivot = useMemo<[number, number] | null>(() => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length === 0) return null;
        if (rotCenterMode === 'custom') return customRotCenter;
        if (rotCenterMode === 'origin') return [0, 0];
        const allPts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
        if (allPts.length === 0) return null;
        if (rotCenterMode === 'bottom-left' || rotCenterMode === 'bottom-right' || rotCenterMode === 'top-left' || rotCenterMode === 'top-right') {
            return getOriginForPoints(allPts, rotCenterMode);
        }
        if (rotCenterMode === 'group' || ids.length === 1) {
            return [
                allPts.reduce((s, [x]) => s + x, 0) / allPts.length,
                allPts.reduce((s, [, y]) => s + y, 0) / allPts.length,
            ];
        }
        return null; // 'shape' mode, multiple shapes: no single shared pivot
    }, [selectedShapeIds, shapes, rotCenterMode, customRotCenter]);
    useEffect(() => { resolvedRotatePivotRef.current = resolvedRotatePivot; }, [resolvedRotatePivot, resolvedRotatePivotRef]);

    /** Skew's pivot — always a single shared point for the whole selection (no per-shape mode
     *  like rotate has). Defaults to the selection's own combined centroid until dragged. */
    const resolvedSkewPivot = useMemo<[number, number] | null>(() => {
        if (skewPivot) return skewPivot;
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length === 0) return null;
        const allPts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
        if (allPts.length === 0) return null;
        return [
            allPts.reduce((s, [x]) => s + x, 0) / allPts.length,
            allPts.reduce((s, [, y]) => s + y, 0) / allPts.length,
        ];
    }, [skewPivot, selectedShapeIds, shapes]);
    useEffect(() => { resolvedSkewPivotRef.current = resolvedSkewPivot; }, [resolvedSkewPivot, resolvedSkewPivotRef]);

    return { resolvedRotatePivot, resolvedSkewPivot };
}

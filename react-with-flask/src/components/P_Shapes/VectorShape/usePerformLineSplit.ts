import type { RefObject } from 'react';
import { createSvgShape } from './svg_shape';
import { splitLineAtCrossings } from '../utils/line-polygon';
import { nextSplitLabel, toDefaultLabel } from '../../../utils/shapeLabels';
import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeId, ShapeRecord, ShapesDict, SvgShape } from '../../../types';

export interface UsePerformLineSplitArgs {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches usePerformPathSplit.ts's
    // own established convention for this untyped svg.js-adjacent param.
    getActiveContainer: () => any;
    shapesRef: RefObject<ShapesDict>;
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
}

/** ROADMAP (Vector Path/Split Path/Join Path/Eraser cluster): cutting a LINE-shape (an open
 *  Vector Path, including a "closed ring drawn as an open path" -- first/last point coincide but
 *  `shapeClass` is `'line-shape'`, not a closed polygon) with Substract active is NOT the same
 *  operation as cutting a closed dumb/smart-shape polygon -- a line has no interior for a real
 *  Shapely area-split (`usePerformPathSplit.ts`) to divide into two closed pieces. Instead it's
 *  cut into MULTIPLE separate open line-shapes at every point the drawn cutting path crosses it,
 *  via `splitLineAtCrossings` (pure client-side line-intersection-and-split, `utils/line-
 *  polygon.ts`) -- deliberately no backend round-trip for this v1, since Vector Path drawing is
 *  already all client-side and the common (non-self-intersecting) case this handles doesn't need
 *  one. Mirrors `usePerformPathSplit.ts`'s "one shape becomes N, undo-aware" shape exactly, just
 *  with a different underlying split primitive -- called from
 *  `useOutlineVectorPathDrawing.ts`'s same two Substract-finalize branches, dispatched there by
 *  target `shapeClass` (line-shape -> this hook, closed polygon -> `usePerformPathSplit`). */
export function usePerformLineSplit(args: UsePerformLineSplitArgs) {
    const { getActiveContainer, shapesRef, elementToShapeIdRef, setShapes, addHoverListeners } = args;

    return (shapeIds: ShapeId[], cutPathPoints: Point[]) => {
        const removedRecords: ShapeRecord[] = [];
        const addedRecords: ShapeRecord[] = [];
        const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');

        for (const shapeId of shapeIds) {
            const origRecord = shapesRef.current[shapeId];
            if (!origRecord) continue;
            const inst = origRecord.shapeInstance;
            // Multi-part line-shapes (rare -- Vector Path always produces a single-ring instance)
            // aren't handled by this v1; left untouched rather than guessing which part to cut.
            if (inst.rings.length !== 1) continue;
            const targetPts = inst.rings[0].exterior;
            const pieces = splitLineAtCrossings(targetPts, cutPathPoints)
                .filter(p => p.length >= 2); // "paths with less than 2 points are considered deleted"
            if (pieces.length <= 1) continue; // no real crossing -- leave this shape untouched

            removedRecords.push(origRecord);
            const origLabel = origRecord.label ?? toDefaultLabel(origRecord.shapeClass);
            pieces.forEach((piecePts, i) => {
                const instance = createSvgShape(getActiveContainer(), [{ exterior: piecePts, holes: [] }], true);
                (instance.node as SVGElement).classList.add('line-shape');
                const newId = `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}` as ShapeId;
                addHoverListeners(instance, newId);
                const label = nextSplitLabel(origLabel, i + 1, usedLabels);
                usedLabels.push(label);
                addedRecords.push({ id: newId, shapeClass: 'line-shape', shapeInstance: instance, label, layerId: origRecord.layerId });
            });
        }

        if (addedRecords.length === 0) return;

        useEditorStore.getState().cleanRedoStack();
        for (const rec of removedRecords) {
            rec.shapeInstance.hide();
            delete shapesRef.current[rec.id];
        }
        for (const rec of addedRecords) shapesRef.current[rec.id] = rec;
        setShapes(prev => {
            const next = { ...prev };
            for (const rec of removedRecords) delete next[rec.id];
            for (const rec of addedRecords) next[rec.id] = rec;
            return next;
        });

        useEditorStore.getState().pushUndoableAction({
            label: 'SPLIT_LINE_SHAPE',
            undo: () => {
                for (const rec of addedRecords) rec.shapeInstance.hide();
                for (const rec of removedRecords) {
                    rec.shapeInstance.show();
                    elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                }
                setShapes(prev => {
                    const next = { ...prev };
                    for (const rec of addedRecords) delete next[rec.id];
                    for (const rec of removedRecords) next[rec.id] = rec;
                    return next;
                });
            },
            redo: () => {
                for (const rec of removedRecords) rec.shapeInstance.hide();
                for (const rec of addedRecords) {
                    rec.shapeInstance.show();
                    elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                }
                setShapes(prev => {
                    const next = { ...prev };
                    for (const rec of removedRecords) delete next[rec.id];
                    for (const rec of addedRecords) next[rec.id] = rec;
                    return next;
                });
            },
        });
    };
}

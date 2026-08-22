import type { RefObject } from 'react';
import { createSvgShape, backendPolygonsToRings } from './svg_shape';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { nextSplitLabel, toDefaultLabel } from '../../../utils/shapeLabels';
import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeId, ShapeRecord, ShapesDict, SvgShape } from '../../../types';

export interface UsePerformPathSplitArgs {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drawInstance/getActiveContainer
    // return untyped svg.js instances, matching svg_shape.ts's own established convention for
    // this library (see its ~25 deliberate any casts).
    drawInstance: RefObject<any>;
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapesRef: RefObject<ShapesDict>;
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
}

/** Roadmap "Vector Path as a subtract shape actually splits a polygon" — unlike a polygon-vs-
 *  polygon boolean difference (cutting a hole), this cuts each affected shape's polygon along the
 *  drawn line via /api/split-path (shapely.ops.split server-side) and replaces the original shape
 *  with one new shape per resulting piece. Called from the vector-path finalize branches when
 *  substractMode is active. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction
 *  item — pick up opportunistically whenever a handler is touched/self-contained). */
export function usePerformPathSplit(args: UsePerformPathSplitArgs) {
    const {
        drawInstance, getActiveContainer, shapesRef, elementToShapeIdRef, setShapes,
        addHoverListeners,
    } = args;

    return async (shapeIds: ShapeId[], pathPoints: Point[]) => {
        if (!drawInstance.current) return;
        try {
            const shapesToSplit = shapeIds.map(id => ({
                shapeId: id,
                rings: shapesRef.current[id]?.shapeInstance.rings
            }));

            const response = await fetch('/api/split-path', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shapes: shapesToSplit, path: pathPoints })
            });

            if (!response.ok) {
                useEditorStore.getState().setApiError(`Path split failed: ${await extractApiErrorMessage(response)}`);
                return;
            }

            const data = await response.json();
            if (data.error) {
                useEditorStore.getState().setApiError(`Path split error: ${data.error}`);
                return;
            }

            const removedRecords: ShapeRecord[] = [];
            const addedRecords: ShapeRecord[] = [];
            const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');

            for (const result of (data.results ?? [])) {
                if (!result.split || !result.pieces?.length) continue;
                const shapeId = result.shapeId as ShapeId;
                const origRecord = shapesRef.current[shapeId];
                if (!origRecord) continue;

                removedRecords.push(origRecord);

                (result.pieces as number[][][][][]).forEach((piecePolygons, i) => {
                    const rings = backendPolygonsToRings(piecePolygons);
                    if (rings.length === 0) return;
                    const instance = createSvgShape(getActiveContainer(), rings);
                    (instance.node as SVGElement).classList.add(origRecord.shapeClass);
                    const newId = `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}` as ShapeId;
                    addHoverListeners(instance, newId);
                    const origLabel = origRecord.label ?? toDefaultLabel(origRecord.shapeClass);
                    const label = nextSplitLabel(origLabel, i + 1, usedLabels);
                    usedLabels.push(label);
                    addedRecords.push({ id: newId, shapeClass: origRecord.shapeClass, shapeInstance: instance, label, layerId: origRecord.layerId });
                });
            }

            if (addedRecords.length === 0) return;

            useEditorStore.getState().cleanRedoStack();
            for (const rec of removedRecords) {
                rec.shapeInstance.hide();
                delete shapesRef.current[rec.id];
            }
            for (const rec of addedRecords) {
                shapesRef.current[rec.id] = rec;
            }
            setShapes(prev => {
                const next = { ...prev };
                for (const rec of removedRecords) delete next[rec.id];
                for (const rec of addedRecords) next[rec.id] = rec;
                return next;
            });

            useEditorStore.getState().pushUndoableAction({
                label: 'SPLIT_PATH',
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
        } catch (error) {
            console.error('Path split fetch error:', error);
            useEditorStore.getState().setApiError(`Path split failed: ${error}`);
        }
    };
}

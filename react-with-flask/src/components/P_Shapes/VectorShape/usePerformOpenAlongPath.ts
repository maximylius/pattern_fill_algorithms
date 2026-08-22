import type { RefObject } from 'react';
import { createSvgShape } from './svg_shape';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { toDefaultLabel, nextShapeLabel } from '../../../utils/shapeLabels';
import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeId, ShapeRecord, ShapesDict, SvgShape } from '../../../types';

export interface UsePerformOpenAlongPathArgs {
    // drawInstance/getActiveContainer return untyped svg.js instances, matching svg_shape.ts's
    // own established convention.
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapesRef: RefObject<ShapesDict>;
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
    /** ROADMAP "Split Path tool: ... two modes" -- current value of the toolbar's snap-to-
     *  vertices toggle, read at call time (not a dependency) so this hook's returned function
     *  identity doesn't need to change every time the toggle flips. */
    snapToVerticesRef: RefObject<boolean>;
}

/** The real "Split Path" tool deliverable (`/api/open-along-path`): "opens" a closed dumb-shape
 *  polygon into one or more open Vector Paths by cutting its boundary ring at the points a
 *  finalized Vector Path crosses it — distinct from Substract + Vector Path's area split into
 *  closed polygon pieces (`usePerformPathSplit.ts`/`/api/split-path`), which those two modes
 *  were previously (incorrectly) sharing. Untouched parts of a multi-part shape come back still
 *  closed (`closed_pieces`) and are inserted alongside the new open paths as separate shapes in
 *  the same undo entry — a v1 tradeoff (documented on the backend route too): the original
 *  "kept in one group" ask would need a single shape record that mixes open and closed subpaths,
 *  not attempted here. Extracted as its own hook from the start (not extracted out of
 *  P_Shapes.tsx — this is new code), matching `usePerformPathSplit.ts`'s own shape. */
export function usePerformOpenAlongPath(args: UsePerformOpenAlongPathArgs) {
    const {
        drawInstance, getActiveContainer, shapesRef, elementToShapeIdRef, setShapes,
        addHoverListeners, snapToVerticesRef,
    } = args;

    return async (shapeIds: ShapeId[], pathPoints: Point[]) => {
        if (!drawInstance.current) return;
        try {
            const shapesToOpen = shapeIds.map(id => ({
                shapeId: id,
                rings: shapesRef.current[id]?.shapeInstance.rings
            }));

            const response = await fetch('/api/open-along-path', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    shapes: shapesToOpen, path: pathPoints,
                    snap_to_vertices: snapToVerticesRef.current,
                })
            });

            if (!response.ok) {
                useEditorStore.getState().setApiError(`Split path failed: ${await extractApiErrorMessage(response)}`);
                return;
            }

            const data = await response.json();
            if (data.error) {
                useEditorStore.getState().setApiError(`Split path error: ${data.error}`);
                return;
            }

            const removedRecords: ShapeRecord[] = [];
            const addedRecords: ShapeRecord[] = [];
            const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');

            for (const result of (data.results ?? [])) {
                if (!result.opened) continue;
                const shapeId = result.shapeId as ShapeId;
                const origRecord = shapesRef.current[shapeId];
                if (!origRecord) continue;

                removedRecords.push(origRecord);

                const openPaths: Point[][] = result.paths ?? [];
                const closedPieces: Point[][][] = result.closed_pieces ?? [];

                openPaths.forEach((pathPts, i) => {
                    if (pathPts.length < 2) return;
                    const instance = createSvgShape(getActiveContainer(), [{ exterior: pathPts, holes: [] }], true);
                    (instance.node as SVGElement).classList.add('line-shape');
                    const newId = `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}` as ShapeId;
                    addHoverListeners(instance, newId);
                    const label = nextShapeLabel(`${origRecord.label ?? toDefaultLabel('line-shape')} Path`, usedLabels);
                    usedLabels.push(label);
                    addedRecords.push({ id: newId, shapeClass: 'line-shape', shapeInstance: instance, label, layerId: origRecord.layerId });
                });

                closedPieces.forEach((piece, i) => {
                    const exterior = piece[0] ?? [];
                    if (exterior.length < 3) return;
                    const instance = createSvgShape(getActiveContainer(), [{ exterior, holes: [] }]);
                    (instance.node as SVGElement).classList.add(origRecord.shapeClass);
                    const newId = `${Date.now()}_c${i}_${Math.random().toString(36).slice(2, 7)}` as ShapeId;
                    addHoverListeners(instance, newId);
                    const label = nextShapeLabel(origRecord.label ?? toDefaultLabel(origRecord.shapeClass), usedLabels);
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
                label: 'OPEN_ALONG_PATH',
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
            console.error('Open-along-path fetch error:', error);
            useEditorStore.getState().setApiError(`Split path failed: ${error}`);
        }
    };
}

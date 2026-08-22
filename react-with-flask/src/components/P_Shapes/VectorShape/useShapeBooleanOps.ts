import type { RefObject } from 'react';
import { createSvgShape, backendPolygonsToRings, cloneRings } from './svg_shape';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { useEditorStore } from '../../../stores/editorStore';
import type { ShapeId, ShapeRecord, ShapesDict, SelectedShapeEntry, SvgShape } from '../../../types';

export interface UseShapeBooleanOpsArgs {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drawInstance/getActiveContainer
    // return untyped svg.js instances, matching svg_shape.ts's own established convention.
    drawInstance: RefObject<any>;
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
}

/** `substract_shapes`/`union_shapes` — the two boolean-op handlers behind the Combination Tools
 *  panel's Subtract/Union buttons (and Substract Polygon tool finalize). Extracted verbatim from
 *  `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up opportunistically). Both round-trip
 *  through the backend (`/api/shapes/difference`/`/api/shapes/union`) since boolean ops need real
 *  Shapely geometry, not something doable client-side. */
export function useShapeBooleanOps(args: UseShapeBooleanOpsArgs) {
    const {
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners,
    } = args;

    // pos_id keeps its id/label (its geometry becomes pos - union(substract_ids)); the
    // substract_ids shapes get removed from the canvas, same as an eraser cut would — mirrors
    // union_shapes below, just with a base shape whose identity persists instead of a fresh
    // result id.
    const substract_shapes = async (pos_id: ShapeId, substract_ids: ShapeId[]) => {
        if (!(pos_id in shapes) || !drawInstance.current) return;
        const validSubtractIds = substract_ids.filter(id => id in shapes && id !== pos_id);
        if (validSubtractIds.length === 0) return;

        const posShape = shapes[pos_id];
        const posData = { rings: posShape.shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) };
        const subtractData = validSubtractIds.map(id => ({
            rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]),
        }));

        try {
            const response = await fetch('/api/shapes/difference', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pos: posData, subtract: subtractData }),
            });
            const data = await response.json();
            if (data.error) { useEditorStore.getState().setApiError(`Difference failed: ${data.error}`); return; }
            // Fully consumed (nothing left of pos) — leave everything untouched rather than
            // silently deleting the base shape out from under the user.
            if (!data.polygons || data.polygons.length === 0) return;

            const originalPosRings = cloneRings(posShape.shapeInstance.rings);
            const newRings = backendPolygonsToRings(data.polygons);
            const removedRecords = validSubtractIds.map(id => shapes[id]);

            const applyResult = () => {
                posShape.shapeInstance.plot(newRings);
                removedRecords.forEach(rec => rec.shapeInstance.hide());
                setShapes(prev => {
                    const next = { ...prev, [pos_id]: { ...posShape } };
                    for (const rec of removedRecords) delete next[rec.id];
                    return next;
                });
            };

            useEditorStore.getState().cleanRedoStack();
            useEditorStore.getState().pushUndoableAction({
                label: 'SUBTRACT_SHAPES',
                undo: () => {
                    posShape.shapeInstance.plot(originalPosRings);
                    removedRecords.forEach(rec => {
                        elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                        rec.shapeInstance.show();
                    });
                    setShapes(prev => {
                        const next = { ...prev, [pos_id]: { ...posShape } };
                        for (const rec of removedRecords) next[rec.id] = rec;
                        return next;
                    });
                },
                redo: applyResult,
            });
            applyResult();
            useEditorStore.getState().setSelectedShapeIds([[pos_id, [], []]]);
        } catch (err) {
            console.error('Difference failed:', err);
            useEditorStore.getState().setApiError(`Difference failed: ${err}`);
        }
    };

    const union_shapes = async (triggerIds: ShapeId[]) => {
        const allIds = Array.from(new Set([...triggerIds, ...selectedShapeIds.map(([id]) => id)]))
            .filter(id => id in shapes);
        if (allIds.length < 2 || !drawInstance.current) return;

        const shapesData = allIds.map(id => ({
            rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]),
        }));

        try {
            const response = await fetch('/api/shapes/union', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shapes: shapesData }),
            });
            if (!response.ok) { useEditorStore.getState().setApiError(`Union failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            if (data.error) { useEditorStore.getState().setApiError(`Union failed: ${data.error}`); return; }
            if (!data.polygons || data.polygons.length === 0) return;

            const primaryRecord = shapes[allIds[0]];
            const baseLabel = (primaryRecord.label ?? primaryRecord.shapeClass).replace(/ \d+$/, '');
            const shapeClass = allIds.every(id => shapes[id].shapeClass === 'dumb-shape') ? 'dumb-shape' : 'smart-shape';

            const rings = backendPolygonsToRings(data.polygons);
            const resultInstance = createSvgShape(getActiveContainer(), rings);
            (resultInstance.node as SVGElement).classList.add(shapeClass);
            const newId = Date.now().toString();
            const existingLabels = Object.values(shapes).filter(s => !allIds.includes(s.id)).map(s => s.label ?? '');
            const newLabel = nextShapeLabel(baseLabel, existingLabels);
            const resultRecord: ShapeRecord = { id: newId, shapeClass, shapeInstance: resultInstance, label: newLabel };
            addHoverListeners(resultInstance, newId);

            useEditorStore.getState().cleanRedoStack();
            const sources = allIds.map(id => shapes[id]);
            useEditorStore.getState().pushUndoableAction({
                label: 'UNION_SHAPES',
                undo: () => {
                    resultRecord.shapeInstance.hide();
                    sources.forEach(source => {
                        elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
                        source.shapeInstance.show();
                    });
                    setShapes(prev => {
                        const next = { ...prev };
                        delete next[resultRecord.id];
                        for (const source of sources) next[source.id] = source;
                        return next;
                    });
                },
                redo: () => {
                    sources.forEach(source => source.shapeInstance.hide());
                    resultRecord.shapeInstance.show();
                    elementToShapeIdRef.current.set(resultRecord.shapeInstance.node, resultRecord.id);
                    setShapes(prev => {
                        const next = { ...prev, [resultRecord.id]: resultRecord };
                        for (const source of sources) delete next[source.id];
                        return next;
                    });
                },
            });
            for (const id of allIds) shapes[id].shapeInstance.hide();
            setShapes(prev => {
                const next = { ...prev, [newId]: resultRecord };
                for (const id of allIds) delete next[id];
                return next;
            });
            useEditorStore.getState().setSelectedShapeIds([[newId, [], []]]);
        } catch (err) {
            console.error('Union failed:', err);
            useEditorStore.getState().setApiError(`Union failed: ${err}`);
        }
    };

    return { substract_shapes, union_shapes };
}

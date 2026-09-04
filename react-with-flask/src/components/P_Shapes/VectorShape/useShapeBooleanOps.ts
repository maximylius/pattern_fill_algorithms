import { useCallback } from 'react';
import type { RefObject } from 'react';
import { createSvgShape, backendPolygonsToRings, cloneRings } from './svg_shape';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { useEditorStore } from '../../../stores/editorStore';
import type { ShapeId, ShapeRecord, ShapesDict, SelectedShapeEntry, SvgShape } from '../../../types';
import type { CombinationOp } from './CombinationPanel';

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
    /** Live mirror of `shapes` (updated in a useEffect in P_Shapes.tsx) so
     *  handleCombinationHoverShape can toggle the `.hovered` class on every currently-live shape
     *  node without needing `shapes` itself in its dependency array. */
    shapesRef: RefObject<ShapesDict>;
    setHoveredShapeId: (id: ShapeId | number) => void;
}

/** `substract_shapes`/`union_shapes` — the two boolean-op handlers behind the Combination Tools
 *  panel's Subtract/Union buttons (and Substract Polygon tool finalize). Extracted verbatim from
 *  `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up opportunistically). Both round-trip
 *  through the backend (`/api/shapes/difference`/`/api/shapes/union`) since boolean ops need real
 *  Shapely geometry, not something doable client-side. */
export function useShapeBooleanOps(args: UseShapeBooleanOpsArgs) {
    const {
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners, shapesRef, setHoveredShapeId,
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

    // `merge_shapes` -- combines multiple shapes' rings into one SvgPathShape (client-side, no
    // backend round-trip needed since it's a plain ring concatenation, not a real boolean op)
    // behind the Combination Tools panel's "Group" button. Extracted verbatim from P_Shapes.tsx
    // alongside substract_shapes/union_shapes above (ROADMAP.md's "continue the P_Shapes
    // refactor" ask) -- same file since it's the same Combination Tools feature area, just a
    // third operation. `triggerIds` is unioned with whatever's currently selected (matches the
    // original inline behavior exactly).
    const merge_shapes = (triggerIds: ShapeId[]) => {
        const { selectedShapeIds: currentSelectedIds } = useEditorStore.getState();
        const allIds = Array.from(new Set([...triggerIds, ...currentSelectedIds.map(([id]) => id)]))
            .filter(id => id in shapes);
        if (allIds.length < 2 || !drawInstance.current) return;
        useEditorStore.getState().cleanRedoStack();

        const records = allIds.map(id => shapes[id]);
        // Combine all rings from all source shapes into one SvgPathShape
        const combinedRings = records.flatMap(r => r.shapeInstance.rings);
        const primary = records[0];

        const mergedInstance = createSvgShape(getActiveContainer(), combinedRings);
        (mergedInstance.node as SVGElement).classList.add(primary.shapeClass);
        addHoverListeners(mergedInstance, primary.id);

        // Hide source instances (they're still in undo stack for restore)
        records.forEach(r => r.shapeInstance.hide());

        const mergedRecord: ShapeRecord = {
            ...primary,
            shapeInstance: mergedInstance,
            label: primary.label,
        };

        useEditorStore.getState().pushUndoableAction({
            label: 'MERGE_SHAPES',
            undo: () => {
                mergedRecord.shapeInstance.hide();
                records.forEach(source => {
                    elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
                    source.shapeInstance.show();
                });
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[mergedRecord.id];
                    for (const source of records) next[source.id] = source;
                    return next;
                });
            },
            redo: () => {
                records.forEach(source => source.shapeInstance.hide());
                mergedRecord.shapeInstance.show();
                elementToShapeIdRef.current.set(mergedRecord.shapeInstance.node, mergedRecord.id);
                setShapes(prev => {
                    const next = { ...prev, [mergedRecord.id]: mergedRecord };
                    for (const id of records.slice(1).map(s => s.id)) delete next[id];
                    return next;
                });
            },
        });
        setShapes(prev => {
            const next = { ...prev, [primary.id]: mergedRecord };
            for (const id of allIds.slice(1)) delete next[id];
            return next;
        });
        useEditorStore.getState().setSelectedShapeIds([[primary.id, [], []]]);
    };

    /** CombinationPanel's onApply dispatcher -- routes the panel's chosen op to whichever of the
     *  three boolean-op functions above handles it (intersection/difference-symmetric aren't
     *  implemented yet, need backend support). Extracted alongside the ops themselves since it's
     *  a thin dispatcher with no state of its own, not a separate concern. */
    const handleCombination = (op: CombinationOp, leftIds: string[], rightIds: string[]) => {
        const allIds = [...leftIds, ...rightIds];
        if      (op === 'group')              merge_shapes(allIds);
        else if (op === 'union')              union_shapes(allIds);
        else if (op === 'difference-left')    substract_shapes(leftIds[0],  rightIds);
        else if (op === 'difference-right')   substract_shapes(rightIds[0], leftIds);
        // intersection, difference-symmetric: to be implemented with backend
    };

    /** CombinationPanel's onHoverShape -- highlights the hovered row's shape on canvas via the
     *  `.hovered` class (reads shapesRef, not `shapes`, so it doesn't need to be re-created every
     *  time shapes changes) and mirrors it into hoveredShapeId for any other hover-driven UI. */
    const handleCombinationHoverShape = useCallback((id: ShapeId | null) => {
        Object.values(shapesRef.current).forEach(shape => {
            const hovered = shape.id === id;
            shape.shapeInstance.node.classList.toggle('hovered', hovered);
        });
        setHoveredShapeId(id ?? -1);
    }, [shapesRef, setHoveredShapeId]);

    return { substract_shapes, union_shapes, merge_shapes, handleCombination, handleCombinationHoverShape };
}

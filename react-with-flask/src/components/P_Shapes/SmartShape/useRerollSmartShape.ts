import type { RefObject } from 'react';
import { createSvgShape } from '../VectorShape/svg_shape';
import { prepareArgsForApi } from '../../../parameterHelpers';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeId, ShapeRecord, ShapesDict, SvgShape,
} from '../../../types';

export interface UseRerollSmartShapeArgs {
    shapes: ShapesDict;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drawInstance/getActiveContainer
    // return untyped svg.js instances, matching svg_shape.ts's own established convention for
    // this library (see its ~25 deliberate any casts).
    drawInstance: RefObject<any>;
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
    backendPolygonsToRings: (polygons: number[][][][]) => { exterior: number[][]; holes: number[][][] }[];
}

/** Re-generates the single selected smart shape with a fresh call to
 *  /api/load-interface/smart-shapes/generate (same shape_name/args — any embedded Randomizer
 *  without a pinned seed draws a new value server-side). Extracted verbatim from `P_Shapes.tsx`
 *  (ROADMAP's P_Shapes extraction item — pick up opportunistically whenever a handler is
 *  touched/self-contained). */
export function useRerollSmartShape(args: UseRerollSmartShapeArgs) {
    const {
        shapes, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners,
        backendPolygonsToRings,
    } = args;

    return async () => {
        const selectedShapeIds = useEditorStore.getState().selectedShapeIds;
        if (selectedShapeIds.length !== 1) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape || shape.origin?.type !== 'smart') return;
        const { shapeName, args: shapeArgs } = shape.origin;
        if (!drawInstance.current) return;
        try {
            const res = await fetch('/api/load-interface/smart-shapes/generate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shape_name: shapeName, args: prepareArgsForApi(shapeArgs as Record<string, unknown>) }),
            });
            if (!res.ok) { useEditorStore.getState().setApiError(`Re-roll failed: ${await extractApiErrorMessage(res)}`); return; }
            const data = await res.json();
            if (data.error) { useEditorStore.getState().setApiError(`Re-roll failed: ${data.error}`); return; }
            if (!data.polygons?.length) return;
            const polygons: number[][][][] = data.polygons;
            const cls = shape.shapeClass;
            const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
                exterior: exterior.map(([x, y]: number[]) => [x, y] as Point),
                holes: holes.map(hole => hole.map(([x, y]: number[]) => [x, y] as Point)),
            }));
            shape.shapeInstance.hide();
            const newId = Date.now().toString();
            const newInst = createSvgShape(getActiveContainer(), rings);
            (newInst.node as SVGElement).classList.add(cls);
            addHoverListeners(newInst, newId);
            const newRecord: ShapeRecord = {
                id: newId, shapeClass: cls,
                shapeInstance: newInst,
                label: shape.label,
                origin: { type: 'smart', shapeName, args: shapeArgs },
            };
            useEditorStore.getState().pushUndoableAction({
                label: 'UNION_SHAPES',
                undo: () => {
                    newRecord.shapeInstance.hide();
                    elementToShapeIdRef.current.set(shape.shapeInstance.node, shape.id);
                    shape.shapeInstance.show();
                    setShapes(prev => {
                        const next = { ...prev };
                        delete next[newRecord.id];
                        next[shape.id] = shape;
                        return next;
                    });
                },
                redo: () => {
                    shape.shapeInstance.hide();
                    newRecord.shapeInstance.show();
                    elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newRecord.id);
                    setShapes(prev => {
                        const next = { ...prev, [newRecord.id]: newRecord };
                        delete next[shape.id];
                        return next;
                    });
                },
            });
            setShapes(prev => { const next = { ...prev, [newId]: newRecord }; delete next[id]; return next; });
            useEditorStore.getState().setSelectedShapeIds([[newId, [], []]]);
        } catch (e) {
            console.error('Re-roll failed:', e);
            useEditorStore.getState().setApiError(`Re-roll failed: ${e}`);
        }
    };
}

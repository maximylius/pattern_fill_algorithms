import type { ShapeId, ShapeObjItem, ShapesDict, ShapeRecord, ShapeRings, Point, UndoRedoAction, OriginType } from '../../../types';

/**
 * Service for shape CRUD operations
 */
export class ShapeService {
    /**
     * Create new shapes and add them to the shapes dictionary
     */
    static createShapes(
        shapeObjArr: ShapeObjItem[],
        shapes: ShapesDict,
        pushAction: (action: UndoRedoAction) => void,
        sendToBackend: (shapes: ShapeObjItem[]) => Promise<void>,
        lowestUnusedLabel: (base: string, labels: string[]) => string,
        toDefaultLabel: (toolType: string) => string,
        originType: OriginType = 'action'
    ): ShapesDict {
        const newShapes = { ...shapes };
        const oldShapeArr: ShapeRecord[] = [];
        const shapesToSend: ShapeObjItem[] = [];

        const existingLabels = Object.values(shapes).map(s => s.label || s.id);

        for (const obj of shapeObjArr) {
            const id = obj.id || `shape_${Date.now()}_${Math.random()}`;
            const labelBase = obj.labelBase || toDefaultLabel(obj.shapeClass);
            const label = lowestUnusedLabel(labelBase, existingLabels);

            newShapes[id] = {
                id,
                label,
                shapeClass: obj.shapeClass,
                shapeInstance: obj.shapeInstance,
                origin: obj.origin || { type: 'dumb-shape', toolType: 'freehand' },
            };

            existingLabels.push(label);
            shapesToSend.push({ id, shapeInstance: obj.shapeInstance, shapeClass: obj.shapeClass, label });
        }

        if (originType === 'action') {
            sendToBackend(shapesToSend).catch(console.error);
            pushAction({
                type: 'CREATE_SHAPES',
                data: { shapeObjArr: shapesToSend, oldShapeArr },
            });
        }

        return newShapes;
    }

    /**
     * Delete shapes by their IDs
     */
    static deleteShapes(
        ids: ShapeId[],
        shapes: ShapesDict,
        pushAction: (action: UndoRedoAction) => void,
        sendToBackend: (ids: ShapeId[]) => Promise<void>,
        originType: OriginType = 'action'
    ): ShapesDict {
        const newShapes = { ...shapes };
        const deletedShapes: ShapeRecord[] = [];

        for (const id of ids) {
            if (id in newShapes) {
                deletedShapes.push({ ...newShapes[id] });
                (newShapes[id].shapeInstance.node as SVGElement).remove();
                delete newShapes[id];
            }
        }

        if (originType === 'action') {
            sendToBackend(ids).catch(console.error);
            pushAction({
                type: 'DELETE_SHAPES',
                data: { ids, deletedShapes },
            });
        }

        return newShapes;
    }

    /**
     * Rename a shape
     */
    static renameShape(
        id: ShapeId,
        newLabel: string,
        shapes: ShapesDict
    ): ShapesDict {
        if (!(id in shapes)) return shapes;
        return {
            ...shapes,
            [id]: { ...shapes[id], label: newLabel },
        };
    }

    /**
     * Delete vertices from shapes
     */
    static deleteVertices(
        selectedShapeIds: Array<[ShapeId, Point[], number[]]>,
        shapes: ShapesDict,
        pushAction: (action: UndoRedoAction) => void,
        sendToBackend: (shapes: ShapeObjItem[]) => Promise<void>
    ): ShapesDict {
        const newShapes = { ...shapes };
        const oldShapes: ShapeRecord[] = [];
        const shapeUpdates: ShapeObjItem[] = [];

        for (const [shapeId, , ptIndices] of selectedShapeIds) {
            if (!(shapeId in newShapes)) continue;

            const shape = newShapes[shapeId];
            oldShapes.push({ ...shape });

            const newExterior = shape.shapeInstance.rings[0].exterior.filter(
                (_, idx) => !ptIndices.includes(idx)
            );

            // Delete shape if less than 3 vertices remain
            if (newExterior.length < 3) {
                (shape.shapeInstance.node as SVGElement).remove();
                delete newShapes[shapeId];
            } else {
                const newRings: ShapeRings = [
                    { exterior: newExterior, holes: shape.shapeInstance.rings[0].holes },
                ];
                shape.shapeInstance.plot(newRings);
                shapeUpdates.push({
                    id: shapeId,
                    shapeInstance: shape.shapeInstance,
                    shapeClass: shape.shapeClass,
                    label: shape.label,
                });
            }
        }

        if (oldShapes.length > 0) {
            sendToBackend(shapeUpdates).catch(console.error);
            pushAction({
                type: 'DELETE_VERTICES',
                data: { oldShapes, affectedIds: selectedShapeIds.map(([id]) => id) },
            });
        }

        return newShapes;
    }

    /**
     * Apply ring transformations to shapes
     */
    static applyRingsTransformation(
        ringsMap: Record<ShapeId, number[][][][]>,
        shapes: ShapesDict
    ): ShapesDict {
        const newShapes = { ...shapes };

        for (const [shapeId, polygons] of Object.entries(ringsMap)) {
            if (!(shapeId in newShapes)) continue;
            const rings = polygons.map(([exterior, ...holes]) => ({
                exterior: exterior as Point[],
                holes: holes as Point[][],
            }));
            newShapes[shapeId].shapeInstance.plot(rings);
        }

        return newShapes;
    }
}

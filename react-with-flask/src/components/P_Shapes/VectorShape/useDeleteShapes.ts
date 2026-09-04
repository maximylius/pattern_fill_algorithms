import type { RefObject } from 'react';
import { findDependentModuleShapes } from '../../../shapeModule';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    OriginType, Point, ShapeId, ShapeObjItem, ShapeRecord, ShapeRings, ShapesDict, SelectedShapeEntry,
} from '../../../types';

export interface UseDeleteShapesArgs {
    shapesRef: RefObject<ShapesDict>;
    shapes: ShapesDict;
    hoveredShapeId: ShapeId | number;
    setHoveredShapeId: (id: ShapeId | number) => void;
    setShapes: (updater: ShapesDict | ((prev: ShapesDict) => ShapesDict)) => void;
    setSelectedShapeIds: (v: SelectedShapeEntry[]) => void;
    setCurrentShape: (v: null) => void;
    sendSvgToBackend: (shapeObjArr: ShapeObjItem[]) => void | Promise<void>;
    updateShapes: (shapeUpdateArr: ShapeObjItem[], originType?: OriginType) => void;
}

/** `deleteShapes`/`deleteVertices`/`clearAll` -- the three shape-removal handlers, sharing the
 *  dependency-warning-on-delete logic, undo-stack pushes, and hide/delete-from-DOM pattern.
 *  Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item -- pick up
 *  opportunistically whenever a self-contained cluster is found). Callers needing `deleteShapes`
 *  before this hook's own call site (e.g. `useCreateShapes.ts`'s undo closure) still go through
 *  `deleteShapesRef` -- that ref stays owned by `P_Shapes.tsx` itself, assigned right after this
 *  hook returns, same as before extraction. */
export function useDeleteShapes(args: UseDeleteShapesArgs) {
    const {
        shapesRef, shapes, hoveredShapeId, setHoveredShapeId, setShapes, setSelectedShapeIds,
        setCurrentShape, sendSvgToBackend, updateShapes,
    } = args;

    const deleteShapes = (ids: ShapeId[], originType: OriginType = 'action') => {
        // ROADMAP: "warning when the user deletes... a shape on which other shapes depend --
        // 'deleting will corrupt X shapes'". A ShapeModule chain shape references its source
        // shapes by id (ChainNodeData.shapes, recursively -- see collectChainNodeLeafIds' own
        // doc comment) but its BUILT geometry is a one-time snapshot, not live-linked -- deleting
        // a referenced source shape doesn't touch that snapshot, but breaks the chain's ability
        // to ever be rebuilt again (reroll, a bbox-handle transform, or a project reload that
        // re-resolves leaf shapes -- see sendSvgToBackend's own leafShapes-resolution comment):
        // the id it looks up just won't exist anymore. Only gated on 'action' (a real, new
        // user-initiated delete) -- undo/redo replays of an already-confirmed delete must never
        // re-prompt or be blockable.
        if (originType === 'action') {
            const dependents = findDependentModuleShapes(shapesRef.current, ids);
            if (dependents.length > 0) {
                const names = dependents.map(d => d.label || d.id).join(', ');
                const proceed = window.confirm(
                    `Deleting will corrupt ${dependents.length} shape${dependents.length > 1 ? 's' : ''} that depend${dependents.length > 1 ? '' : 's'} on this: ${names}.\n\n` +
                    `They'll no longer be reconstructable the next time they're rebuilt (reroll, a transform-handle drag, or reloading the project). Delete anyway?`
                );
                if (!proceed) return;
            }
            useEditorStore.getState().cleanRedoStack();
        }
        if (ids.includes(hoveredShapeId as ShapeId)) setHoveredShapeId(-1);

        if (ids.length > 0) {
            setShapes(prev => {
                const newShapes = { ...prev };
                ids.forEach(id => {
                    if (newShapes[id]) {
                        newShapes[id].shapeInstance.hide();
                        delete newShapes[id];
                    }
                });
                return newShapes;
            });
            if (originType === 'action') {
                // shapesRef.current, not `shapes` -- deleteShapes is called from event handlers
                // set up by useEffects that don't always re-subscribe when `shapes` changes, so a
                // stale closure reading `shapes` directly could build the undo record from an old
                // snapshot (missing shapes added since, or resurrecting an already-stale instance
                // on undo). The ref always reflects the latest shapes regardless of which render's
                // closure is calling this.
                const shapeRecords = ids.map(id => shapesRef.current[id]);
                useEditorStore.getState().pushUndoableAction({
                    label: 'DELETE_SHAPES',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const rec of shapeRecords) {
                                next[rec.id] = rec;
                                rec.shapeInstance.show();
                            }
                            return next;
                        });
                    },
                    redo: () => deleteShapes(shapeRecords.map(r => r.id), 'redo'),
                });
            }
        }
    };

    const deleteVertices = (selectedShapeIds: SelectedShapeEntry[], originType: OriginType = 'action') => {
        setShapes(oldShapes => {
            const newShapes = { ...oldShapes };
            const ids_to_delete: ShapeId[] = [];
            const shapeUpdateArr: ShapeObjItem[] = [];
            const oldShapeArr: ShapeRecord[] = [];
            for (const [id, pts, ptids] of selectedShapeIds) {
                if (id in oldShapes) {
                    const exterior = oldShapes[id].shapeInstance.rings[0]?.exterior ?? [];
                    if (pts.length === 0 || exterior.length - pts.length < 3) {
                        ids_to_delete.push(id);
                    } else {
                        oldShapeArr.push({ ...oldShapes[id] });
                        const newExterior = exterior.filter((_xy: Point, ptid: number) => !ptids.includes(ptid));
                        const newRings: ShapeRings = [{ exterior: newExterior, holes: oldShapes[id].shapeInstance.rings[0].holes }];
                        newShapes[id].shapeInstance.plot(newRings);
                        shapeUpdateArr.push({ id, shapeInstance: newShapes[id].shapeInstance, shapeClass: newShapes[id].shapeClass });
                    }
                }
            }
            sendSvgToBackend(shapeUpdateArr.map(({ id }) => newShapes[id]));
            if (originType === 'action') {
                if (shapeUpdateArr.length > 0) {
                    useEditorStore.getState().pushUndoableAction({
                        label: 'UPDATE_SHAPES',
                        undo: () => updateShapes(oldShapeArr, 'undo'),
                        redo: () => updateShapes(shapeUpdateArr, 'redo'),
                    });
                }
                if (ids_to_delete.length > 0) {
                    const deletedRecords = ids_to_delete.map(id => oldShapes[id]);
                    useEditorStore.getState().pushUndoableAction({
                        label: 'DELETE_SHAPES',
                        undo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const rec of deletedRecords) {
                                    next[rec.id] = rec;
                                    rec.shapeInstance.show();
                                }
                                return next;
                            });
                        },
                        redo: () => deleteShapes(deletedRecords.map(r => r.id), 'redo'),
                    });
                }
            }
            setSelectedShapeIds([]);
            return newShapes;
        });
    };

    const clearAll = (originType: OriginType = 'action') => {
        if (originType === 'action') {
            const clearedShapes: ShapesDict = { ...shapes };
            useEditorStore.getState().pushUndoableAction({
                label: 'CLEAR_ALL',
                undo: () => {
                    setShapes(clearedShapes);
                    Object.values(clearedShapes).forEach(shape => shape.shapeInstance.show());
                },
                redo: () => clearAll('redo'),
            });
        }
        setHoveredShapeId(-1);
        Object.entries(shapes).forEach(([_shapeId, shape]) => {
            shape.shapeInstance.hide();
        });
        setShapes({});
        setCurrentShape(null);
    };

    return { deleteShapes, deleteVertices, clearAll };
}

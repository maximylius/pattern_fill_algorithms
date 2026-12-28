import type { RefObject } from 'react';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeId, ShapeRecord, ShapeRings, ShapesDict } from '../../../types';

export interface UsePerformHoleSubtractionArgs {
    shapesRef: RefObject<ShapesDict>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
}

/** Polygon-vs-polygon boolean difference (cutting a hole) via `/api/subtract-hole` -- unlike
 *  `usePerformPathSplit.ts`'s "cut along a line" (replaces a shape with new pieces), this modifies
 *  each affected shape's OWN geometry in place, or hides it entirely if the hole consumed it
 *  whole. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item -- pick up
 *  opportunistically whenever a handler is touched/self-contained), same sibling pattern as
 *  `usePerformPathSplit.ts`/`usePerformOpenAlongPath.ts` which had already been extracted from the
 *  same "cut a shape via backend" cluster; this one was simply missed in that earlier pass. */
export function usePerformHoleSubtraction(args: UsePerformHoleSubtractionArgs) {
    const { shapesRef, setShapes } = args;

    return async (shapeIds: ShapeId[], holePath: Point[]) => {
        const setApiError = useEditorStore.getState().setApiError;
        try {
            // A 1D LineString (line-shape) has no interior area to cut a hole out of -- this used
            // to be excluded further upstream, by `isShapeExemptFromSubtractErase` blanket-
            // exempting every line-shape from ANY subtract/erase operation, but that blanket rule
            // also blocked the NEW line-shape-aware operations (Vector Path + Substract's line-
            // split, Eraser's vertices/edges modes) once those were added -- see that predicate's
            // own updated doc comment. Guard locally here instead, since this is the one call site
            // that's actually AREA-shaped and genuinely can't apply to a line.
            const areaShapeIds = shapeIds.filter(id => !shapesRef.current[id]?.shapeInstance.isLine);
            if (areaShapeIds.length === 0) return;
            const shapesToSubtract = areaShapeIds.map(id => ({
                shapeId: id,
                rings: shapesRef.current[id]?.shapeInstance.rings
            }));

            const response = await fetch('/api/subtract-hole', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    shapes: shapesToSubtract,
                    hole_path: holePath
                })
            });

            if (!response.ok) {
                setApiError(`Hole subtraction failed: ${await extractApiErrorMessage(response)}`);
                return;
            }

            const data = await response.json();
            if (data.error) {
                setApiError(`Hole subtraction error: ${data.error}`);
                return;
            }

            // Apply the modified shapes and record for undo. Deleted shapes are hidden, not
            // destroyed, and their full record is kept (not just the id) — the same
            // hide-and-keep-the-record pattern DELETE_SHAPES/MERGE_SHAPES use — so undo can
            // actually bring them back; a bare id isn't enough to reconstruct a shape.
            const modifications: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
            const deletedRecords: ShapeRecord[] = [];

            for (const result of data.results) {
                const shapeId = result.shapeId as ShapeId;
                const shapeRecord = shapesRef.current[shapeId];
                if (!shapeRecord) continue;

                if (result.deleted) {
                    deletedRecords.push(shapeRecord);
                    shapeRecord.shapeInstance.hide();
                    delete shapesRef.current[shapeId];
                } else if (result.rings) {
                    // Convert API format [[exterior, hole1, ...], ...] to ShapeRings format
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    const newRings: ShapeRings = result.rings.map((ring: any) => ({
                        exterior: ring[0] as Point[],
                        holes: ring.slice(1) as Point[][]
                    }));
                    const oldRings = shapeRecord.shapeInstance.rings;
                    shapeRecord.shapeInstance.plot(newRings);
                    modifications.push({
                        shapeId,
                        oldRings,
                        newRings
                    });
                }
            }

            if (modifications.length > 0 || deletedRecords.length > 0) {
                // Sync React state now — this mutated shapesRef.current directly (real-time
                // tools like this bypass setShapes for performance during the drag), but nothing
                // else was going to reconcile shapes state with it otherwise, leaving the Shapes
                // List etc. stale until some unrelated update happened to re-sync them.
                setShapes(prev => {
                    const next = { ...prev };
                    // shapeInstance.plot() already mutated the geometry in place above; spread
                    // a new object per touched id so React's shallow-compare notices the change.
                    for (const { shapeId } of modifications) {
                        if (shapeId in next) next[shapeId] = { ...next[shapeId] };
                    }
                    for (const rec of deletedRecords) delete next[rec.id];
                    return next;
                });
                useEditorStore.getState().pushUndoableAction({
                    label: 'ERASE_HOLES',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, oldRings } of modifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(oldRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of deletedRecords) {
                                next[rec.id] = rec;
                                rec.shapeInstance.show();
                            }
                            return next;
                        });
                    },
                    redo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, newRings } of modifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(newRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of deletedRecords) {
                                rec.shapeInstance.hide();
                                delete next[rec.id];
                            }
                            return next;
                        });
                    },
                });
            }
        } catch (error) {
            console.error('Hole subtraction fetch error:', error);
            setApiError(`Hole subtraction failed: ${error}`);
        }
    };
}

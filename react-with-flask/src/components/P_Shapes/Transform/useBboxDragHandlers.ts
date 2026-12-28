import type { RefObject } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { cloneRings, allExteriorPoints, ringsAreEqual } from '../VectorShape/svg_shape';
import { confirmModifyDependents } from '../../../shapeModule';
import type { BboxDragState, TransformHandleKind } from './BoundingBoxOverlay';
import type { ShapeId, ShapeObjItem, ShapeRings, ShapesDict, SelectedShapeEntry } from '../../../types';

type BoundingBox = { minX: number; maxX: number; minY: number; maxY: number };
type TransformDragState = { kind: TransformHandleKind; startX: number; startY: number; centerX: number; centerY: number };
type PivotDragState = { kind: 'rotate' | 'skew' };

export interface UseBboxDragHandlersArgs {
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    setShapes: (fn: ShapesDict | ((prev: ShapesDict) => ShapesDict)) => void;
    sendSvgToBackend: (shapeObjArr: ShapeObjItem[]) => void | Promise<void>;
    bboxDragRef: RefObject<BboxDragState | null>;
    bboxOriginalRingsRef: RefObject<Record<ShapeId, ShapeRings>>;
    setBboxDragPreview: (v: BoundingBox | null) => void;
    transformOriginalRingsRef: RefObject<Record<ShapeId, ShapeRings>>;
    transformDragRef: RefObject<TransformDragState | null>;
    setActiveTransformHandle: (kind: TransformHandleKind) => void;
    pivotDragRef: RefObject<PivotDragState | null>;
    pivotDragLastPosRef: RefObject<[number, number] | null>;
    resolvedRotatePivot: [number, number] | null;
    resolvedSkewPivot: [number, number] | null;
    /** BUG FIX (direct catch: "the skew pivot point is somehow buggy. it jumps back and forth when
     *  dragging it"): root cause -- `BoundingBoxOverlay.tsx`'s `useLiveScreenHandles` reactively
     *  repositions the pivot marker from the (STALE-during-a-live-drag) `skewPivot` store value on
     *  every render, fighting `processPivotDrag`'s own direct DOM write of the live cursor position
     *  (the store value only actually updates once, on drag-end -- see this same file's mouseup
     *  handler). Any incidental re-render mid-drag snapped the marker back to the old position,
     *  which the next mousemove then immediately overwrote again -- a visible fight. Set true here
     *  (drag start) and false in `useTransformHandles.ts`'s own mouseup handler (drag end);
     *  `BoundingBoxOverlay.tsx` excludes the pivot from its own reactive positioning while true, so
     *  `processPivotDrag`'s direct write is the sole, uncontested authority for the duration. */
    setIsPivotDragging: (v: boolean) => void;
}

/** `BoundingBoxOverlay`'s drag-finalize handlers (bbox-corner drag commit, rotate/skew/buffer
 *  handle drag-start setup, pivot-marker drag-start setup) -- extracted verbatim from the inline
 *  JSX prop closures in `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item -- pick up
 *  opportunistically whenever a self-contained cluster is found). `ringsAreEqual` moved to
 *  `svg_shape.ts` as a shared utility during this extraction -- it turned out to also be used by
 *  `useTransformHandles.ts`/`useEraserTool.ts`, not just this `onDragEnd` no-net-movement check as
 *  first assumed. */
export function useBboxDragHandlers(args: UseBboxDragHandlersArgs) {
    const {
        selectedShapeIds, shapes, setShapes, sendSvgToBackend, bboxDragRef, bboxOriginalRingsRef,
        setBboxDragPreview, transformOriginalRingsRef, transformDragRef, setActiveTransformHandle,
        pivotDragRef, pivotDragLastPosRef, resolvedRotatePivot, resolvedSkewPivot, setIsPivotDragging,
    } = args;

    const onDragStart = (dragState: BboxDragState) => {
        bboxDragRef.current = dragState;
        // Store original rings for all selected shapes
        bboxOriginalRingsRef.current = {};
        for (const [shapeId] of selectedShapeIds) {
            if (shapeId in shapes) {
                bboxOriginalRingsRef.current[shapeId] = shapes[shapeId].shapeInstance.rings.map(ring => ({
                    exterior: [...ring.exterior],
                    holes: ring.holes.map(hole => [...hole])
                }));
            }
        }
    };

    const onDragEnd = async () => {
        // Finalize bbox drag - shapes are already transformed during drag
        if (!bboxDragRef.current) return;
        // BUG FIX (live-diagnosed via Playwright while verifying the ROADMAP item "the 'modify'
        // dependency warning hasn't been live-verified end to end"): confirmed it never actually
        // fired for a real bbox-corner resize -- this whole commit went through `setShapes`
        // directly, never `updateShapes` (the only place the dependency check lived). Compute the
        // old/new rings BEFORE touching any state now, so `confirmModifyDependents` can gate the
        // commit -- and revert the already-live-plotted drag geometry back to its pre-drag rings
        // on decline, since the shape's own SVG instance was mutated directly during the drag
        // regardless of React state.
        const bboxDragData: Array<{ id: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
        for (const [shapeId] of selectedShapeIds) {
            if (!(shapeId in shapes) || !bboxOriginalRingsRef.current[shapeId]) continue;
            bboxDragData.push({
                id: shapeId,
                oldRings: bboxOriginalRingsRef.current[shapeId],
                newRings: cloneRings(shapes[shapeId].shapeInstance.rings),
            });
        }

        // ROADMAP: "only count as an action if the state actually changed" -- a click-drag-release
        // with zero net movement (mousedown then mouseup at the same spot) previously still pushed
        // a real, undoable no-op entry, since `bboxDragRef.current` is truthy the instant a drag
        // STARTS, regardless of whether anything moved.
        if (bboxDragData.length === 0 || bboxDragData.every(d => ringsAreEqual(d.oldRings, d.newRings))) {
            bboxDragRef.current = null;
            bboxOriginalRingsRef.current = {};
            setBboxDragPreview(null);
            return;
        }

        const changedIds = bboxDragData.filter(d => !ringsAreEqual(d.oldRings, d.newRings)).map(d => d.id);
        if (!(await confirmModifyDependents(shapes, changedIds))) {
            for (const { id, oldRings } of bboxDragData) {
                if (id in shapes) shapes[id].shapeInstance.plot(oldRings);
            }
            bboxDragRef.current = null;
            bboxOriginalRingsRef.current = {};
            setBboxDragPreview(null);
            return;
        }

        const shapeUpdateArr: ShapeObjItem[] = [];
        setShapes(prev => {
            const updated = { ...prev };
            for (const [shapeId] of selectedShapeIds) {
                if (!(shapeId in prev)) continue;
                // Shapes are already transformed during drag, just update state
                updated[shapeId] = { ...prev[shapeId] };
                shapeUpdateArr.push({ id: shapeId, shapeInstance: updated[shapeId].shapeInstance, shapeClass: updated[shapeId].shapeClass, label: updated[shapeId].label });
            }
            sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
            return updated;
        });

        useEditorStore.getState().cleanRedoStack();
        // Only bboxDragData (oldRings/newRings) is captured for undo/redo — shapeUpdateArr was
        // already sent to the backend above and isn't needed again here (the old dispatcher never
        // read it either).
        useEditorStore.getState().pushUndoableAction({
            label: 'BBOX_DRAG_SHAPES',
            undo: () => {
                setShapes(prev => {
                    const next = { ...prev };
                    for (const { id, oldRings } of bboxDragData) {
                        if (id in next) {
                            next[id].shapeInstance.plot(oldRings);
                            next[id] = { ...next[id] };
                        }
                    }
                    return next;
                });
            },
            redo: () => {
                setShapes(prev => {
                    const next = { ...prev };
                    for (const { id, newRings } of bboxDragData) {
                        if (id in next) {
                            next[id].shapeInstance.plot(newRings);
                            next[id] = { ...next[id] };
                        }
                    }
                    return next;
                });
            },
        });

        bboxDragRef.current = null;
        bboxOriginalRingsRef.current = {};
        setBboxDragPreview(null);
    };

    const onHandleDragStart = (kind: TransformHandleKind, e: ReactMouseEvent) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length === 0) return;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        transformOriginalRingsRef.current = {};
        for (const id of ids) {
            const rings = shapes[id].shapeInstance.rings;
            transformOriginalRingsRef.current[id] = cloneRings(rings);
            for (const [x, y] of allExteriorPoints(rings)) {
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minY = Math.min(minY, y); maxY = Math.max(maxY, y);
            }
        }
        transformDragRef.current = {
            kind,
            startX: e.clientX,
            startY: e.clientY,
            centerX: (minX + maxX) / 2,
            centerY: (minY + maxY) / 2,
        };
        setActiveTransformHandle(kind);
    };

    const onPivotDragStart = (kind: 'rotate' | 'skew') => {
        setIsPivotDragging(true);
        pivotDragRef.current = { kind };
        const start = kind === 'rotate' ? resolvedRotatePivot : resolvedSkewPivot;
        pivotDragLastPosRef.current = start ?? null;
    };

    return { onDragStart, onDragEnd, onHandleDragStart, onPivotDragStart };
}

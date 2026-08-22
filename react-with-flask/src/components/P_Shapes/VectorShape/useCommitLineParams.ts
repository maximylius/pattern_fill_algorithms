import { useCallback, type RefObject } from 'react';
import { drawStyledLine, type LinePenOptions } from '../utils/line-polygon';
import { cloneRings, backendPolygonsToRings } from './svg_shape';
import { perfFetch } from '../../../utils/perf';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeId, ShapeRings, ShapesDict, ShapeOriginData, SelectedShapeEntry,
    ShapeObjItem,
} from '../../../types';

export interface UseCommitLineParamsArgs {
    selectedShapeIds: SelectedShapeEntry[];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- shapesRef holds the same
    // ShapesDict as state but read synchronously inside the callback; typed as ShapesDict below.
    shapesRef: RefObject<ShapesDict>;
    lineDragBaselineRef: RefObject<{ id: ShapeId; rings: ShapeRings; origin: ShapeOriginData } | null>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tip-cache shape is internal to
    // drawStyledLine/line-polygon.ts, not worth duplicating its type here.
    tipCacheRef: RefObject<any>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    sendSvgToBackend: (shapeObjArr: ShapeObjItem[]) => Promise<void>;
}

/** Commits a live line-pen-options preview (width/smoothing/tip settings) into the selected
 *  line shape's actual geometry — regenerates from its stored skeleton (path + timestamps),
 *  optionally round-trips through /api/line/post-process for smoothing, then plots the result
 *  and records one undo entry against the drag-session baseline captured by the caller's preview
 *  handler (or the current state if committed without a preceding preview). Extracted verbatim
 *  from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up opportunistically whenever a
 *  handler is touched/self-contained). */
export function useCommitLineParams(args: UseCommitLineParamsArgs) {
    const {
        selectedShapeIds, shapesRef, lineDragBaselineRef, tipCacheRef, setShapes,
        sendSvgToBackend,
    } = args;

    return useCallback(async (newParams: LinePenOptions) => {
        if (selectedShapeIds.length !== 1) return;
        const id = selectedShapeIds[0][0];
        const shape = shapesRef.current[id];
        if (!shape || !shape.skeleton || shape.origin?.type !== 'line') return;

        const baseline = (lineDragBaselineRef.current && lineDragBaselineRef.current.id === id)
            ? lineDragBaselineRef.current
            : { id, rings: cloneRings(shape.shapeInstance.rings), origin: shape.origin };
        lineDragBaselineRef.current = null;

        const polyPts = drawStyledLine(shape.skeleton.path, shape.skeleton.timestamps, newParams, tipCacheRef);
        let rings: ShapeRings = polyPts.map(pts => ({ exterior: pts, holes: [] as Point[][] }));
        if (newParams.smoothOnCreate) {
            try {
                const width = newParams.penScaleX * 2;
                const res = await perfFetch('draw-brush', '/api/line/post-process', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        rings: rings.map(r => [r.exterior, ...r.holes]),
                        smooth: newParams.smoothOnCreate,
                        simplify_tolerance: (newParams.smoothSimplifyTolerance / 100) * width,
                        buffer_distance: (newParams.smoothBufferDistance / 100) * width,
                        pen_scale_y: newParams.penScaleX * (newParams.penScaleYPercent / 100), tip_rotation: newParams.tipRotation,
                    }),
                });
                if (res.ok) {
                    const data = await res.json();
                    if (data.polygons?.length > 0) rings = backendPolygonsToRings(data.polygons);
                }
            } catch {
                // Smoothing fetch failed — fall back to the un-smoothed rings already computed above.
            }
        }

        const oldRings = baseline.rings;
        const oldOrigin = baseline.origin;
        const newRings = rings;
        shape.shapeInstance.plot(newRings);
        const newOrigin: ShapeOriginData = { type: 'line', lineParams: { ...newParams } };

        useEditorStore.getState().cleanRedoStack();
        // ROADMAP: shape last-modified tracking -- this is a real, safe "shape modified" commit
        // point (line width/smoothing/tip-shape edits), so touch updatedAt here too.
        const modifiedAt = new Date().toISOString();
        setShapes(prev => {
            if (!(id in prev)) return prev;
            return { ...prev, [id]: { ...prev[id], origin: newOrigin, updatedAt: modifiedAt } };
        });
        useEditorStore.getState().pushUndoableAction({
            label: 'UPDATE_LINE_PARAMS',
            undo: () => {
                setShapes(prev => {
                    if (!(id in prev)) return prev;
                    prev[id].shapeInstance.plot(oldRings);
                    return { ...prev, [id]: { ...prev[id], origin: oldOrigin } };
                });
            },
            redo: () => {
                setShapes(prev => {
                    if (!(id in prev)) return prev;
                    prev[id].shapeInstance.plot(newRings);
                    return { ...prev, [id]: { ...prev[id], origin: newOrigin } };
                });
            },
        });
        sendSvgToBackend([{ shapeInstance: shape.shapeInstance, shapeClass: shape.shapeClass, id, label: shape.label }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [selectedShapeIds]);
}

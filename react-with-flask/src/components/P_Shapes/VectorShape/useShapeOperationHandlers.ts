import { useCallback, type RefObject } from 'react';
import { createSvgShape, backendPolygonsToRings, allExteriorPoints } from './svg_shape';
import { rotatePointsAround, rotatePointsAroundCentroid, getOriginForPoints } from '../Transform/transformMath';
import { alignDeltas } from '../Transform/alignMath';
import type { AlignAxis, AlignMode, AlignReference } from '../Transform/alignMath';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeId, ShapeRecord, ShapeRings, ShapesDict, ShapeObjItem, SelectedShapeEntry,
    SvgShape, OriginType, TextShapeParams,
} from '../../../types';

type RecordableOp = NonNullable<TextShapeParams['postOps']>[number];

// Mirrors P_Shapes.tsx's own (component-body-local, not exported) RotCenterMode type.
type RotCenterMode = 'shape' | 'group' | 'origin' | 'custom' | 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

export interface UseShapeOperationHandlersArgs {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    // drawInstance/getActiveContainer return untyped svg.js instances, matching svg_shape.ts's
    // own established convention.
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    sendSvgToBackend: (shapeObjArr: ShapeObjItem[]) => Promise<void>;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
    rotCenterMode: RotCenterMode;
    customRotCenter: [number, number];
    applyTransformToSelected: (getNewPts: (pts: Point[]) => Point[], recordOp?: RecordableOp, smartStep?: Record<string, unknown>) => void;
    applyRingsMapToShapes: (ringsMap: Record<ShapeId, number[][][][]>) => void;
    deleteShapes: (ids: ShapeId[], originType?: OriginType) => void;
    handleCopySelected: () => void;
    updateShapes: (shapeUpdateArr: ShapeObjItem[], originType?: OriginType) => void;
}

/** The "apply an op to the selected shape(s)" handler cluster behind ShapePropsPanel's Transform
 *  section and the round-trip-through-/api/shapes/transform tools (buffer/simplify/skeleton/
 *  remove-collinear/densify). Same category `useShapeBooleanOps` (union/subtract) was already
 *  extracted from -- these were the remaining siblings, missed in that pass. Extracted verbatim
 *  from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up opportunistically whenever a
 *  handler is touched/self-contained). `handleBufferSelected` is synced into a ref by the caller
 *  (same as before extraction) since something elsewhere in P_Shapes.tsx needs to invoke it before
 *  this hook's own call site in render order — see `handleBufferSelectedRef` at the call site. */
export function useShapeOperationHandlers(args: UseShapeOperationHandlersArgs) {
    const {
        shapes, selectedShapeIds, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, sendSvgToBackend, addHoverListeners, rotCenterMode, customRotCenter,
        applyTransformToSelected, applyRingsMapToShapes, deleteShapes, handleCopySelected,
        updateShapes,
    } = args;

    const handleCutSelected = useCallback(() => {
        handleCopySelected();
        deleteShapes(selectedShapeIds.map(([id]) => id));
        useEditorStore.getState().setSelectedShapeIds([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [selectedShapeIds, shapes]);

    const handleRotateSelected = useCallback((angleDeg: number) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (rotCenterMode === 'group' && ids.length > 1) {
            const allPts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
            const gcx = allPts.reduce((s, [x]) => s + x, 0) / allPts.length;
            const gcy = allPts.reduce((s, [, y]) => s + y, 0) / allPts.length;
            applyTransformToSelected(pts => rotatePointsAround(pts, angleDeg, gcx, gcy));
        } else if (rotCenterMode === 'origin') {
            applyTransformToSelected(pts => rotatePointsAround(pts, angleDeg, 0, 0));
        } else if (rotCenterMode === 'custom') {
            applyTransformToSelected(pts => rotatePointsAround(pts, angleDeg, customRotCenter[0], customRotCenter[1]));
        } else if (['bottom-left', 'bottom-right', 'top-left', 'top-right'].includes(rotCenterMode)) {
            applyTransformToSelected(pts => { const [cx, cy] = getOriginForPoints(pts, rotCenterMode); return rotatePointsAround(pts, angleDeg, cx, cy); });
        } else {
            // Default mode rotates each shape around its OWN centroid -- anchor-free relative to
            // the shape itself, so it's safe to record for text-shape postOp replay (see
            // TextShapeParams.postOps' doc comment); every other rotCenterMode above is anchored to
            // something external (group centroid, world origin, a custom/corner pivot) that can't
            // be replayed meaningfully once the base geometry regenerates, so those don't record.
            applyTransformToSelected(pts => rotatePointsAroundCentroid(pts, angleDeg), { op: 'rotate', kwargs: { angleDeg } });
        }
    }, [applyTransformToSelected, rotCenterMode, customRotCenter, selectedShapeIds, shapes]);

    const handleScaleSelected = useCallback((xfact: number, yfact: number, origin: string | [number, number] = 'center') => {
        applyTransformToSelected(
            pts => { const [cx, cy] = getOriginForPoints(pts, origin); return pts.map(([x, y]) => [cx + (x - cx) * xfact, cy + (y - cy) * yfact]); },
            origin === 'center' ? { op: 'scale', kwargs: { xfact, yfact } } : undefined,
        );
    }, [applyTransformToSelected]);

    const handleSkewSelected = useCallback((xs: number, ys: number, origin: string | [number, number] = 'center') => {
        applyTransformToSelected(
            pts => { const [cx, cy] = getOriginForPoints(pts, origin); const tanX = Math.tan((xs * Math.PI) / 180), tanY = Math.tan((ys * Math.PI) / 180); return pts.map(([x, y]) => [x + tanX * (y - cy), y + tanY * (x - cx)]); },
            origin === 'center' ? { op: 'skew', kwargs: { xs, ys } } : undefined,
        );
    }, [applyTransformToSelected]);

    /** Mirrors the selected shapes across a line at `angleDeg` from the x axis (90 = vertical axis, i.e. a left-right flip; 0 =
     *  horizontal axis) through `origin`: each shape's own centre ('center'), the centre of the whole selection ('group'), or a
     *  point. Plain reflection p' = o + M (p - o) with M = [[cos 2a, sin 2a], [sin 2a, -cos 2a]], same as the backend's `mirror`. */
    const handleMirrorSelected = useCallback((angleDeg: number, origin: string | [number, number] = 'center') => {
        const theta = (angleDeg * Math.PI) / 180;
        const a = Math.cos(2 * theta), b = Math.sin(2 * theta);
        let groupCenter: [number, number] | null = null;
        if (origin === 'group') {
            const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
            const pts = ids.flatMap(id => allExteriorPoints(shapes[id].shapeInstance.rings));
            if (pts.length === 0) return;
            const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
            groupCenter = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
        }
        // An axis through the shape's own centre (a lone shape's group centre is its centre too) is replayable: smart shapes keep it as a
        // Mirror step in their transform chain.
        const ownCentre = origin === 'center' || (origin === 'group' && selectedShapeIds.length === 1);
        applyTransformToSelected(pts => {
            const [cx, cy] = groupCenter ?? (origin === 'group' ? [0, 0] : getOriginForPoints(pts, origin));
            return pts.map(([x, y]) => [cx + a * (x - cx) + b * (y - cy), cy + b * (x - cx) - a * (y - cy)] as Point);
        }, undefined, ownCentre ? { type: 'mirror', angle: ((angleDeg % 180) + 180) % 180, pivot: 'center' } : undefined);
    }, [applyTransformToSelected, selectedShapeIds, shapes]);

    /** Moves the selected shapes (two or more) so their left / centre / centroid / right edges (x) or top / centre / centroid / bottom edges (y) line up, on the
     *  whole selection or on the first selected shape (which stays where it is). One undo step. */
    const handleAlignSelected = useCallback((axis: AlignAxis, mode: AlignMode, reference: AlignReference) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length < 2) return;
        const deltas = alignDeltas(ids.map(id => shapes[id].shapeInstance.rings), axis, mode, reference);
        const ringsMap: Record<ShapeId, number[][][][]> = {};
        ids.forEach((id, i) => {
            const d = deltas[i];
            if (Math.abs(d) < 1e-9) return;
            const dx = axis === 'x' ? d : 0, dy = axis === 'y' ? d : 0;
            ringsMap[id] = shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes].map(ring => ring.map(([x, y]) => [x + dx, y + dy])));
        });
        if (Object.keys(ringsMap).length > 0) applyRingsMapToShapes(ringsMap);
    }, [applyRingsMapToShapes, selectedShapeIds, shapes]);

    const handleBufferSelected = useCallback(async (distance: number) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'buffer', shapes: shapesData, kwargs: { distance } }),
            });
            if (!response.ok) { useEditorStore.getState().setApiError(`Buffer failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            // Sync into the smart shape's own `buffer` arg too, not just the rendered geometry --
            // same reasoning as the bbox/rotate/skew handle sync above. This buffer op is applied
            // ONCE here, directly to the current rings (already reflecting every prior buffer);
            // the accumulated args.buffer value only takes effect the NEXT time the shape
            // regenerates from args (reroll, another param edit, ...), at which point
            // apply_geom_transforms applies it to that fresh geometry -- not a double-apply, this
            // mirrors exactly how the rotate/skew args-sync already behaves.
            const oldShapeArr: ShapeRecord[] = [];
            const shapeUpdateArr: ShapeObjItem[] = [];
            setShapes(prev => {
                const updated = { ...prev };
                for (const [id, backendPolys] of Object.entries(ringsMap)) {
                    if (id in prev) {
                        oldShapeArr.push({ ...prev[id] });
                        const newRings = backendPolygonsToRings(backendPolys as number[][][][]);
                        prev[id].shapeInstance.plot(newRings);
                        const origin = prev[id].origin;
                        let newOrigin = origin;
                        if (origin?.type === 'smart') {
                            const oldBuffer = typeof origin.args['buffer'] === 'number' ? origin.args['buffer'] as number : 0;
                            newOrigin = { ...origin, args: { ...origin.args, buffer: oldBuffer + distance } };
                            prev[id].origin = newOrigin;
                        } else if (origin?.type === 'text') {
                            // Same reasoning, text-shape flavor -- buffer has no anchor at all, so
                            // it's always safe to record (see TextShapeParams.postOps' doc comment).
                            newOrigin = { ...origin, textParams: { ...origin.textParams, postOps: [...(origin.textParams.postOps ?? []), { op: 'buffer', kwargs: { distance } }] } };
                            prev[id].origin = newOrigin;
                        }
                        shapeUpdateArr.push({ id, shapeInstance: prev[id].shapeInstance, shapeClass: prev[id].shapeClass, label: prev[id].label, origin: newOrigin });
                        updated[id] = { ...prev[id] };
                    }
                }
                sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
                return updated;
            });
            useEditorStore.getState().pushUndoableAction({
                label: 'UPDATE_SHAPES',
                undo: () => updateShapes(oldShapeArr, 'undo'),
                redo: () => updateShapes(shapeUpdateArr, 'redo'),
            });
        } catch (err) {
            console.error('Buffer failed:', err);
            useEditorStore.getState().setApiError(`Buffer failed: ${err}`);
        }
    }, [selectedShapeIds, shapes, setShapes, sendSvgToBackend, updateShapes]);

    const handleSimplifySelected = useCallback(async (tolerance: number) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'simplify', shapes: shapesData, kwargs: { tolerance } }),
            });
            if (!response.ok) { useEditorStore.getState().setApiError(`Simplify failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) {
            console.error('Simplify failed:', err);
            useEditorStore.getState().setApiError(`Simplify failed: ${err}`);
        }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

    const handleAddSkeletonToSelected = useCallback(async (kwargs: { progress: number; hole_bias: number; join_style: number; mitre_limit: number; resolution: number; simplify_tolerance: number; dist_factor: number }) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        if (ids.length === 0 || !drawInstance.current) return;
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/skeleton', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shapes: shapesData, kwargs }),
            });
            if (!response.ok) { useEditorStore.getState().setApiError(`Skeleton failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            useEditorStore.getState().cleanRedoStack();
            const allExistingLabels = () => Object.values(shapes).map(s => s.label ?? '');
            for (const { id: origId, polygons } of data.shapes) {
                if (!polygons || polygons.length === 0) continue;
                const origShape = shapes[origId];
                const shapeClass = origShape?.shapeClass === 'dumb-shape' ? 'dumb-shape' : 'smart-shape';
                const origLabel = origShape?.label ?? origId;
                const skelLabel = nextShapeLabel(`${origLabel} Skel`, allExistingLabels());
                const rings: ShapeRings = backendPolygonsToRings(polygons as number[][][][]);
                const newId = Date.now().toString();
                const resultInstance = createSvgShape(getActiveContainer(), rings);
                (resultInstance.node as SVGElement).classList.add(shapeClass);
                addHoverListeners(resultInstance, newId);
                const resultRecord: ShapeRecord = { id: newId, shapeClass, shapeInstance: resultInstance, label: skelLabel };
                useEditorStore.getState().pushUndoableAction({
                    label: 'UNION_SHAPES',
                    undo: () => {
                        resultRecord.shapeInstance.hide();
                        setShapes(prev => {
                            const next = { ...prev };
                            delete next[resultRecord.id];
                            return next;
                        });
                    },
                    redo: () => {
                        resultRecord.shapeInstance.show();
                        elementToShapeIdRef.current.set(resultRecord.shapeInstance.node, resultRecord.id);
                        setShapes(prev => ({ ...prev, [resultRecord.id]: resultRecord }));
                    },
                });
                setShapes(prev => ({ ...prev, [newId]: resultRecord }));
            }
        } catch (err) {
            console.error('Skeleton failed:', err);
            useEditorStore.getState().setApiError(`Skeleton failed: ${err}`);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [selectedShapeIds, shapes, drawInstance]);

    const handleRemoveCollinear = useCallback(async (kwargs: { tolerance: number }) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'remove_collinear_points', shapes: shapesData, kwargs }),
            });
            if (!response.ok) { useEditorStore.getState().setApiError(`Remove collinear failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) { console.error('Remove collinear failed:', err); useEditorStore.getState().setApiError(`Remove collinear failed: ${err}`); }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

    const handleDensifyPolygon = useCallback(async (kwargs: { points_per_segment: number }) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'densify_polygon', shapes: shapesData, kwargs }),
            });
            if (!response.ok) { useEditorStore.getState().setApiError(`Densify failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) { console.error('Densify failed:', err); useEditorStore.getState().setApiError(`Densify failed: ${err}`); }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

    const handleDensifySmart = useCallback(async (kwargs: { iterations: number; curvature_influence: number; sharp_corner_threshold: number }) => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const shapesData = ids.map(id => ({ id, rings: shapes[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]) }));
        try {
            const response = await fetch('/api/shapes/transform', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'densify_smart', shapes: shapesData, kwargs }),
            });
            if (!response.ok) { useEditorStore.getState().setApiError(`Densify smart failed: ${await extractApiErrorMessage(response)}`); return; }
            const data = await response.json();
            const ringsMap = Object.fromEntries(data.shapes.map(({ id, polygons }: { id: string; polygons: number[][][][] }) => [id, polygons]));
            applyRingsMapToShapes(ringsMap);
        } catch (err) { console.error('Densify smart failed:', err); useEditorStore.getState().setApiError(`Densify smart failed: ${err}`); }
    }, [selectedShapeIds, shapes, applyRingsMapToShapes]);

    return {
        handleCutSelected, handleRotateSelected, handleScaleSelected, handleSkewSelected, handleMirrorSelected, handleAlignSelected,
        handleBufferSelected, handleSimplifySelected, handleAddSkeletonToSelected,
        handleRemoveCollinear, handleDensifyPolygon, handleDensifySmart,
    };
}

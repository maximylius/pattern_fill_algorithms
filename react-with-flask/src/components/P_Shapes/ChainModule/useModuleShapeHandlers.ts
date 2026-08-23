import { useCallback } from 'react';
import type { RefObject } from 'react';
import { createSvgShape, backendPolygonsToRings, cloneRings, getAllInstances } from '../VectorShape/svg_shape';
import { appendOrMergeChainOp, chainNodeToShapeModule } from '../../../shapeModule';
import { prepareArgsForApi } from '../../../parameterHelpers';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeId, ShapeRecord, ShapeOriginData, ShapesDict, SelectedShapeEntry, SvgShape,
    ShapeModuleData, ChainNodeData, ShapeObjItem,
} from '../../../types';

export interface UseModuleShapeHandlersArgs {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    shapesRef: RefObject<ShapesDict>;
    // drawInstance/getActiveContainer return untyped svg.js instances, matching svg_shape.ts's
    // own established convention.
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
    // shapesDataForPattern's exact shape mirrors the /api/chain/execute request payload, matching
    // the pre-existing lack of a dedicated type for it elsewhere in this codebase (see
    // useCreatePatternHandler.ts's own note).
    shapesDataForPattern: any; // eslint-disable-line @typescript-eslint/no-explicit-any
    sendSvgToBackend: (shapeObjArr: ShapeObjItem[]) => Promise<void>;
    setLastModuleId: (id: ShapeId) => void;
}

/** The module-shape family: re-rolling a module's smart-shape inputs in place, appending a
 *  rotate/scale/skew op onto a module's own chain (the module equivalent of a smart shape's
 *  bbox/rotate/skew handle drag), and replacing/inserting a module's computed result. Extracted
 *  verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — pick up opportunistically
 *  whenever a handler is touched/self-contained). `rebuildModuleShapeWithOp` is synced into a ref
 *  by the caller (same as before extraction) since something elsewhere in P_Shapes.tsx needs to
 *  invoke it before this hook's own call site in render order. */
export function useModuleShapeHandlers(args: UseModuleShapeHandlersArgs) {
    const {
        shapes, selectedShapeIds, shapesRef, drawInstance, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners, shapesDataForPattern, sendSvgToBackend, setLastModuleId,
    } = args;

    /** Batch re-roll smart-shape inputs for a shape module. Unlike inserting a fresh shape (which
     *  creates a new id), this updates shapes in-place so the module chain's shape references
     *  remain valid and the preview auto-regenerates when shapesFullData changes. */
    const handleModuleReroll = useCallback(async (
        toReroll: { id: string; shapeName: string; args: Record<string, unknown>; scale?: [number, number] }[]
    ) => {
        if (!drawInstance.current || toReroll.length === 0) return;
        try {
            const res = await fetch('/api/reroll', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    shapes: toReroll.map(s => ({
                        id: s.id,
                        shape_name: s.shapeName,
                        args: prepareArgsForApi(s.args),
                        scale: s.scale ?? [1, 1],
                    })),
                    // ROADMAP #41: a shape being re-rolled here may already have a channel-bound
                    // arg (created elsewhere, e.g. SmartShapeForm) even though this panel itself
                    // doesn't let you create new bindings -- the registry still needs to travel
                    // along so the backend can resolve it.
                    channels: useEditorStore.getState().channels,
                }),
            });
            if (!res.ok) { useEditorStore.getState().setApiError(`Module re-roll failed: ${await extractApiErrorMessage(res)}`); return; }
            const data = await res.json();
            const results: { id: string; polygons?: number[][][][]; realizations?: Record<string, unknown>; error?: string }[] = data.results ?? [];

            setShapes(prev => {
                const next = { ...prev };
                for (const result of results) {
                    const { id, polygons, realizations } = result;
                    if (!polygons?.length) continue;
                    const shape = next[id];
                    if (!shape || shape.origin?.type !== 'smart') continue;

                    const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
                        exterior: exterior.map(([x, y]: [number, number]) => [x, y] as Point),
                        holes: holes.map(hole => hole.map(([x, y]: [number, number]) => [x, y] as Point)),
                    }));

                    // Build updated args: merge realizations so the module re-executes
                    // with the same concrete values (no double-randomize on next chain run)
                    const prevOrigin = shape.origin as { type: 'smart'; shapeName: string; args: Record<string, unknown> };
                    const updatedArgs = { ...prevOrigin.args } as Record<string, unknown>;
                    if (realizations) {
                        for (const [k, realized] of Object.entries(realizations)) {
                            const existing = updatedArgs[k];
                            if (existing && typeof existing === 'object' && '__type__' in (existing as object)) {
                                updatedArgs[k] = { ...(existing as Record<string, unknown>), realization: realized };
                            } else if (Array.isArray(existing) && Array.isArray(realized)) {
                                updatedArgs[k] = (existing as unknown[]).map((item, i) =>
                                    item && typeof item === 'object' && '__type__' in (item as object)
                                        ? { ...(item as Record<string, unknown>), realization: (realized as unknown[])[i] }
                                        : item
                                );
                            }
                        }
                    }

                    // Rebuild the SVG instance with new rings (in-place, same ID)
                    getAllInstances(shape).forEach(inst => inst.hide());
                    const newInst = createSvgShape(getActiveContainer(), rings);
                    (newInst.node as SVGElement).classList.add(shape.shapeClass);
                    addHoverListeners(newInst, id);

                    next[id] = {
                        ...shape,
                        shapeInstance: newInst,
                        origin: { ...prevOrigin, args: updatedArgs },
                    };
                }
                return next;
            });
        } catch (e) {
            console.error('Module re-roll failed:', e);
            useEditorStore.getState().setApiError(`Module re-roll failed: ${e}`);
        }
    }, [drawInstance, getActiveContainer, setShapes, addHoverListeners]);

    /** Append (or merge-with-last, see `appendOrMergeChainOp`) a `rotate`/`scale`/`skew` operation
     *  onto a Module shape's own chain and rebuild it via `/api/chain/execute` — the module
     *  equivalent of how a smart shape's bbox/rotate/skew handle drag writes straight into
     *  `origin.args` and regenerates from its own recipe. Fire-and-forget: the raw affine
     *  transform already applied to the live SVG by the caller stays as the immediate visual
     *  result; this replaces it with the authoritative backend-rebuilt geometry (and the updated
     *  chain/module recipe) once the round-trip resolves. No-ops silently if the shape's origin
     *  isn't `type: 'module'` by then (e.g. selection changed mid-flight) or the rebuild fails.
     *  Note: only rotate/scale/skew/translate are additive (see ADDITIVE_OP_MERGERS in
     *  shapeModule.ts) — this helper is only ever called with those operation kinds. */
    const rebuildModuleShapeWithOp = useCallback(async (
        id: ShapeId,
        operation: 'rotate' | 'scale' | 'skew',
        params: Record<string, unknown>,
    ) => {
        const shape = shapesRef.current[id];
        const origin = shape?.origin;
        if (!shape || origin?.type !== 'module') return;
        const newChainNode = appendOrMergeChainOp(origin.chainNode, operation, params);
        try {
            const res = await fetch('/api/chain/execute', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ chain: newChainNode, shapes: shapesDataForPattern }),
            });
            if (!res.ok) { console.error('Module chain rebuild failed:', await extractApiErrorMessage(res)); return; }
            const data = await res.json();
            if (data.error || !data.polygons?.length) { console.error('Module chain rebuild failed:', data.error); return; }

            const curShape = shapesRef.current[id];
            if (!curShape || curShape.origin?.type !== 'module') return; // selection/shape changed mid-flight
            const oldRings = cloneRings(curShape.shapeInstance.rings);
            const oldOrigin = curShape.origin;
            const newRings = backendPolygonsToRings(data.polygons);
            const newOrigin: ShapeOriginData = { type: 'module', module: chainNodeToShapeModule(newChainNode), chainNode: newChainNode };

            curShape.shapeInstance.plot(newRings);
            useEditorStore.getState().cleanRedoStack();
            setShapes(prev => (id in prev ? { ...prev, [id]: { ...prev[id], origin: newOrigin } } : prev));
            useEditorStore.getState().pushUndoableAction({
                label: 'UPDATE_SHAPES',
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
            sendSvgToBackend([{ shapeInstance: curShape.shapeInstance, shapeClass: curShape.shapeClass, id, label: curShape.label }]);
        } catch (err) {
            console.error('Module chain rebuild failed:', err);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef in P_Shapes.tsx
    }, [shapesDataForPattern]);

    /** Replace the currently selected shape module with newly computed polygons. */
    const updateModuleShape = useCallback((polygons: number[][][][], _label: string, dumb = false, module?: ShapeModuleData, chainNode?: ChainNodeData) => {
        if (selectedShapeIds.length !== 1 || !drawInstance.current || polygons.length === 0) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape) return;
        useEditorStore.getState().cleanRedoStack();
        const cls = dumb ? 'dumb-shape' : 'module-shape';
        const origin: ShapeOriginData | undefined = (!dumb && module && chainNode) ? { type: 'module', module, chainNode } : undefined;
        const rings = backendPolygonsToRings(polygons);
        getAllInstances(shape).forEach(inst => inst.hide());
        const newId = Date.now().toString();
        const newInst = createSvgShape(getActiveContainer(), rings);
        (newInst.node as SVGElement).classList.add(cls);
        addHoverListeners(newInst, newId);
        const newRecord: ShapeRecord = {
            id: newId, shapeClass: cls,
            shapeInstance: newInst,
            label: shape.label,
            origin,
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
    }, [selectedShapeIds, shapes, drawInstance, getActiveContainer, elementToShapeIdRef, setShapes, addHoverListeners]);

    const insertModuleResult = useCallback((polygons: number[][][][], label: string, dumb = false, module?: ShapeModuleData, chainNode?: ChainNodeData) => {
        if (!drawInstance.current || polygons.length === 0) return;
        useEditorStore.getState().cleanRedoStack();
        const allExistingLabels = () => Object.values(shapes).map(s => s.label ?? '');
        const finalLabel = nextShapeLabel(label, allExistingLabels());
        const cls = dumb ? 'dumb-shape' : 'module-shape';
        const origin: ShapeOriginData | undefined = (!dumb && module && chainNode) ? { type: 'module', module, chainNode } : undefined;
        const rings = backendPolygonsToRings(polygons);
        const newId = Date.now().toString();
        const resultInstance = createSvgShape(getActiveContainer(), rings);
        (resultInstance.node as SVGElement).classList.add(cls);
        addHoverListeners(resultInstance, newId);
        const resultRecord: ShapeRecord = {
            id: newId, shapeClass: cls,
            shapeInstance: resultInstance,
            label: finalLabel,
            origin,
        };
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
        if (!dumb) setLastModuleId(newId);
    }, [shapes, drawInstance, getActiveContainer, elementToShapeIdRef, setShapes, addHoverListeners, setLastModuleId]);

    return { handleModuleReroll, rebuildModuleShapeWithOp, updateModuleShape, insertModuleResult };
}

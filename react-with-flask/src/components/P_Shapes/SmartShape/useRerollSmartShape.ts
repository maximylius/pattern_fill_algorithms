import type { RefObject } from 'react';
import { createSvgShape, allShapePoints } from '../VectorShape/svg_shape';
import { prepareArgsForApi } from '../../../parameterHelpers';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { minMax } from '../../../utils/mathUtils';
import { useEditorStore } from '../../../stores/editorStore';
import { recomputeGroupMembers, recomputeGroupColorRule } from './useGroupExplode';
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
                // The backend decides on its own whether to ask the generator for `return_groups`
                // (whenever this shape's own `meld` arg is false, see api.py's
                // generate_smart_shape) -- no request flag needed. When it does, the response
                // carries `grouping`, which lets a re-roll of a shape with exploded leaves
                // recompute them below.
                body: JSON.stringify({ shape_name: shapeName, args: prepareArgsForApi(shapeArgs as Record<string, unknown>), channels: useEditorStore.getState().channels }),
            });
            if (!res.ok) { useEditorStore.getState().setApiError(`Re-roll failed: ${await extractApiErrorMessage(res)}`); return; }
            const data = await res.json();
            if (data.error) { useEditorStore.getState().setApiError(`Re-roll failed: ${data.error}`); return; }
            if (!data.polygons?.length) return;
            const polygons: number[][][][] = data.polygons;
            const cls = shape.shapeClass;
            // BUG FIX (direct ask: "when i have anchored a shape on the center or centroid - then
            // changing the shape scale (or radius) would not alter the center or centroid... but
            // changing the radius for circle sectors alters the position drastically. look at the
            // anchor math and fix it" -- same root cause fixed in `useSmartShapeInsertion.ts`'s
            // `updateSmartShape`, see its own doc comment for the full explanation): reapplying the
            // shape's FROZEN `positionOffset` verbatim assumes the raw backend geometry's own
            // bounding-box-center-to-local-origin relationship never changes, which is false for at
            // least circle_sectors (its anchor is stored as a fraction of radius, so re-rolling a
            // Randomizer-driven radius shifts the raw geometry's own local position). Recompute the
            // offset fresh each time, pinned to the shape's CURRENT on-canvas bounding-box center,
            // so the shape stays visually put instead of drifting.
            // BUG FIX ("RangeError: Maximum call stack size exceeded"): `Math.min(...pts)`-style
            // spreads have a per-call argument limit that a large enough point set (e.g. a
            // lattice-bound module) can exceed -- confirmed live in the sibling ghost-preview bbox
            // computation. `minMax` has no such limit.
            const oldPts = allShapePoints(shape.shapeInstance.rings);
            let oldCenter = { x: 0, y: 0 };
            if (oldPts.length > 0) {
                const [oldMinX, oldMaxX] = minMax(oldPts.map(p => p[0]));
                const [oldMinY, oldMaxY] = minMax(oldPts.map(p => p[1]));
                oldCenter = { x: (oldMinX + oldMaxX) / 2, y: (oldMinY + oldMaxY) / 2 };
            }
            const newRawRings = backendPolygonsToRings(polygons);
            const newRawPts = newRawRings.flatMap(({ exterior, holes }) => [...exterior, ...holes.flat()]);
            let off = { x: 0, y: 0 };
            if (newRawPts.length > 0) {
                const [newMinX, newMaxX] = minMax(newRawPts.map(p => p[0]));
                const [newMinY, newMaxY] = minMax(newRawPts.map(p => p[1]));
                off = { x: oldCenter.x - (newMinX + newMaxX) / 2, y: oldCenter.y - (newMinY + newMaxY) / 2 };
            }
            const rings = newRawRings.map(({ exterior, holes }) => ({
                exterior: exterior.map(([x, y]: number[]) => [x + off.x, y + off.y] as Point),
                holes: holes.map(hole => hole.map(([x, y]: number[]) => [x + off.x, y + off.y] as Point)),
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
                grouping: data.grouping,
                // Store the freshly-recomputed offset (not the stale `shape.positionOffset`) --
                // this record's own geometry was translated by `off` above, so THIS is the value
                // that actually corresponds to it now.
                positionOffset: off,
                // Phase 5: carry the old shape's color rule/cache forward onto the reroll's
                // replacement, pruned against the fresh grouping -- see recomputeGroupColorRule.
                ...recomputeGroupColorRule(shape, data.grouping),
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
            // Phase 4: any exploded leaves pointing at the OLD id (the old shape is deleted above,
            // not just hidden) get re-pointed at the new id and recomputed against the fresh
            // grouping/rings in the same pass -- deleting any whose key vanished.
            if (newRecord.grouping) {
                recomputeGroupMembers(id, newId, newRecord.grouping, newInst.rings, setShapes);
            }
        } catch (e) {
            console.error('Re-roll failed:', e);
            useEditorStore.getState().setApiError(`Re-roll failed: ${e}`);
        }
    };
}

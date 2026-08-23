import type { RefObject } from 'react';
import { createSvgShape, backendPolygonsToRings } from './svg_shape';
import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeId, ShapeRecord, ShapeRings, ShapesDict, SvgShape } from '../../../types';

export interface UseAutoMergeNewShapeArgs {
    shapesRef: RefObject<ShapesDict>;
    hiddenShapeIdsRef: RefObject<Set<ShapeId>>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- getActiveContainer returns an
    // untyped svg.js instance, matching svg_shape.ts's own established convention.
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
}

/** Auto-merge (roadmap: "auto merge simple shapes" toolbar toggle) — after a fresh dumb shape is
 *  drawn with the toggle on, iteratively absorb any existing dumb shapes it actually intersects (a
 *  real Shapely union, not just a bbox check — two bboxes can overlap without the shapes
 *  themselves touching). One pairwise /api/shapes/union call per candidate: a 1-polygon result
 *  means they touched and got absorbed into the running geometry; anything else (still 2+ separate
 *  polygons) means they didn't really intersect, so that candidate is left alone. Lattice-
 *  background and hidden shapes are exempt, same as subtract/erase. Ends with a single combined
 *  undo step (mirrors union_shapes' hide-old/show-new pattern) so one Ctrl+Z undoes the whole
 *  cascade back to the freshly-drawn, still-separate shape. Extracted verbatim from `P_Shapes.tsx`
 *  (ROADMAP's P_Shapes extraction item — pick up opportunistically). */
export function useAutoMergeNewShape(args: UseAutoMergeNewShapeArgs) {
    const {
        shapesRef, hiddenShapeIdsRef, getActiveContainer, elementToShapeIdRef,
        setShapes, addHoverListeners,
    } = args;

    return async (newRec: { id: ShapeId; label: string; layerId?: string; shapeInstance: SvgShape }) => {
        const isEligible = (rec: ShapeRecord) =>
            rec.shapeClass === 'dumb-shape' &&
            !(rec.shapeInstance.node as Element).classList.contains('lattice-shape') &&
            !hiddenShapeIdsRef.current.has(rec.id);

        const toRawPolys = (rings: ShapeRings): Point[][][] => rings.map(({ exterior, holes }) => [exterior, ...holes]);
        const rawBBox = (polys: Point[][][]) => {
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const rings of polys) for (const ring of rings) for (const [x, y] of ring) {
                if (x < minX) minX = x; if (x > maxX) maxX = x;
                if (y < minY) minY = y; if (y > maxY) maxY = y;
            }
            return { minX, minY, maxX, maxY };
        };
        const overlap = (a: ReturnType<typeof rawBBox>, b: ReturnType<typeof rawBBox>) =>
            a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;

        let currentPolys = toRawPolys(newRec.shapeInstance.rings);
        const absorbed: ShapeRecord[] = [];
        const skipped = new Set<ShapeId>();

        for (let guard = 0; guard < 50; guard++) {
            const curBox = rawBBox(currentPolys);
            const candidate = Object.values(shapesRef.current).find(rec =>
                rec.id !== newRec.id && !absorbed.some(a => a.id === rec.id) && !skipped.has(rec.id) &&
                isEligible(rec) && overlap(curBox, rawBBox(toRawPolys(rec.shapeInstance.rings)))
            );
            if (!candidate) break;
            try {
                const response = await fetch('/api/shapes/union', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ shapes: [{ rings: currentPolys }, { rings: toRawPolys(candidate.shapeInstance.rings) }] }),
                });
                const data = await response.json();
                if (!data.polygons || data.polygons.length !== 1) { skipped.add(candidate.id); continue; }
                currentPolys = data.polygons;
                absorbed.push(candidate);
            } catch (err) {
                // Deliberately not surfaced via setApiError: this is a best-effort background
                // auto-merge tried against every nearby overlapping shape after an insert, not a
                // user-initiated action — a single candidate failing to union just means that pair
                // stays unmerged (skipped below) and the loop tries the next candidate; it isn't a
                // failure of the insert itself.
                console.error('Auto-merge union failed:', err);
                skipped.add(candidate.id);
            }
        }

        if (absorbed.length === 0) return;

        const mergedInstance = createSvgShape(getActiveContainer(), backendPolygonsToRings(currentPolys));
        (mergedInstance.node as SVGElement).classList.add('dumb-shape');
        const mergedId = `${Date.now()}_merged`;
        addHoverListeners(mergedInstance, mergedId);
        const mergedRecord: ShapeRecord = {
            id: mergedId, shapeClass: 'dumb-shape', shapeInstance: mergedInstance,
            label: newRec.label, layerId: newRec.layerId,
        };

        const sources = [{ id: newRec.id, shapeClass: 'dumb-shape', shapeInstance: newRec.shapeInstance, label: newRec.label, layerId: newRec.layerId } as ShapeRecord, ...absorbed];
        useEditorStore.getState().cleanRedoStack();
        useEditorStore.getState().pushUndoableAction({
            label: 'AUTO_MERGE',
            undo: () => {
                mergedRecord.shapeInstance.hide();
                sources.forEach(source => {
                    elementToShapeIdRef.current.set(source.shapeInstance.node, source.id);
                    source.shapeInstance.show();
                });
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[mergedRecord.id];
                    for (const source of sources) next[source.id] = source;
                    return next;
                });
            },
            redo: () => {
                sources.forEach(source => source.shapeInstance.hide());
                mergedRecord.shapeInstance.show();
                elementToShapeIdRef.current.set(mergedRecord.shapeInstance.node, mergedRecord.id);
                setShapes(prev => {
                    const next = { ...prev, [mergedRecord.id]: mergedRecord };
                    for (const source of sources) delete next[source.id];
                    return next;
                });
            },
        });
        sources.forEach(source => source.shapeInstance.hide());
        setShapes(prev => {
            const next = { ...prev, [mergedRecord.id]: mergedRecord };
            for (const source of sources) delete next[source.id];
            return next;
        });
        // Deliberately NOT auto-selecting the merged shape here (it used to be, via
        // setSelectedShapeIds) -- auto-merge runs silently after every draw when the toggle is on,
        // and selecting the result popped its bbox handle up over the canvas mid-drawing-session,
        // which was disruptive when the user just wanted to keep drawing the next shape.
    };
}

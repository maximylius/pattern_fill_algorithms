import { useEffect, useState, type RefObject } from 'react';
import { createSvgShape } from './svg_shape';
import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeId, ShapesDict, ShapeRecord, SvgShape } from '../../../types';

export interface JoinPathPick {
    id: ShapeId;
    which: 'start' | 'end';
    point: Point;
}

export interface UseJoinPathToolArgs {
    shapeType: string;
    isPanning: boolean;
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches this codebase's own
    // established convention for untyped svg.js instances.
    drawInstance: RefObject<any>;
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapesRef: RefObject<ShapesDict>;
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
}

const JOIN_SNAP_PX = 14;

/** ROADMAP ("do we have the join path tool yet that helps us to close gaps in vector paths to
 *  close the shape to create a polygon again?"): confirmed no such tool existed. The single-path
 *  self-closing case (an open path's own two ends, no real "gap" to bridge) turned out to ALREADY
 *  be covered by the existing `convertPathPolygon` toggle (`useShapeConversion.ts`'s "Combine
 *  Path" properties-panel action -- flip `isLine` off, the ring auto-closes for fill). This tool
 *  covers the genuinely missing case that comment explicitly flagged as NOT built: closing a gap
 *  BETWEEN two separate open line-shapes by clicking their two nearest endpoints, connecting them
 *  with a straight bridging segment (or, if both clicked endpoints turn out to belong to the SAME
 *  shape, falling back to the same self-closing behavior `convertPathPolygon` already provides).
 *
 *  Click-based, like Vector Path's own click-poly mode: click one open-path endpoint (snapped
 *  within `JOIN_SNAP_PX` screen px, same convention as Vector Path's own endpoint-snap), then a
 *  second one. Two different shapes -> merged into one continuous line-shape (the first shape's
 *  points, in join order, then the second's) with no undo-breaking geometry surprises: this ADDS a
 *  segment between the two clicked points, it does not try to guess/snap them together, so a real
 *  visible gap becomes one straight bridging edge, matching "close gaps" literally. */
export function useJoinPathTool({
    shapeType, isPanning, drawingAreaRef, drawInstance, getActiveContainer, shapesRef,
    elementToShapeIdRef, setShapes, addHoverListeners,
}: UseJoinPathToolArgs) {
    const [firstPick, setFirstPick] = useState<JoinPathPick | null>(null);
    const [hoverPick, setHoverPick] = useState<JoinPathPick | null>(null);

    // Reset the in-progress pick whenever the tool is deactivated, so re-selecting it later
    // always starts fresh rather than resuming a stale first click from a previous session.
    useEffect(() => {
        if (shapeType !== 'join-path') { setFirstPick(null); setHoverPick(null); }
    }, [shapeType]);

    useEffect(() => {
        if (shapeType !== 'join-path') return;
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;

        const findNearestEndpoint = (e: MouseEvent): JoinPathPick | null => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const ctm = svgEl.getScreenCTM();
            if (!ctm) return null;
            const scale = Math.hypot(ctm.a, ctm.b) || 1;
            const thresholdSvg = JOIN_SNAP_PX / scale;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX; pt.y = e.clientY;
            const svgP = pt.matrixTransform(ctm.inverse());
            const cursor: Point = [svgP.x, svgP.y];

            let best: JoinPathPick | null = null;
            let bestDist = thresholdSvg;
            for (const [id, rec] of Object.entries(shapesRef.current)) {
                if (!rec.shapeInstance.isLine) continue;
                const ext = rec.shapeInstance.rings[0]?.exterior;
                if (!ext || ext.length < 2) continue;
                for (const which of ['start', 'end'] as const) {
                    const p = which === 'start' ? ext[0] : ext[ext.length - 1];
                    const d = Math.hypot(p[0] - cursor[0], p[1] - cursor[1]);
                    if (d < bestDist) { bestDist = d; best = { id: id as ShapeId, which, point: p }; }
                }
            }
            return best;
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (isPanning) return;
            setHoverPick(findNearestEndpoint(e));
        };

        const handleClick = (e: MouseEvent) => {
            if (isPanning) return;
            const pick = findNearestEndpoint(e);
            if (!pick) return;

            if (!firstPick) {
                setFirstPick(pick);
                return;
            }
            // Clicking the SAME endpoint again cancels the in-progress pick.
            if (pick.id === firstPick.id && pick.which === firstPick.which) {
                setFirstPick(null);
                return;
            }

            useEditorStore.getState().cleanRedoStack();

            if (pick.id === firstPick.id) {
                // Both clicked endpoints belong to the SAME shape -- there's no real "gap" between
                // two shapes to bridge, so this is just that one path's own self-closing case,
                // identical to `useShapeConversion.ts`'s `convertPathPolygon` toggle.
                const oldRecord = shapesRef.current[firstPick.id];
                const instance = createSvgShape(getActiveContainer(), oldRecord.shapeInstance.rings, false);
                (instance.node as SVGElement).classList.add('dumb-shape');
                const newRecord: ShapeRecord = {
                    ...oldRecord, shapeClass: 'dumb-shape', shapeInstance: instance,
                };
                oldRecord.shapeInstance.hide();
                addHoverListeners(instance, firstPick.id);
                useEditorStore.getState().pushUndoableAction({
                    label: 'JOIN_PATH_CLOSE',
                    undo: () => {
                        newRecord.shapeInstance.hide();
                        elementToShapeIdRef.current.set(oldRecord.shapeInstance.node, oldRecord.id);
                        oldRecord.shapeInstance.show();
                        setShapes(prev => ({ ...prev, [oldRecord.id]: oldRecord }));
                    },
                    redo: () => {
                        oldRecord.shapeInstance.hide();
                        elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newRecord.id);
                        newRecord.shapeInstance.show();
                        setShapes(prev => ({ ...prev, [newRecord.id]: newRecord }));
                    },
                });
                setShapes(prev => ({ ...prev, [newRecord.id]: newRecord }));
            } else {
                // Two DIFFERENT shapes -- merge into one continuous line-shape, bridging the gap
                // between the two clicked endpoints with a straight connecting segment (their own
                // points are kept as-is, not snapped together, so a real visible gap becomes one
                // real edge rather than silently teleporting one shape onto the other).
                const recA = shapesRef.current[firstPick.id];
                const recB = shapesRef.current[pick.id];
                const extA = recA.shapeInstance.rings[0].exterior;
                const extB = recB.shapeInstance.rings[0].exterior;
                // Orient A so the clicked endpoint is LAST, B so the clicked endpoint is FIRST --
                // then simple concatenation puts the two clicked points adjacent in the merged path.
                const orientedA = firstPick.which === 'end' ? extA : [...extA].reverse();
                const orientedB = pick.which === 'start' ? extB : [...extB].reverse();
                const mergedExterior: Point[] = [...orientedA, ...orientedB];

                const newId = `${Date.now()}_${firstPick.id}` as ShapeId;
                const instance = createSvgShape(getActiveContainer(), [{ exterior: mergedExterior, holes: [] }], true);
                (instance.node as SVGElement).classList.add('line-shape');
                const newRecord: ShapeRecord = {
                    id: newId, shapeClass: 'line-shape', shapeInstance: instance,
                    label: recA.label, layerId: recA.layerId,
                };
                recA.shapeInstance.hide();
                recB.shapeInstance.hide();
                addHoverListeners(instance, newId);

                useEditorStore.getState().pushUndoableAction({
                    label: 'JOIN_PATH_MERGE',
                    undo: () => {
                        newRecord.shapeInstance.hide();
                        elementToShapeIdRef.current.set(recA.shapeInstance.node, recA.id);
                        elementToShapeIdRef.current.set(recB.shapeInstance.node, recB.id);
                        recA.shapeInstance.show();
                        recB.shapeInstance.show();
                        setShapes(prev => {
                            const next = { ...prev };
                            delete next[newId];
                            next[recA.id] = recA;
                            next[recB.id] = recB;
                            return next;
                        });
                    },
                    redo: () => {
                        recA.shapeInstance.hide();
                        recB.shapeInstance.hide();
                        elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newId);
                        newRecord.shapeInstance.show();
                        setShapes(prev => {
                            const next = { ...prev };
                            delete next[recA.id];
                            delete next[recB.id];
                            next[newId] = newRecord;
                            return next;
                        });
                    },
                });
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[recA.id];
                    delete next[recB.id];
                    next[newId] = newRecord;
                    return next;
                });
            }
            setFirstPick(null);
        };

        drawingArea.addEventListener('click', handleClick);
        drawingArea.addEventListener('mousemove', handleMouseMove);
        return () => {
            drawingArea.removeEventListener('click', handleClick);
            drawingArea.removeEventListener('mousemove', handleMouseMove);
        };
    }, [shapeType, isPanning, drawInstance, drawingAreaRef, getActiveContainer, shapesRef, elementToShapeIdRef, setShapes, addHoverListeners, firstPick]);

    return { firstPick, hoverPick };
}

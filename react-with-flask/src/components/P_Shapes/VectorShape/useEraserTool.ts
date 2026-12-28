import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { isPointInShape, isPointInRing } from './shapeGeometry';
import { createSvgShape } from './svg_shape';
import { closeLinePolygonRing } from './useShapeConversion';
import { findNearestEdge, removeEdgeFromLine, pointsEqual } from '../utils/line-polygon';
import { nextSplitLabel, toDefaultLabel } from '../../../utils/shapeLabels';
import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeId, ShapeRecord, ShapeRings, ShapesDict, SvgShape } from '../../../types';

export interface UseEraserToolArgs {
    shapeType: string;
    eraserMode: 'shapes' | 'polygons' | 'vertices' | 'edges';
    vertexRemovalRadius: number;
    eraserShape: 'circle' | 'square';
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    drawInstance: RefObject<Svg | null>;
    shapesRef: RefObject<ShapesDict>;
    isShapeExemptFromSubtractErase: (shapeId: ShapeId, shapeRecord: ShapeRecord) => boolean;
    removeVerticesNearPoint: (rings: ShapeRings, point: Point, tolerance: number, square?: boolean) => ShapeRings;
    ringsAreEqual: (a: ShapeRings, b: ShapeRings) => boolean;
    isErasingRef: RefObject<boolean>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    // "edges" mode: needed to build and register the new line-shape pieces.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches this codebase's own
    // established convention for these untyped svg.js-adjacent params (usePerformPathSplit.ts, etc).
    getActiveContainer: () => any;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
}

/** Eraser tool: "shapes"/"polygons" (whole-shape delete), "vertices" (per-vertex within a radius),
 *  "edges" (opens/splits a line-shape, auto-converting closed polygons). All share the cursor circle. */
/** Where the pointer last was (viewport coordinates). Module-level: a change of the radius or shape re-runs the eraser effect,
 *  which draws the cursor again straight away from here instead of waiting for the next mouse move. */
let lastPointer: { x: number; y: number } | null = null;
const isInsidePanel = (e: Event) => !!(e.target as Element | null)?.closest?.('.floating-panel');

export function useEraserTool(args: UseEraserToolArgs) {
    const {
        shapeType, eraserMode, vertexRemovalRadius, eraserShape, drawingAreaRef, drawInstance, shapesRef,
        isShapeExemptFromSubtractErase, removeVerticesNearPoint, ringsAreEqual, isErasingRef,
        setShapes, getActiveContainer, addHoverListeners,
    } = args;

    useEffect(() => {
        if (shapeType !== 'eraser' || !drawingAreaRef.current || !drawInstance.current) return;
        const drawingArea = drawingAreaRef.current;

        let isDrawing = false;
        let eraserPath: Point[] = [];
        const affectedShapeIds: Set<ShapeId> = new Set();
        let deletedShapeIds: ShapeId[] = [];
        // Full records (not ids): shapesRef entries are already deleted by mouseup, and undo needs them.
        let deletedRecords: ShapeRecord[] = [];
        let modifications: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
        // "edges" mode replaces one shape with N pieces, so it has its own removed/added lists.
        // `edgeHandledShapeIds` also holds new piece ids so a split shape is never reprocessed
        // (its old point indices no longer apply).
        const edgeHandledShapeIds: Set<ShapeId> = new Set();
        let edgeRemovedRecords: ShapeRecord[] = [];
        let edgeAddedRecords: ShapeRecord[] = [];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let cursorCircle: any = null;
        // Rebuilt on every cursor move; reuses `.selected-vertex` styling from Selection/svg_points.tsx.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let highlightGroup: any = null;

        // Use getScreenCTM().inverse(), not rect/viewBox interpolation: the latter ignores
        // preserveAspectRatio letterboxing on a non-square drawing area.
        const toSvgPoint = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
        };

        const handleEraserMouseDown = (e: MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();

            isDrawing = true;
            eraserPath = [];
            affectedShapeIds.clear();
            deletedShapeIds = [];
            deletedRecords = [];
            modifications = [];
            edgeHandledShapeIds.clear();
            edgeRemovedRecords = [];
            edgeAddedRecords = [];
            isErasingRef.current = true;

            eraserPath.push(toSvgPoint(e));
            // A click is enough: the tip erases where it stands, no drag needed.
            eraseAtTip();
        };

        // Real-time deletion for shapes/polygons, vertices, and edges modes (shared by the press and every move).
        const eraseAtTip = () => {
            if (eraserMode === 'shapes' || eraserMode === 'polygons') {
                handleRemoveShapes();
            } else if (eraserMode === 'vertices') {
                handleRemoveVertices();
            } else if (eraserMode === 'edges') {
                handleRemoveEdges();
            }
        };

        const handleEraserMouseMove = (e: MouseEvent) => {
            if (!isDrawing) return;
            e.stopPropagation();

            eraserPath.push(toSvgPoint(e));

            eraseAtTip();
        };

        /** Ids of `rec` plus every record sharing its `group-member` `origin.parentId` (siblings, or
         *  the parent/leaves if `rec` is the parent). Just `[rec.id]` when ungrouped. */
        const collectGroupSiblingIds = (rec: ShapeRecord): ShapeId[] => {
            const ids = new Set<ShapeId>([rec.id]);
            const parentId = rec.origin?.type === 'group-member' ? rec.origin.parentId : rec.id;
            for (const [otherId, otherRec] of Object.entries(shapesRef.current)) {
                if (otherId === rec.id) continue;
                if (otherRec.origin?.type === 'group-member' && otherRec.origin.parentId === parentId) {
                    ids.add(otherId as ShapeId);
                }
                if (otherId === parentId) ids.add(otherId as ShapeId);
            }
            return Array.from(ids);
        };

        const handleRemoveShapes = () => {
            const lastPoint = eraserPath[eraserPath.length - 1];
            if (!lastPoint) return;

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if (affectedShapeIds.has(shapeId as ShapeId)) continue; // Already marked for deletion
                // Skip lattice background/center elements unless explicitly selected first.
                if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                // Lines have no interior for point-in-shape hit-testing.
                if (shapeRecord.shapeInstance.isLine) continue;

                // A live text shape stays locked as a group in 'polygons' mode until converted to
                // dumb (which drops `origin`).
                if (eraserMode === 'polygons' && shapeRecord.origin?.type === 'text') continue;

                const rings = shapeRecord.shapeInstance.rings;

                // 'polygons' on a multi-ring shape: remove only the touched ring. Single-ring
                // shapes fall through to whole-record deletion.
                if (eraserMode === 'polygons' && rings.length > 1) {
                    const hitIdx = rings.findIndex(ring =>
                        isPointInRing(lastPoint, ring.exterior) &&
                        !ring.holes.some(hole => isPointInRing(lastPoint, hole))
                    );
                    if (hitIdx === -1) continue;

                    const oldRings = JSON.parse(JSON.stringify(rings)) as ShapeRings;
                    const newRings = rings.filter((_, i) => i !== hitIdx);
                    if (newRings.length === 0) {
                        affectedShapeIds.add(shapeId as ShapeId);
                        deletedShapeIds.push(shapeId as ShapeId);
                        deletedRecords.push(shapeRecord);
                        shapeRecord.shapeInstance.hide();
                        delete shapesRef.current[shapeId as ShapeId];
                    } else {
                        shapeRecord.shapeInstance.plot(newRings);
                        modifications.push({ shapeId: shapeId as ShapeId, oldRings, newRings });
                    }
                    continue;
                }

                if (isPointInShape(lastPoint, rings)) {
                    // 'shapes' also deletes group-member siblings; 'polygons' only the hit record.
                    const idsToDelete = eraserMode === 'shapes' ? collectGroupSiblingIds(shapeRecord) : [shapeId as ShapeId];
                    for (const id of idsToDelete) {
                        if (affectedShapeIds.has(id)) continue;
                        const rec = shapesRef.current[id];
                        if (!rec) continue;
                        affectedShapeIds.add(id);
                        deletedShapeIds.push(id);
                        deletedRecords.push(rec);
                        rec.shapeInstance.hide();
                        delete shapesRef.current[id];
                    }
                }
            }
        };

        const handleRemoveVertices = () => {
            const lastPoint = eraserPath[eraserPath.length - 1];
            if (!lastPoint) return;
            const tolerance = vertexRemovalRadius;

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if (shapeRecord.shapeClass !== 'dumb-shape' && shapeRecord.shapeClass !== 'line-shape') continue;
                if (deletedShapeIds.includes(shapeId as ShapeId)) continue;
                if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;

                const oldRings = JSON.parse(JSON.stringify(shapeRecord.shapeInstance.rings));
                const newRings = removeVerticesNearPoint(shapeRecord.shapeInstance.rings, lastPoint, tolerance, eraserShape === 'square');

                if (!ringsAreEqual(oldRings, newRings)) {
                    // Delete when too few vertices remain (line 2, polygon 3).
                    const minVertices = shapeRecord.shapeClass === 'line-shape' ? 2 : 3;
                    const totalVertices = newRings.reduce((sum, ring) => sum + ring.exterior.length, 0);
                    if (totalVertices < minVertices) {
                        deletedShapeIds.push(shapeId as ShapeId);
                        deletedRecords.push(shapeRecord);
                        shapeRecord.shapeInstance.hide();
                        delete shapesRef.current[shapeId as ShapeId];
                    } else {
                        shapeRecord.shapeInstance.plot(newRings);
                        modifications.push({
                            shapeId: shapeId as ShapeId,
                            oldRings,
                            newRings
                        });
                    }
                }
            }
        };

        /** Edge hit-test within `vertexRemovalRadius`: a closed path opens into one line, an open
         *  path splits into two, and a closed polygon is first converted via `closeLinePolygonRing`
         *  (reused, not reimplemented). Pieces under 2 points are dropped. Each shape is handled at
         *  most once per stroke. */
        const handleRemoveEdges = () => {
            const lastPoint = eraserPath[eraserPath.length - 1];
            if (!lastPoint) return;
            const tolerance = vertexRemovalRadius;

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if (edgeHandledShapeIds.has(shapeId as ShapeId)) continue;
                if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;

                const isClosedPolygon = shapeRecord.shapeClass === 'dumb-shape' || shapeRecord.shapeClass === 'smart-shape';
                const isLineShape = shapeRecord.shapeClass === 'line-shape';
                if (!isClosedPolygon && !isLineShape) continue;

                const inst = shapeRecord.shapeInstance;
                // Multi-part shapes and holed polygons are left untouched.
                if (inst.rings.length !== 1) continue;
                const ring = inst.rings[0];
                if (isClosedPolygon && ring.holes.length > 0) continue;
                if (ring.exterior.length < 2) continue;

                // Include a closed polygon's implicit wrap-around edge (SVG `Z`), which `exterior` omits.
                let searchPts = ring.exterior;
                if (isClosedPolygon) {
                    const first = searchPts[0], last = searchPts[searchPts.length - 1];
                    if (!pointsEqual(first, last)) searchPts = [...searchPts, first];
                }
                const nearest = findNearestEdge(searchPts, lastPoint, tolerance, eraserShape === 'square');
                if (!nearest) continue;

                // closeLinePolygonRing skips the append if already closed, so `nearest.segIdx` lines
                // up with `workingPts` either way.
                const workingRings = isClosedPolygon
                    ? closeLinePolygonRing(inst.rings)
                    : (JSON.parse(JSON.stringify(inst.rings)) as ShapeRings);
                const workingPts = workingRings[0].exterior;
                const pieces = removeEdgeFromLine(workingPts, nearest.segIdx)
                    .filter(p => p.length >= 2); // "paths with less than 2 points are considered deleted"

                edgeHandledShapeIds.add(shapeId as ShapeId);
                edgeRemovedRecords.push(shapeRecord);
                shapeRecord.shapeInstance.hide();
                delete shapesRef.current[shapeId as ShapeId];

                if (pieces.length === 0) continue; // everything left was degenerate -- shape just deleted

                const origLabel = shapeRecord.label ?? toDefaultLabel(shapeRecord.shapeClass);
                const usedLabels = Object.values(shapesRef.current).map(s => s.label ?? '');
                pieces.forEach((piecePts, i) => {
                    const newInstance = createSvgShape(getActiveContainer(), [{ exterior: piecePts, holes: [] }], true);
                    (newInstance.node as SVGElement).classList.add('line-shape');
                    const newId = `${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}` as ShapeId;
                    addHoverListeners(newInstance, newId);
                    const label = nextSplitLabel(origLabel, i + 1, usedLabels);
                    usedLabels.push(label);
                    const newRecord: ShapeRecord = { id: newId, shapeClass: 'line-shape', shapeInstance: newInstance, label, layerId: shapeRecord.layerId };
                    edgeHandledShapeIds.add(newId); // never reprocess a piece created this same stroke
                    edgeAddedRecords.push(newRecord);
                    shapesRef.current[newId] = newRecord;
                });
            }
        };

        const handleEraserMouseUp = (e: MouseEvent) => {
            if (!isDrawing || eraserPath.length === 0) return;
            isDrawing = false;
            isErasingRef.current = false;
            e.stopPropagation();

            if (eraserMode === 'shapes' && deletedRecords.length > 0) {
                // Snapshot: `deletedRecords` is reset on the next mousedown, so undo/redo closures
                // must not capture it by name.
                const erasedRecords = deletedRecords;
                setShapes(prev => {
                    const next = { ...prev };
                    for (const rec of erasedRecords) delete next[rec.id];
                    return next;
                });
                useEditorStore.getState().pushUndoableAction({
                    label: 'ERASE_SHAPES',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const rec of erasedRecords) {
                                next[rec.id] = rec;
                                rec.shapeInstance.show();
                            }
                            return next;
                        });
                    },
                    redo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const rec of erasedRecords) {
                                rec.shapeInstance.hide();
                                delete next[rec.id];
                            }
                            return next;
                        });
                    },
                });
            } else if (eraserMode === 'polygons' && (modifications.length > 0 || deletedRecords.length > 0)) {
                // Full-record deletes and in-place ring removals, like 'vertices' below.
                const erasedModifications = modifications;
                const erasedRecords = deletedRecords;
                setShapes(prev => {
                    const next = { ...prev };
                    for (const { shapeId } of erasedModifications) {
                        if (shapeId in next) next[shapeId] = { ...next[shapeId] };
                    }
                    for (const rec of erasedRecords) delete next[rec.id];
                    return next;
                });
                useEditorStore.getState().pushUndoableAction({
                    label: 'ERASE_POLYGONS',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, oldRings } of erasedModifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(oldRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of erasedRecords) {
                                next[rec.id] = rec;
                                rec.shapeInstance.show();
                            }
                            return next;
                        });
                    },
                    redo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, newRings } of erasedModifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(newRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of erasedRecords) {
                                rec.shapeInstance.hide();
                                delete next[rec.id];
                            }
                            return next;
                        });
                    },
                });
            } else if (eraserMode === 'vertices' && (modifications.length > 0 || deletedRecords.length > 0)) {
                // Snapshot, as above.
                const erasedModifications = modifications;
                const erasedRecords = deletedRecords;
                setShapes(prev => {
                    const next = { ...prev };
                    for (const { shapeId } of erasedModifications) {
                        if (shapeId in next) next[shapeId] = { ...next[shapeId] };
                    }
                    for (const rec of erasedRecords) delete next[rec.id];
                    return next;
                });
                useEditorStore.getState().pushUndoableAction({
                    label: 'ERASE_VERTICES',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, oldRings } of erasedModifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(oldRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of erasedRecords) {
                                next[rec.id] = rec;
                                rec.shapeInstance.show();
                            }
                            return next;
                        });
                    },
                    redo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const { shapeId, newRings } of erasedModifications) {
                                if (shapeId in next) {
                                    next[shapeId].shapeInstance.plot(newRings);
                                    next[shapeId] = { ...next[shapeId] };
                                }
                            }
                            for (const rec of erasedRecords) {
                                rec.shapeInstance.hide();
                                delete next[rec.id];
                            }
                            return next;
                        });
                    },
                });
            } else if (eraserMode === 'edges' && (edgeAddedRecords.length > 0 || edgeRemovedRecords.length > 0)) {
                // Snapshot, as above; undo/redo swap the removed and added sides.
                const erasedRemoved = edgeRemovedRecords;
                const erasedAdded = edgeAddedRecords;
                setShapes(prev => {
                    const next = { ...prev };
                    for (const rec of erasedRemoved) delete next[rec.id];
                    for (const rec of erasedAdded) next[rec.id] = rec;
                    return next;
                });
                useEditorStore.getState().pushUndoableAction({
                    label: 'ERASE_EDGES',
                    undo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const rec of erasedAdded) {
                                rec.shapeInstance.hide();
                                delete next[rec.id];
                            }
                            for (const rec of erasedRemoved) {
                                rec.shapeInstance.show();
                                next[rec.id] = rec;
                            }
                            return next;
                        });
                    },
                    redo: () => {
                        setShapes(prev => {
                            const next = { ...prev };
                            for (const rec of erasedRemoved) {
                                rec.shapeInstance.hide();
                                delete next[rec.id];
                            }
                            for (const rec of erasedAdded) {
                                rec.shapeInstance.show();
                                next[rec.id] = rec;
                            }
                            return next;
                        });
                    },
                });
            }

            eraserPath = [];
            affectedShapeIds.clear();
        };

        // The circle follows the pointer over the canvas and over a panel alike, whatever is being done there (the size
        // slider included): the canvas goes on behind the panel, and a stroke that started on the canvas carries on
        // under it, like drawing does. The window listeners feed the events the panel receives into the same handlers.
        const onWindowMove = (e: MouseEvent) => {
            lastPointer = { x: e.clientX, y: e.clientY };
            if (isDrawing) {
                if (!drawingArea.contains(e.target as Node)) { handleEraserMouseMove(e); handleCursorMovement(e, true); }
                return;
            }
            if (!drawingArea.contains(e.target as Node)) handleCursorMovement(e, true);
        };
        const onWindowMouseUp = (e: MouseEvent) => { if (isDrawing && !drawingArea.contains(e.target as Node)) handleEraserMouseUp(e); };
        window.addEventListener('mousemove', onWindowMove, true);
        window.addEventListener('mouseup', onWindowMouseUp, true);

        const handleCursorMovement = (e: MouseEvent, force = false) => {
            // The radius circle shows in every mode (shapes/polygons hit-test by point-in-shape).
            {
                const [x, y] = toSvgPoint(e);

                if (!cursorCircle) {
                    cursorCircle = eraserShape === 'square'
                        ? drawInstance.current!.rect(vertexRemovalRadius * 2, vertexRemovalRadius * 2)
                        : drawInstance.current!.circle(vertexRemovalRadius * 2);
                    // Fill and outline live in index.css (`.eraser-cursor`): the outline must keep a constant on-screen width.
                    cursorCircle.addClass('eraser-cursor');
                }
                if (eraserShape === 'square') cursorCircle.size(vertexRemovalRadius * 2, vertexRemovalRadius * 2);
                else cursorCircle.radius(vertexRemovalRadius);
                cursorCircle.center(x, y);
                cursorCircle.front();

                if (highlightGroup) { highlightGroup.remove(); highlightGroup = null; }
                if (eraserMode === 'vertices') {
                    highlightGroup = drawInstance.current!.group().addClass('eraser-vertex-highlights');
                    for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                        if (shapeRecord.shapeClass !== 'dumb-shape' && shapeRecord.shapeClass !== 'line-shape') continue;
                        if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                        for (const ring of shapeRecord.shapeInstance.rings) {
                            for (const [px, py] of ring.exterior) {
                                if ((eraserShape === 'square' ? Math.max(Math.abs(px - x), Math.abs(py - y)) : Math.hypot(px - x, py - y)) <= vertexRemovalRadius) {
                                    highlightGroup.circle(0).center(px, py).addClass('selected-vertex');
                                }
                            }
                        }
                    }
                    highlightGroup.front();
                } else if (eraserMode === 'edges') {
                    // Highlight the nearest edge per shape that `handleRemoveEdges` would consider.
                    highlightGroup = drawInstance.current!.group().addClass('eraser-edge-highlights');
                    for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                        const isClosedPolygon = shapeRecord.shapeClass === 'dumb-shape' || shapeRecord.shapeClass === 'smart-shape';
                        const isLineShape = shapeRecord.shapeClass === 'line-shape';
                        if (!isClosedPolygon && !isLineShape) continue;
                        if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                        const inst = shapeRecord.shapeInstance;
                        if (inst.rings.length !== 1) continue;
                        const ring = inst.rings[0];
                        if (isClosedPolygon && ring.holes.length > 0) continue;
                        let searchPts = ring.exterior;
                        if (isClosedPolygon && searchPts.length >= 2) {
                            const first = searchPts[0], last = searchPts[searchPts.length - 1];
                            if (first[0] !== last[0] || first[1] !== last[1]) searchPts = [...searchPts, first];
                        }
                        const nearest = findNearestEdge(searchPts, [x, y], vertexRemovalRadius, eraserShape === 'square');
                        if (!nearest) continue;
                        const [ax, ay] = searchPts[nearest.segIdx];
                        const [bx, by] = searchPts[nearest.segIdx + 1];
                        highlightGroup.line(ax, ay, bx, by).addClass('selected-edge');
                    }
                    highlightGroup.front();
                }
            }
        };

        const handleMouseLeave = (e: MouseEvent) => {
            if (isDrawing) return;   // a stroke goes on under a panel: keep the circle
            if (e.relatedTarget && isInsidePanel({ target: e.relatedTarget } as unknown as Event)) return;   // onto a panel: it follows there
            if (cursorCircle) {
                cursorCircle.remove();
                cursorCircle = null;
            }
            if (highlightGroup) {
                highlightGroup.remove();
                highlightGroup = null;
            }
        };

        if (lastPointer) handleCursorMovement({ clientX: lastPointer.x, clientY: lastPointer.y } as MouseEvent, true);

        drawingArea.addEventListener('mousedown', handleEraserMouseDown);
        drawingArea.addEventListener('mousemove', handleEraserMouseMove);
        drawingArea.addEventListener('mousemove', handleCursorMovement);
        drawingArea.addEventListener('mouseup', handleEraserMouseUp);
        drawingArea.addEventListener('mouseleave', handleMouseLeave);

        return () => {
            window.removeEventListener('mousemove', onWindowMove, true);
            window.removeEventListener('mouseup', onWindowMouseUp, true);
            drawingArea.removeEventListener('mousedown', handleEraserMouseDown);
            drawingArea.removeEventListener('mousemove', handleEraserMouseMove);
            drawingArea.removeEventListener('mousemove', handleCursorMovement);
            drawingArea.removeEventListener('mouseup', handleEraserMouseUp);
            drawingArea.removeEventListener('mouseleave', handleMouseLeave);
            if (cursorCircle) {
                cursorCircle.remove();
                cursorCircle = null;
            }
            if (highlightGroup) {
                highlightGroup.remove();
                highlightGroup = null;
            }
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- verbatim extraction, matches P_Shapes.tsx's original deps
    }, [shapeType, eraserMode, vertexRemovalRadius, eraserShape]);
}

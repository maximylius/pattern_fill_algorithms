import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { isPointInShape } from './shapeGeometry';
import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeId, ShapeRecord, ShapeRings, ShapesDict } from '../../../types';

export interface UseEraserToolArgs {
    shapeType: string;
    eraserMode: 'shapes' | 'vertices';
    vertexRemovalRadius: number;
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    drawInstance: RefObject<Svg | null>;
    shapesRef: RefObject<ShapesDict>;
    isShapeExemptFromSubtractErase: (shapeId: ShapeId, shapeRecord: ShapeRecord) => boolean;
    removeVerticesNearPoint: (rings: ShapeRings, point: Point, tolerance: number) => ShapeRings;
    ringsAreEqual: (a: ShapeRings, b: ShapeRings) => boolean;
    isErasingRef: RefObject<boolean>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
}

/** Owns the eraser tool for both "shapes" mode (whole-shape delete on stroke-over) and
 *  "vertices" mode (per-vertex removal within a radius, with a live cursor-radius circle).
 *  Extracted verbatim from P_Shapes.tsx. */
export function useEraserTool(args: UseEraserToolArgs) {
    const {
        shapeType, eraserMode, vertexRemovalRadius, drawingAreaRef, drawInstance, shapesRef,
        isShapeExemptFromSubtractErase, removeVerticesNearPoint, ringsAreEqual, isErasingRef,
        setShapes,
    } = args;

    useEffect(() => {
        if (shapeType !== 'eraser' || !drawingAreaRef.current || !drawInstance.current) return;
        const drawingArea = drawingAreaRef.current;

        let isDrawing = false;
        let eraserPath: Point[] = [];
        const affectedShapeIds: Set<ShapeId> = new Set();
        let deletedShapeIds: ShapeId[] = [];
        // Full records for anything deleted this stroke — a bare id isn't enough to restore a
        // shape on undo, and by the time handleEraserMouseUp ran, shapesRef.current[id] had
        // already been deleted, so re-deriving records from there always came up empty.
        let deletedRecords: ShapeRecord[] = [];
        let modifications: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let cursorCircle: any = null;
        // ROADMAP ("when using the erase vertices tool it would be nice if the vertices... would
        // become visible (as if they were selected) in a certain radius around the mouse") --
        // reuses `.selected-vertex`'s own styling (red, r:16px, same class `Selection/svg_points.tsx`
        // uses for an actually-selected vertex) so it reads as the same visual language, rebuilt
        // fresh on every cursor move since which vertices fall in range changes constantly.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let highlightGroup: any = null;

        // BUG FIX (found while adding the vertex-highlight feature below): every coordinate
        // conversion in this file used to do a plain linear interpolation against
        // `drawingArea.getBoundingClientRect()` + `drawInstance.current!.viewbox()` --
        // `(clientX - rect.left) / rect.width * vb.width`. That's only correct when the
        // container's own aspect ratio exactly matches the SVG's viewBox aspect ratio; the SVG's
        // default `preserveAspectRatio="xMidYMid meet"` letterboxes/pillarboxes otherwise, which
        // this math doesn't account for at all -- confirmed live via Playwright: hovering exactly
        // on a shape's real vertex computed the eraser cursor ~430 world-units away from it on a
        // non-square drawing area. Every other overlay in this codebase (`CutOverlay.tsx`,
        // `hooks/useCanvasPointPick.ts`, ...) already uses `getScreenCTM().inverse()` instead,
        // which is exactly correct regardless of aspect ratio/letterboxing -- switched to that.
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
            isErasingRef.current = true;

            eraserPath.push(toSvgPoint(e));
        };

        const handleEraserMouseMove = (e: MouseEvent) => {
            if (!isDrawing) return;
            e.stopPropagation();

            eraserPath.push(toSvgPoint(e));

            // Real-time deletion for shapes and vertices modes
            if (eraserMode === 'shapes') {
                handleRemoveShapes();
            } else if (eraserMode === 'vertices') {
                handleRemoveVertices();
            }
        };

        const handleRemoveShapes = () => {
            const lastPoint = eraserPath[eraserPath.length - 1];
            if (!lastPoint) return;

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if (affectedShapeIds.has(shapeId as ShapeId)) continue; // Already marked for deletion
                // Whole-shape erase (unlike Remove Vertices below) doesn't need to inspect a
                // shape's own points, so it works the same for smart/module shapes as dumb ones —
                // was restricted to 'dumb-shape' only, which silently no-op'd the eraser over any
                // smart/module shape.

                // Skip lattice background/center elements unless explicitly selected first —
                // matching label text ("Lattice") missed the center element, whose label has
                // "Lattice" stripped out (e.g. "Quadrilateral Center").
                if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;

                if (isPointInShape(lastPoint, shapeRecord.shapeInstance.rings)) {
                    affectedShapeIds.add(shapeId as ShapeId);
                    deletedShapeIds.push(shapeId as ShapeId);
                    deletedRecords.push(shapeRecord);
                    shapeRecord.shapeInstance.hide();
                    delete shapesRef.current[shapeId as ShapeId];
                }
            }
        };

        const handleRemoveVertices = () => {
            const lastPoint = eraserPath[eraserPath.length - 1];
            if (!lastPoint) return;
            const tolerance = vertexRemovalRadius;

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if (shapeRecord.shapeClass !== 'dumb-shape') continue;
                if (deletedShapeIds.includes(shapeId as ShapeId)) continue;
                if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;

                const oldRings = JSON.parse(JSON.stringify(shapeRecord.shapeInstance.rings));
                const newRings = removeVerticesNearPoint(shapeRecord.shapeInstance.rings, lastPoint, tolerance);

                if (!ringsAreEqual(oldRings, newRings)) {
                    // Check if shape should be deleted (less than 3 vertices total)
                    const totalVertices = newRings.reduce((sum, ring) => sum + ring.exterior.length, 0);
                    if (totalVertices < 3) {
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

        const handleEraserMouseUp = (e: MouseEvent) => {
            if (!isDrawing || eraserPath.length === 0) return;
            isDrawing = false;
            isErasingRef.current = false;
            e.stopPropagation();

            if (eraserMode === 'shapes' && deletedRecords.length > 0) {
                // Snapshot into fresh consts — `deletedRecords` itself is a mutable `let` shared
                // across strokes (reset to [] on the next mousedown), so a closure referencing it
                // by name would see a LATER stroke's data by the time undo/redo actually runs.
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
            } else if (eraserMode === 'vertices' && (modifications.length > 0 || deletedRecords.length > 0)) {
                // Same snapshotting concern as above — both are mutable `let`s shared across strokes.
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
            }

            eraserPath = [];
            affectedShapeIds.clear();
        };

        const handleCursorMovement = (e: MouseEvent) => {
            // Create or update cursor circle for vertices mode
            if (eraserMode === 'vertices') {
                const [x, y] = toSvgPoint(e);

                if (!cursorCircle) {
                    cursorCircle = drawInstance.current!.circle(vertexRemovalRadius * 2);
                    cursorCircle.fill('none');
                    cursorCircle.stroke({ color: '#ff0000', width: 2 });
                    cursorCircle.addClass('eraser-cursor');
                }
                cursorCircle.center(x, y);
                cursorCircle.front();

                if (highlightGroup) { highlightGroup.remove(); highlightGroup = null; }
                highlightGroup = drawInstance.current!.group().addClass('eraser-vertex-highlights');
                for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                    if (shapeRecord.shapeClass !== 'dumb-shape') continue;
                    if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                    for (const ring of shapeRecord.shapeInstance.rings) {
                        for (const [px, py] of ring.exterior) {
                            if (Math.hypot(px - x, py - y) <= vertexRemovalRadius) {
                                highlightGroup.circle(0).center(px, py).addClass('selected-vertex');
                            }
                        }
                    }
                }
                highlightGroup.front();
            } else {
                if (cursorCircle) { cursorCircle.remove(); cursorCircle = null; }
                if (highlightGroup) { highlightGroup.remove(); highlightGroup = null; }
            }
        };

        const handleMouseLeave = () => {
            if (cursorCircle) {
                cursorCircle.remove();
                cursorCircle = null;
            }
            if (highlightGroup) {
                highlightGroup.remove();
                highlightGroup = null;
            }
        };

        drawingArea.addEventListener('mousedown', handleEraserMouseDown);
        drawingArea.addEventListener('mousemove', handleEraserMouseMove);
        drawingArea.addEventListener('mousemove', handleCursorMovement);
        drawingArea.addEventListener('mouseup', handleEraserMouseUp);
        drawingArea.addEventListener('mouseleave', handleMouseLeave);

        return () => {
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
    }, [shapeType, eraserMode, vertexRemovalRadius]);
}

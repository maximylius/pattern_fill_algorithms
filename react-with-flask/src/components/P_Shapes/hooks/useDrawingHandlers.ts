import { useEffect } from 'react';
import type { Point, SvgPolygon, ShapeId } from '../../../types';
import { toShapeClass, toDefaultLabel, dumbShapePoints } from '../utils/geometry-helpers';

interface UseDrawingHandlersProps {
    drawingAreaRef: React.RefObject<HTMLDivElement>;
    drawInstance: React.MutableRefObject<any>;
    shapeType: string;
    isPanning: boolean;
    draggingBodyRef: React.MutableRefObject<boolean>;
    draggingPoints: { current: boolean };
    substractMode: boolean;
    selectedShapeIdsRef: React.MutableRefObject<any[]>;
    shapesRef: React.MutableRefObject<any>;
    createShapes: (e: MouseEvent, shapes: any[]) => void;
    cleanRedoStack: () => void;
    stopDrawing: (poly: SvgPolygon | null) => void;
    performHoleSubtraction: (affectedShapeIds: ShapeId[], points: Point[]) => void;
    getPathBoundingBox: (points: Point[]) => any;
    getShapeBoundingBox: (shape: any) => any;
    boundingBoxesIntersect: (box1: any, box2: any) => boolean;
}

export function useDrawingHandlers({
    drawingAreaRef,
    drawInstance,
    shapeType,
    isPanning,
    draggingBodyRef,
    draggingPoints,
    substractMode,
    selectedShapeIdsRef,
    shapesRef,
    createShapes,
    cleanRedoStack,
    stopDrawing,
    performHoleSubtraction,
    getPathBoundingBox,
    getShapeBoundingBox,
    boundingBoxesIntersect,
}: UseDrawingHandlersProps) {
    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;
        if (shapeType === 'pan') return;
        if (shapeType === 'eraser') return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
        };

        if (shapeType === 'click-only-selection') {
            const handleClick = (e: MouseEvent) => {
                if (draggingBodyRef.current) return;
                const target = e.target as Element;
                if (!(target instanceof SVGPathElement)) {
                    // Call selectShapes - passed as dependency or through callback
                }
            };
            drawingArea.addEventListener('click', handleClick);
            return () => drawingArea.removeEventListener('click', handleClick);
        } else if (shapeType === 'click-poly') {
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];

            const handleClick = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                console.log("Click for click-poly");
                points.push(getCoords(e));
                if (!poly) {
                    poly = drawInstance.current!.polygon(points) as unknown as SvgPolygon;
                    poly.node.classList.add(toShapeClass(shapeType));
                    console.log("new poly:", poly);
                }
                poly.plot(points);
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || draggingPoints.current) return;
                poly.plot([...points, getCoords(e)]);
            };

            const handleRightClick = (e: MouseEvent) => {
                if (points.length > 0) {
                    e.preventDefault();
                    if (points.length >= 3) {
                        if (!shapeType.includes('selection')) {
                            cleanRedoStack();
                        }
                        createShapes(e, [{ shapeInstance: poly!, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }]);
                    }
                    stopDrawing(poly);
                    poly = null;
                    points = [];
                } else {
                    stopDrawing(poly);
                    poly = null;
                    points = [];
                }
            };

            drawingArea.addEventListener('click', handleClick);
            drawingArea.addEventListener('contextmenu', handleRightClick);
            drawingArea.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('click', handleClick);
                drawingArea.removeEventListener('contextmenu', handleRightClick);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
            };
        } else if (shapeType.includes('rectangle') || shapeType === 'circle' || shapeType === 'ellipse' || shapeType === 'square') {
            const isDumb = (shapeType === 'circle' || shapeType === 'ellipse' || shapeType === 'square');
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            let anchor_x: number | null = null;
            let anchor_y: number | null = null;
            const timestamp = { t0: 0 };

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
                if (e.target instanceof Element && e.target.classList.contains('bbox-handle')) return;
                if (e.target instanceof SVGPathElement && selectedShapeIdsRef.current.some(([id]) => (shapesRef.current[id]?.shapeInstance?.node as unknown as Element) === e.target)) return;
                const current_coords = getCoords(e);
                anchor_x = current_coords[0];
                anchor_y = current_coords[1];
                poly = drawInstance.current!.polygon(points) as unknown as SvgPolygon;
                poly.node.classList.add(toShapeClass(shapeType));
                timestamp.t0 = Date.now();
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || anchor_x === null || anchor_y === null || draggingPoints.current) return;
                const [current_x, current_y] = getCoords(e);
                if (isDumb) {
                    poly.plot(dumbShapePoints(shapeType as any, anchor_x, anchor_y, current_x, current_y));
                } else {
                    poly.plot([
                        [anchor_x, anchor_y],
                        [current_x, anchor_y],
                        [current_x, current_y],
                        [anchor_x, current_y],
                    ]);
                }
            };

            const handleMouseUp = (e: MouseEvent) => {
                if (!poly || draggingPoints.current) return;
                if (Date.now() - timestamp.t0 < 350 - 250 * (shapeType.includes('selection') ? 1 : 0)) {
                    poly.draw('done');
                    poly.draw('stop');
                    (poly.node as unknown as Element).remove();
                } else {
                    const [current_x, current_y] = getCoords(e);
                    if (isDumb) {
                        poly.plot(dumbShapePoints(shapeType as any, anchor_x!, anchor_y!, current_x, current_y));
                    } else {
                        poly.plot([
                            [anchor_x!, anchor_y!],
                            [current_x, anchor_y!],
                            [current_x, current_y],
                            [anchor_x!, current_y],
                            [anchor_x!, anchor_y!],
                        ]);
                    }
                    createShapes(e, [{ shapeInstance: poly, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }]);
                }
                poly = null;
                points = [];
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            drawingArea.addEventListener('mousemove', handleMouseMove);
            drawingArea.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
                drawingArea.removeEventListener('mouseup', handleMouseUp);
            };
        } else {
            // Freehand/Substract mode
            const timestamp = { t0: 0 };
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
                if (e.target instanceof Element && e.target.classList.contains('bbox-handle')) return;
                if (e.target instanceof SVGPathElement && selectedShapeIdsRef.current.some(([id]) => (shapesRef.current[id]?.shapeInstance?.node as unknown as Element) === e.target)) return;
                e.preventDefault();
                e.stopPropagation();
                points = [getCoords(e)];
                poly = drawInstance.current!.polygon(points) as unknown as SvgPolygon;
                const className = substractMode ? 'substract-shape' : toShapeClass(shapeType);
                poly.node.classList.add(className);
                timestamp.t0 = Date.now();
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                points.push(getCoords(e));
                poly.plot(points);
            };

            const handleMouseUp = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                console.log("Time elapsed:", Date.now() - timestamp.t0, "Points drawn:", points.length);
                poly.draw('done');
                poly.draw('stop');
                if (Date.now() - timestamp.t0 < 300 && points.length < 10) {
                    (poly.node as unknown as Element).remove();
                } else {
                    if (substractMode) {
                        poly.node.classList.add('fade-out');

                        const affectedShapeIds: ShapeId[] = [];
                        const pathBounds = getPathBoundingBox(points);

                        for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                            if (shapeRecord.shapeClass !== 'dumb-shape') continue;
                            const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                            if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                affectedShapeIds.push(shapeId as ShapeId);
                            }
                        }

                        if (affectedShapeIds.length > 0) {
                            performHoleSubtraction(affectedShapeIds, points);
                        }

                        const polyElement = poly.node as unknown as Element;
                        setTimeout(() => {
                            polyElement.remove();
                        }, 1000);
                    } else {
                        console.log("create freehand shape");
                        createShapes(e, [{ shapeInstance: poly, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }]);
                    }
                }
                poly = null;
                points = [];
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            drawingArea.addEventListener('mousemove', handleMouseMove);
            drawingArea.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
                drawingArea.removeEventListener('mouseup', handleMouseUp);
            };
        }
    }, [shapeType, drawInstance, substractMode]);
}

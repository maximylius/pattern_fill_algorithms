import type { Point, SvgPolygon } from '../../../types';
import { toShapeClass, toDefaultLabel, dumbShapePoints } from '../utils/geometry-helpers';

/**
 * Helper to convert mouse event to SVG coordinates
 */
export function createGetCoordsFunction(drawInstance: any) {
    return (e: MouseEvent): Point => {
        const svgEl = drawInstance.node as SVGSVGElement;
        const pt = svgEl.createSVGPoint();
        pt.x = e.clientX;
        pt.y = e.clientY;
        const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
        return [svgP.x, svgP.y];
    };
}

/**
 * Setup click-poly drawing handlers
 */
export function createClickPolyHandlers(
    drawInstance: any,
    drawingArea: HTMLDivElement,
    shapeType: string,
    isPanning: boolean,
    draggingBodyRef: any,
    createShapes: (e: MouseEvent, shapes: any[]) => void,
    cleanRedoStack: () => void,
    stopDrawing: (poly: SvgPolygon | null) => void
) {
    const getCoords = createGetCoordsFunction(drawInstance);
    let poly: SvgPolygon | null = null;
    let points: Point[] = [];

    const handleClick = (e: MouseEvent) => {
        if (isPanning || draggingBodyRef.current || e.button !== 0) return;
        console.log("Click for click-poly");
        points.push(getCoords(e));
        if (!poly) {
            poly = drawInstance.polygon(points) as unknown as SvgPolygon;
            poly.node.classList.add(toShapeClass(shapeType));
            console.log("new poly:", poly);
        }
        poly.plot(points);
    };

    const handleMouseMove = (e: MouseEvent) => {
        if (!poly) return;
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

    return { handleClick, handleMouseMove, handleRightClick };
}

/**
 * Setup dumb shape (rectangle, circle, ellipse, square) handlers
 */
export function createDumbShapeHandlers(
    drawInstance: any,
    drawingArea: HTMLDivElement,
    shapeType: string,
    isPanning: boolean,
    draggingBodyRef: any,
    draggingPoints: any,
    selectedShapeIdsRef: any,
    shapesRef: any,
    createShapes: (e: MouseEvent, shapes: any[]) => void,
    createSvgShapeImport: any
) {
    const getCoords = createGetCoordsFunction(drawInstance);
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
        if (e.target instanceof SVGPathElement && selectedShapeIdsRef.current.some(([id]: any) => (shapesRef.current[id]?.shapeInstance?.node as unknown as Element) === e.target)) return;
        const current_coords = getCoords(e);
        anchor_x = current_coords[0];
        anchor_y = current_coords[1];
        poly = drawInstance.polygon(points) as unknown as SvgPolygon;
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

    return { handleMouseDown, handleMouseMove, handleMouseUp };
}

/**
 * Setup freehand/substract drawing handlers
 */
export function createFreehandHandlers(
    drawInstance: any,
    shapeType: string,
    isPanning: boolean,
    draggingBodyRef: any,
    draggingPoints: any,
    selectedShapeIdsRef: any,
    substractMode: boolean,
    createShapes: (e: MouseEvent, shapes: any[]) => void,
    performHoleSubtraction: (affectedShapeIds: any[], points: Point[]) => void,
    getPathBoundingBox: (points: Point[]) => any,
    getShapeBoundingBox: (shape: any) => any,
    boundingBoxesIntersect: (box1: any, box2: any) => boolean,
    shapesRef: any
) {
    const getCoords = createGetCoordsFunction(drawInstance);
    const timestamp = { t0: 0 };
    let poly: SvgPolygon | null = null;
    let points: Point[] = [];

    const handleMouseDown = (e: MouseEvent) => {
        if (isPanning || draggingBodyRef.current || e.button !== 0) return;
        if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
        if (e.target instanceof Element && e.target.classList.contains('bbox-handle')) return;
        if (e.target instanceof SVGPathElement && selectedShapeIdsRef.current.some(([id]: any) => (shapesRef.current[id]?.shapeInstance?.node as unknown as Element) === e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        points = [getCoords(e)];
        poly = drawInstance.polygon(points) as unknown as SvgPolygon;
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
                const affectedShapeIds: any[] = [];
                const pathBounds = getPathBoundingBox(points);

                for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                    if ((shapeRecord as any).shapeClass !== 'dumb-shape') continue;
                    const shapeBounds = getShapeBoundingBox((shapeRecord as any).shapeInstance);
                    if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                        affectedShapeIds.push(shapeId as any);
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

    return { handleMouseDown, handleMouseMove, handleMouseUp };
}

/**
 * Setup click-only selection handler
 */
export function createClickOnlySelectionHandler(
    draggingBodyRef: any,
    bboxDragRef: any,
    selectShapes: (e: MouseEvent, shapes: any[]) => void
) {
    return (e: MouseEvent) => {
        if (draggingBodyRef.current || bboxDragRef.current) return;
        const target = e.target as Element;
        if (!(target instanceof SVGPathElement)) {
            selectShapes(e, []);
        }
    };
}

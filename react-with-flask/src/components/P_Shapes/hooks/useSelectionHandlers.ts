import { useEffect } from 'react';
import type { Point, ShapeId, SelectedShapeEntry, ShapeRings } from '../../../types';
import { cloneRings } from '../../../svg_shape';

interface UseSelectionHandlersProps {
    drawingAreaRef: React.RefObject<HTMLDivElement>;
    drawInstance: React.MutableRefObject<any>;
    selectedShapeIds: SelectedShapeEntry[];
    selectedShapeIdsRef: React.MutableRefObject<SelectedShapeEntry[]>;
    shapesRef: React.MutableRefObject<any>;
    elementToShapeIdRef: React.MutableRefObject<WeakMap<object, ShapeId>>;
    draggingPoints: { current: boolean };
    draggingBodyRef: React.MutableRefObject<boolean>;
    lastBodyCoordsRef: React.MutableRefObject<Point | null>;
    bboxDragRef: React.MutableRefObject<any>;
    preVertexDragSnapshotRef: React.MutableRefObject<Record<ShapeId, ShapeRings>>;
    onVertexDragEnd: (snapshot: Record<ShapeId, ShapeRings>) => void;
    onBodyDragEnd: () => void;
    onBboxDragEnd: () => void;
    updateVertexPosition: (shapeId: ShapeId, ptids: number[], dx: number, dy: number) => void;
    updateShapePosition: (shapeIds: ShapeId[], dx: number, dy: number) => void;
    updateBboxDragPreview: (preview: any | null) => void;
}

export function useSelectionHandlers({
    drawingAreaRef,
    drawInstance,
    selectedShapeIds,
    selectedShapeIdsRef,
    shapesRef,
    elementToShapeIdRef,
    draggingPoints,
    draggingBodyRef,
    lastBodyCoordsRef,
    bboxDragRef,
    preVertexDragSnapshotRef,
    onVertexDragEnd,
    onBodyDragEnd,
    onBboxDragEnd,
    updateVertexPosition,
    updateShapePosition,
    updateBboxDragPreview,
}: UseSelectionHandlersProps) {
    useEffect(() => {
        if (selectedShapeIds.length === 0) return;
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
        };

        const lastCoords: [number | null, number | null] = [null, null];

        const handleMouseDown = (e: MouseEvent) => {
            const target = e.target as Element;
            if (target instanceof SVGCircleElement && target.classList.contains('selected-vertex')) {
                e.preventDefault();
                preVertexDragSnapshotRef.current = {};
                for (const [shapeId, , ptids] of selectedShapeIdsRef.current) {
                    if (ptids.length === 0) continue;
                    const shape = shapesRef.current[shapeId];
                    if (shape) {
                        preVertexDragSnapshotRef.current[shapeId] = cloneRings(shape.shapeInstance.rings);
                    }
                }
                const [startX, startY] = getCoords(e);
                lastCoords[0] = startX;
                lastCoords[1] = startY;
                draggingPoints.current = true;
            } else if (e.target instanceof SVGPathElement) {
                const targetId = elementToShapeIdRef.current.get(e.target as object);
                const isSelected = targetId !== undefined && selectedShapeIds.some(([id]) => id === targetId);
                if (isSelected) {
                    e.preventDefault();
                    draggingBodyRef.current = true;
                    lastBodyCoordsRef.current = getCoords(e);
                }
            }
        };

        const handleMouseMove = (e: MouseEvent) => {
            // Vertex dragging
            if (draggingPoints.current && lastCoords[0] !== null && lastCoords[1] !== null) {
                const [currentX, currentY] = getCoords(e);
                const dx = currentX - lastCoords[0];
                const dy = currentY - lastCoords[1];
                lastCoords[0] = currentX;
                lastCoords[1] = currentY;

                for (const [shapeId, , ptids] of selectedShapeIdsRef.current) {
                    if (ptids.length > 0) {
                        updateVertexPosition(shapeId, ptids, dx, dy);
                    }
                }
                return;
            }

            // Body dragging
            if (draggingBodyRef.current && lastBodyCoordsRef.current) {
                const [currentX, currentY] = getCoords(e);
                const dx = currentX - lastBodyCoordsRef.current[0];
                const dy = currentY - lastBodyCoordsRef.current[1];
                lastBodyCoordsRef.current = [currentX, currentY];

                const selectedIds = selectedShapeIdsRef.current.map(([id]) => id);
                updateShapePosition(selectedIds, dx, dy);
                return;
            }

            // Bbox dragging
            if (bboxDragRef.current) {
                const { startBbox, corner } = bboxDragRef.current;
                const svgEl = drawInstance.current?.node as SVGSVGElement;
                if (!svgEl) return;
                const pt = svgEl.createSVGPoint();
                pt.x = e.clientX;
                pt.y = e.clientY;
                const screenCoords = pt.matrixTransform(svgEl.getScreenCTM()?.inverse());
                const newX = screenCoords.x;
                const newY = screenCoords.y;

                let newMinX = startBbox.minX;
                let newMaxX = startBbox.maxX;
                let newMinY = startBbox.minY;
                let newMaxY = startBbox.maxY;
                let flipX = false;
                let flipY = false;

                if (corner === 'nw' || corner === 'sw') {
                    if (newX < startBbox.maxX) newMinX = newX;
                    else { newMinX = startBbox.maxX; newMaxX = newX; flipX = true; }
                }
                if (corner === 'ne' || corner === 'se') {
                    if (newX > startBbox.minX) newMaxX = newX;
                    else { newMaxX = startBbox.minX; newMinX = newX; flipX = true; }
                }
                if (corner === 'nw' || corner === 'ne') {
                    if (newY < startBbox.maxY) newMinY = newY;
                    else { newMinY = startBbox.maxY; newMaxY = newY; flipY = true; }
                }
                if (corner === 'sw' || corner === 'se') {
                    if (newY > startBbox.minY) newMaxY = newY;
                    else { newMaxY = startBbox.minY; newMinY = newY; flipY = true; }
                }

                if (corner === 'n') {
                    if (newY < startBbox.maxY) newMinY = newY;
                    else { newMinY = startBbox.maxY; newMaxY = newY; flipY = true; }
                }
                if (corner === 's') {
                    if (newY > startBbox.minY) newMaxY = newY;
                    else { newMaxY = startBbox.minY; newMinY = newY; flipY = true; }
                }
                if (corner === 'w') {
                    if (newX < startBbox.maxX) newMinX = newX;
                    else { newMinX = startBbox.maxX; newMaxX = newX; flipX = true; }
                }
                if (corner === 'e') {
                    if (newX > startBbox.minX) newMaxX = newX;
                    else { newMaxX = startBbox.minX; newMinX = newX; flipX = true; }
                }

                updateBboxDragPreview({
                    minX: newMinX,
                    maxX: newMaxX,
                    minY: newMinY,
                    maxY: newMaxY,
                    flipX,
                    flipY,
                });
            }
        };

        const handleMouseUp = (e: MouseEvent) => {
            if (draggingPoints.current) {
                draggingPoints.current = false;
                onVertexDragEnd(preVertexDragSnapshotRef.current);
            } else if (draggingBodyRef.current) {
                draggingBodyRef.current = false;
                onBodyDragEnd();
            } else if (bboxDragRef.current) {
                bboxDragRef.current = null;
                onBboxDragEnd();
            }
        };

        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('mousemove', handleMouseMove);
        drawingArea.addEventListener('mouseup', handleMouseUp);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            drawingArea.removeEventListener('mousemove', handleMouseMove);
            drawingArea.removeEventListener('mouseup', handleMouseUp);
        };
    }, [selectedShapeIds]);
}

import { useEffect } from 'react';
import type { Point, ShapeId } from '../../../types';

interface UseEraserHandlersProps {
    shapeType: string;
    drawingAreaRef: React.RefObject<HTMLDivElement>;
    drawInstance: React.MutableRefObject<any>;
    eraserMode: 'shapes' | 'vertices';
    vertexRemovalRadius: number;
    draggingBodyRef: React.MutableRefObject<boolean>;
    shapesRef: React.MutableRefObject<any>;
    onRemoveShapes: (shapeIds: ShapeId[]) => void;
    onRemoveVertices: (shapeId: ShapeId, ptindices: number[]) => void;
    setVertexCursorRadius: (radius: number) => void;
    setVertexCursorPos: (pos: Point | null) => void;
}

export function useEraserHandlers({
    shapeType,
    drawingAreaRef,
    drawInstance,
    eraserMode,
    vertexRemovalRadius,
    draggingBodyRef,
    shapesRef,
    onRemoveShapes,
    onRemoveVertices,
    setVertexCursorRadius,
    setVertexCursorPos,
}: UseEraserHandlersProps) {
    useEffect(() => {
        // Only add eraser listeners if eraser tool is active
        if (shapeType !== 'eraser') return;

        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
        };

        if (eraserMode === 'shapes') {
            const handleMouseDown = (e: MouseEvent) => {
                if (draggingBodyRef.current) return;
                const coords = getCoords(e);
                const toDelete: ShapeId[] = [];

                for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                    if (shapeRecord.shapeClass !== 'dumb-shape') continue;
                    let found = false;
                    for (const ring of shapeRecord.shapeInstance.rings) {
                        for (const [x, y] of ring.exterior) {
                            const dist = Math.hypot(x - coords[0], y - coords[1]);
                            if (dist < 30) {
                                toDelete.push(shapeId as ShapeId);
                                found = true;
                                break;
                            }
                        }
                        if (found) break;
                    }
                }

                if (toDelete.length > 0) {
                    onRemoveShapes(toDelete);
                }
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (draggingBodyRef.current) return;
                const coords = getCoords(e);
                const toDelete: ShapeId[] = [];

                for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                    if (shapeRecord.shapeClass !== 'dumb-shape') continue;
                    let found = false;
                    for (const ring of shapeRecord.shapeInstance.rings) {
                        for (const [x, y] of ring.exterior) {
                            const dist = Math.hypot(x - coords[0], y - coords[1]);
                            if (dist < 30) {
                                toDelete.push(shapeId as ShapeId);
                                found = true;
                                break;
                            }
                        }
                        if (found) break;
                    }
                }

                if (toDelete.length > 0) {
                    onRemoveShapes(toDelete);
                }
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            drawingArea.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
            };
        } else if (eraserMode === 'vertices') {
            const handleMouseDown = (e: MouseEvent) => {
                if (draggingBodyRef.current) return;
                const coords = getCoords(e);
                const affectedShapes = new Map<ShapeId, Set<number>>();

                for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                    if (shapeRecord.shapeClass !== 'dumb-shape') continue;
                    const ptindices: number[] = [];

                    for (let ringIdx = 0; ringIdx < shapeRecord.shapeInstance.rings.length; ringIdx++) {
                        const ring = shapeRecord.shapeInstance.rings[ringIdx];
                        for (let ptIdx = 0; ptIdx < ring.exterior.length; ptIdx++) {
                            const [x, y] = ring.exterior[ptIdx];
                            const dist = Math.hypot(x - coords[0], y - coords[1]);
                            if (dist < vertexRemovalRadius) {
                                ptindices.push(ptIdx);
                            }
                        }
                    }

                    if (ptindices.length > 0) {
                        affectedShapes.set(shapeId as ShapeId, new Set(ptindices));
                    }
                }

                for (const [shapeId, ptindices] of affectedShapes) {
                    onRemoveVertices(shapeId, Array.from(ptindices));
                }
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (draggingBodyRef.current) return;
                const coords = getCoords(e);
                setVertexCursorPos(coords);
                setVertexCursorRadius(vertexRemovalRadius);

                const affectedShapes = new Map<ShapeId, Set<number>>();

                for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                    if (shapeRecord.shapeClass !== 'dumb-shape') continue;
                    const ptindices: number[] = [];

                    for (let ringIdx = 0; ringIdx < shapeRecord.shapeInstance.rings.length; ringIdx++) {
                        const ring = shapeRecord.shapeInstance.rings[ringIdx];
                        for (let ptIdx = 0; ptIdx < ring.exterior.length; ptIdx++) {
                            const [x, y] = ring.exterior[ptIdx];
                            const dist = Math.hypot(x - coords[0], y - coords[1]);
                            if (dist < vertexRemovalRadius) {
                                ptindices.push(ptIdx);
                            }
                        }
                    }

                    if (ptindices.length > 0) {
                        affectedShapes.set(shapeId as ShapeId, new Set(ptindices));
                    }
                }

                for (const [shapeId, ptindices] of affectedShapes) {
                    onRemoveVertices(shapeId, Array.from(ptindices));
                }
            };

            const handleMouseLeave = () => {
                setVertexCursorPos(null);
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            drawingArea.addEventListener('mousemove', handleMouseMove);
            drawingArea.addEventListener('mouseleave', handleMouseLeave);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
                drawingArea.removeEventListener('mouseleave', handleMouseLeave);
            };
        }
    }, [shapeType, eraserMode, vertexRemovalRadius]);
}

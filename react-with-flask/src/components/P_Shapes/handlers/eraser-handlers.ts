import type { Point, ShapeId } from '../../../types';

/**
 * Helper to convert mouse event to SVG coordinates for eraser
 */
export function createGetCoordsForEraser(drawInstance: any) {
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
 * Setup eraser tool handlers for shape and vertex removal
 */
export function createEraserHandlers(
    drawInstance: any,
    eraserMode: 'shapes' | 'vertices',
    vertexRemovalRadius: number,
    draggingBodyRef: any,
    selectedShapeIdsRef: any,
    shapesRef: any,
    onRemoveShapes: (shapeIds: ShapeId[]) => void,
    onRemoveVertices: (shapeId: ShapeId, ptindices: number[]) => void
) {
    const getCoords = createGetCoordsForEraser(drawInstance);
    const affectedShapes = new Map<ShapeId, Set<number>>();

    if (eraserMode === 'shapes') {
        const handleMouseDown = (e: MouseEvent) => {
            if (draggingBodyRef.current) return;
            const coords = getCoords(e);
            const toDelete: ShapeId[] = [];

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if ((shapeRecord as any).shapeClass !== 'dumb-shape') continue;
                for (const ring of (shapeRecord as any).shapeInstance.rings) {
                    for (const [x, y] of ring.exterior) {
                        const dist = Math.hypot(x - coords[0], y - coords[1]);
                        if (dist < 30) {
                            toDelete.push(shapeId as ShapeId);
                            break;
                        }
                    }
                    if (toDelete.includes(shapeId as ShapeId)) break;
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
                if ((shapeRecord as any).shapeClass !== 'dumb-shape') continue;
                for (const ring of (shapeRecord as any).shapeInstance.rings) {
                    for (const [x, y] of ring.exterior) {
                        const dist = Math.hypot(x - coords[0], y - coords[1]);
                        if (dist < 30) {
                            toDelete.push(shapeId as ShapeId);
                            break;
                        }
                    }
                    if (toDelete.includes(shapeId as ShapeId)) break;
                }
            }

            if (toDelete.length > 0) {
                onRemoveShapes(toDelete);
            }
        };

        return { handleMouseDown, handleMouseMove };
    } else if (eraserMode === 'vertices') {
        const handleMouseDown = (e: MouseEvent) => {
            if (draggingBodyRef.current) return;
            const coords = getCoords(e);
            affectedShapes.clear();

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if ((shapeRecord as any).shapeClass !== 'dumb-shape') continue;
                const ptindices: number[] = [];

                for (let ringIdx = 0; ringIdx < (shapeRecord as any).shapeInstance.rings.length; ringIdx++) {
                    const ring = (shapeRecord as any).shapeInstance.rings[ringIdx];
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
            affectedShapes.clear();

            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                if ((shapeRecord as any).shapeClass !== 'dumb-shape') continue;
                const ptindices: number[] = [];

                for (let ringIdx = 0; ringIdx < (shapeRecord as any).shapeInstance.rings.length; ringIdx++) {
                    const ring = (shapeRecord as any).shapeInstance.rings[ringIdx];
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

        return { handleMouseDown, handleMouseMove };
    }

    return { handleMouseDown: () => {}, handleMouseMove: () => {} };
}

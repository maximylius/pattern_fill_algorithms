import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { dumbShapePoints, getPathBoundingBox, getShapeBoundingBox, boundingBoxesIntersect } from './shapeGeometry';
import type { DumbShapeKind, Point, ShapeId, ShapeObjItem, ShapeRecord, ShapesDict } from '../../../types';

export interface UseSimpleShapeDrawingArgs {
    shapeType: string;
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    drawInstance: RefObject<Svg | null>;
    substractMode: boolean;
    nSegmentsDump: number;
    rotationDumb: number;
    isPanning: boolean;
    draggingBodyRef: RefObject<boolean>;
    draggingPoints: { current: boolean };
    shapesInteractable: boolean;
    shapesRef: RefObject<ShapesDict>;
    isShapeExemptFromSubtractErase: (shapeId: ShapeId, shapeRecord: ShapeRecord) => boolean;
    performHoleSubtraction: (shapeIds: ShapeId[], holePath: Point[]) => Promise<void> | void;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: 'action' | 'undo' | 'redo', layerId?: string, allowAutoMerge?: boolean) => void;
    fadeOutAndRemove: (node: Element) => void;
    toShapeClass: (toolType: string) => string;
    toDefaultLabel: (toolType: string) => string;
}

/** Owns rectangle/circle/ellipse/square/triangle "dumb shape" drag-to-draw interaction (anchor
 *  drag + live preview + finalize, including substract-mode hole cutting). Extracted verbatim
 *  from P_Shapes.tsx. */
export function useSimpleShapeDrawing(args: UseSimpleShapeDrawingArgs) {
    const {
        shapeType, drawingAreaRef, drawInstance, substractMode, nSegmentsDump, rotationDumb,
        isPanning, draggingBodyRef, draggingPoints, shapesInteractable, shapesRef,
        isShapeExemptFromSubtractErase, performHoleSubtraction, createShapes, fadeOutAndRemove,
        toShapeClass, toDefaultLabel,
    } = args;

    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;
        if (shapeType !== 'rectangle' && shapeType !== 'circle' && shapeType !== 'ellipse' && shapeType !== 'square' && shapeType !== 'triangle-eq' && shapeType !== 'triangle-right') return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
        };
        const isDumb = (shapeType === 'circle' || shapeType === 'ellipse' || shapeType === 'square' || shapeType === 'triangle-eq' || shapeType === 'triangle-right');
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let poly: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let anchorVisual: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let anchorLine: any = null; // Hilfslinie
        let anchor_x: number | null = null;
        let anchor_y: number | null = null;
        const timestamp = { t0: 0 };

        const getBoundaryShapePoints = (kind: DumbShapeKind, x1: number, y1: number, x2: number, y2: number): Point[] => {
            if (kind === 'circle' || kind === 'ellipse') {
                const centerX = (x1 + x2) / 2;
                const centerY = (y1 + y2) / 2;
                let rx = Math.abs(x2 - x1) / 2;
                let ry = Math.abs(y2 - y1) / 2;
                if (kind === 'circle') {
                    const radius = Math.sqrt(Math.pow(x2 - x1, 2) + Math.pow(y2 - y1, 2)) / 2;
                    rx = radius; ry = radius;
                }
                return dumbShapePoints(kind, centerX - rx, centerY - ry, centerX + rx, centerY + ry, nSegmentsDump, rotationDumb);
            }
            return dumbShapePoints(kind, x1, y1, x2, y2, nSegmentsDump, rotationDumb);
        };

        const handleMouseDown = (e: MouseEvent) => {
            if (isPanning || draggingBodyRef.current || e.button !== 0) return;
            // Never had a target-based guard here (unlike the freehand/selection tool's own
            // handleMouseDown) — clicking anywhere on the bbox/transform-handle overlay (corner
            // handles, rotate/skew/buffer handles, pivot markers) while a dumb-shape tool is
            // active fell through to here and started a phantom shape draw at that point,
            // discovered while debugging the rotate/skew pivot-marker drag misbehaving.
            if (e.target instanceof Element && e.target.closest('.selected-shapes-bbox')) return;
            drawingArea.style.setProperty('pointer-events', 'none');

            const [x, y] = getCoords(e);
            anchor_x = x;
            anchor_y = y;
            timestamp.t0 = Date.now();

            if (shapeType === 'circle' || shapeType === 'ellipse') {
                // Hilfslinie erstellen
                anchorLine = drawInstance.current!.line(x, y, x, y)
                    .addClass('circle-anchor');

                // Ankerpunkt erstellen
                anchorVisual = drawInstance.current!.circle(64)
                    .center(x, y)
                    .addClass('circle-anchor');

                // Sicherstellen, dass sie ganz oben liegen
                anchorLine.front();
                anchorVisual.front();
            }

            poly = drawInstance.current!.polygon([]);
            poly.node.classList.add(substractMode ? 'substract-shape' : toShapeClass(shapeType));
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (!poly || anchor_x === null || anchor_y === null || draggingPoints.current) return;
            const [cx, cy] = getCoords(e);

            if (shapeType === 'circle' || shapeType === 'ellipse') {
                poly.plot(getBoundaryShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy));

                // Linie und Punkt aktualisieren
                if (anchorLine) anchorLine.plot(anchor_x, anchor_y, cx, cy);
                if (anchorVisual) anchorVisual.front(); // Immer im Vordergrund halten
            } else if (isDumb) {
                poly.plot(dumbShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy, nSegmentsDump, rotationDumb));
            } else {
                poly.plot([[anchor_x, anchor_y], [cx, anchor_y], [cx, cy], [anchor_x, cy]]);
            }
        };

        const handleMouseUp = (e: MouseEvent) => {
            drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            if (!poly || anchor_x === null || anchor_y === null) return;

            if (anchorVisual) { anchorVisual.remove(); anchorVisual = null; }
            if (anchorLine) { anchorLine.remove(); anchorLine = null; }

            const [cx, cy] = getCoords(e);
            if (Date.now() - timestamp.t0 < 250) {
                poly.remove();
            } else {
                // 1. Punkte wie gewohnt generieren
                let finalPoints = (shapeType === 'circle' || shapeType === 'ellipse' || shapeType == 'rectangle')
                    ? getBoundaryShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy)
                    : (isDumb ? dumbShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy, nSegmentsDump, rotationDumb)
                            : [[anchor_x, anchor_y], [cx, anchor_y], [cx, cy], [anchor_x, cy]]);

                // 2. WORKAROUND: Den letzten Punkt kopieren und ganz vorne einfügen
                // Dadurch hat ein Dreieck nun 4 Punkte [P3, P1, P2, P3]
                if (finalPoints.length > 2 && (shapeType === 'circle' || shapeType === 'ellipse')) {
                    const lastPoint = finalPoints[finalPoints.length - 1];
                    finalPoints = [[lastPoint[0], lastPoint[1]], ...finalPoints];
                }

                // 3. Das Polygon mit der neuen Punktliste aktualisieren
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                poly.plot(finalPoints as any);

                if (substractMode) {
                    // Perform subtraction (mirrors freehand/line-tool subtract-mode logic)
                    const pathBounds = getPathBoundingBox(finalPoints as Point[]);
                    const affectedShapeIds: ShapeId[] = [];
                    for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                        if (isShapeExemptFromSubtractErase(shapeId as ShapeId, shapeRecord)) continue;
                        const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                        if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                            affectedShapeIds.push(shapeId as ShapeId);
                        }
                    }
                    if (affectedShapeIds.length > 0) {
                        performHoleSubtraction(affectedShapeIds, finalPoints as Point[]);
                    }

                    fadeOutAndRemove(poly.node as unknown as Element);
                } else {
                    console.log("Punkte nach Workaround (Anzahl):", finalPoints.length);

                    // 4. Übergabe an createShapes
                    createShapes(e, [{
                        shapeInstance: poly,
                        shapeClass: toShapeClass(shapeType),
                        id: '',
                        labelBase: toDefaultLabel(shapeType)
                    }], 'action', undefined, true);
                }
            }
            poly = null; anchor_x = null; anchor_y = null;
        };



        drawingArea.addEventListener('mousedown', handleMouseDown);
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            if (anchorVisual) anchorVisual.remove();
            if (anchorLine) anchorLine.remove();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- verbatim extraction, matches P_Shapes.tsx's original deps
    }, [shapeType, drawInstance, substractMode, nSegmentsDump, rotationDumb]);
}

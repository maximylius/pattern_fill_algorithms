import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { dumbShapePoints, getPathBoundingBox, getShapeBoundingBox, boundingBoxesIntersect } from './shapeGeometry';
import { snapPointToGrid } from '../utils/snapToGrid';
import type { DumbShapeKind, Point, ShapeId, ShapeObjItem, ShapeRecord, ShapesDict } from '../../../types';

export interface UseSimpleShapeDrawingArgs {
    shapeType: string;
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    drawInstance: RefObject<Svg | null>;
    substractMode: boolean;
    nSegmentsDump: number;
    rotationDumb: number;
    /** 'drag-dumb-shape' (default): mousedown sets the anchor, mouseup finalizes -- unchanged
     *  original behavior. 'click-dumb-shape': first click sets the anchor and starts the live
     *  preview (same as mousedown would), mousemove previews same as always, a SECOND click (or
     *  right-click, to cancel) finalizes -- mirrors Outline/Brush's click-mode gesture, adapted
     *  for a shape needing exactly two anchor points rather than an accumulated point path. */
    dumbShapeTool: 'drag-dumb-shape' | 'click-dumb-shape';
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
        dumbShapeTool, isPanning, draggingBodyRef, draggingPoints, shapesInteractable, shapesRef,
        isShapeExemptFromSubtractErase, performHoleSubtraction, createShapes, fadeOutAndRemove,
        toShapeClass, toDefaultLabel,
    } = args;
    const isClickMode = dumbShapeTool === 'click-dumb-shape';

    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;
        if (shapeType !== 'rectangle' && shapeType !== 'circle' && shapeType !== 'ellipse' && shapeType !== 'square' && shapeType !== 'triangle-eq' && shapeType !== 'triangle-right' && shapeType !== 'lozenge') return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return snapPointToGrid([svgP.x, svgP.y]);
        };
        const isDumb = (shapeType === 'circle' || shapeType === 'ellipse' || shapeType === 'square' || shapeType === 'triangle-eq' || shapeType === 'triangle-right' || shapeType === 'lozenge');
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let poly: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let anchorVisual: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let anchorLine: any = null; // Hilfslinie
        let anchor_x: number | null = null;
        let anchor_y: number | null = null;
        const timestamp = { t0: 0 };
        // ROADMAP: live bbox (no handles) + marked center point while drawing circle/ellipse/
        // triangles; rectangle/square only get one when `rotationDumb` isn't a multiple of 90°
        // (an axis-aligned rect's own outline already IS its bbox, so drawing a second identical
        // rect on top would be pure visual noise).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let bboxPreview: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let centerPreview: any = null;
        const wantsBboxPreview =
            shapeType === 'circle' || shapeType === 'ellipse' ||
            shapeType === 'triangle-eq' || shapeType === 'triangle-right' || shapeType === 'lozenge' ||
            ((shapeType === 'rectangle' || shapeType === 'square') && Math.abs(rotationDumb % 90) > 1e-6);
        const updateBboxPreview = (points: Point[]) => {
            if (points.length === 0) return;
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (const [x, y] of points) {
                minX = Math.min(minX, x); maxX = Math.max(maxX, x);
                minY = Math.min(minY, y); maxY = Math.max(maxY, y);
            }
            if (wantsBboxPreview) {
                if (!bboxPreview) {
                    bboxPreview = drawInstance.current!.rect(0, 0).addClass('draw-preview-bbox');
                    bboxPreview.front();
                }
                bboxPreview.move(minX, minY).size(maxX - minX, maxY - minY);
            }
            // ROADMAP ("simple shapes shall show their centroid when drawing them"): the center
            // marker itself used to be gated behind `wantsBboxPreview` too (only shown alongside
            // the bbox rect), so an axis-aligned rectangle/square -- excluded from `wantsBboxPreview`
            // since its own outline already IS its bbox -- got no centroid marker at all. Now shown
            // unconditionally for every simple shape; only the bbox RECTANGLE stays gated (that
            // reasoning is unchanged: drawing a second identical rect on top of an axis-aligned
            // rectangle would be pure visual noise, but a small centroid dot is not).
            const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
            if (!centerPreview) {
                centerPreview = drawInstance.current!.circle(16).addClass('draw-preview-center');
                centerPreview.front();
            }
            centerPreview.center(cx, cy);
            centerPreview.front();
        };
        const removeBboxPreview = () => {
            if (bboxPreview) { bboxPreview.remove(); bboxPreview = null; }
            if (centerPreview) { centerPreview.remove(); centerPreview = null; }
        };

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

        const isOnBboxOverlay = (e: MouseEvent) =>
            e.target instanceof Element && e.target.closest('.selected-shapes-bbox');

        const startAnchor = (x: number, y: number) => {
            drawingArea.style.setProperty('pointer-events', 'none');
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

        // Cancels an in-progress click-mode draw (right-click, or Escape elsewhere) without
        // finalizing anything -- the drag-mode equivalent is just releasing the mouse button
        // early, which handleMouseUp's own short-click guard already treats as a no-op.
        const cancelDraw = () => {
            if (poly) poly.remove();
            if (anchorVisual) { anchorVisual.remove(); anchorVisual = null; }
            if (anchorLine) { anchorLine.remove(); anchorLine = null; }
            removeBboxPreview();
            poly = null; anchor_x = null; anchor_y = null;
            drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
        };

        const finalizeShape = (cx: number, cy: number, e: MouseEvent) => {
            if (anchor_x === null || anchor_y === null) return;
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
                createShapes(e, [{
                    shapeInstance: poly,
                    shapeClass: toShapeClass(shapeType),
                    id: '',
                    labelBase: toDefaultLabel(shapeType)
                }], 'action', undefined, true);
            }
            removeBboxPreview();
            poly = null; anchor_x = null; anchor_y = null;
        };

        const handleMouseDown = (e: MouseEvent) => {
            if (isClickMode) return; // click mode uses handleClick instead
            if (isPanning || draggingBodyRef.current || e.button !== 0) return;
            // Never had a target-based guard here (unlike the freehand/selection tool's own
            // handleMouseDown) — clicking anywhere on the bbox/transform-handle overlay (corner
            // handles, rotate/skew/buffer handles, pivot markers) while a dumb-shape tool is
            // active fell through to here and started a phantom shape draw at that point,
            // discovered while debugging the rotate/skew pivot-marker drag misbehaving.
            if (isOnBboxOverlay(e)) return;
            const [x, y] = getCoords(e);
            startAnchor(x, y);
        };

        const handleClick = (e: MouseEvent) => {
            if (!isClickMode || isPanning || draggingBodyRef.current || e.button !== 0) return;
            if (isOnBboxOverlay(e)) return;
            const [x, y] = getCoords(e);
            if (!poly) {
                startAnchor(x, y);
            } else {
                drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
                if (anchorVisual) { anchorVisual.remove(); anchorVisual = null; }
                if (anchorLine) { anchorLine.remove(); anchorLine = null; }
                finalizeShape(x, y, e);
            }
        };

        // Right-click cancels an in-progress click-mode shape instead of finalizing it, matching
        // the requested "right click ending the shape" convention (here: ending the DRAW session,
        // since a 2-anchor-point dumb shape has nothing left to "end" other than cancel/discard --
        // unlike a multi-point line/brush path, a second left-click already finalizes it).
        const handleContextMenu = (e: MouseEvent) => {
            if (!isClickMode || !poly) return;
            e.preventDefault();
            cancelDraw();
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (!poly || anchor_x === null || anchor_y === null || draggingPoints.current) return;
            const [cx, cy] = getCoords(e);

            if (shapeType === 'circle' || shapeType === 'ellipse') {
                const pts = getBoundaryShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy);
                poly.plot(pts);
                updateBboxPreview(pts);

                // Linie und Punkt aktualisieren
                if (anchorLine) anchorLine.plot(anchor_x, anchor_y, cx, cy);
                if (anchorVisual) anchorVisual.front(); // Immer im Vordergrund halten
            } else if (isDumb) {
                const pts = dumbShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy, nSegmentsDump, rotationDumb);
                poly.plot(pts);
                updateBboxPreview(pts);
            } else {
                // 'rectangle' is the only shape reaching this branch (circle/ellipse handled
                // above, everything else is `isDumb`) — it needs the same rotation `finalizeShape`
                // already applies via `getBoundaryShapePoints` -> `dumbShapePoints`, or the live
                // preview stays axis-aligned while the committed shape on mouseup snaps rotated.
                const pts = getBoundaryShapePoints(shapeType as DumbShapeKind, anchor_x, anchor_y, cx, cy);
                poly.plot(pts);
                updateBboxPreview(pts);
            }
        };

        const handleMouseUp = (e: MouseEvent) => {
            if (isClickMode) return; // click mode finalizes on the second click instead
            drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            if (!poly || anchor_x === null || anchor_y === null) return;

            if (anchorVisual) { anchorVisual.remove(); anchorVisual = null; }
            if (anchorLine) { anchorLine.remove(); anchorLine = null; }

            const [cx, cy] = getCoords(e);
            if (Date.now() - timestamp.t0 < 250) {
                poly.remove();
                poly = null; anchor_x = null; anchor_y = null;
            } else {
                finalizeShape(cx, cy, e);
            }
        };

        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('click', handleClick);
        drawingArea.addEventListener('contextmenu', handleContextMenu);
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            drawingArea.removeEventListener('click', handleClick);
            drawingArea.removeEventListener('contextmenu', handleContextMenu);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            if (anchorVisual) anchorVisual.remove();
            if (anchorLine) anchorLine.remove();
            removeBboxPreview();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- verbatim extraction, matches P_Shapes.tsx's original deps
    }, [shapeType, drawInstance, substractMode, nSegmentsDump, rotationDumb, dumbShapeTool]);
}

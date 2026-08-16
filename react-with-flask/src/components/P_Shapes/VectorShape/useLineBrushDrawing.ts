import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { getPreparedTip, drawStyledLine } from '../utils/line-polygon';
import type { LinePenOptions } from '../utils/line-polygon';
import { createSvgShape, backendPolygonsToRings } from './svg_shape';
import { getPathBoundingBox, getShapeBoundingBox, boundingBoxesIntersect } from './shapeGeometry';
import { perfFetch } from '../../../utils/perf';
import type { Point, ShapeId, ShapeRecord, ShapeRings, ShapesDict, ShapeObjItem, SvgShape } from '../../../types';

export interface UseLineBrushDrawingArgs {
    shapeType: string;
    isPanning: boolean;
    substractMode: boolean;
    linePenOptions: LinePenOptions;
    shapesInteractable: boolean;
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    drawInstance: RefObject<Svg | null>;
    linePenOptionsRef: RefObject<LinePenOptions>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tipCacheRef: RefObject<{ lastOpts: string; prepared: { tipPoints: Point[]; lut: any[] } }>;
    shapesRef: RefObject<ShapesDict>;
    isShapeExemptFromSubtractErase: (shapeId: ShapeId, shapeRecord: ShapeRecord) => boolean;
    performHoleSubtraction: (shapeIds: ShapeId[], holePath: Point[]) => Promise<void> | void;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: 'action' | 'undo' | 'redo', layerId?: string, allowAutoMerge?: boolean) => void;
}

/** Owns the draw-brush ("draw-brush", freehand drag) / click-brush ("click-brush", click to add
 *  points) line-drawing tool: live cursor tip preview, drag/click point collection, backend
 *  smoothing on finish, and substract-mode hole cutting. Extracted verbatim from P_Shapes.tsx. */
export function useLineBrushDrawing(args: UseLineBrushDrawingArgs) {
    const {
        shapeType, isPanning, substractMode, linePenOptions, shapesInteractable, drawingAreaRef,
        drawInstance, linePenOptionsRef, tipCacheRef, shapesRef, isShapeExemptFromSubtractErase,
        performHoleSubtraction, getActiveContainer, createShapes,
    } = args;

    useEffect(() => {
        if (shapeType !== 'draw-brush' && shapeType !== 'click-brush') return;
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;

        // --- States für diesen Effekt ---
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let previewPath: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let tipPreviewCursor: any = null;
        let points: Point[] = [];
        let timestamps: number[] = [];
        let t0 = 0;

        // --- Hilfsfunktionen ---
        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX; pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return [svgP.x, svgP.y];
        };

        // --- Cursor & Preview Update ---
        const handleMouseMove = (e: MouseEvent) => {
            const pt = getCoords(e);
            const opts = linePenOptionsRef.current;
            const { tipPoints } = getPreparedTip(opts, tipCacheRef);

            // Gelber Cursor
            if (!tipPreviewCursor) {
                // TODO move the styling in index.css
                tipPreviewCursor = drawInstance.current!.polygon(tipPoints).fill('rgba(255, 255, 0, 0.5)').stroke({ color: '#ffd700', width: 1 }).attr('style', 'pointer-events: none');
            }
            tipPreviewCursor.plot(tipPoints.map(([tx, ty]) => [pt[0] + tx, pt[1] + ty])).front();

            // Zeichnungs-Vorschau
            if (previewPath && points.length > 0) {
                const currentPts = (shapeType === 'click-brush') ? [...points, pt] : points;
                const poly = drawStyledLine(currentPts, timestamps, opts, tipCacheRef);
                const validPolys = poly.filter(p => p.length >= 3);
                if (validPolys.length > 0) {
                    const d = validPolys.map(p => `M ${p.map(([x, y]) => `${x},${y}`).join(' L ')} Z`).join(' ');
                    previewPath.attr('d', d);
                }
            }

            if (shapeType === 'draw-brush' && previewPath) {
                const last = points[points.length - 1];
                if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 3) {
                    points.push(pt);
                    timestamps.push(Date.now() - t0);
                }
            }
        };

        const handleMouseDown = (e: MouseEvent) => {
            if (shapeType !== 'draw-brush' || e.button !== 0 || isPanning) return;
            console.log("Start drawing line.");
            drawingArea.style.setProperty('pointer-events', 'none');

            t0 = Date.now();
            points = [getCoords(e)];
            timestamps = [0];
            previewPath = drawInstance.current!.path("").addClass(substractMode ? 'substract-shape line-preview' : 'line-preview').opacity(0.6).attr('style', 'pointer-events: none');
        };

        const handleClick = (e: MouseEvent) => {
            if (shapeType !== 'click-brush' || e.button !== 0 || isPanning) return;
            if (points.length === 0) {
                drawingArea.style.setProperty('pointer-events', 'none');
                t0 = Date.now();
                previewPath = drawInstance.current!.path("").addClass(substractMode ? 'substract-shape  line-preview' : 'line-preview').opacity(0.6).attr('style', 'pointer-events: none');
            }
            points.push(getCoords(e));
            timestamps.push(Date.now() - t0);
        };

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const finishDrawing = async (e: MouseEvent, pts: Point[], ts: number[], startT: number, preview: any) => {
            console.log("finish-drawing.")
            drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            const polyPts = drawStyledLine(pts, ts, linePenOptionsRef.current, tipCacheRef);
            console.log("polyPts",polyPts)

            // what does this next line try to prevent?
            if (!polyPts.some(p => p.length >= 3)) {
                console.log("Not enough points to create a valid line.");
                preview?.remove(); return;
            }
            const opts = linePenOptionsRef.current;
            console.log("linePenOptionsRef.current",linePenOptionsRef.current)
            let rings: ShapeRings = polyPts.map(pts => ({ exterior: pts, holes: [] as Point[][] }));
            console.log("rings", rings)
            if (opts.smoothOnCreate) {
                try {
                    const width = opts.penScaleX * 2;
                    const res = await perfFetch('draw-brush', '/api/line/post-process', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            rings: rings.map(r => [r.exterior, ...r.holes]),
                            smooth: linePenOptions.smoothOnCreate,
                            simplify_tolerance: (opts.smoothSimplifyTolerance / 100) * width,
                            buffer_distance: (opts.smoothBufferDistance / 100) * width,
                            pen_scale_y: opts.penScaleX * (opts.penScaleYPercent / 100), tip_rotation: opts.tipRotation,
                        }),
                    });
                    if (res.ok) {
                        const data = await res.json();
                        console.log("line-data",data)
                        if (data.polygons?.length > 0) {
                            rings = backendPolygonsToRings(data.polygons);
                            console.log("line-rings",rings)
                        }
                    }
                } catch {
                    // Smoothing fetch failed — fall back to the un-smoothed rings already computed above.
                }
            }

            preview?.remove();

            // SUBTRACT MODE LOGIC
            if (substractMode) {
                const pathBounds = getPathBoundingBox(polyPts.flat());
                const affectedIds = Object.entries(shapesRef.current)
                    .filter(([id, rec]) => !isShapeExemptFromSubtractErase(id as ShapeId, rec) && boundingBoxesIntersect(getShapeBoundingBox(rec.shapeInstance), pathBounds))
                    .map(([id]) => id as ShapeId);
                if (affectedIds.length > 0) performHoleSubtraction(affectedIds, polyPts.flat());
            } else {
                const svgShape = createSvgShape(getActiveContainer(), rings);
                const node = svgShape.node as SVGElement;
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                node.setAttribute('fill', (opts as any).color || '#555');
                node.setAttribute('fill-rule', 'nonzero');
                node.classList.add('dumb-shape');
                createShapes(e, [{ shapeInstance: svgShape as unknown as SvgShape, shapeClass: 'dumb-shape', id: '', labelBase: 'Line', skeleton: { path: pts, timestamps: ts }, origin: { type: 'line', lineParams: { ...opts } } }], 'action', undefined, true);
            }
        };

        const handleFinish = (e: MouseEvent) => {
            console.log('handle-finish.')
            if (!previewPath) return;
            const p = [...points], t = [...timestamps], start = t0, prev = previewPath;
            previewPath = null; points = []; timestamps = [];
            console.log("preview existed")
            finishDrawing(e, p, t, start, prev);
        };

        // --- Event Listeners ---
        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('click', handleClick);
        window.addEventListener('mousemove', handleMouseMove);
        const handleMouseUp = (e: MouseEvent) => { if (shapeType === 'draw-brush') handleFinish(e); };
        const handleContextMenu = (e: MouseEvent) => { e.preventDefault(); if (shapeType === 'click-brush') handleFinish(e); };
        window.addEventListener('mouseup', handleMouseUp);
        drawingArea.addEventListener('contextmenu', handleContextMenu);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            drawingArea.removeEventListener('click', handleClick);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            drawingArea.removeEventListener('contextmenu', handleContextMenu);
            if (tipPreviewCursor) tipPreviewCursor.remove();
            if (previewPath) previewPath.remove();
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- verbatim extraction, matches P_Shapes.tsx's original deps
    }, [shapeType, isPanning, substractMode, linePenOptions, shapesInteractable]);
}

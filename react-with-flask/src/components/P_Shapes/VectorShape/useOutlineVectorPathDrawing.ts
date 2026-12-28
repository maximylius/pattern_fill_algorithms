import { useEffect, type RefObject } from 'react';
import { getShapeBoundingBox, getPathBoundingBox, boundingBoxesIntersect } from './shapeGeometry';
import { toDefaultLabel } from '../../../utils/shapeLabels';
import { snapPointToGrid } from '../utils/snapToGrid';
import { useEditorStore } from '../../../stores/editorStore';
import { applyJitterFilter, reduceCollinearPoints, snapJitteredEndpoint, type JitterFilterState } from '../utils/line-polygon';
import { perfFetch } from '../../../utils/perf';
import { markDrawFineRefresh } from '../FloatingPanels/drawFineTrigger';
import type {
    Point, ShapeId, ShapesDict, SvgPolygon, SelectedShapeEntry, ShapeRecord, ShapeObjItem,
    OriginType,
} from '../../../types';

// Thin/no-width previews can only spill under the glass frame at the cursor pixel, so the pointer
// is an exact proxy. Fires on the outside tick AND the re-entry tick so the backdrop refreshes both ways.
function checkPointerFrameEdge(e: MouseEvent, drawingArea: HTMLDivElement, wasOutsideRef: { current: boolean }): void {
    const rect = drawingArea.getBoundingClientRect();
    const outside = e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
    if (outside || wasOutsideRef.current) markDrawFineRefresh();
    wasOutsideRef.current = outside;
}

// Duplicate of P_Shapes.tsx's private copy (avoids a circular import).
function toShapeClass(toolType: string): string {
    if (toolType === 'smart-shape') return 'smart-shape';
    if (toolType.includes('selection')) return 'selection';
    if (toolType === 'vector-path' || toolType === 'draw-vector-path') return 'line-shape';
    return 'dumb-shape';
}

export interface UseOutlineVectorPathDrawingArgs {
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drawInstance returns an
    // untyped svg.js instance, matching svg_shape.ts's own established convention for this
    // library (see its ~25 deliberate any casts).
    drawInstance: RefObject<any>;
    shapeType: string;
    substractMode: boolean;
    shapesInteractable: boolean;
    isPanning: boolean;
    draggingBodyRef: RefObject<boolean>;
    draggingPoints: { current: boolean };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- mirrors bboxDragRef's own
    // inline object-literal type in P_Shapes.tsx; not worth re-declaring the full shape here for
    // a ref this hook only ever null-checks.
    bboxDragRef: RefObject<any>;
    shapesRef: RefObject<ShapesDict>;
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    selectShapes: (e: MouseEvent, selectedShapeIdPoints: SelectedShapeEntry[]) => void;
    stopDrawing: (shapeInstance: SvgPolygon | null) => void;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
    // Ref-indirected because these are defined later in P_Shapes.tsx than this hook's call site
    // (same pattern as useCreateShapes.ts's deleteShapesRef); only invoked from user interaction.
    performPathSplitRef: RefObject<(shapeIds: ShapeId[], pathPoints: Point[]) => void | Promise<void>>;
    // Only called with 'line-shape' ids; closed polygons go through performPathSplitRef.
    performLineSplitRef: RefObject<(shapeIds: ShapeId[], cutPathPoints: Point[]) => void>;
    performHoleSubtractionRef: RefObject<(shapeIds: ShapeId[], holePath: Point[]) => void | Promise<void>>;
    fadeOutAndRemoveRef: RefObject<(node: Element) => void>;
    isShapeExemptFromSubtractEraseRef: RefObject<(shapeId: ShapeId, shapeRecord: ShapeRecord) => boolean>;
}

/** Listeners for every outline-family tool in one effect, branched on `shapeType`: click selection,
 *  click-poly/vector-path, draw-vector-path (drag), and the catch-all freehand/rect-selection drag.
 *  Re-attaches on tool or mode change. */
export function useOutlineVectorPathDrawing(args: UseOutlineVectorPathDrawingArgs) {
    const {
        drawingAreaRef, drawInstance, shapeType, substractMode, shapesInteractable,
        isPanning, draggingBodyRef, draggingPoints, bboxDragRef, shapesRef,
        elementToShapeIdRef, selectShapes, stopDrawing, createShapes,
        performPathSplitRef, performLineSplitRef, performHoleSubtractionRef, fadeOutAndRemoveRef,
        isShapeExemptFromSubtractEraseRef,
    } = args;

    // One stroke can cross both closed polygons (area split) and line-shapes (line split); each
    // is dispatched by its own shapeClass.
    const dispatchVectorPathSubstract = (affectedShapeIds: ShapeId[], points: Point[]) => {
        const polygonIds: ShapeId[] = [];
        const lineIds: ShapeId[] = [];
        for (const id of affectedShapeIds) {
            if (shapesRef.current[id]?.shapeClass === 'line-shape') lineIds.push(id);
            else polygonIds.push(id);
        }
        if (polygonIds.length > 0) performPathSplitRef.current(polygonIds, points);
        if (lineIds.length > 0) performLineSplitRef.current(lineIds, points);
    };

    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;
        // Tools owning their own canvas interaction (or none) must bail out here; otherwise they
        // fall through to the catch-all freehand branch and draw a stray outline shape.
        if (['pan',
            'eraser',
            'color-fill',
            'draw-brush', 'click-brush', 'height-brush',
            'smart', 'module', 'pattern', 'text-tool'].includes(shapeType)) return;

            // Screen-space snap radius so connected paths share an exact vertex. Linear scan is fine here.
            const VECTOR_PATH_SNAP_PX = 10;
            const isVectorPathTool = shapeType === 'vector-path' || shapeType === 'draw-vector-path';
            const snapToVectorPathEndpoint = (pt: Point, svgEl: SVGSVGElement): Point => {
                const ctm = svgEl.getScreenCTM();
                if (!ctm) return pt;
                // Pan/zoom never rotates or skews, so hypot(a,b) is the uniform scale.
                const scale = Math.hypot(ctm.a, ctm.b) || 1;
                const thresholdSvg = VECTOR_PATH_SNAP_PX / scale;
                let closest: Point | null = null;
                let closestDist = thresholdSvg;
                for (const record of Object.values(shapesRef.current)) {
                    if (record.shapeClass !== 'line-shape') continue;
                    const exterior = record.shapeInstance.rings[0]?.exterior;
                    if (!exterior || exterior.length === 0) continue;
                    const endpoints = exterior.length > 1
                        ? [exterior[0], exterior[exterior.length - 1]]
                        : [exterior[0]];
                    for (const ep of endpoints) {
                        const d = Math.hypot(ep[0] - pt[0], ep[1] - pt[1]);
                        if (d < closestDist) { closestDist = d; closest = ep; }
                    }
                }
                return closest ?? pt;
            };
            const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            const raw: Point = [svgP.x, svgP.y];
            // Endpoint snapping (vector-path only) beats grid snapping.
            const endpointSnapped = isVectorPathTool ? snapToVectorPathEndpoint(raw, svgEl) : raw;
            return endpointSnapped === raw ? snapPointToGrid(endpointSnapped) : endpointSnapped;
        };

        if (shapeType === 'click-only-selection') {
            const handleClick = (e: MouseEvent) => {
                if (draggingBodyRef.current || bboxDragRef.current) return;
                const target = e.target as Element;
                if (!(target instanceof SVGPathElement)) {
                    selectShapes(e, []);
                }
            };
            drawingArea.addEventListener('click', handleClick);
            return () => drawingArea.removeEventListener('click', handleClick);
        }

        if (shapeType === 'click-freehand-selection') {
            // Click-lasso: click adds points, right-click finalizes. createShapes routes any
            // 'selection' class to selectShapesLocally instead of inserting a shape.
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            const minPoints = 3;

            const handleClick = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                // Never set drawingArea's pointer-events to 'none' here: later clicks would miss it.
                // useSelectionRendering.ts already disables the SVG root's pointer-events for draw tools.
                points.push(getCoords(e));
                if (!poly) {
                    poly = drawInstance.current!.polygon(points) as unknown as SvgPolygon;
                    poly.node.classList.add('selection');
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
                    if (points.length >= minPoints) {
                        // svg.draw.js done/stop drops the last manually plotted point; re-plot after.
                        poly!.draw('done');
                        poly!.draw('stop');
                        poly!.plot(points);
                        createShapes(e, [{ shapeInstance: poly!, shapeClass: 'selection', id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                    } else {
                        stopDrawing(poly);
                    }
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
            // On window, not drawingArea: floating panels are siblings, so the canvas stops seeing
            // mousemove over them and the preview would freeze.
            window.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('click', handleClick);
                drawingArea.removeEventListener('contextmenu', handleRightClick);
                window.removeEventListener('mousemove', handleMouseMove);
                // Finalize an in-progress lasso on tool-switch so the preview node isn't orphaned.
                if (poly) {
                    if (points.length >= minPoints) {
                        poly.draw('done');
                        poly.draw('stop');
                        poly.plot(points);
                        createShapes(new MouseEvent('click'), [{ shapeInstance: poly, shapeClass: 'selection', id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                    } else {
                        stopDrawing(poly);
                    }
                }
            };
        }

        if (shapeType === 'click-rectangle-selection') {
            // Click one corner, click the opposite; finalizes on the second click.
            let poly: SvgPolygon | null = null;
            let anchor: Point | null = null;

            const handleClick = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                const pt = getCoords(e);
                if (!anchor) {
                    anchor = pt;
                    poly = drawInstance.current!.polygon([anchor]) as unknown as SvgPolygon;
                    poly.node.classList.add('selection');
                    return;
                }
                const [ax, ay] = anchor;
                const [cx, cy] = pt;
                const corners: Point[] = [anchor, [cx, ay], [cx, cy], [ax, cy]];
                // svg.draw.js done/stop drops the last manually plotted point; reconcile, then
                // re-plot so createShapes' own done/stop reads the right points.
                poly!.draw('done');
                poly!.draw('stop');
                poly!.plot(corners);
                if (Math.hypot(cx - ax, cy - ay) < 3) {
                    // Degenerate (second click landed on the first) -- discard, don't select.
                    stopDrawing(poly);
                } else {
                    createShapes(e, [{ shapeInstance: poly!, shapeClass: 'selection', id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                }
                poly = null;
                anchor = null;
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || !anchor) return;
                const [ax, ay] = anchor;
                const [cx, cy] = getCoords(e);
                poly.plot([anchor, [cx, ay], [cx, cy], [ax, cy]]);
            };

            drawingArea.addEventListener('click', handleClick);
            // On window so panels don't freeze the preview (see click-lasso above).
            window.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('click', handleClick);
                window.removeEventListener('mousemove', handleMouseMove);
                // Only a single corner can be pending on tool-switch; discard the preview.
                if (poly) stopDrawing(poly);
            };
        }

        if (shapeType === 'click-poly' || shapeType === 'vector-path') {
            const isVectorPath = shapeType === 'vector-path';
            const minPoints = isVectorPath ? 2 : 3;
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            const wasOutsideRef = { current: false };

            const handleClick = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                // Never set drawingArea's own pointer-events to 'none' here: clicks 2+ would hit its
                // parent wrapper and never reach this handler. useSelectionRendering.ts already
                // sets the SVG root's pointer-events to 'none' while any draw tool is active.
                points.push(getCoords(e));
                if (!poly) {
                    // A <polygon> always strokes a closing segment even with fill:none; Vector Path
                    // must stay open, so it uses <polyline>.
                    poly = (isVectorPath
                        ? drawInstance.current!.polyline(points)
                        : drawInstance.current!.polygon(points)) as unknown as SvgPolygon;
                    poly.node.classList.add(substractMode ? 'substract-shape' : toShapeClass(shapeType));
                    if (isVectorPath) {
                        poly.node.style.setProperty('fill', 'none');
                        poly.node.style.setProperty('stroke', 'red');
                        poly.node.style.setProperty('stroke-dasharray', '6 4');
                        // Without non-scaling-stroke the width scales with zoom (finalized .line-shape
                        // gets it from index.css).
                        poly.node.style.setProperty('stroke-width', '2px');
                        poly.node.style.setProperty('vector-effect', 'non-scaling-stroke');
                    }
                }
                poly.plot(points);
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || draggingPoints.current) return;
                checkPointerFrameEdge(e, drawingArea, wasOutsideRef);
                poly.plot([...points, getCoords(e)]);
            };

            const handleRightClick = (e: MouseEvent) => {
                if (points.length > 0) {
                    e.preventDefault();
                    if (points.length >= minPoints) {
                        if (substractMode && isVectorPath) {
                            // Vector Path + Subtract mode is "Split Path": area-split (/api/split-path)
                            // every shape whose bbox the path crosses.
                            const pathBounds = getPathBoundingBox(points);
                            const affectedShapeIds: ShapeId[] = [];
                            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                                if (isShapeExemptFromSubtractEraseRef.current(shapeId as ShapeId, shapeRecord)) continue;
                                const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                                if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                    affectedShapeIds.push(shapeId as ShapeId);
                                }
                            }
                            if (affectedShapeIds.length > 0) {
                                dispatchVectorPathSubstract(affectedShapeIds, points);
                            }
                            fadeOutAndRemoveRef.current(poly!.node as unknown as Element);
                        } else if (substractMode && !isVectorPath) {
                            const pathBounds = getPathBoundingBox(points);
                            const affectedShapeIds: ShapeId[] = [];
                            for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                                if (isShapeExemptFromSubtractEraseRef.current(shapeId as ShapeId, shapeRecord)) continue;
                                const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                                if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                    affectedShapeIds.push(shapeId as ShapeId);
                                }
                            }
                            if (affectedShapeIds.length > 0) {
                                performHoleSubtractionRef.current(affectedShapeIds, points);
                            }
                            fadeOutAndRemoveRef.current(poly!.node as unknown as Element);
                        } else {
                            if (!shapeType.includes('selection')) {
                                useEditorStore.getState().cleanRedoStack();
                            }
                            createShapes(e, [{ shapeInstance: poly!, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                        }
                    }
                    if (!substractMode || points.length < minPoints) stopDrawing(poly);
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
            // On window so panels don't freeze the preview (see click-lasso above).
            window.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('click', handleClick);
                drawingArea.removeEventListener('contextmenu', handleRightClick);
                window.removeEventListener('mousemove', handleMouseMove);
                // The effect re-runs on tool change (e.g. the Drag/Click toggle) mid-draw; finalize
                // or discard so the preview node isn't orphaned in the SVG.
                if (poly && !substractMode) {
                    if (points.length >= minPoints) {
                        if (!shapeType.includes('selection')) useEditorStore.getState().cleanRedoStack();
                        createShapes(new MouseEvent('click'), [{ shapeInstance: poly, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                    } else {
                        stopDrawing(poly);
                    }
                } else if (poly) {
                    // Subtract needs a completed path; discard the partial preview.
                    stopDrawing(poly);
                }
            };
        } else if (shapeType === 'draw-vector-path') {
            // Drag variant of Vector Path; same open <polyline> as the click variant.
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            // Jitter smoothing uses Vector Path's own `vectorPathLinePenOptions`, not Brush's/Outline's.
            const jitterState: JitterFilterState = { filteredPt: null, lastFilterTime: 0 };
            const wasOutsideRef = { current: false };

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const start = getCoords(e);
                points = [start];
                jitterState.filteredPt = start;
                jitterState.lastFilterTime = Date.now();
                poly = drawInstance.current!.polyline(points) as unknown as SvgPolygon;
                poly.node.classList.add(substractMode ? 'substract-shape' : toShapeClass(shapeType));
                poly.node.style.setProperty('fill', 'none');
                poly.node.style.setProperty('stroke', 'red');
                poly.node.style.setProperty('stroke-dasharray', '6 4');
                poly.node.style.setProperty('stroke-width', '2px');
                poly.node.style.setProperty('vector-effect', 'non-scaling-stroke');
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                checkPointerFrameEdge(e, drawingArea, wasOutsideRef);
                const raw = getCoords(e);
                const jitterMs = useEditorStore.getState().vectorPathLinePenOptions.jitterFilterMs;
                points.push(applyJitterFilter(raw, jitterState, jitterMs));
                poly.plot(points);
            };

            const handleMouseUp = (e: MouseEvent) => {
                if (!poly || points.length === 0) { poly = null; points = []; return; }
                // The jitter filter lags the cursor; snap the last point to the true release position.
                snapJitteredEndpoint(points, getCoords(e));
                poly.plot(points);
                if (points.length >= 2) {
                    if (substractMode) {
                        // Split Path, same as the click-mode branch (see usePerformPathSplit.ts).
                        const pathBounds = getPathBoundingBox(points);
                        const affectedShapeIds: ShapeId[] = [];
                        for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                            if (isShapeExemptFromSubtractEraseRef.current(shapeId as ShapeId, shapeRecord)) continue;
                            const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                            if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                affectedShapeIds.push(shapeId as ShapeId);
                            }
                        }
                        if (affectedShapeIds.length > 0) {
                            dispatchVectorPathSubstract(affectedShapeIds, points);
                        }
                        fadeOutAndRemoveRef.current(poly.node as unknown as Element);
                    } else {
                        if (!shapeType.includes('selection')) useEditorStore.getState().cleanRedoStack();
                        // Collinear-point reducer (safe on an open path), not Outline's backend smoothing.
                        const simplified = reduceCollinearPoints(points, useEditorStore.getState().vectorPathLinePenOptions.shapeAngleToleranceDeg);
                        poly.plot(simplified);
                        createShapes(e, [{ shapeInstance: poly, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                    }
                } else {
                    stopDrawing(poly);
                }
                poly = null;
                points = [];
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            // On window so a drag keeps tracking over floating panels.
            window.addEventListener('mousemove', handleMouseMove);
            window.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                window.removeEventListener('mousemove', handleMouseMove);
                window.removeEventListener('mouseup', handleMouseUp);
            };
        } else {
            const timestamp = { t0: 0 };
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            let anchor: Point | null = null;
            const isRectSelection = shapeType === 'rectangle-selection';
            // Only freehand outline is smoothed; this branch is shared with selection tools, which
            // must track the exact cursor path.
            const isFreehandOutline = shapeType === 'freehand';
            const jitterState: JitterFilterState = { filteredPt: null, lastFilterTime: 0 };
            const wasOutsideRef = { current: false };

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
                // Skip the whole bbox overlay (all handles and pivots), else a phantom selection drag starts.
                if (e.target instanceof Element && e.target.closest('.selected-shapes-bbox')) return;
                // Let body-drag take over when clicking on a selected shape
                if (e.target instanceof SVGPathElement && useEditorStore.getState().selectedShapeIds.some(([id]) => (shapesRef.current[id]?.shapeInstance?.node as unknown as Element) === e.target)) return;
                e.preventDefault();
                e.stopPropagation();
                anchor = getCoords(e);
                points = [anchor];
                jitterState.filteredPt = anchor;
                jitterState.lastFilterTime = Date.now();
                poly = drawInstance.current!.polygon(points) as unknown as SvgPolygon;
                // Selection tools share this handler and must never subtract.
                const className = (substractMode && !shapeType.includes('selection')) ? 'substract-shape' : toShapeClass(shapeType);
                poly.node.classList.add(className);
                timestamp.t0 = Date.now();
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                if (isFreehandOutline) checkPointerFrameEdge(e, drawingArea, wasOutsideRef);
                if (isRectSelection && anchor) {
                    const [cx, cy] = getCoords(e);
                    points = [anchor, [cx, anchor[1]], [cx, cy], [anchor[0], cy]];
                } else if (isFreehandOutline) {
                    const jitterMs = useEditorStore.getState().outlineLinePenOptions.jitterFilterMs;
                    points.push(applyJitterFilter(getCoords(e), jitterState, jitterMs));
                } else {
                    points.push(getCoords(e));
                }
                poly.plot(points);
            };

            const handleMouseUp = async (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                // Only freehand applies the jitter filter in this branch.
                if (isFreehandOutline) snapJitteredEndpoint(points, getCoords(e));
                console.log("Time elapsed:", Date.now() - timestamp.t0, "Points drawn:", points.length);
                poly.draw('done');
                poly.draw('stop');
                // svg.draw.js done/stop drops the last manually plotted point (a rect selection
                // becomes a triangle); re-plot from our own points.
                poly.plot(points);
                // Tap detection: freehand uses point count; rect-selection always has 4 points, so
                // use diagonal distance. A zero-movement click leaves points at 1 entry, so
                // points[2] may not exist (guarded by the length check).
                const isTrivialClick = Date.now() - timestamp.t0 < 300 && (isRectSelection
                    ? points.length < 4 || Math.hypot(points[2][0] - points[0][0], points[2][1] - points[0][1]) < 5
                    : points.length < 10);
                if (isTrivialClick) {
                    (poly.node as unknown as Element).remove();
                    // A trivial click with a selection tool clears the selection if it missed every shape.
                    if (shapeType.includes('selection')) {
                        let el: Element | null = e.target as Element;
                        let hitId: ShapeId | null = null;
                        while (el && el !== drawingArea) {
                            const id = elementToShapeIdRef.current.get(el);
                            if (id) { hitId = id; break; }
                            el = el.parentElement;
                        }
                        if (!hitId) selectShapes(e, []);
                    }
                } else {
                    // Subtract mode never applies to selection tools (see handleMouseDown).
                    if (substractMode && !shapeType.includes('selection')) {
                        const affectedShapeIds: ShapeId[] = [];
                        const pathBounds = getPathBoundingBox(points);

                        for (const [shapeId, shapeRecord] of Object.entries(shapesRef.current)) {
                            if (isShapeExemptFromSubtractEraseRef.current(shapeId as ShapeId, shapeRecord)) continue;
                            const shapeBounds = getShapeBoundingBox(shapeRecord.shapeInstance);
                            if (boundingBoxesIntersect(shapeBounds, pathBounds)) {
                                affectedShapeIds.push(shapeId as ShapeId);
                            }
                        }

                        if (affectedShapeIds.length > 0) {
                            performHoleSubtractionRef.current(affectedShapeIds, points);
                        }

                        fadeOutAndRemoveRef.current(poly.node as unknown as Element);
                    } else {
                        // Normal shape creation for freehand and other modes
                        console.log("create freehand shape");
                        // Only freehand outline gets the backend smooth pass (simplify + morph filter);
                        // selection lassos must keep their exact points.
                        if (isFreehandOutline) {
                            const opts = useEditorStore.getState().outlineLinePenOptions;
                            if (opts.smoothSimplifyTolerance > 0 || opts.smoothBufferDistance > 0) {
                                try {
                                    const bounds = getPathBoundingBox(points);
                                    const refSize = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY, 1);
                                    const res = await perfFetch('outline-smooth', '/api/line/post-process', {
                                        method: 'POST',
                                        headers: { 'Content-Type': 'application/json' },
                                        body: JSON.stringify({
                                            rings: [[points]],
                                            smooth: true,
                                            simplify_tolerance: (opts.smoothSimplifyTolerance / 100) * refSize,
                                            buffer_distance: (opts.smoothBufferDistance / 100) * refSize,
                                        }),
                                    });
                                    if (res.ok) {
                                        const data = await res.json();
                                        const ring = data.polygons?.[0]?.[0];
                                        if (Array.isArray(ring) && ring.length >= 3) points = ring as Point[];
                                    }
                                } catch {
                                    // Smoothing fetch failed — fall back to the un-smoothed points already drawn.
                                }
                                poly.plot(points);
                            }
                        }
                        createShapes(e, [{ shapeInstance: poly, shapeClass: toShapeClass(shapeType), id: '', labelBase: toDefaultLabel(shapeType) }], 'action', undefined, true);
                    }
                }
                poly = null;
                points = [];
            };

            drawingArea.addEventListener('mousedown', handleMouseDown);
            // mouseup/mousemove must be on window: a release past the canvas edge or over a floating
            // panel (a sibling element) never reaches drawingArea, leaving the drag stuck
            // (handleMouseMove never checks e.buttons).
            window.addEventListener('mousemove', handleMouseMove);
            window.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                window.removeEventListener('mousemove', handleMouseMove);
                window.removeEventListener('mouseup', handleMouseUp);
            };
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [shapeType, drawInstance, substractMode, shapesInteractable]);
}

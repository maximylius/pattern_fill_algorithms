import { useEffect, type RefObject } from 'react';
import { getShapeBoundingBox, getPathBoundingBox, boundingBoxesIntersect } from './shapeGeometry';
import { toDefaultLabel } from '../../../utils/shapeLabels';
import { snapPointToGrid } from '../utils/snapToGrid';
import { useEditorStore } from '../../../stores/editorStore';
import { applyJitterFilter, reduceCollinearPoints, snapJitteredEndpoint, type JitterFilterState } from '../utils/line-polygon';
import { perfFetch } from '../../../utils/perf';
import type {
    Point, ShapeId, ShapesDict, SvgPolygon, SelectedShapeEntry, ShapeRecord, ShapeObjItem,
    OriginType,
} from '../../../types';

/** Normalise any tool/type string to one of the three stored shape classes — kept in sync with
 *  `P_Shapes.tsx`'s own private copy (not exported, and moving it would mean yet another
 *  circular-import workaround for a two-line function; duplicated deliberately, same call as
 *  `getAllInstances` in `useRerollSmartShape.ts`'s history, not a drift risk since this mapping
 *  is stable/rarely-touched). */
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
    splitPathMode: boolean;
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
    // Ref-indirected (not plain function props) because these four are all defined later in
    // P_Shapes.tsx than this effect's own call site — see useCreateShapes.ts's deleteShapesRef
    // for the established precedent/full reasoning behind this pattern in this codebase. Each is
    // kept fresh via a plain assignment right where the real function is itself defined
    // (`xRef.current = x`), safe because they're only ever actually invoked later, from a user
    // interacting with the canvas, well after the component's first render has finished.
    performPathSplitRef: RefObject<(shapeIds: ShapeId[], pathPoints: Point[]) => void | Promise<void>>;
    performOpenAlongPathRef: RefObject<(shapeIds: ShapeId[], pathPoints: Point[]) => void | Promise<void>>;
    performHoleSubtractionRef: RefObject<(shapeIds: ShapeId[], holePath: Point[]) => void | Promise<void>>;
    fadeOutAndRemoveRef: RefObject<(node: Element) => void>;
    isShapeExemptFromSubtractEraseRef: RefObject<(shapeId: ShapeId, shapeRecord: ShapeRecord) => boolean>;
}

/** Sets up the mouse/keyboard listeners for every outline-family drawing tool sharing this one
 *  effect: click-only-selection, click-poly/vector-path (click-to-place-points), draw-vector-path
 *  (drag variant), and the catch-all freehand/rectangle-selection/other drag branch. Re-runs
 *  whenever the active tool or a couple of mode flags change, tearing down and re-attaching its
 *  listeners each time (see the effect's own dependency array). Extracted verbatim from
 *  `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item — the last, largest piece: unlike every
 *  other extraction this session, this one is a single `useEffect` juggling 5+ distinct tool
 *  behaviors interleaved via `shapeType` string checks, not a self-contained function with a
 *  clear dependency list). */
export function useOutlineVectorPathDrawing(args: UseOutlineVectorPathDrawingArgs) {
    const {
        drawingAreaRef, drawInstance, shapeType, substractMode, splitPathMode, shapesInteractable,
        isPanning, draggingBodyRef, draggingPoints, bboxDragRef, shapesRef,
        elementToShapeIdRef, selectShapes, stopDrawing, createShapes,
        performPathSplitRef, performOpenAlongPathRef, performHoleSubtractionRef, fadeOutAndRemoveRef,
        isShapeExemptFromSubtractEraseRef,
    } = args;

    useEffect(() => {
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;
        // BUG FIX (ROADMAP: "when the color fill tool is active you currently silently have the
        // draw outline tool active. that is not wanted"): `color-fill` isn't handled by any of
        // this effect's explicit shapeType branches below, so it fell through to the catch-all
        // `else` branch at the bottom (the drag-drawn freehand/rectangle-selection/other-modes
        // handler) -- meaning a click-drag on canvas while Color Fill was the active tool ALSO
        // silently drew a freehand outline shape underneath the intended click-to-paint action.
        if (['pan',
            'eraser',
            'color-fill',
            'rectangle', 'circle', 'ellipse', 'square', 'triangle-eq', 'triangle-right', 'lozenge',
            'draw-brush', 'click-brush'].includes(shapeType)) return;

            // Screen-space snap radius (px) for connecting a new Vector Path point to an existing
            // Vector Path's start/end point, so intentionally-connected paths share an exact
            // vertex instead of approximately overlapping. A plain O(n) scan over line-shape
            // endpoints -- fine for the number of shapes this app deals with, no spatial index
            // needed (unlike latticeCellIndex.ts's grid, which exists for much larger point sets).
            const VECTOR_PATH_SNAP_PX = 10;
            const isVectorPathTool = shapeType === 'vector-path' || shapeType === 'draw-vector-path';
            const snapToVectorPathEndpoint = (pt: Point, svgEl: SVGSVGElement): Point => {
                const ctm = svgEl.getScreenCTM();
                if (!ctm) return pt;
                // screen-units-per-svg-unit scale factor (this app's pan/zoom never rotates or
                // skews, so hypot(a,b) is the uniform scale) -- invert for svg-units-per-screen-px.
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
            // Existing-endpoint snapping (vector-path tool only) takes priority over grid
            // snapping when close to a real point -- only fall back to the grid otherwise.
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
            // Click-mode variant of freehand-selection (driven by the global Drag/Click toggle,
            // same pairing convention as click-poly/vector-path below): click to lay down each
            // lasso point, right-click to finalize. Reuses click-poly's exact point-tracking
            // mechanics but finalizes as a 'selection'-class shape -- createShapes/
            // useCreateShapes.ts already special-cases any shapeClass.includes('selection') to
            // route through selectShapesLocally instead of inserting a permanent shape, so no
            // new finalize logic is needed here beyond calling it with the right class.
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            const minPoints = 3;

            const handleClick = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (points.length === 0) drawingArea.style.setProperty('pointer-events', 'none');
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
                        // Same svg.draw.js reconciliation gotcha as click-rectangle-selection
                        // above -- reconcile then re-plot before handing off to createShapes.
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
                drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            };

            drawingArea.addEventListener('click', handleClick);
            drawingArea.addEventListener('contextmenu', handleRightClick);
            drawingArea.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('click', handleClick);
                drawingArea.removeEventListener('contextmenu', handleRightClick);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
            };
        }

        if (shapeType === 'click-rectangle-selection') {
            // Click-mode variant of rectangle-selection: click one corner, click the opposite
            // corner, done -- a rectangle only needs 2 points to be fully defined, unlike a
            // lasso, so this doesn't need click-freehand-selection's "keep clicking, right-click
            // to finish" flow. Finalizes immediately on the second click.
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
                // svg.draw.js's 'done'/'stop' finalize step reconciles the polygon against its
                // own internal point-tracking, which was never updated by our manual poly.plot()
                // calls above -- that mismatch silently drops the last plotted point (see the
                // matching comment on the drag-mode rectangle-selection handler below). Reconcile
                // now, then re-plot with the real corners so createShapes' OWN internal done/stop
                // call (a second, now-idempotent no-op) reads the correct final points.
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
            drawingArea.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('click', handleClick);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
            };
        }

        if (shapeType === 'click-poly' || shapeType === 'vector-path') {
            const isVectorPath = shapeType === 'vector-path';
            const minPoints = isVectorPath ? 2 : 3;
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];

            const handleClick = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (points.length === 0){
                    console.log("drawingArea", drawingArea)
                    drawingArea.style.setProperty('pointer-events', 'none');
                }

                console.log("Click for click-poly");
                points.push(getCoords(e));
                if (!poly) {
                    // A <polygon> always strokes an implicit closing segment back to the first
                    // point regardless of fill -- that's an SVG-spec behavior, not something
                    // fill:none suppresses. Vector Path must never visually close while drawing
                    // (matches the finalized open <path> it becomes on commit), so it uses a
                    // <polyline> instead, which never draws that closing segment.
                    poly = (isVectorPath
                        ? drawInstance.current!.polyline(points)
                        : drawInstance.current!.polygon(points)) as unknown as SvgPolygon;
                    poly.node.classList.add((substractMode || (splitPathMode && isVectorPath)) ? 'substract-shape' : toShapeClass(shapeType));
                    if (isVectorPath) {
                        poly.node.style.setProperty('fill', 'none');
                        poly.node.style.setProperty('stroke', 'red');
                        poly.node.style.setProperty('stroke-dasharray', '6 4');
                        poly.node.style.setProperty('stroke-width', '2');
                    }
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
                    if (points.length >= minPoints) {
                        if (splitPathMode && isVectorPath) {
                            // Split Path takes priority over Substract when both are on (an
                            // independent modifier layered on top, per its own toolbar comment) --
                            // "opens" every crossed shape's boundary into open Vector Path(s)
                            // instead of leaving it as a plain decorative line-shape. Distinct from
                            // the substractMode branch below: that does a true AREA split into
                            // closed polygon pieces, this does not (see usePerformOpenAlongPath.ts).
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
                                performOpenAlongPathRef.current(affectedShapeIds, points);
                            }
                            fadeOutAndRemoveRef.current(poly!.node as unknown as Element);
                        } else if (substractMode && isVectorPath) {
                            // Vector Path finalized in subtract mode (Split Path off): use it as a
                            // SPLIT cut (shapely.ops.split via /api/split-path) against every shape
                            // whose bounding box the path crosses -- an AREA split into 2+ closed
                            // polygon pieces. Mirrors the bounding-box affected-shape scan
                            // performHoleSubtraction's callers use below.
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
                                performPathSplitRef.current(affectedShapeIds, points);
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
                    if (!(substractMode || splitPathMode) || points.length < minPoints) stopDrawing(poly);
                    poly = null;
                    points = [];
                } else {
                    stopDrawing(poly);
                    poly = null;
                    points = [];
                }
                drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            };

            drawingArea.addEventListener('click', handleClick);
            drawingArea.addEventListener('contextmenu', handleRightClick);
            drawingArea.addEventListener('mousemove', handleMouseMove);

            return () => {
                drawingArea.removeEventListener('click', handleClick);
                drawingArea.removeEventListener('contextmenu', handleRightClick);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
            };
        } else if (shapeType === 'draw-vector-path') {
            // Drag variant of Vector Path -- mousedown/mousemove/mouseup like Outline/Brush's
            // drag mode (per feedback: Vector Path shouldn't reinvent its own interaction model,
            // just adopt the same mousedown-drag-mouseup shape the other drag tools already use),
            // producing the same open, never-auto-closing <polyline> the click variant produces.
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            // ROADMAP ("the draw outline tool and vector path tool shall also inherit the
            // applicable config options from the brush tool... jitter filter and simplify"):
            // live capture-time jitter smoothing, same shared `linePenOptions.jitterFilterMs`
            // Brush's own config menu writes to (see `applyJitterFilter`'s doc comment).
            const jitterState: JitterFilterState = { filteredPt: null, lastFilterTime: 0 };

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                e.preventDefault();
                e.stopPropagation();
                const start = getCoords(e);
                points = [start];
                jitterState.filteredPt = start;
                jitterState.lastFilterTime = Date.now();
                poly = drawInstance.current!.polyline(points) as unknown as SvgPolygon;
                poly.node.classList.add((substractMode || splitPathMode) ? 'substract-shape' : toShapeClass(shapeType));
                poly.node.style.setProperty('fill', 'none');
                poly.node.style.setProperty('stroke', 'red');
                poly.node.style.setProperty('stroke-dasharray', '6 4');
                poly.node.style.setProperty('stroke-width', '2');
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                const raw = getCoords(e);
                const jitterMs = useEditorStore.getState().linePenOptions.jitterFilterMs;
                points.push(applyJitterFilter(raw, jitterState, jitterMs));
                poly.plot(points);
            };

            const handleMouseUp = (e: MouseEvent) => {
                if (!poly || points.length === 0) { poly = null; points = []; return; }
                // BUG FIX ("the jitter filter automatically removes the last x seconds from that
                // line"): the filter lags behind the true cursor by design -- snap the last point
                // to the true (unfiltered) release position so the line always actually reaches
                // where the drag really ended. No-op when jitter is off (raw points were pushed
                // as-is, so this is already exactly the last point).
                snapJitteredEndpoint(points, getCoords(e));
                poly.plot(points);
                if (points.length >= 2) {
                    if (splitPathMode) {
                        // Split Path takes priority over Substract when both are on -- same
                        // "open the boundary into Vector Path(s)" behavior as the click-mode
                        // branch above, see usePerformOpenAlongPath.ts.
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
                            performOpenAlongPathRef.current(affectedShapeIds, points);
                        }
                        fadeOutAndRemoveRef.current(poly.node as unknown as Element);
                    } else if (substractMode) {
                        // Drag-drawn Vector Path finalized in subtract mode (Split Path off) --
                        // same AREA-split-by-line behavior as the click-mode branch above, see
                        // usePerformPathSplit.ts.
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
                            performPathSplitRef.current(affectedShapeIds, points);
                        }
                        fadeOutAndRemoveRef.current(poly.node as unknown as Element);
                    } else {
                        if (!shapeType.includes('selection')) useEditorStore.getState().cleanRedoStack();
                        // "Simplify" for Vector Path: a plain angle-collinearity point reducer, not
                        // the backend morphological-closing pipeline Outline's own Simplify+Morph
                        // Filter use below -- safe on an OPEN path (see reduceCollinearPoints' own
                        // doc comment for why the two tools' "Simplify" isn't the same mechanism).
                        const simplified = reduceCollinearPoints(points, useEditorStore.getState().linePenOptions.shapeAngleToleranceDeg);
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
            drawingArea.addEventListener('mousemove', handleMouseMove);
            window.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
                window.removeEventListener('mouseup', handleMouseUp);
            };
        } else {
            const timestamp = { t0: 0 };
            let poly: SvgPolygon | null = null;
            let points: Point[] = [];
            let anchor: Point | null = null;
            const isRectSelection = shapeType === 'rectangle-selection';
            // ROADMAP ("the draw outline tool... shall also inherit the applicable config options
            // from the brush tool... jitter filter"): only Outline's own freehand drag mode gets
            // this -- this same catch-all branch is also shared by rectangle-selection/freehand-
            // selection, which must never be smoothed (a selection lasso needs to track the exact
            // cursor path, not a filtered approximation of it).
            const isFreehandOutline = shapeType === 'freehand';
            const jitterState: JitterFilterState = { filteredPt: null, lastFilterTime: 0 };

            const handleMouseDown = (e: MouseEvent) => {
                if (isPanning || draggingBodyRef.current || e.button !== 0) return;
                if (e.target instanceof Element && e.target.tagName === 'circle' && e.target.parentElement?.classList.contains('shape-points')) return;
                // Skip the whole bbox/transform-handle overlay (corner handles, rotate/skew/
                // buffer handles, pivot markers) — narrower than this before (only checked
                // .bbox-handle), which let clicks on the newer transform/pivot handles fall
                // through and start a phantom selection-rectangle drag underneath them.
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
                // Substract mode only applies to actual drawing tools — a selection tool
                // (rectangle-selection/freehand-selection) shares this handler but must always
                // behave like plain "Add" mode: drag to select, never subtract.
                const className = (substractMode && !shapeType.includes('selection')) ? 'substract-shape' : toShapeClass(shapeType);
                poly.node.classList.add(className);
                timestamp.t0 = Date.now();
            };

            const handleMouseMove = (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                if (isRectSelection && anchor) {
                    const [cx, cy] = getCoords(e);
                    points = [anchor, [cx, anchor[1]], [cx, cy], [anchor[0], cy]];
                } else if (isFreehandOutline) {
                    const jitterMs = useEditorStore.getState().linePenOptions.jitterFilterMs;
                    points.push(applyJitterFilter(getCoords(e), jitterState, jitterMs));
                } else {
                    points.push(getCoords(e));
                }
                poly.plot(points);
            };

            const handleMouseUp = async (e: MouseEvent) => {
                if (!poly || points.length === 0 || draggingPoints.current) return;
                // BUG FIX ("the jitter filter automatically removes the last x seconds from that
                // line"): only for Outline's own freehand mode, which is the only shapeType in
                // this shared branch that ever applies the filter -- see the matching comment on
                // Vector Path's own handleMouseUp above.
                if (isFreehandOutline) snapJitteredEndpoint(points, getCoords(e));
                console.log("Time elapsed:", Date.now() - timestamp.t0, "Points drawn:", points.length);
                poly.draw('done');
                poly.draw('stop');
                // svg.draw.js's 'done'/'stop' finalize step reconciles the polygon against its
                // own internal point-tracking, which was never updated by our manual poly.plot()
                // calls above (we drive this tool's points ourselves, bypassing the plugin's
                // normal add-point flow) — that mismatch silently drops the last plotted point
                // (e.g. a rectangle selection ends up a 3-point triangle missing one corner,
                // undercovering the intended selection area). Re-plot from our own `points` to
                // guarantee the DOM stays in sync with what we actually drew.
                poly.plot(points);
                // "Was this just a click, not a real drag" heuristic: for freehand tracing,
                // points.length grows with drag distance/duration, so a low count means a tap.
                // rectangle-selection always plots exactly 4 corner points regardless of drag
                // distance, so points.length is useless there — use the actual diagonal drag
                // distance instead, otherwise a fast-but-real rectangle drag gets discarded as
                // an accidental click and the selection silently does nothing.
                // A genuine zero-movement click (mousedown+mouseup with no mousemove between --
                // Playwright's page.mouse.click() does exactly this, and a real fast click can
                // too) never gets past its initial single-point `points = [anchor]` from
                // handleMouseDown, since only handleMouseMove expands it to the 4-corner array.
                // points[2] was assumed to always exist for isRectSelection and crashed with an
                // uncaught TypeError otherwise, aborting this handler (including the deselect
                // logic below) before it could run.
                const isTrivialClick = Date.now() - timestamp.t0 < 300 && (isRectSelection
                    ? points.length < 4 || Math.hypot(points[2][0] - points[0][0], points[2][1] - points[0][1]) < 5
                    : points.length < 10);
                if (isTrivialClick) {
                    (poly.node as unknown as Element).remove();
                    // Roadmap 2.14: a trivial click (no real drag) with a selection tool active
                    // should clear the current selection when it didn't land on a shape --
                    // previously this branch just discarded the temp drag-preview shape and did
                    // nothing else, so the selection silently never cleared for
                    // rectangle-selection/freehand-selection (click-only-selection had its own
                    // separate handler that already did this correctly).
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
                    // Handle substract mode (Substract Polygon) — never for a selection tool,
                    // see the matching guard in handleMouseDown above.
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
                        // ROADMAP ("the draw outline tool... shall also inherit the applicable
                        // config options from the brush tool... simplify... morph filter"): only
                        // Outline's own freehand drag (a real closed filled polygon, same shape
                        // Brush's own stroke pipeline produces) gets the SAME backend smooth_geom
                        // pass Brush's finalize already runs (Douglas-Peucker simplify + a
                        // morphological-opening "Morph Filter") -- never rectangle-selection/
                        // freehand-selection (a lasso must track the exact points clicked/dragged,
                        // not a smoothed approximation of them).
                        if (isFreehandOutline) {
                            const opts = useEditorStore.getState().linePenOptions;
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
            drawingArea.addEventListener('mousemove', handleMouseMove);
            // mouseup must be caught on window, not drawingArea: if the button is released
            // after the cursor has left the canvas (e.g. a fast drag past its edge), an element-
            // scoped listener never fires, so `poly`/`points` never reset — the in-progress
            // selection rectangle is then abandoned mid-drag and any later mousemove over the
            // canvas (even with the button up, since handleMouseMove never checks e.buttons)
            // keeps dragging it around forever with no way to finalize or clean it up.
            window.addEventListener('mouseup', handleMouseUp);

            return () => {
                drawingArea.removeEventListener('mousedown', handleMouseDown);
                drawingArea.removeEventListener('mousemove', handleMouseMove);
                window.removeEventListener('mouseup', handleMouseUp);
            };
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- safe, see the ref/functional-setState note near shapesRef
    }, [shapeType, drawInstance, substractMode, splitPathMode, shapesInteractable]);
}

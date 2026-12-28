import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { getPreparedTip, drawStyledLine, simplifyStrokeForFidelity, computeFinalScales, splitPathByAngle, applyJitterFilter, type JitterFilterState } from '../utils/line-polygon';
import type { LinePenOptions } from '../utils/line-polygon';
import { createSvgShape, backendPolygonsToRings } from './svg_shape';
import { getPathBoundingBox, getShapeBoundingBox, boundingBoxesIntersect } from './shapeGeometry';
import { perfFetch } from '../../../utils/perf';
import { markDrawFineRefresh } from '../FloatingPanels/drawFineTrigger';
import { snapPointToGrid } from '../utils/snapToGrid';
import { useEditorStore } from '../../../stores/editorStore';
import type { Point, ShapeId, ShapeRecord, ShapeRings, ShapesDict, ShapeObjItem, SvgShape, SelectedShapeEntry } from '../../../types';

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
    /** Starting a stroke without Shift clears the selection. */
    setSelectedShapeIds: (updater: SelectedShapeEntry[] | ((prev: SelectedShapeEntry[]) => SelectedShapeEntry[])) => void;
}

/** Owns the draw-brush ("draw-brush", freehand drag) / click-brush ("click-brush", click to add
 *  points) line-drawing tool: live cursor tip preview, drag/click point collection, backend
 *  smoothing on finish, and substract-mode hole cutting. */
export function useLineBrushDrawing(args: UseLineBrushDrawingArgs) {
    const {
        shapeType, isPanning, substractMode, linePenOptions, shapesInteractable, drawingAreaRef,
        drawInstance, linePenOptionsRef, tipCacheRef, shapesRef, isShapeExemptFromSubtractErase,
        performHoleSubtraction, getActiveContainer, createShapes, setSelectedShapeIds,
    } = args;

    useEffect(() => {
        if (shapeType !== 'draw-brush' && shapeType !== 'click-brush') return;
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea || !drawInstance.current) return;

        // --- States für diesen Effekt ---
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let previewPath: any = null;
        // Frozen prefix: points older than the end-taper window can never change width again, so
        // their polygons are computed once and appended as closed subpaths to `frozenD`;
        // `previewPath` only re-renders the small live trailing window (bounded per-frame cost).
        // Frozen and live parts go into ONE <path> with opacity set on it, so overlapping
        // pieces cannot double-blend.
        let frozenD = '';
        let frozenUpToIndex = 0;
        // Fainter ghost of the current width with end-taper forced to 0 (the live tip is only a
        // guess at the true end). Only exists while `taperEnd > 0`.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let previewNoTaperPath: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let tipPreviewCursor: any = null;
        let points: Point[] = [];
        let timestamps: number[] = [];
        let t0 = 0;
        // Low-pass jitter filter (LinePenOptions.jitterFilterMs), applied to every raw mousemove sample.
        const jitterState: JitterFilterState = { filteredPt: null, lastFilterTime: 0 };
        // Throttle for the expensive preview redraw only (the cursor reticle stays unthrottled).
        // The interval widens with point count so redraw cost per second stays bounded.
        let lastPreviewRedraw = 0;
        const previewRedrawThrottleMs = (pointCount: number): number => Math.min(200, 32 + pointCount * 0.6);

        // --- Hilfsfunktionen ---
        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX; pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            return snapPointToGrid([svgP.x, svgP.y]);
        };

        // Capture spacing is in screen pixels, not SVG units, so point density is zoom-independent.
        const MIN_CAPTURE_SCREEN_PX = 3;
        // Epsilon to skip a duplicate final point on release.
        const MIN_SEGMENT_DIST_PUSH = 1e-3;
        const minCaptureSvgDist = (): number => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const ctm = svgEl.getScreenCTM();
            const scale = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
            return MIN_CAPTURE_SCREEN_PX / (scale || 1);
        };

        // Instant removal: a fade-out on the preview never plays because the drawing area's children
        // get swept right after commit. The new shape fades in instead (`fade-in-new-brush-shape`).
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const removePreview = (el: any) => { el?.remove(); };

        // Redraws the live preview (frozen prefix + live window + no-taper ghost); shared by
        // mousemove and the pause debounce (which passes a locally-extended last timestamp).
        const runPreviewRedraw = (currentPts: Point[], currentTs: number[]) => {
            if (!previewPath || currentPts.length === 0) return;
            const opts = linePenOptionsRef.current;

            // Live/settled boundary, sized off taperEnd (with a floor for join continuity).
            const taperEndMs = (opts.taperEnd || 0) * 1000;
            const liveWindowMs = Math.max(taperEndMs * 2, 300);
            const nowTs = currentTs[currentTs.length - 1];
            const liveCutoffTs = nowTs - liveWindowMs;
            let liveStart = currentTs.length - 1;
            while (liveStart > 0 && currentTs[liveStart - 1] > liveCutoffTs) liveStart--;

            // Width curve over the full stroke, sliced below; per-chunk taper would break taperStart.
            const fullScalesReal = computeFinalScales(currentPts, currentTs, opts);

            // --- Freeze any newly-settled prefix, batched (not every single point) ---
            const FREEZE_CHUNK_MIN = 40;
            const FREEZE_OVERLAP = 4;
            if (liveStart - frozenUpToIndex >= FREEZE_CHUNK_MIN) {
                const chunkStart = Math.max(0, frozenUpToIndex - FREEZE_OVERLAP);
                const chunkEnd = Math.min(currentPts.length - 1, liveStart + FREEZE_OVERLAP);
                const chunkPts = currentPts.slice(chunkStart, chunkEnd + 1);
                const chunkTsRaw = currentTs.slice(chunkStart, chunkEnd + 1);
                const chunkTs = chunkTsRaw.map(t => t - chunkTsRaw[0]);
                const chunkScales = fullScalesReal.slice(chunkStart, chunkEnd + 1);
                const chunkOpts = { ...opts, __precomputedFinalScales: chunkScales, roundStart: chunkStart === 0 ? 1 : 0, roundEnd: 0 };
                const chunkPoly = chunkPts.length >= 2 ? drawStyledLine(chunkPts, chunkTs, chunkOpts, tipCacheRef) : [];
                const validChunk = chunkPoly.filter(p => p.length >= 3);
                if (validChunk.length > 0) {
                    // FREEZE_OVERLAP points of overlap hide seam mismatch between chunks.
                    const dChunk = validChunk.map(p => `M ${p.map(([x, y]) => `${x},${y}`).join(' L ')} Z`).join(' ');
                    frozenD += (frozenD ? ' ' : '') + dChunk;
                }
                frozenUpToIndex = liveStart;
            }

            // --- Render the LIVE window only -- bounded by liveWindowMs, NOT the whole stroke ---
            const liveRenderStart = Math.max(0, Math.min(liveStart, frozenUpToIndex) - FREEZE_OVERLAP);
            const livePts = currentPts.slice(liveRenderStart);
            const liveTs = currentTs.slice(liveRenderStart).map(t => t - currentTs[liveRenderStart]);
            const liveScalesReal = fullScalesReal.slice(liveRenderStart);
            const liveOpts = { ...opts, __precomputedFinalScales: liveScalesReal, roundStart: liveRenderStart === 0 ? 1 : 0 };

            const poly = drawStyledLine(livePts, liveTs, liveOpts, tipCacheRef);
            const validPolys = poly.filter(p => p.length >= 3);
            const liveD = validPolys.map(p => `M ${p.map(([x, y]) => `${x},${y}`).join(' L ')} Z`).join(' ');
            previewPath.attr('d', frozenD + (frozenD && liveD ? ' ' : '') + liveD);

            // No-taper ghost over the same live window, only while end-taper is configured.
            if (opts.taperEnd > 0 && shapeType === 'draw-brush') {
                if (!previewNoTaperPath) {
                    previewNoTaperPath = drawInstance.current!.path("").addClass('line-preview').opacity(0.25).attr('style', 'pointer-events: none').front();
                }
                const fullNoEndTaperScales = computeFinalScales(currentPts, currentTs, { ...opts, taperEnd: 0 });
                const ghostScales = fullNoEndTaperScales.slice(liveRenderStart);
                const ghostOpts = { ...opts, __precomputedFinalScales: ghostScales, roundStart: liveRenderStart === 0 ? 1 : 0 };
                const noTaperPoly = livePts.length >= 2
                    ? drawStyledLine(livePts, liveTs, ghostOpts, tipCacheRef)
                    : [];
                const validNoTaper = noTaperPoly.filter(p => p.length >= 3);
                if (validNoTaper.length > 0) {
                    const dNoTaper = validNoTaper.map(p => `M ${p.map(([x, y]) => `${x},${y}`).join(' L ')} Z`).join(' ');
                    previewNoTaperPath.attr('d', dNoTaper);
                }
            } else if (previewNoTaperPath) {
                previewNoTaperPath.remove();
                previewNoTaperPath = null;
            }
        };

        // Pause debounce: after PAUSE_DEBOUNCE_MS without movement, redraw using a locally-extended
        // last timestamp (the captured arrays stay untouched, so no artifact in the committed
        // shape), re-arming until the pause exceeds `taperEnd`, when the taper window is resolved.
        let pauseTimeoutId: ReturnType<typeof setTimeout> | null = null;
        let lastRealMoveTime = 0;
        const PAUSE_DEBOUNCE_MS = 200;
        const schedulePauseRedraw = () => {
            lastRealMoveTime = Date.now();
            if (pauseTimeoutId) clearTimeout(pauseTimeoutId);
            const tick = () => {
                if (points.length === 0 || timestamps.length === 0) return;
                const opts = linePenOptionsRef.current;
                const pausedForMs = Date.now() - lastRealMoveTime;
                const extendedTs = [...timestamps];
                extendedTs[extendedTs.length - 1] = Date.now() - t0;
                runPreviewRedraw(points, extendedTs);
                if (pausedForMs < opts.taperEnd * 1000) pauseTimeoutId = setTimeout(tick, PAUSE_DEBOUNCE_MS);
                else pauseTimeoutId = null;
            };
            pauseTimeoutId = setTimeout(tick, PAUSE_DEBOUNCE_MS);
        };

        // --- Cursor & Preview Update ---
        // The stroke can spill under the frame while the cursor is still over the canvas, so check
        // the screen-space bbox of the newest segment, padded by a flat margin standing in for
        // stroke width/taper (approximate; worst case slightly stale).
        let lastClientPos: [number, number] | null = null;
        const BRUSH_TAIL_PAD_PX = 60;
        const checkBrushTailFrameOverlap = (e: MouseEvent, drawingArea: HTMLDivElement) => {
            if (lastClientPos) {
                const rect = drawingArea.getBoundingClientRect();
                const pad = BRUSH_TAIL_PAD_PX;
                const minX = Math.min(e.clientX, lastClientPos[0]) - pad;
                const maxX = Math.max(e.clientX, lastClientPos[0]) + pad;
                const minY = Math.min(e.clientY, lastClientPos[1]) - pad;
                const maxY = Math.max(e.clientY, lastClientPos[1]) + pad;
                if (minX < rect.left || maxX > rect.right || minY < rect.top || maxY > rect.bottom) {
                    markDrawFineRefresh();
                }
            }
            lastClientPos = [e.clientX, e.clientY];
        };
        const handleMouseMove = (e: MouseEvent) => {
            if (shapeType === 'draw-brush' || shapeType === 'click-brush') checkBrushTailFrameOverlap(e, drawingArea);
            const rawPt = getCoords(e);
            const opts = linePenOptionsRef.current;
            const { tipPoints } = getPreparedTip(opts, tipCacheRef);

            // Jitter filter (0 = off); filteredPt starts at the mousedown position so the stroke
            // start is not lagged.
            const pt = shapeType === 'draw-brush' ? applyJitterFilter(rawPt, jitterState, opts.jitterFilterMs) : rawPt;

            // Cursor reticle always follows the raw mouse position; a lagging reticle reads as a bug.
            if (!tipPreviewCursor) {
                // Distinct from BrushTipPreviewOverlay's `.brush-tip-preview` element.
                tipPreviewCursor = drawInstance.current!.polygon(tipPoints).addClass('brush-tip-cursor');
            }
            tipPreviewCursor.plot(tipPoints.map(([tx, ty]) => [rawPt[0] + tx, rawPt[1] + ty])).front();

            // Zeichnungs-Vorschau (throttled, adaptively -- see previewRedrawThrottleMs above)
            const nowRedraw = Date.now();
            if (previewPath && points.length > 0 && nowRedraw - lastPreviewRedraw >= previewRedrawThrottleMs(points.length)) {
                lastPreviewRedraw = nowRedraw;
                const currentPts = (shapeType === 'click-brush') ? [...points, pt] : points;
                runPreviewRedraw(currentPts, timestamps);
            }
            if (shapeType === 'draw-brush' && previewPath) schedulePauseRedraw();

            if (shapeType === 'draw-brush' && previewPath) {
                const last = points[points.length - 1];
                if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > minCaptureSvgDist()) {
                    points.push(pt);
                    timestamps.push(Date.now() - t0);
                }
            }
        };

        const handleMouseDown = (e: MouseEvent) => {
            if (shapeType !== 'draw-brush' || e.button !== 0 || isPanning) return;
            if (!e.shiftKey) setSelectedShapeIds([]);
            drawingArea.style.setProperty('pointer-events', 'none');

            t0 = Date.now();
            const startPt = getCoords(e);
            points = [startPt];
            timestamps = [0];
            jitterState.filteredPt = startPt;
            jitterState.lastFilterTime = t0;
            lastPreviewRedraw = 0;
            if (pauseTimeoutId) { clearTimeout(pauseTimeoutId); pauseTimeoutId = null; }
            if (previewPath) { previewPath.remove(); previewPath = null; }
            frozenD = '';
            frozenUpToIndex = 0;
            previewPath = drawInstance.current!.path("").opacity(0.6).addClass(substractMode ? 'substract-shape line-preview' : 'line-preview').attr('style', 'pointer-events: none').front();
        };

        const handleClick = (e: MouseEvent) => {
            if (shapeType !== 'click-brush' || e.button !== 0 || isPanning) return;
            if (points.length === 0) {
                if (!e.shiftKey) setSelectedShapeIds([]);
                drawingArea.style.setProperty('pointer-events', 'none');
                t0 = Date.now();
                if (previewPath) { previewPath.remove(); previewPath = null; }
                previewPath = drawInstance.current!.path("").opacity(0.6).addClass(substractMode ? 'substract-shape  line-preview' : 'line-preview').attr('style', 'pointer-events: none').front();
            }
            points.push(getCoords(e));
            timestamps.push(Date.now() - t0);
        };

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const finishDrawing = async (e: MouseEvent, rawPts: Point[], rawTs: number[], startT: number, preview: any) => {
            drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            const opts = linePenOptionsRef.current;
            // finalScales is computed against the full raw stream and passed via
            // __precomputedFinalScales, so width is not recomputed from the sparser survivors.
            const { points: pts, timestamps: ts, finalScales } = simplifyStrokeForFidelity(rawPts, rawTs, opts, opts.shapeAngleToleranceDeg);
            const polyPts = drawStyledLine(pts, ts, { ...opts, __precomputedFinalScales: finalScales }, tipCacheRef);

            if (!polyPts.some(p => p.length >= 3)) {
                preview?.remove(); return;
            }
            let rings: ShapeRings = polyPts.map(pts => ({ exterior: pts, holes: [] as Point[][] }));
            {
                try {
                    const width = opts.penScaleX * 2;
                    // Segmentation is opt-in (editorStore): it causes corner cuts, and api.py's
                    // open_geom already keeps a U's notch open without it.
                    const segments = useEditorStore.getState().enableBrushCornerSegmentation
                        ? splitPathByAngle(pts, 45)
                        : [[0, pts.length - 1]] as [number, number][];
                    // Segment ends at internal splits are flat cuts that open_geom (erode-then-dilate)
                    // would round; overlapping each segment a few points into its neighbors lets
                    // the neighbor's coverage heal the notch after the server-side union.
                    const SEGMENT_OVERLAP_POINTS = 4;
                    // Only the first segment's start and last segment's end get round caps;
                    // internal caps would bulge into a U's notch.
                    const segmentedPolyPts = segments.length > 1
                        ? segments.flatMap(([start, end]) => {
                            const paddedStart = Math.max(0, start - SEGMENT_OVERLAP_POINTS);
                            const paddedEnd = Math.min(pts.length - 1, end + SEGMENT_OVERLAP_POINTS);
                            return drawStyledLine(
                                pts.slice(paddedStart, paddedEnd + 1),
                                ts.slice(paddedStart, paddedEnd + 1),
                                {
                                    ...opts,
                                    __precomputedFinalScales: finalScales.slice(paddedStart, paddedEnd + 1),
                                    roundStart: start === 0 ? 1 : 0,
                                    roundEnd: end === pts.length - 1 ? 1 : 0,
                                },
                                tipCacheRef,
                            );
                        })
                        : polyPts;
                    const res = await perfFetch('draw-brush', '/api/line/post-process', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            rings: segmentedPolyPts.map(p => [p]),
                            smooth: true,
                            simplify_tolerance: (opts.smoothSimplifyTolerance / 100) * width,
                            buffer_distance: (opts.smoothBufferDistance / 100) * width,
                            pen_scale_y: opts.penScaleX * (opts.penScaleYPercent / 100), tip_angle: opts.tipAngle,
                        }),
                    });
                    if (res.ok) {
                        const data = await res.json();
                        if (data.polygons?.length > 0) {
                            rings = backendPolygonsToRings(data.polygons);
                        }
                    }
                } catch {
                    // Smoothing fetch failed — fall back to the un-smoothed rings already computed above.
                }
            }

            removePreview(preview);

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
                // Fades in from the preview's 0.6 opacity over 500ms (see removePreview).
                node.classList.add('fade-in-new-brush-shape');
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                node.setAttribute('fill', (opts as any).color || '#555');
                node.setAttribute('fill-rule', 'nonzero');
                node.classList.add('dumb-shape');
                createShapes(e, [{ shapeInstance: svgShape as unknown as SvgShape, shapeClass: 'dumb-shape', id: '', labelBase: 'Line', skeleton: { path: pts, timestamps: ts }, origin: { type: 'line', lineParams: { ...opts } } }], 'action', undefined, true);
            }
        };

        const handleFinish = (e: MouseEvent) => {
            if (!previewPath) return;
            const p = [...points], t = [...timestamps], start = t0, prev = previewPath;
            previewPath = null; points = []; timestamps = [];
            if (previewNoTaperPath) { previewNoTaperPath.remove(); previewNoTaperPath = null; }
            frozenD = ''; frozenUpToIndex = 0;
            if (pauseTimeoutId) { clearTimeout(pauseTimeoutId); pauseTimeoutId = null; }
            finishDrawing(e, p, t, start, prev);
        };

        // --- Event Listeners ---
        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('click', handleClick);
        window.addEventListener('mousemove', handleMouseMove);
        const handleMouseUp = (e: MouseEvent) => {
            if (shapeType !== 'draw-brush') return;
            // The jitter filter lags the cursor by design; snap the final point to the true release position.
            if (points.length > 0) {
                const rawEnd = getCoords(e);
                const last = points[points.length - 1];
                const dist = Math.hypot(rawEnd[0] - last[0], rawEnd[1] - last[1]);
                if (dist > MIN_SEGMENT_DIST_PUSH) {
                    // Extrapolate the timestamp from recent pace: the wall-clock mouseup lags the
                    // cursor stop and would read as a slowdown, widening the stroke end.
                    const prevTs = timestamps[timestamps.length - 1];
                    let extrapolatedDt = 16; // sane fallback if there's no prior segment to pace off
                    if (points.length >= 2 && timestamps.length >= 2) {
                        const prev = points[points.length - 2];
                        const prevDist = Math.hypot(last[0] - prev[0], last[1] - prev[1]);
                        const prevDt = Math.max(prevTs - timestamps[timestamps.length - 2], 1);
                        const recentSpeed = prevDist / prevDt;
                        if (recentSpeed > 0) extrapolatedDt = dist / recentSpeed;
                    }
                    points.push(rawEnd);
                    timestamps.push(prevTs + extrapolatedDt);
                }
            }
            handleFinish(e);
        };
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
            if (previewNoTaperPath) previewNoTaperPath.remove();
            if (pauseTimeoutId) clearTimeout(pauseTimeoutId);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- verbatim extraction, matches P_Shapes.tsx's original deps
    }, [shapeType, isPanning, substractMode, linePenOptions, shapesInteractable]);
}

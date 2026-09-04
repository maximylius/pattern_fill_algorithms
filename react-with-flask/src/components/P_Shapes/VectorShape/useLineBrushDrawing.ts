import { useEffect } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { getPreparedTip, drawStyledLine, simplifyStrokeForFidelity, computeFinalScales, splitPathByAngle, applyJitterFilter, type JitterFilterState } from '../utils/line-polygon';
import type { LinePenOptions } from '../utils/line-polygon';
import { createSvgShape, backendPolygonsToRings } from './svg_shape';
import { getPathBoundingBox, getShapeBoundingBox, boundingBoxesIntersect } from './shapeGeometry';
import { perfFetch } from '../../../utils/perf';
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
    /** ROADMAP: starting a brush stroke without holding Shift should drop whatever was previously
     *  selected, same as every other drawing tool's implicit "starting a new thing deselects the
     *  old thing" convention -- previously nothing here ever touched selection at all, so a prior
     *  selection just sat there stale through an entire unrelated brush stroke. */
    setSelectedShapeIds: (updater: SelectedShapeEntry[] | ((prev: SelectedShapeEntry[]) => SelectedShapeEntry[])) => void;
}

/** Owns the draw-brush ("draw-brush", freehand drag) / click-brush ("click-brush", click to add
 *  points) line-drawing tool: live cursor tip preview, drag/click point collection, backend
 *  smoothing on finish, and substract-mode hole cutting. Extracted verbatim from P_Shapes.tsx. */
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
        // FROZEN prefix (the real fix for "lag increases with stroke length", replacing the
        // adaptive-throttle band-aid below): anything older than `now - taperEnd` can NEVER change
        // width again -- end-taper's own `remainingToEnd/taperEndMs` term saturates at 1 forever
        // once a point falls that far behind the current tip, and nothing else in the width curve
        // depends on anything beyond the immediately-adjacent point. So once a chunk of points is
        // that old, its swept polygon is computed ONCE and never touched again -- appended as an
        // additional closed subpath ("M...Z M...Z...", same multi-subpath convention this codebase
        // already uses for dashed lines) onto this path's own `d` -- while `previewPath` above
        // shrinks to only ever cover the small LIVE trailing window that can still change. This
        // turns the live-preview cost from "O(whole stroke) every frame" into "O(bounded recent
        // window) every frame, plus one O(chunk) freeze operation every so often" -- bounded
        // per-frame cost regardless of how long the stroke gets, not just a slower climb.
        // BUG FIX (visible darker live window vs. the stale/frozen part -- "just believe me, I keep
        // seeing it"): frozenPath and previewPath used to be TWO SEPARATE <path> elements sharing
        // one parent <g style="opacity:0.6">, on the theory that group-level opacity composites
        // overlapping same-color siblings together at full strength BEFORE the group's own 0.6 is
        // applied once -- verified live that this WAS set up correctly (both paths reported their
        // own opacity as 1, only the shared group had opacity 0.6). Even so, merged them into ONE
        // single <path> anyway (frozenD and the live window's own `d` concatenated into one string,
        // see the end of runPreviewRedraw below) with opacity applied directly to it: this removes
        // every possible way for the frozen and live pieces (or the live window's own multiple
        // sub-polygons) to visually double-blend against each other, regardless of which exact
        // mechanism was actually responsible -- there is now only ever ONE fill operation, full
        // stop, so there is nothing left FOR two overlapping opacities to stack on top of.
        let frozenD = '';
        let frozenUpToIndex = 0;
        // Ghost reference overlay showing what the CURRENT width would be with end-taper forced to
        // 0 -- end-taper can only ever be a guess during live preview (the true end isn't known
        // until you release), so the live tip always looks thinner than it might end up being if
        // you keep drawing. This second, fainter path shows "the width right now, ignoring the
        // possibility this is the end" alongside the real (tapered) preview, so it's visually
        // obvious which parts of what you're seeing are temporary vs. pressure-driven. Only
        // created/shown while `taperEnd > 0` -- with taper off there's nothing to disambiguate.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let previewNoTaperPath: any = null;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let tipPreviewCursor: any = null;
        let points: Point[] = [];
        let timestamps: number[] = [];
        let t0 = 0;
        // Live jitter filter state (see LinePenOptions.jitterFilterMs's own doc comment) -- an
        // exponential low-pass applied to EVERY raw mousemove sample (not just the ones that clear
        // the point-capture distance below), so its effective smoothing strength is continuous and
        // consistent regardless of how sparsely/densely real mousemove events happen to arrive.
        const jitterState: JitterFilterState = { filteredPt: null, lastFilterTime: 0 };
        // Throttle for the EXPENSIVE part of the live preview only (recomputing the whole stroke's
        // polygon + rewriting the DOM path's `d` attribute) -- `drawStyledLine` rebuilds the full
        // outline from every point captured SO FAR on every call, so doing it on every single
        // mousemove makes a long stroke's live-preview cost grow quadratically over the gesture
        // even though the final commit is one cheap O(n) pass. The cursor reticle above is cheap
        // (fixed cost regardless of stroke length) and stays unthrottled so it never visibly lags
        // the real mouse position; only this redraw is capped.
        // BUG FIX ("lag increases the longer the line becomes"): a FIXED 32ms cap only bounds how
        // OFTEN the expensive recompute runs -- it doesn't stop each individual recompute from
        // getting slower as the stroke grows (still one O(n) pass over every captured point every
        // time), so total redraw cost per second kept climbing anyway as n grew. This isn't a full
        // fix (that's the still-open incremental/append-only preview in ROADMAP -- extending the
        // previous frame's own geometry by just the new segment instead of recomputing everything),
        // but adaptively widening the throttle interval as the point count grows keeps the redraw
        // RATE falling as each redraw gets more expensive, so total CPU spent per second stays
        // roughly bounded instead of climbing without limit -- trades frame rate for the stroke
        // never fully catching up to the cursor, which reads as "consistently smooth but slightly
        // coarser for a long stroke" rather than "gets worse and worse the longer I keep drawing".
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

        // A fixed number of physical SCREEN pixels of mouse movement between captured points --
        // NOT a fixed SVG-unit distance (the old `> 3` check below) -- since the screen-CTM's own
        // scale changes with zoom, a fixed SVG-unit threshold means the SAME physical mouse motion
        // gets sampled far too sparsely when zoomed in (many more screen pixels needed to cross 3
        // SVG units -> visibly blocky corners despite being zoomed in for detail) and far too
        // densely when zoomed out (each screen pixel already spans many SVG units, so the bar
        // clears almost immediately -- wasted points/CPU for no visual gain). `getScreenCTM`'s own
        // `a`/`b` components give the true uniform screen-pixels-per-SVG-unit scale (matches how
        // `getCoords` above already inverts the same matrix), so dividing the desired physical
        // pixel spacing by it keeps the captured point DENSITY on screen constant across zoom
        // levels, same physical sampling resolution whether zoomed in or out.
        const MIN_CAPTURE_SCREEN_PX = 3;
        // Tiny SVG-space epsilon just to skip pushing an exact-duplicate final point on release --
        // dedupePath (line-polygon.ts) also guards against near-zero segments downstream, this just
        // avoids adding a redundant point in the common case where the release coordinate already
        // matches the last captured one closely.
        const MIN_SEGMENT_DIST_PUSH = 1e-3;
        const minCaptureSvgDist = (): number => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const ctm = svgEl.getScreenCTM();
            const scale = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
            return MIN_CAPTURE_SCREEN_PX / (scale || 1);
        };

        // ROADMAP ("the grey preview of the brush shall not disappear at once but rather fade out
        // over 0.5sec when being removed"): tried fading THIS element out (a `.fade-out-preview`
        // class + `@keyframes`, the same convention `.fade-out`/`fadeOutSubstractShape` already
        // use elsewhere) -- verified live that the class/animation DID get applied correctly, but
        // something else in the app sweeps/redraws the drawing area's children right after the
        // real committed shape is created, tearing this node out mid-animation regardless of its
        // own scheduled removal timer, so the fade itself never actually got to play. Solved
        // differently instead: the newly-created REAL shape fades IN from the preview's own
        // opacity (see its own `fade-in-new-brush-shape` class, index.css) -- that operates on the
        // shape that's actually supposed to persist, so it can't be swept away mid-animation the
        // same way. This function stays a plain, honest instant removal.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const removePreview = (el: any) => { el?.remove(); };

        // Redraws the live preview (frozen prefix + live window + no-taper ghost) for a given
        // (points, timestamps) pair -- extracted so both the normal per-mousemove path AND the
        // pause-debounce below (which needs to redraw using a LOCALLY-extended last timestamp,
        // without touching the real captured arrays) share the exact same logic.
        const runPreviewRedraw = (currentPts: Point[], currentTs: number[]) => {
            if (!previewPath || currentPts.length === 0) return;
            const opts = linePenOptionsRef.current;

            // The live/settled boundary: anything older than `now - liveWindowMs` can never change
            // width again (see frozenPath's own doc comment) -- sized off taperEnd since that's the
            // only reason an old point would ever need touching again (with a floor so a very
            // short/zero taperEnd still keeps a small join-continuity margin).
            const taperEndMs = (opts.taperEnd || 0) * 1000;
            const liveWindowMs = Math.max(taperEndMs * 2, 300);
            const nowTs = currentTs[currentTs.length - 1];
            const liveCutoffTs = nowTs - liveWindowMs;
            let liveStart = currentTs.length - 1;
            while (liveStart > 0 && currentTs[liveStart - 1] > liveCutoffTs) liveStart--;

            // Width curve over the FULL true-timestamped stroke -- cheap (array maps only, no
            // tip/hull geometry), computed once and sliced below for both the freeze chunk and the
            // live window, so taperStart is always correctly respected regardless of how far into
            // the stroke we are (see the earlier taperStart bug fix for why slicing a precomputed
            // full curve is required, not re-deriving taper locally per chunk).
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
                    // Multi-subpath "d" (same convention already used for dashed lines) -- each
                    // frozen chunk is its OWN closed shape, appended and never touched again. A few
                    // points of OVERLAP with the neighboring chunk/live-window (FREEZE_OVERLAP)
                    // hides any minor seam mismatch under opaque same-color fill rather than
                    // needing pixel-exact edge alignment between independently-computed pieces --
                    // now that frozen+live share one path/one fill (see the doc comment above
                    // frozenD's declaration), this overlap can never visibly double-blend either
                    // way, so there's no reason to shrink it back down.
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
            // ONE combined `d` (frozen prefix + live window) on the ONE path element -- see the
            // doc comment above frozenD's declaration for why this replaced two separate elements.
            previewPath.attr('d', frozenD + (frozenD && liveD ? ' ' : '') + liveD);

            // No-taper ghost reference (see previewNoTaperPath's own doc comment) -- only while
            // end-taper is actually configured; nothing to disambiguate with it off. Uses the SAME
            // live window as the main preview above (already the exact bounded region where
            // taper-on vs taper-off can differ at all), just with taperEnd forced to 0 in its own
            // sliced curve.
            if (opts.taperEnd > 0 && shapeType === 'draw-brush') {
                if (!previewNoTaperPath) {
                    // Same fill (and `line-preview` CSS class, so it inherits the real preview
                    // color) as the main preview, just a lighter/more transparent shade and
                    // placed behind it -- a filled ghost of what the width would be, not a
                    // dashed outline.
                    previewNoTaperPath = drawInstance.current!.path("").addClass('line-preview').opacity(0.25).attr('style', 'pointer-events: none').back();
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

        // Pause debounce (ROADMAP: "taper-end preview should keep updating even when the mouse
        // stops moving, not just on mousemove"): every mousemove resets this timer; if it fires
        // (no movement for PAUSE_DEBOUNCE_MS), redraw ONCE using a LOCALLY-extended last timestamp
        // (real elapsed time up to "now", not a new point) -- reflects that time keeps passing even
        // while stationary (the last real segment reads as very slow, and older points fall further
        // outside the trailing end-taper window) without ever touching the real captured arrays, so
        // a pause never leaves a lingering artifact in the final committed shape. Re-arms itself
        // while the pause continues (each firing schedules the next one) so a LONG pause keeps
        // updating as the end-taper window keeps evolving -- but only until the pause itself has
        // exceeded `taperEnd`, at which point the trailing window is fully resolved and further
        // redraws would be identical to the last one; stopping there means an indefinitely long
        // pause (mouse held down, user steps away) costs nothing beyond that point, not a
        // forever-repeating timer. A few redraws over a fraction of a second is essentially free --
        // the only real cost is the redraw itself, same as any other frame's.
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
                // Keep re-arming only while the end-taper window is still actively evolving --
                // once the pause itself exceeds it, nothing further would change.
                if (pausedForMs < opts.taperEnd * 1000) pauseTimeoutId = setTimeout(tick, PAUSE_DEBOUNCE_MS);
                else pauseTimeoutId = null;
            };
            pauseTimeoutId = setTimeout(tick, PAUSE_DEBOUNCE_MS);
        };

        // --- Cursor & Preview Update ---
        const handleMouseMove = (e: MouseEvent) => {
            const rawPt = getCoords(e);
            const opts = linePenOptionsRef.current;
            const { tipPoints } = getPreparedTip(opts, tipCacheRef);

            // Jitter filter: exponential low-pass on the raw sample, time-constant `jitterFilterMs`
            // (0 = off, use raw as-is). `jitterState.filteredPt` starts equal to the true mousedown
            // position (set in handleMouseDown), so the stroke's start is never itself lagged/
            // smoothed away. Shared with Outline/Vector Path's own drag capture now (see
            // `applyJitterFilter`'s own doc comment in line-polygon.ts) -- same mechanism, same
            // `linePenOptions.jitterFilterMs` value, not a parallel/duplicated implementation.
            const pt = shapeType === 'draw-brush' ? applyJitterFilter(rawPt, jitterState, opts.jitterFilterMs) : rawPt;

            // Gelber Cursor -- ALWAYS follows the true raw mouse position, never the jitter-filtered
            // one. The jitter filter exists to smooth the CAPTURED STROKE data; this cursor is just
            // an aiming reticle showing where the tip currently is, and a reticle that visibly lags
            // behind your actual mouse position (rather than the stroke it leaves behind trailing
            // slightly, which IS the intended effect) reads as a bug/performance problem, not
            // smoothing -- confirmed by the "only while actively drawing" symptom this was reported
            // with, since `pt` only diverges from `rawPt` during an active draw-brush stroke.
            if (!tipPreviewCursor) {
                // TODO move the styling in index.css
                tipPreviewCursor = drawInstance.current!.polygon(tipPoints).fill('rgba(255, 255, 0, 0.5)').stroke({ color: '#ffd700', width: 1 }).attr('style', 'pointer-events: none');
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
            previewPath = drawInstance.current!.path("").opacity(0.6).addClass(substractMode ? 'substract-shape line-preview' : 'line-preview').attr('style', 'pointer-events: none').back();
        };

        const handleClick = (e: MouseEvent) => {
            if (shapeType !== 'click-brush' || e.button !== 0 || isPanning) return;
            if (points.length === 0) {
                if (!e.shiftKey) setSelectedShapeIds([]);
                drawingArea.style.setProperty('pointer-events', 'none');
                t0 = Date.now();
                if (previewPath) { previewPath.remove(); previewPath = null; }
                previewPath = drawInstance.current!.path("").opacity(0.6).addClass(substractMode ? 'substract-shape  line-preview' : 'line-preview').attr('style', 'pointer-events: none').back();
            }
            points.push(getCoords(e));
            timestamps.push(Date.now() - t0);
        };

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const finishDrawing = async (e: MouseEvent, rawPts: Point[], rawTs: number[], startT: number, preview: any) => {
            drawingArea.style.setProperty('pointer-events', shapesInteractable ? 'auto' : 'none');
            const opts = linePenOptionsRef.current;
            // Reduce point count without losing width fidelity -- see simplifyStrokeForFidelity's
            // own doc comment. The width/taper curve is computed once against the FULL raw stream
            // (finalScales, returned index-aligned with the reduced points/timestamps below) and
            // threaded through to drawStyledLine via __precomputedFinalScales so it never gets
            // recomputed from the now-sparser survivors alone.
            const { points: pts, timestamps: ts, finalScales } = simplifyStrokeForFidelity(rawPts, rawTs, opts, opts.shapeAngleToleranceDeg);
            const polyPts = drawStyledLine(pts, ts, { ...opts, __precomputedFinalScales: finalScales }, tipCacheRef);

            // what does this next line try to prevent?
            if (!polyPts.some(p => p.length >= 3)) {
                preview?.remove(); return;
            }
            let rings: ShapeRings = polyPts.map(pts => ({ exterior: pts, holes: [] as Point[][] }));
            {
                try {
                    const width = opts.penScaleX * 2;
                    // BUG FIX/REVERT ("segmentation is confirmed the culprit [for corner cuts],
                    // and aside from that bug it does not even reliably achieve avoiding unwanted
                    // closing in a U-shape either"): originally on by default (split the stroke
                    // into per-segment polygons at sharp turns, opening each independently, to
                    // preserve genuinely sharp corners). Live-tested and confirmed: the
                    // closing->opening switch ALONE (erode-then-dilate, api.py's open_geom) already
                    // keeps a U's notch open with NO segmentation at all -- erosion-first can never
                    // bridge a gap it wasn't already touching, regardless of segmentation.
                    // Segmentation's only remaining purpose (preserving sharp corners) doesn't
                    // justify its confirmed cost (the corner-cut bug), so it's now OFF by default
                    // -- an explicit opt-in experimental toggle (see editorStore.ts's own comment)
                    // instead of an on-by-default feature with an opt-out debug flag.
                    const segments = useEditorStore.getState().enableBrushCornerSegmentation
                        ? splitPathByAngle(pts, 45)
                        : [[0, pts.length - 1]] as [number, number][];
                    // BUG FIX ("outer arc of a U gets cut at corners, inner curve is fine"):
                    // each segment's own stroke polygon has a genuinely FLAT, uncapped end at an
                    // internal split boundary (roundStart/roundEnd below), since that boundary
                    // isn't a real stroke end -- but api.py's `open_geom` (erode-then-dilate) has
                    // no way to know that; it treats that flat cut as a real polygon edge and can
                    // erode/round it, most visibly on the CONVEX (outward-curving) side where a
                    // smoothly-continuing arc gets artificially interrupted by the cut. Extending
                    // each segment's own point range a few points INTO each neighbor before
                    // stroking it (independent of where the two segments' "official" boundary is)
                    // means the erosion artifact at this segment's own cut now falls well inside
                    // the neighboring segment's own un-affected mid-segment coverage -- since all
                    // segments get unioned back together server-side, that neighbor's correctly-
                    // shaped geometry there "heals" the notch. `roundStart`/`roundEnd` still key
                    // off the TRUE first/last segment (unaffected by this overlap), so real caps
                    // still only ever appear at the actual stroke ends.
                    const SEGMENT_OVERLAP_POINTS = 4;
                    // BUG FIX ("still closing the U" -- the real cause this time, unrelated to
                    // opening vs. closing): without an explicit roundStart/roundEnd override,
                    // EVERY segment got a full round cap at BOTH its ends, including internal
                    // split points that are just a continuation of the same stroke, not a true
                    // start/end. A cap near the top of one arm bulges sideways into the U's own
                    // notch, and the two arms' caps overlap there -- visible even with smoothing
                    // OFF entirely (verified live: no segmentation happens when smoothOnCreate is
                    // off, and THAT render showed a much cleaner, mostly-open notch, proving the
                    // extra material was coming from segment caps, not the filter). Only the FIRST
                    // segment's start and the LAST segment's end are true stroke ends and should
                    // get a real cap; every internal split boundary must be flat, matching exactly
                    // how the live-preview's frozen-chunk code already handles this same situation.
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

            // The visible "not an instant pop" transition is now the real shape's own fade-IN
            // (see the `fade-in-new-brush-shape` class added below) -- see removePreview's own
            // doc comment for why fading THIS element out instead didn't work.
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
                // BUG FIX (verified live: the preview's OWN fade-out never actually got to play --
                // something else in the app sweeps/redraws the drawing area's children right after
                // a new shape commits, tearing the still-fading preview node out mid-animation
                // regardless of its own scheduled removal timer). Fading the REAL, PERSISTED shape
                // IN instead (rather than fading the doomed preview OUT) sidesteps that entirely,
                // since it operates on the shape that's supposed to survive anyway. Starts at the
                // preview's own 0.6 opacity so there's no visible jump at the handoff moment, then
                // settles to full opacity over the same 500ms.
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
            // The jitter filter above lags behind the true cursor position by design -- without
            // this, releasing the mouse mid-motion would end the stroke short of where the cursor
            // actually stopped. Snap to the TRUE (unfiltered) release position as the final point.
            if (points.length > 0) {
                const rawEnd = getCoords(e);
                const last = points[points.length - 1];
                const dist = Math.hypot(rawEnd[0] - last[0], rawEnd[1] - last[1]);
                if (dist > MIN_SEGMENT_DIST_PUSH) {
                    // BUG FIX ("the very end of the stroke gets wider even without slowing down"):
                    // this used to timestamp the snapped point with the ACTUAL wall-clock mouseup
                    // time. Any delay between the cursor physically stopping and the button-release
                    // event actually firing (input latency, or just the natural half-beat of lifting
                    // a finger/mouse button) gets read as "moved this tiny distance over an unusually
                    // long time" -- an artificially slow speed the pressure curve reads as "widen",
                    // even though nothing about the real drawing motion was actually slower there.
                    // Extrapolate a timestamp from the stroke's own recent pace instead of trusting
                    // the delayed wall-clock event time, so this synthetic closing point doesn't
                    // inject a spurious slowdown reading.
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

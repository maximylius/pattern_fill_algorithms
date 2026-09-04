import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { allExteriorPoints, cloneRings, transformRings } from '../VectorShape/svg_shape';
import { rotatePointsAround, getOriginForPoints, updateBboxOverlayDom } from './transformMath';
import { snapPointToGrid } from '../utils/snapToGrid';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeId, ShapeRings, ShapeRecord, ShapesDict, ShapeObjItem, ShapeOriginData,
    SelectedShapeEntry,
} from '../../../types';
type Bbox = { minX: number; maxX: number; minY: number; maxY: number };
type BboxDrag = { corner: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w'; startX: number; startY: number; startBbox: Bbox };
type TransformDrag = { kind: 'rotate' | 'skew' | 'buffer'; startX: number; startY: number; centerX: number; centerY: number };
type PivotDrag = { kind: 'rotate' | 'skew' };

export interface UseTransformHandlesArgs {
    selectedShapeIds: SelectedShapeEntry[];
    shapesInteractable: boolean;
    drawingAreaRef: RefObject<HTMLDivElement | null>;
    drawInstance: RefObject<Svg | null>;
    shapes: ShapesDict;
    shapesRef: RefObject<ShapesDict>;
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    draggingPoints: { current: boolean };
    draggingBodyRef: RefObject<boolean>;
    lastBodyCoordsRef: RefObject<Point | null>;
    bodyDragOriginalRingsRef: RefObject<Record<ShapeId, ShapeRings>>;
    preVertexDragSnapshotRef: RefObject<Record<ShapeId, ShapeRings>>;
    transformDragRef: RefObject<TransformDrag | null>;
    pivotDragRef: RefObject<PivotDrag | null>;
    pivotDragLastPosRef: RefObject<[number, number] | null>;
    bboxDragRef: RefObject<BboxDrag | null>;
    /** Live per-frame corner/edge-resize preview -- a ref, not state (see P_Shapes.tsx's own
     *  declaration comment for why: the state version forced a full P_Shapes re-render on every
     *  drag pixel). `processBboxDrag` writes here and pushes the same numbers straight into the
     *  SVG DOM via `updateBboxOverlayDom`. The real `bboxDragPreview` STATE still exists in
     *  P_Shapes.tsx (as `BoundingBoxOverlay`'s `dragPreview` prop, for the buffer handle's own
     *  much-lower-frequency preview) but isn't needed by this hook at all anymore. */
    bboxDragPreviewRef: RefObject<Bbox | null>;
    bboxOriginalRingsRef: RefObject<Record<ShapeId, ShapeRings>>;
    transformOriginalRingsRef: RefObject<Record<ShapeId, ShapeRings>>;
    resolvedRotatePivotRef: RefObject<[number, number] | null>;
    resolvedSkewPivotRef: RefObject<[number, number] | null>;
    rebuildModuleShapeWithOpRef: RefObject<((id: ShapeId, operation: 'rotate' | 'scale' | 'skew', params: Record<string, unknown>) => void) | null>;
    handleBufferSelectedRef: RefObject<((distance: number) => void) | null>;
    setGhostPolygons: (polys: number[][][][] | null) => void;
    setBboxDragPreview: (bbox: Bbox | null) => void;
    setActiveTransformHandle: (handle: 'rotate' | 'skew' | 'buffer' | null) => void;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    updateShapes: (records: ShapeRecord[], mode: 'undo' | 'redo') => void;
    sendSvgToBackend: (items: ShapeObjItem[]) => void;
    ringsAreEqual: (a: ShapeRings, b: ShapeRings) => boolean;
}

/** Owns rotate/skew/buffer transform-handle dragging, pivot-marker dragging, bbox corner/edge
 *  resize dragging, selected-shape body dragging, and vertex dragging -- the entire "drag a
 *  handle on the canvas" interaction system. Extracted verbatim from P_Shapes.tsx's single large
 *  "handle drag" useEffect; every external reference the body makes is threaded through as one
 *  of this hook's args rather than redesigned, so behavior is unchanged. */
export function useTransformHandles(args: UseTransformHandlesArgs) {
    const {
        selectedShapeIds, shapesInteractable, drawingAreaRef, drawInstance, shapes, shapesRef,
        elementToShapeIdRef, draggingPoints, draggingBodyRef, lastBodyCoordsRef,
        bodyDragOriginalRingsRef, preVertexDragSnapshotRef, transformDragRef, pivotDragRef,
        pivotDragLastPosRef, bboxDragRef,
        bboxDragPreviewRef, bboxOriginalRingsRef,
        transformOriginalRingsRef,
        resolvedRotatePivotRef, resolvedSkewPivotRef, rebuildModuleShapeWithOpRef,
        handleBufferSelectedRef, setGhostPolygons,
        setBboxDragPreview, setActiveTransformHandle, setShapes,
        updateShapes, sendSvgToBackend, ringsAreEqual,
    } = args;
    // Purely internal bookkeeping for this hook's own rAF-throttled drag-move handlers (last raw
    // mouse event + pending rAF id, per drag kind) -- previously threaded in from P_Shapes.tsx as
    // args even though nothing outside this hook ever read them (confirmed by grep: each appeared
    // only in its own P_Shapes.tsx declaration + this hook's call site). Owning them here directly
    // is a pure narrowing of this hook's already-large arg list, not a behavior change.
    const pivotLastMouseEventRef = useRef<MouseEvent | null>(null);
    const pivotRafIdRef = useRef<number | null>(null);
    const bboxLastMouseEventRef = useRef<MouseEvent | null>(null);
    const bboxRafIdRef = useRef<number | null>(null);
    const transformLastMouseEventRef = useRef<MouseEvent | null>(null);
    const transformRafIdRef = useRef<number | null>(null);

    useEffect(() => {
        if (selectedShapeIds.length === 0) return;
        if (!shapesInteractable) return;
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            // ROADMAP ("snap to grid ... maybe also with bbox scale handles and shape moving"):
            // covers vertex-drag and whole-shape body-drag (both funnel through this shared
            // getCoords) -- bbox corner/edge resize uses its own separate coordinate path
            // (`processBboxDrag`'s live rAF-throttled direct-DOM preview) and isn't snapped here.
            return snapPointToGrid([svgP.x, svgP.y]);
        };

        const lastCoords: [number | null, number | null] = [null, null];

        const handleMouseDown = (e: MouseEvent) => {
            const target = e.target as Element;
            if (target instanceof SVGCircleElement && target.classList.contains('selected-vertex')) {
                e.preventDefault();
                // Save pre-drag snapshot for state finalization
                preVertexDragSnapshotRef.current = {};
                for (const [shapeId, , ptids] of useEditorStore.getState().selectedShapeIds) {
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
                // Body drag: detect via elementToShapeIdRef
                const targetId = elementToShapeIdRef.current.get(e.target as object);
                const isSelected = targetId !== undefined && selectedShapeIds.some(([id]) => id === targetId);
                if (isSelected) {
                    e.preventDefault();
                    draggingBodyRef.current = true;
                    lastBodyCoordsRef.current = getCoords(e);
                    bodyDragOriginalRingsRef.current = {};
                    for (const [shapeId] of selectedShapeIds) {
                        const shape = shapesRef.current[shapeId];
                        if (shape) bodyDragOriginalRingsRef.current[shapeId] = cloneRings(shape.shapeInstance.rings);
                    }
                }
            }
        };

        /** Screen-space buffer-handle drag distance converted to SVG units, via the same
         *  getScreenCTM().inverse() mapping processTransformDrag/the mouseup finalize both need —
         *  correct regardless of zoom/pan. Dragging up = positive (outward) buffer. */
        const computeBufferDragDistance = (drag: { startX: number; startY: number }, curClientX: number, curClientY: number): number => {
            const svgEl = drawInstance.current?.node as SVGSVGElement;
            const ctm = svgEl?.getScreenCTM();
            if (!ctm) return 0;
            const inv = ctm.inverse();
            const toSvgPt = (clientX: number, clientY: number) => {
                const pt = svgEl.createSVGPoint();
                pt.x = clientX; pt.y = clientY;
                return pt.matrixTransform(inv);
            };
            const start = toSvgPt(drag.startX, drag.startY);
            const end = toSvgPt(curClientX, curClientY);
            return start.y - end.y;
        };

        // Throttles the periodic buffer-preview backend call (roundtrip cost means this can't run
        // every mousemove/rAF frame like rotate/skew's live .plot() does) — at most once every
        // 200ms, and never a second request while one's still in flight.
        let bufferPreviewInFlight = false;
        let bufferPreviewLastFetchTime = 0;
        const maybeFetchBufferPreview = (distance: number) => {
            if (Math.abs(distance) < 0.5) { setGhostPolygons(null); setBboxDragPreview(null); return; }
            const now = performance.now();
            if (bufferPreviewInFlight || now - bufferPreviewLastFetchTime < 200) return;
            bufferPreviewLastFetchTime = now;
            bufferPreviewInFlight = true;
            const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapesRef.current);
            const shapesData = ids.map(id => ({
                id, rings: shapesRef.current[id].shapeInstance.rings.map(({ exterior, holes }) => [exterior, ...holes]),
            }));
            fetch('/api/shapes/transform', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ operation: 'buffer', shapes: shapesData, kwargs: { distance } }),
            })
                .then(r => r.json())
                .then((data: { shapes?: { id: string; polygons: number[][][][] }[] }) => {
                    // Drag may have ended (or moved past the throttle window) while this was in
                    // flight — only apply if a buffer drag is still actually in progress.
                    if (!transformDragRef.current || transformDragRef.current.kind !== 'buffer') return;
                    const allPolys = (data.shapes ?? []).flatMap(s => s.polygons ?? []);
                    setGhostPolygons(allPolys.length ? allPolys : null);
                    if (allPolys.length === 0) { setBboxDragPreview(null); return; }
                    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                    for (const poly of allPolys) for (const ring of poly) for (const [x, y] of ring) {
                        if (x < minX) minX = x; if (x > maxX) maxX = x;
                        if (y < minY) minY = y; if (y > maxY) maxY = y;
                    }
                    if (minX !== Infinity) setBboxDragPreview({ minX, maxX, minY, maxY });
                })
                // Deliberately not surfaced via setApiError: this fires on every drag-throttle
                // tick during a live buffer-handle drag (up to 5x/sec), not a discrete user action —
                // a transient failure just means the ghost preview doesn't update for that tick;
                // the drag itself isn't blocked and the next tick retries.
                .catch(err => console.error('Buffer preview failed:', err))
                .finally(() => { bufferPreviewInFlight = false; });
        };

        /** Per-shape centroid of a ShapeRings — used as the rotate/skew pivot. */
        const ringsCentroid = (rings: ShapeRings): [number, number] => {
            const pts = rings.flatMap(r => r.exterior);
            if (pts.length === 0) return [0, 0];
            const cx = pts.reduce((s, [x]) => s + x, 0) / pts.length;
            const cy = pts.reduce((s, [, y]) => s + y, 0) / pts.length;
            return [cx, cy];
        };

        const processTransformDrag = (e: MouseEvent) => {
            const drag = transformDragRef.current;
            if (!drag) return;
            if (drag.kind === 'buffer') {
                // No live .plot() preview (that's rotate/skew below) — a periodic (throttled)
                // backend round-trip instead, rendered via the shared ghost-overlay mechanism.
                // The shape itself is only actually mutated once, on mouseup.
                maybeFetchBufferPreview(computeBufferDragDistance(drag, e.clientX, e.clientY));
                return;
            }
            const svgEl = drawInstance.current?.node as SVGSVGElement;
            if (!svgEl) return;
            const ctm = svgEl.getScreenCTM();
            if (!ctm) return;
            const inv = ctm.inverse();
            const toSvg = (clientX: number, clientY: number) => {
                const pt = svgEl.createSVGPoint();
                pt.x = clientX; pt.y = clientY;
                return pt.matrixTransform(inv);
            };
            const start = toSvg(drag.startX, drag.startY);
            const cur = toSvg(e.clientX, e.clientY);

            // Live "turn-knob" feedback: the handle itself spins/tilts around its pivot in step
            // with the drag (on top of the shape already rotating/skewing live), set below and
            // applied to .transform-handle-inner after updateBboxOverlayDom. Cleared on mouseup.
            let handleTurnDeg: number | null = null;
            let turnPivot: [number, number] | null = null;

            if (drag.kind === 'rotate') {
                // Angle delta measured from the shared bbox center (where the handle is drawn).
                // The pivot each shape actually rotates AROUND respects rotCenterMode — same
                // resolution the props-panel Rotate button uses (handleRotateSelected) — so the
                // on-canvas handle and the PROPS rotate stay consistent. 'group' shares one pivot
                // (the selection's combined centroid) across every shape; 'shape' (the default)
                // and any unrecognized mode fall back to each shape's own centroid, unchanged
                // from before this mode-awareness was added.
                const startAngle = Math.atan2(start.y - drag.centerY, start.x - drag.centerX);
                const curAngle = Math.atan2(cur.y - drag.centerY, cur.x - drag.centerX);
                let deltaDeg = ((curAngle - startAngle) * 180) / Math.PI;
                // Shift snaps rotation to 45° steps (standard modifier convention in
                // design tools — Illustrator/Figma etc.), unsnapped by default.
                if (e.shiftKey) deltaDeg = Math.round(deltaDeg / 45) * 45;
                const mode = useEditorStore.getState().rotCenterMode;
                const ids = selectedShapeIds.map(([id]) => id).filter(id => transformOriginalRingsRef.current[id]);
                let groupPivot: [number, number] | null = null;
                if (mode === 'group' && ids.length > 1) {
                    const allPts = ids.flatMap(id => allExteriorPoints(transformOriginalRingsRef.current[id]));
                    if (allPts.length > 0) {
                        groupPivot = [
                            allPts.reduce((s, [x]) => s + x, 0) / allPts.length,
                            allPts.reduce((s, [, y]) => s + y, 0) / allPts.length,
                        ];
                    }
                }
                for (const shapeId of ids) {
                    const original = transformOriginalRingsRef.current[shapeId];
                    const shape = shapesRef.current[shapeId];
                    if (!original || !shape) continue;
                    let cx: number, cy: number;
                    if (groupPivot) {
                        [cx, cy] = groupPivot;
                    } else if (mode === 'origin') {
                        [cx, cy] = [0, 0];
                    } else if (mode === 'custom') {
                        [cx, cy] = useEditorStore.getState().customRotCenter;
                    } else if (mode === 'bottom-left' || mode === 'bottom-right' || mode === 'top-left' || mode === 'top-right') {
                        [cx, cy] = getOriginForPoints(allExteriorPoints(original), mode);
                    } else {
                        [cx, cy] = ringsCentroid(original);
                    }
                    const newRings: ShapeRings = original.map(r => ({
                        exterior: rotatePointsAround(r.exterior, deltaDeg, cx, cy),
                        holes: r.holes.map(h => rotatePointsAround(h, deltaDeg, cx, cy)),
                    }));
                    shape.shapeInstance.plot(newRings);
                }
                handleTurnDeg = deltaDeg;
                turnPivot = groupPivot ?? resolvedRotatePivotRef.current ?? [drag.centerX, drag.centerY];
            } else if (drag.kind === 'skew') {
                // ROADMAP: the angle should just track the mouse directly from the pivot, the same
                // way rotate's handle already works (atan2 from the pivot to the cursor, in SVG
                // world coords) -- no arbitrary sensitivity factor, and no dependency on zoom/scale
                // at all, since an angle between two points in the same coordinate space is
                // invariant to uniform scaling regardless of which consistent space you measure in.
                // The skew handle nominally hangs straight down from its pivot, so the angle is
                // measured from that "straight down" direction (atan2(dx, dy), not the more usual
                // atan2(dy, dx)) — dx=0 (cursor directly below pivot) is skewDeg=0, matching the
                // handle's rest position.
                const [px, py] = resolvedSkewPivotRef.current ?? [drag.centerX, drag.centerY];
                const skewDeg = Math.max(-80, Math.min(80, (Math.atan2(cur.x - px, cur.y - py) * 180) / Math.PI));
                const tanX = Math.tan((skewDeg * Math.PI) / 180);
                const cy = py;
                for (const [shapeId] of selectedShapeIds) {
                    const original = transformOriginalRingsRef.current[shapeId];
                    const shape = shapesRef.current[shapeId];
                    if (!original || !shape) continue;
                    const skewPts = (pts: Point[]) => pts.map(([x, y]) => [x + tanX * (y - cy), y] as Point);
                    const newRings: ShapeRings = original.map(r => ({
                        exterior: skewPts(r.exterior),
                        holes: r.holes.map(skewPts),
                    }));
                    shape.shapeInstance.plot(newRings);
                }
                // Negated: the skew handle sits BELOW the pivot (handleBottomY > pivot Y), and
                // SVG's rotate() is clockwise-positive, which swings a below-pivot point LEFT for
                // a positive angle — the opposite of the shape's own shear, where points below the
                // pivot move RIGHT for skewDeg > 0 (x' = x + tanX*(y-cy)). Negating makes the
                // handle track the same direction as the part of the shape nearest to it.
                handleTurnDeg = -skewDeg;
                turnPivot = resolvedSkewPivotRef.current ?? [drag.centerX, drag.centerY];
            }

            // Recompute the bbox from the just-applied live-preview geometry and push it straight
            // into the overlay's SVG attributes (bypassing setState/React entirely, same as the
            // shape's own .plot() calls above) so the handles follow the shape instead of staying
            // frozen. A React re-render per animation frame here was tried first and made the
            // whole (huge, ~5000-line) P_Shapes tree re-render on every mousemove during a drag,
            // which was slow enough to make the browser stop responding to further input mid-drag.
            let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
            for (const [shapeId] of selectedShapeIds) {
                const shape = shapesRef.current[shapeId];
                if (!shape) continue;
                for (const [x, y] of allExteriorPoints(shape.shapeInstance.rings)) {
                    pMinX = Math.min(pMinX, x); pMaxX = Math.max(pMaxX, x);
                    pMinY = Math.min(pMinY, y); pMaxY = Math.max(pMaxY, y);
                }
            }
            if (pMinX !== Infinity) updateBboxOverlayDom(svgEl, pMinX, pMaxX, pMinY, pMaxY, useEditorStore.getState().zoom);

            // Spin the handle itself around its pivot in step with the drag ("turn-knob" feedback,
            // requested on top of the shape already rotating/skewing live above). Applied to the
            // stick+hit-circle+symbol sub-group only — the pivot-line/marker are separate siblings
            // and must stay untouched, the pivot itself doesn't move just because the amount handle
            // is being dragged. Cleared on mouseup (see the drag-finalize handler).
            if (handleTurnDeg !== null && turnPivot) {
                const inner = svgEl.querySelector(`.transform-handle.${drag.kind} .transform-handle-inner`);
                inner?.setAttribute('transform', `rotate(${handleTurnDeg} ${turnPivot[0]} ${turnPivot[1]})`);
            }
        };

        /** Drags the rotate/skew pivot marker itself — repositions where that handle's transform
         *  is centered around, distinct from transformDragRef (which drives the rotate/skew
         *  amount via the main handle). Updates the marker + its line's far endpoint directly via
         *  setAttribute, same zero-React-render approach as the other live-preview drags; the
         *  final position is only committed to real state (customRotCenter/skewPivot) on mouseup. */
        const processPivotDrag = (e: MouseEvent) => {
            const drag = pivotDragRef.current;
            if (!drag) return;
            const svgEl = drawInstance.current?.node as SVGSVGElement;
            if (!svgEl) return;
            const ctm = svgEl.getScreenCTM();
            if (!ctm) return;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX; pt.y = e.clientY;
            const svgP = pt.matrixTransform(ctm.inverse());
            const group = svgEl.querySelector('.selected-shapes-bbox');
            const handleGroup = group?.querySelector(`.transform-handle.${drag.kind}`);
            const marker = handleGroup?.querySelector('.pivot-marker');
            if (marker) { marker.setAttribute('cx', String(svgP.x)); marker.setAttribute('cy', String(svgP.y)); }
            for (const cls of ['.pivot-line', '.pivot-line-hit']) {
                const line = handleGroup?.querySelector(cls);
                if (line) { line.setAttribute('x2', String(svgP.x)); line.setAttribute('y2', String(svgP.y)); }
            }
            pivotDragLastPosRef.current = [svgP.x, svgP.y];
        };

        const processBboxDrag = (e: MouseEvent) => {
            bboxRafIdRef.current = null;
            if (!bboxDragRef.current) return;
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

                // Corner dragging (all 4 corners)
                if (corner === 'nw' || corner === 'sw') {
                    if (newX < startBbox.maxX) newMinX = newX;
                    else { newMinX = startBbox.maxX; newMaxX = newX; }
                }
                if (corner === 'ne' || corner === 'se') {
                    if (newX > startBbox.minX) newMaxX = newX;
                    else { newMaxX = startBbox.minX; newMinX = newX; }
                }
                if (corner === 'nw' || corner === 'ne') {
                    if (newY < startBbox.maxY) newMinY = newY;
                    else { newMinY = startBbox.maxY; newMaxY = newY; }
                }
                if (corner === 'sw' || corner === 'se') {
                    if (newY > startBbox.minY) newMaxY = newY;
                    else { newMaxY = startBbox.minY; newMinY = newY; }
                }

                // Edge midpoint dragging (vertical stretching only)
                if (corner === 'n') {
                    if (newY < startBbox.maxY) newMinY = newY;
                    else { newMinY = startBbox.maxY; newMaxY = newY; }
                }
                if (corner === 's') {
                    if (newY > startBbox.minY) newMaxY = newY;
                    else { newMaxY = startBbox.minY; newMinY = newY; }
                }

                // Edge midpoint dragging (horizontal stretching only)
                if (corner === 'w') {
                    if (newX < startBbox.maxX) newMinX = newX;
                    else { newMinX = startBbox.maxX; newMaxX = newX; }
                }
                if (corner === 'e') {
                    if (newX > startBbox.minX) newMaxX = newX;
                    else { newMaxX = startBbox.minX; newMinX = newX; }
                }

                // Update drag preview -- ref write (no re-render) + direct DOM push, NOT setState.
                // See bboxDragPreviewRef's own doc comment for why: a React-state version of this
                // forced a full P_Shapes re-render on every mousemove pixel of the drag, exactly
                // the same pitfall the rotate/skew handles below already avoid via the identical
                // updateBboxOverlayDom technique.
                bboxDragPreviewRef.current = { minX: newMinX, maxX: newMaxX, minY: newMinY, maxY: newMaxY };
                if (svgEl) updateBboxOverlayDom(svgEl, newMinX, newMaxX, newMinY, newMaxY, useEditorStore.getState().zoom);

                // Apply transformation to shapes in real-time during drag
                const oldW = startBbox.maxX - startBbox.minX;
                const oldH = startBbox.maxY - startBbox.minY;
                const newW = newMaxX - newMinX || 1;
                const newH = newMaxY - newMinY || 1;

                const scaleX = newW / oldW;
                const scaleY = newH / oldH;

                // Determine anchor point
                let anchorX: number;
                let anchorY: number;

                if (corner === 'ne') {
                    anchorX = startBbox.minX;
                    anchorY = startBbox.maxY;
                } else if (corner === 'nw') {
                    anchorX = startBbox.maxX;
                    anchorY = startBbox.maxY;
                } else if (corner === 'sw') {
                    anchorX = startBbox.maxX;
                    anchorY = startBbox.minY;
                } else if (corner === 'se') {
                    anchorX = startBbox.minX;
                    anchorY = startBbox.minY;
                } else if (corner === 'n') {
                    anchorX = 0;
                    anchorY = startBbox.maxY;
                } else if (corner === 's') {
                    anchorX = 0;
                    anchorY = startBbox.minY;
                } else if (corner === 'e') {
                    anchorX = startBbox.minX;
                    anchorY = 0;
                } else {
                    anchorX = startBbox.maxX;
                    anchorY = 0;
                }

                const isHorizontalEdge = corner === 'e' || corner === 'w';
                const isVerticalEdge = corner === 'n' || corner === 's';

                for (const [shapeId] of selectedShapeIds) {
                    const shape = shapes[shapeId];
                    if (!shape) continue;

                    // Use original rings stored at drag start, not current (already-transformed) rings
                    const originalRings = bboxOriginalRingsRef.current[shapeId] || shape.shapeInstance.rings;

                    const newRings = originalRings.map(ring => ({
                        exterior: ring.exterior.map(([x, y]) => {
                            let transformedX = x;
                            let transformedY = y;

                            if (isHorizontalEdge) {
                                transformedX = anchorX + (x - anchorX) * scaleX;
                            } else if (isVerticalEdge) {
                                transformedY = anchorY + (y - anchorY) * scaleY;
                            } else {
                                transformedX = anchorX + (x - anchorX) * scaleX;
                                transformedY = anchorY + (y - anchorY) * scaleY;
                            }

                            return [transformedX, transformedY] as Point;
                        }),
                        holes: ring.holes.map(hole => hole.map(([x, y]) => {
                            let transformedX = x;
                            let transformedY = y;

                            if (isHorizontalEdge) {
                                transformedX = anchorX + (x - anchorX) * scaleX;
                            } else if (isVerticalEdge) {
                                transformedY = anchorY + (y - anchorY) * scaleY;
                            } else {
                                transformedX = anchorX + (x - anchorX) * scaleX;
                                transformedY = anchorY + (y - anchorY) * scaleY;
                            }

                            return [transformedX, transformedY] as Point;
                        })),
                    }));

                    shape.shapeInstance.plot(newRings);
                }
                return;
        };

        const handleMouseMove = (e: MouseEvent) => {
            if (pivotDragRef.current) {
                pivotLastMouseEventRef.current = e;
                if (pivotRafIdRef.current === null) {
                    pivotRafIdRef.current = requestAnimationFrame(() => {
                        pivotRafIdRef.current = null;
                        const savedE = pivotLastMouseEventRef.current;
                        if (savedE) processPivotDrag(savedE);
                    });
                }
                return;
            }
            // Handle bounding box corner/edge dragging for scaling/flipping
            if (bboxDragRef.current) {
                bboxLastMouseEventRef.current = e;
                if (bboxRafIdRef.current === null) {
                    bboxRafIdRef.current = requestAnimationFrame(() => {
                        const savedE = bboxLastMouseEventRef.current;
                        if (savedE) processBboxDrag(savedE);
                    });
                }
                return;
            }
            // Rotate/skew handles live-preview via direct .plot(); buffer instead gets a
            // throttled backend-round-trip preview (see maybeFetchBufferPreview) since it can't
            // run every frame. All three only actually apply their change on mouseup.
            if (transformDragRef.current) {
                transformLastMouseEventRef.current = e;
                if (transformRafIdRef.current === null) {
                    transformRafIdRef.current = requestAnimationFrame(() => {
                        transformRafIdRef.current = null;
                        const savedE = transformLastMouseEventRef.current;
                        if (savedE) processTransformDrag(savedE);
                    });
                }
                return;
            }
            if (draggingBodyRef.current && lastBodyCoordsRef.current) {
                const [curX, curY] = getCoords(e);
                const [lastX, lastY] = lastBodyCoordsRef.current;
                const [dx, dy] = [curX - lastX, curY - lastY];
                for (const [shapeId] of selectedShapeIds) {
                    const shape = shapes[shapeId];
                    if (!shape) continue;
                    shape.shapeInstance.plot(transformRings(shape.shapeInstance.rings, ([x, y]) => [x + dx, y + dy]));
                }
                lastBodyCoordsRef.current = [curX, curY];
                return;
            }
            if (!draggingPoints.current) return;
            const [lastX, lastY] = lastCoords;
            if (lastX === null || lastY === null) return;
            const [currentX, currentY] = getCoords(e);
            const [difX, difY] = [currentX - lastX, currentY - lastY];
            for (const [shapeId, _pts, ptids] of selectedShapeIds) {
                if (shapeId in shapes) {
                    const curRings = shapes[shapeId].shapeInstance.rings;
                    const newRings: ShapeRings = [{
                        exterior: curRings[0].exterior.map(([x, y], ptid) =>
                            ptids.includes(ptid) ? [x + difX, y + difY] as Point : [x, y] as Point
                        ),
                        holes: curRings[0].holes,
                    }];
                    shapes[shapeId].shapeInstance.plot(newRings);
                }
            }
            lastCoords[0] = currentX;
            lastCoords[1] = currentY;
        };

        const handleMouseUp = (_e: MouseEvent) => {
            // Finalize a pivot-marker drag: commit the last imperatively-tracked position into
            // real state. Only now (not per-frame) since this doesn't need to be undo-tracked —
            // it's a tool setting, not a shape edit — so a plain setState is cheap here.
            if (pivotDragRef.current) {
                const { kind } = pivotDragRef.current;
                const pos = pivotDragLastPosRef.current;
                if (pos) {
                    if (kind === 'rotate') {
                        useEditorStore.getState().setRotCenterMode('custom');
                        useEditorStore.getState().setCustomRotCenter(pos);
                    } else {
                        useEditorStore.getState().setSkewPivot(pos);
                    }
                }
                pivotDragRef.current = null;
                pivotDragLastPosRef.current = null;
                return;
            }
            // Finalize rotate/skew/buffer handle drag
            if (transformDragRef.current) {
                const { kind } = transformDragRef.current;
                const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapesRef.current);

                if (kind === 'buffer') {
                    // Only the periodic preview (ghost overlay + bbox rect) was shown during the
                    // drag — shapesRef.current still holds the untouched geometry, so the existing
                    // async buffer helper (real backend call) is safe to call directly; it reads
                    // current state itself and pushes its own undo. Clear the now-stale preview
                    // immediately — the real commit below replaces the geometry shortly after.
                    setGhostPolygons(null);
                    setBboxDragPreview(null);
                    const distance = transformLastMouseEventRef.current
                        ? computeBufferDragDistance(transformDragRef.current, transformLastMouseEventRef.current.clientX, transformLastMouseEventRef.current.clientY)
                        : 0;
                    if (Math.abs(distance) > 0.5) handleBufferSelectedRef.current?.(distance);
                } else {
                    // Rotate/skew already live-previewed via direct .plot() against each shape's
                    // ORIGINAL captured rings — commit by diffing original vs the now-current
                    // (already-transformed) rings, exactly like the bbox-resize finalize below.
                    // Must NOT call handleRotateSelected/handleSkewSelected here: they re-read
                    // "current" state and would double-apply on top of the live preview.
                    const oldShapeArr: ShapeRecord[] = [];
                    const shapeUpdateArr: ShapeObjItem[] = [];
                    for (const id of ids) {
                        const original = transformOriginalRingsRef.current[id];
                        if (!original) continue;
                        // ROADMAP: "only count as an action if the state has actually changed" --
                        // a click-drag-release with zero net rotation/skew (the handle was grabbed
                        // but the cursor never moved enough to change the angle) previously still
                        // pushed a real, undoable no-op entry, since this loop only checked whether
                        // ORIGINAL rings were captured, not whether the CURRENT (already-live-
                        // previewed) rings actually differ from them. Same `ringsAreEqual` guard
                        // the body-drag commit above already uses.
                        if (ringsAreEqual(original, shapesRef.current[id].shapeInstance.rings)) continue;
                        oldShapeArr.push({ ...shapesRef.current[id], shapeInstance: shapesRef.current[id].shapeInstance });
                        shapeUpdateArr.push({
                            id,
                            shapeInstance: shapesRef.current[id].shapeInstance,
                            shapeClass: shapesRef.current[id].shapeClass,
                            label: shapesRef.current[id].label,
                        });
                    }
                    // Sync into the smart shape's own rotation/skew_x args, not just the rendered
                    // SVG -- same reasoning as the bbox-handle scale sync above. The default
                    // per-shape-centroid pivot (rotCenterMode 'shape' / no skew pivot marker
                    // dragged) maps onto apply_geom_transforms' rotation_origin/skew_origin
                    // ('centroid'), which pivots around the shape's OWN bbox center recomputed at
                    // build time. 'custom' and 'origin' pivots are a single fixed absolute point
                    // (not per-shape-recomputed), so those now sync too, as a raw (x,y) tuple --
                    // apply_geom_transforms accepts `Union[str, Tuple[float,float]]` for both.
                    // Corner modes (bottom-left/...) and 'group' still have no fixed-point
                    // equivalent the backend can reproduce exactly (per-shape/per-selection
                    // recomputed), so those remain SVG-only.
                    const oldOriginSnapshot: Record<ShapeId, ShapeOriginData | undefined> = {};
                    const newOriginSnapshot: Record<ShapeId, ShapeOriginData | undefined> = {};
                    const svgElForRecompute = drawInstance.current?.node as SVGSVGElement | undefined;
                    const lastMouse = transformLastMouseEventRef.current;
                    if (svgElForRecompute && lastMouse) {
                        const ctm2 = svgElForRecompute.getScreenCTM();
                        if (ctm2) {
                            const inv2 = ctm2.inverse();
                            const toSvg2 = (clientX: number, clientY: number) => {
                                const pt = svgElForRecompute.createSVGPoint();
                                pt.x = clientX; pt.y = clientY;
                                return pt.matrixTransform(inv2);
                            };
                            const start2 = toSvg2(transformDragRef.current!.startX, transformDragRef.current!.startY);
                            const cur2 = toSvg2(lastMouse.clientX, lastMouse.clientY);
                            const rotMode = useEditorStore.getState().rotCenterMode;
                            const rotOriginValue: 'centroid' | [number, number] | null =
                                rotMode === 'shape' ? 'centroid'
                                : rotMode === 'custom' ? useEditorStore.getState().customRotCenter
                                : rotMode === 'origin' ? [0, 0]
                                : null;
                            if (kind === 'rotate' && rotOriginValue !== null) {
                                const startAngle2 = Math.atan2(start2.y - transformDragRef.current!.centerY, start2.x - transformDragRef.current!.centerX);
                                const curAngle2 = Math.atan2(cur2.y - transformDragRef.current!.centerY, cur2.x - transformDragRef.current!.centerX);
                                const deltaDeg2 = ((curAngle2 - startAngle2) * 180) / Math.PI;
                                if (Math.abs(deltaDeg2) > 1e-6) {
                                    for (const id of ids) {
                                        const shape = shapesRef.current[id];
                                        const origin = shape?.origin;
                                        if (origin?.type === 'module') {
                                            // Module shapes: append/merge a `rotate` op onto the
                                            // chain instead of writing args — see
                                            // rebuildModuleShapeWithOp. Pivot around the same
                                            // point the live-preview .plot() above already used
                                            // (the transform handle's own center), as an absolute
                                            // origin so repeated drags merge cleanly.
                                            rebuildModuleShapeWithOpRef.current?.(id, 'rotate', {
                                                angle: deltaDeg2,
                                                origin: [transformDragRef.current!.centerX, transformDragRef.current!.centerY],
                                            });
                                            continue;
                                        }
                                        if (origin?.type !== 'smart') continue;
                                        oldOriginSnapshot[id] = origin;
                                        const oldRot = typeof origin.args['rotation'] === 'number' ? origin.args['rotation'] as number : 0;
                                        const newRot = ((oldRot + deltaDeg2) % 360 + 360) % 360;
                                        const newOrigin: ShapeOriginData = { ...origin, args: { ...origin.args, rotation: newRot, rotation_origin: rotOriginValue } };
                                        shape.origin = newOrigin;
                                        newOriginSnapshot[id] = newOrigin;
                                    }
                                }
                            } else if (kind === 'skew') {
                                const skewOriginValue: 'centroid' | [number, number] = useEditorStore.getState().skewPivot ?? 'centroid';
                                // Same direct angle-from-pivot approach as the live-preview skew
                                // branch above -- must use the identical pivot/formula or the
                                // committed angle would jump relative to what was just previewed.
                                const [px2, py2] = resolvedSkewPivotRef.current ?? [transformDragRef.current!.centerX, transformDragRef.current!.centerY];
                                const skewDeg2 = Math.max(-80, Math.min(80, (Math.atan2(cur2.x - px2, cur2.y - py2) * 180) / Math.PI));
                                if (Math.abs(skewDeg2) > 1e-6) {
                                    for (const id of ids) {
                                        const shape = shapesRef.current[id];
                                        const origin = shape?.origin;
                                        if (origin?.type === 'module') {
                                            rebuildModuleShapeWithOpRef.current?.(id, 'skew', {
                                                xs: skewDeg2,
                                                ys: 0,
                                                origin: [transformDragRef.current!.centerX, transformDragRef.current!.centerY],
                                            });
                                            continue;
                                        }
                                        if (origin?.type !== 'smart') continue;
                                        oldOriginSnapshot[id] = origin;
                                        const oldSkewX = typeof origin.args['skew_x'] === 'number' ? origin.args['skew_x'] as number : 0;
                                        const newOrigin: ShapeOriginData = { ...origin, args: { ...origin.args, skew_x: oldSkewX + skewDeg2, skew_origin: skewOriginValue } };
                                        shape.origin = newOrigin;
                                        newOriginSnapshot[id] = newOrigin;
                                    }
                                }
                            }
                        }
                    }

                    // Capture "old" rings BEFORE the live-preview mutation for undo — original
                    // capture already serves that purpose via transformOriginalRingsRef.
                    if (shapeUpdateArr.length > 0) {
                        // Capture the final (already live-previewed) rings now, before anything
                        // else can touch them — redo needs its own snapshot since undo overwrites
                        // shapeInstance's rings in place back to the original.
                        const newRingsSnapshot: Record<ShapeId, ShapeRings> = {};
                        for (const id of ids) newRingsSnapshot[id] = cloneRings(shapesRef.current[id].shapeInstance.rings);
                        const originalRingsSnapshot = { ...transformOriginalRingsRef.current };

                        setShapes(prev => {
                            const updated = { ...prev };
                            for (const id of ids) if (id in updated) updated[id] = { ...updated[id], updatedAt: new Date().toISOString() };
                            return updated;
                        });
                        useEditorStore.getState().cleanRedoStack();
                        useEditorStore.getState().pushUndoableAction({
                            label: kind === 'rotate' ? 'ROTATE_SHAPES' : 'SKEW_SHAPES',
                            undo: () => {
                                setShapes(prev => {
                                    const updated = { ...prev };
                                    for (const id of ids) {
                                        if (id in updated && originalRingsSnapshot[id]) {
                                            updated[id].shapeInstance.plot(originalRingsSnapshot[id]);
                                            updated[id] = { ...updated[id] };
                                            if (id in oldOriginSnapshot) {
                                                updated[id].origin = oldOriginSnapshot[id];
                                                shapesRef.current[id].origin = oldOriginSnapshot[id];
                                            }
                                        }
                                    }
                                    return updated;
                                });
                            },
                            redo: () => {
                                setShapes(prev => {
                                    const updated = { ...prev };
                                    for (const id of ids) {
                                        if (id in updated && newRingsSnapshot[id]) {
                                            updated[id].shapeInstance.plot(newRingsSnapshot[id]);
                                            updated[id] = { ...updated[id] };
                                            if (id in newOriginSnapshot) {
                                                updated[id].origin = newOriginSnapshot[id];
                                                shapesRef.current[id].origin = newOriginSnapshot[id];
                                            }
                                        }
                                    }
                                    return updated;
                                });
                            },
                        });
                        sendSvgToBackend(shapeUpdateArr);
                    }
                }

                // Clear the live turn-knob rotation set on .transform-handle-inner during the
                // drag (see processTransformDrag) — the next normal render recomputes the handle's
                // straight-stick position from scratch with no transform, so a leftover one here
                // would visually mis-rotate the handle until the next rotate/skew drag overwrites it.
                if (kind === 'rotate' || kind === 'skew') {
                    const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
                    const inner = svgEl?.querySelector(`.transform-handle.${kind} .transform-handle-inner`);
                    inner?.removeAttribute('transform');
                }

                transformDragRef.current = null;
                transformOriginalRingsRef.current = {};
                setActiveTransformHandle(null);
                return;
            }

            // Finalize bounding box drag -- reads the ref (always fresh), not the `bboxDragPreview`
            // state arg (which `processBboxDrag` no longer writes to at all, see that call site).
            if (bboxDragRef.current && bboxDragPreviewRef.current) {
                const { startBbox, corner } = bboxDragRef.current;
                const { minX: newMinX, maxX: newMaxX, minY: newMinY, maxY: newMaxY } = bboxDragPreviewRef.current;

                // Store old shapes for undo
                const oldShapeArr: ShapeRecord[] = [];
                const shapeUpdateArr: ShapeObjItem[] = [];
                const moduleOpsToApply: { shapeId: ShapeId; params: Record<string, unknown> }[] = [];

                // Calculate scale factors
                const oldW = startBbox.maxX - startBbox.minX;
                const oldH = startBbox.maxY - startBbox.minY;
                const newW = newMaxX - newMinX || 1;
                const newH = newMaxY - newMinY || 1;

                const scaleX = newW / oldW;
                const scaleY = newH / oldH;

                // Determine anchor point based on corner being dragged
                let anchorX: number;
                let anchorY: number;

                if (corner === 'ne') {
                    anchorX = startBbox.minX;
                    anchorY = startBbox.maxY;
                } else if (corner === 'nw') {
                    anchorX = startBbox.maxX;
                    anchorY = startBbox.maxY;
                } else if (corner === 'sw') {
                    anchorX = startBbox.maxX;
                    anchorY = startBbox.minY;
                } else if (corner === 'se') {
                    anchorX = startBbox.minX;
                    anchorY = startBbox.minY;
                } else if (corner === 'n') {
                    anchorX = 0;
                    anchorY = startBbox.maxY;
                } else if (corner === 's') {
                    anchorX = 0;
                    anchorY = startBbox.minY;
                } else if (corner === 'e') {
                    anchorX = startBbox.minX;
                    anchorY = 0;
                } else {
                    anchorX = startBbox.maxX;
                    anchorY = 0;
                }

                const isHorizontalEdge = corner === 'e' || corner === 'w';
                const isVerticalEdge = corner === 'n' || corner === 's';
                const effScaleX = isVerticalEdge ? 1 : scaleX;
                const effScaleY = isHorizontalEdge ? 1 : scaleY;
                const bboxCenterX = (startBbox.minX + startBbox.maxX) / 2;
                const bboxCenterY = (startBbox.minY + startBbox.maxY) / 2;

                setShapes(prev => {
                    const updated = { ...prev };
                    for (const [shapeId] of selectedShapeIds) {
                        if (!(shapeId in prev)) continue;

                        // Store old state for undo
                        oldShapeArr.push({ ...prev[shapeId] });

                        // Use original rings stored at drag start, not current rings
                        const originalRings = bboxOriginalRingsRef.current[shapeId] || prev[shapeId].shapeInstance.rings;

                        // Apply transformation
                        const newRings = originalRings.map(ring => ({
                            exterior: ring.exterior.map(([x, y]) => {
                                let newX = x;
                                let newY = y;

                                if (isHorizontalEdge) {
                                    newX = anchorX + (x - anchorX) * scaleX;
                                } else if (isVerticalEdge) {
                                    newY = anchorY + (y - anchorY) * scaleY;
                                } else {
                                    newX = anchorX + (x - anchorX) * scaleX;
                                    newY = anchorY + (y - anchorY) * scaleY;
                                }

                                return [newX, newY] as Point;
                            }),
                            holes: ring.holes.map(hole => hole.map(([x, y]) => {
                                let newX = x;
                                let newY = y;

                                if (isHorizontalEdge) {
                                    newX = anchorX + (x - anchorX) * scaleX;
                                } else if (isVerticalEdge) {
                                    newY = anchorY + (y - anchorY) * scaleY;
                                } else {
                                    newX = anchorX + (x - anchorX) * scaleX;
                                    newY = anchorY + (y - anchorY) * scaleY;
                                }

                                return [newX, newY] as Point;
                            })),
                        }));

                        updated[shapeId].shapeInstance.plot(newRings);
                        // ROADMAP: shape last-modified tracking -- bbox-resize is a real geometry
                        // commit; force a fresh object reference here (the origin-type branches
                        // below already do this for smart shapes via spread, but a plain dumb
                        // shape with no smart/module origin never got one otherwise) so updatedAt
                        // sticks regardless of shape kind.
                        updated[shapeId] = { ...updated[shapeId], updatedAt: new Date().toISOString() };

                        // Sync the smart shape's own data (scale_x/scale_y args), not just the
                        // rendered SVG -- otherwise the resize is invisible to the SMART tab and
                        // gets silently discarded the next time the shape is regenerated from its
                        // args (e.g. tweaking an unrelated param). apply_geom_transforms scales
                        // around scale_origin ('center' by default, the shape's own bbox center)
                        // while this handle scales around a fixed drag corner -- the two pivots
                        // differ by (corner - center) * (1 - scale), so that delta is folded into
                        // anchor_x/anchor_y (already a factor of the shape's own radius/scale) to
                        // compensate, keeping the backend-regenerated position matching this
                        // handle-driven one. Approximate for organically-distorted shapes (wiggle
                        // etc., where a true affine re-scale and a from-scratch regeneration at
                        // the new scale aren't pixel-identical) -- acceptable, not exact by design.
                        let origin = updated[shapeId].origin;
                        if (origin?.type === 'smart') {
                            const oldArgs = origin.args ?? {};
                            const oldScaleX = typeof oldArgs.scale_x === 'number' ? oldArgs.scale_x : 1;
                            const oldScaleY = typeof oldArgs.scale_y === 'number' ? oldArgs.scale_y : 1;
                            const oldAnchorX = typeof oldArgs.anchor_x === 'number' ? oldArgs.anchor_x : 0;
                            const oldAnchorY = typeof oldArgs.anchor_y === 'number' ? oldArgs.anchor_y : 0;
                            const rOuter = (typeof oldArgs.radius === 'number' && oldArgs.radius !== 0) ? oldArgs.radius
                                : (typeof oldArgs.scale === 'number' && oldArgs.scale !== 0) ? oldArgs.scale : 1;
                            const dxAbs = (anchorX - bboxCenterX) * (1 - effScaleX);
                            const dyAbs = (anchorY - bboxCenterY) * (1 - effScaleY);
                            origin = {
                                ...origin,
                                args: {
                                    ...oldArgs,
                                    scale_x: oldScaleX * effScaleX,
                                    scale_y: oldScaleY * effScaleY,
                                    anchor_x: oldAnchorX + dxAbs / rOuter,
                                    anchor_y: oldAnchorY + dyAbs / rOuter,
                                },
                            };
                            updated[shapeId] = { ...updated[shapeId], origin };
                        } else if (origin?.type === 'module') {
                            // Module shapes don't have their own args to write scale into — per
                            // ROADMAP, they instead get the equivalent `scale` op appended (or
                            // merged with the last op, if it's also a same-origin scale) to the
                            // end of their own chain; queued here and rebuilt via
                            // /api/chain/execute right after this setShapes commits (see
                            // moduleOpsToApply below) rather than inside this updater, which must
                            // stay side-effect-free.
                            moduleOpsToApply.push({ shapeId, params: { xfact: effScaleX, yfact: effScaleY, origin: [anchorX, anchorY] } });
                        }

                        shapeUpdateArr.push({ id: shapeId, shapeInstance: updated[shapeId].shapeInstance, shapeClass: updated[shapeId].shapeClass, label: updated[shapeId].label, origin });
                    }
                    sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
                    return updated;
                });
                for (const { shapeId, params } of moduleOpsToApply) rebuildModuleShapeWithOpRef.current?.(shapeId, 'scale', params);

                // ROADMAP: "only count as an action if the state actually changed" -- a
                // click-drag-release with zero net resize (scaleX/scaleY both exactly 1, e.g. a
                // corner handle grabbed then released at the same spot, or dragged out and back)
                // previously still pushed a real, undoable no-op entry unconditionally. Compare
                // each shape's actual committed rings against its pre-drag original (same
                // `ringsAreEqual` helper the body-drag/rotate/skew commits already use) rather
                // than trusting scaleX/scaleY alone, since a module-shape's queued op or a smart
                // shape's synced anchor_x/anchor_y could theoretically differ even at scale 1.
                const actuallyChanged = shapeUpdateArr.some(({ id }) => {
                    const original = bboxOriginalRingsRef.current[id];
                    return !original || !ringsAreEqual(original, shapesRef.current[id].shapeInstance.rings);
                });
                if (actuallyChanged) {
                    // Add to undo stack
                    useEditorStore.getState().cleanRedoStack();
                    useEditorStore.getState().pushUndoableAction({
                        label: 'UPDATE_SHAPES',
                        undo: () => updateShapes(oldShapeArr, 'undo'),
                        redo: () => updateShapes(shapeUpdateArr as unknown as ShapeRecord[], 'redo'),
                    });
                }

                // Clear drag state and stored original rings
                bboxDragRef.current = null;
                bboxDragPreviewRef.current = null;
                bboxOriginalRingsRef.current = {};
                setBboxDragPreview(null);
                return;
            }
            // Finalize body drag
            if (draggingBodyRef.current) {
                draggingBodyRef.current = false;
                lastBodyCoordsRef.current = null;
                // Snapshot-based (oldRings/newRings), same pattern as MOVE_VERTICES/BBOX_DRAG_SHAPES —
                // NOT the shapeInstance-swap pattern UPDATE_SHAPES uses, which aliases the same
                // live-mutated object as both "old" and "new" since .plot() mutates in place, so undo
                // never actually restored the pre-drag position. Only pushes an action if something
                // actually moved (a plain click on an already-selected shape shouldn't create a
                // no-op undo entry).
                const moves: Array<{
                    shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings;
                    oldOrigin?: ShapeOriginData; newOrigin?: ShapeOriginData;
                }> = [];
                for (const [shapeId] of selectedShapeIds) {
                    const shape = shapesRef.current[shapeId];
                    const oldRings = bodyDragOriginalRingsRef.current[shapeId];
                    if (!shape || !oldRings) continue;
                    const newRings = cloneRings(shape.shapeInstance.rings);
                    if (ringsAreEqual(oldRings, newRings)) continue;

                    // Keep the smart-shape's own anchor_x/anchor_y args in sync with the dragged
                    // position (ROADMAP "not all of its interactable UI gets dragged along") --
                    // otherwise the offset-marker overlay (anchor/vanishing_point/concentric_offset,
                    // computed FROM these args in SmartShapeForm's offsetMarkers memo) doesn't
                    // follow a plain body drag, and reopening the shape's props snaps the geometry
                    // straight back to the stale pre-drag anchor the next time SmartShapeForm
                    // resolves args -> preview. A body drag is a pure rigid translation (same
                    // transformRings(..., ([x,y]) => [x+dx,y+dy]) call for every point), so any one
                    // corresponding point pair gives the exact (dx,dy) -- no centroid needed.
                    let oldOrigin: ShapeOriginData | undefined;
                    let newOrigin: ShapeOriginData | undefined;
                    if (shape.origin?.type === 'smart' && oldRings[0]?.exterior[0] && newRings[0]?.exterior[0]) {
                        const [ox, oy] = oldRings[0].exterior[0];
                        const [nx, ny] = newRings[0].exterior[0];
                        const dx = nx - ox, dy = ny - oy;
                        if (dx !== 0 || dy !== 0) {
                            const args = shape.origin.args as Record<string, unknown>;
                            const sizeRef = (args['radius'] ?? args['scale']) as unknown;
                            const rOuter = typeof sizeRef === 'number' && sizeRef !== 0 ? sizeRef : 1;
                            const oldAnchorX = typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0;
                            const oldAnchorY = typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0;
                            oldOrigin = shape.origin;
                            newOrigin = { ...shape.origin, args: { ...args, anchor_x: oldAnchorX + dx / rOuter, anchor_y: oldAnchorY + dy / rOuter } };
                            shape.origin = newOrigin;
                        }
                    }
                    moves.push({ shapeId, oldRings, newRings, oldOrigin, newOrigin });
                }
                bodyDragOriginalRingsRef.current = {};
                if (moves.length > 0) {
                    useEditorStore.getState().cleanRedoStack();
                    setShapes(prev => {
                        const updated = { ...prev };
                        const toSend: ShapeObjItem[] = [];
                        for (const { shapeId } of moves) {
                            if (shapeId in prev) {
                                updated[shapeId] = { ...prev[shapeId], updatedAt: new Date().toISOString() };
                                toSend.push({ id: shapeId, shapeInstance: prev[shapeId].shapeInstance, shapeClass: prev[shapeId].shapeClass });
                            }
                        }
                        sendSvgToBackend(toSend.map(({ id }) => updated[id]));
                        return updated;
                    });
                    useEditorStore.getState().pushUndoableAction({
                        label: 'MOVE_SHAPES',
                        undo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const { shapeId, oldRings, oldOrigin } of moves) {
                                    if (shapeId in next) {
                                        next[shapeId].shapeInstance.plot(oldRings);
                                        next[shapeId] = { ...next[shapeId] };
                                        if (oldOrigin) next[shapeId].origin = oldOrigin;
                                    }
                                }
                                return next;
                            });
                        },
                        redo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const { shapeId, newRings, newOrigin } of moves) {
                                    if (shapeId in next) {
                                        next[shapeId].shapeInstance.plot(newRings);
                                        next[shapeId] = { ...next[shapeId] };
                                        if (newOrigin) next[shapeId].origin = newOrigin;
                                    }
                                }
                                return next;
                            });
                        },
                    });
                }
                return;
            }
            // Finalize vertex drag
            if (draggingPoints.current) {
                draggingPoints.current = false;
                lastCoords[0] = null;
                lastCoords[1] = null;
                // Collect moves: old rings from snapshot, new rings from current state
                const moves: Array<{ shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings }> = [];
                for (const [shapeId, , ptids] of useEditorStore.getState().selectedShapeIds) {
                    if (ptids.length === 0 || !(shapeId in shapesRef.current)) continue;
                    const snap = preVertexDragSnapshotRef.current[shapeId];
                    if (!snap) continue;
                    moves.push({
                        shapeId,
                        oldRings: snap,
                        newRings: cloneRings(shapesRef.current[shapeId].shapeInstance.rings),
                    });
                }
                if (moves.length > 0) {
                    useEditorStore.getState().cleanRedoStack();
                    setShapes(prev => {
                        const updated = { ...prev };
                        const toSend: ShapeObjItem[] = [];
                        for (const { shapeId } of moves) {
                            if (shapeId in prev) {
                                updated[shapeId] = { ...prev[shapeId], updatedAt: new Date().toISOString() };
                                toSend.push({ id: shapeId, shapeInstance: prev[shapeId].shapeInstance, shapeClass: prev[shapeId].shapeClass });
                            }
                        }
                        sendSvgToBackend(toSend.map(({ id }) => updated[id]));
                        return updated;
                    });
                    useEditorStore.getState().pushUndoableAction({
                        label: 'MOVE_VERTICES',
                        undo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const { shapeId, oldRings } of moves) {
                                    if (shapeId in next) {
                                        next[shapeId].shapeInstance.plot(oldRings);
                                        next[shapeId] = { ...next[shapeId] };
                                    }
                                }
                                return next;
                            });
                        },
                        redo: () => {
                            setShapes(prev => {
                                const next = { ...prev };
                                for (const { shapeId, newRings } of moves) {
                                    if (shapeId in next) {
                                        next[shapeId].shapeInstance.plot(newRings);
                                        next[shapeId] = { ...next[shapeId] };
                                    }
                                }
                                return next;
                            });
                        },
                    });
                }
            }
        };

        drawingArea.addEventListener('mousedown', handleMouseDown);
        drawingArea.addEventListener('mousemove', handleMouseMove);
        drawingArea.addEventListener('mouseup', handleMouseUp);

        // Add global listeners for bbox/transform-handle dragging (needs to work even outside drawing area)
        const globalMouseMove = (e: MouseEvent) => {
            if (bboxDragRef.current || transformDragRef.current) {
                handleMouseMove(e);
            }
        };

        const globalMouseUp = (e: MouseEvent) => {
            if (bboxDragRef.current || transformDragRef.current) {
                handleMouseUp(e);
            }
        };

        window.addEventListener('mousemove', globalMouseMove);
        window.addEventListener('mouseup', globalMouseUp);

        return () => {
            drawingArea.removeEventListener('mousedown', handleMouseDown);
            drawingArea.removeEventListener('mousemove', handleMouseMove);
            drawingArea.removeEventListener('mouseup', handleMouseUp);
            window.removeEventListener('mousemove', globalMouseMove);
            window.removeEventListener('mouseup', globalMouseUp);
            if (bboxRafIdRef.current !== null) {
                cancelAnimationFrame(bboxRafIdRef.current);
                bboxRafIdRef.current = null;
            }
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- verbatim extraction, matches P_Shapes.tsx's original deps
    }, [selectedShapeIds, drawInstance, shapesInteractable]);
}

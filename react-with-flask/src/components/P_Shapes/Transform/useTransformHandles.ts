import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import { allExteriorPoints, allShapePoints, cloneRings, rebuildRingsFromFlatPoints, ringsToPathD, transformRings } from '../VectorShape/svg_shape';
import { rotatePointsAround, getOriginForPoints, updateBboxOverlayDom } from './transformMath';
import { snapPointToGrid } from '../utils/snapToGrid';
import { useEditorStore } from '../../../stores/editorStore';
import { confirmModifyDependents } from '../../../shapeModule';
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
    /** Live resize preview; a ref because state forced a full P_Shapes re-render per drag pixel.
     *  `processBboxDrag` writes here and pushes the same numbers into the DOM via `updateBboxOverlayDom`. */
    bboxDragPreviewRef: RefObject<Bbox | null>;
    bboxOriginalRingsRef: RefObject<Record<ShapeId, ShapeRings>>;
    transformOriginalRingsRef: RefObject<Record<ShapeId, ShapeRings>>;
    resolvedRotatePivotRef: RefObject<[number, number] | null>;
    resolvedSkewPivotRef: RefObject<[number, number] | null>;
    rebuildModuleShapeWithOpRef: RefObject<((id: ShapeId, operation: 'rotate' | 'scale' | 'skew', params: Record<string, unknown>) => void) | null>;
    handleBufferSelectedRef: RefObject<((distance: number) => void) | null>;
    setGhostPolygons: (polys: number[][][][] | null) => void;
    /** The ghost recenters to the viewport by default (correct only for not-yet-placed shapes). The
     *  buffer preview is already in absolute world coords, so this is false for the whole buffer drag. */
    setGhostRecenter: (recenter: boolean) => void;
    setBboxDragPreview: (bbox: Bbox | null) => void;
    setActiveTransformHandle: (handle: 'rotate' | 'skew' | 'buffer' | null) => void;
    /** True at drag start (useBboxDragHandlers.ts), false on mouseup here; stops BoundingBoxOverlay
     *  repositioning the pivot marker from the stale store value mid-drag. */
    setIsPivotDragging: (v: boolean) => void;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    updateShapes: (records: ShapeRecord[], mode: 'undo' | 'redo') => void;
    sendSvgToBackend: (items: ShapeObjItem[]) => void;
    ringsAreEqual: (a: ShapeRings, b: ShapeRings) => boolean;
}

/** Owns rotate/skew/buffer, pivot-marker, bbox resize, body and vertex dragging. */
export function useTransformHandles(args: UseTransformHandlesArgs) {
    const {
        selectedShapeIds, shapesInteractable, drawingAreaRef, drawInstance, shapes, shapesRef,
        elementToShapeIdRef, draggingPoints, draggingBodyRef, lastBodyCoordsRef,
        bodyDragOriginalRingsRef, preVertexDragSnapshotRef, transformDragRef, pivotDragRef,
        pivotDragLastPosRef, bboxDragRef,
        bboxDragPreviewRef, bboxOriginalRingsRef,
        transformOriginalRingsRef,
        resolvedRotatePivotRef, resolvedSkewPivotRef, rebuildModuleShapeWithOpRef,
        handleBufferSelectedRef, setGhostPolygons, setGhostRecenter,
        setBboxDragPreview, setActiveTransformHandle, setShapes,
        updateShapes, sendSvgToBackend, ringsAreEqual, setIsPivotDragging,
    } = args;
    // Internal rAF-throttle bookkeeping (last mouse event + pending rAF id per drag kind).
    const pivotLastMouseEventRef = useRef<MouseEvent | null>(null);
    const pivotRafIdRef = useRef<number | null>(null);
    const bboxLastMouseEventRef = useRef<MouseEvent | null>(null);
    const bboxRafIdRef = useRef<number | null>(null);
    const transformLastMouseEventRef = useRef<MouseEvent | null>(null);
    const transformRafIdRef = useRef<number | null>(null);
    // Ghost `<g>` (faint dashed path per dragged shape at PRE-drag geometry); created at body-drag
    // start, torn down at drag end.
    const bodyDragGhostGroupRef = useRef<SVGGElement | null>(null);
    const pickedUpIdRef = useRef<ShapeId | null>(null);

    useEffect(() => {
        // Not bailing out on an empty selection: dragging a shape that is not selected yet selects it and moves it (see handleMouseDown).
        if (!shapesInteractable) return;
        const drawingArea = drawingAreaRef.current;
        if (!drawingArea) return;

        const getCoords = (e: MouseEvent): Point => {
            const svgEl = drawInstance.current!.node as SVGSVGElement;
            const pt = svgEl.createSVGPoint();
            pt.x = e.clientX;
            pt.y = e.clientY;
            const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
            // Snaps vertex and body drags; bbox resize uses its own unsnapped path (processBboxDrag).
            return snapPointToGrid([svgP.x, svgP.y]);
        };

        const lastCoords: [number | null, number | null] = [null, null];

        const handleMouseDown = (e: MouseEvent) => {
            const target = e.target as Element;
            if (target instanceof SVGCircleElement && (target.classList.contains('selected-vertex') || target.classList.contains('vertex-hit'))) {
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
                // A shape that is not selected can be picked up and dragged right away (it becomes the selection), except while a tool is active
                // that needs the drag for itself (rectangle / freehand selection, brush, outline, vector path, drawing a shape, eraser).
                const pickUp = !isSelected && targetId !== undefined && e.button === 0
                    && useEditorStore.getState().shapeType === 'click-only-selection' && !shapesRef.current[targetId]?.isBackground
                    && !(shapesRef.current[targetId]?.shapeInstance.node as Element | undefined)?.classList.contains('lattice-shape');
                // The pick-up becomes the selection when the drag ends (changing it now would re-run this effect and abort the drag).
                pickedUpIdRef.current = pickUp ? targetId as ShapeId : null;
                if (isSelected || pickUp) {
                    const dragIds: ShapeId[] = pickUp ? [targetId as ShapeId] : selectedShapeIds.map(([id]) => id);
                    e.preventDefault();
                    draggingBodyRef.current = true;
                    document.body.classList.add('shape-body-dragging');
                    lastBodyCoordsRef.current = getCoords(e);
                    bodyDragOriginalRingsRef.current = {};
                    for (const shapeId of dragIds) {
                        const shape = shapesRef.current[shapeId];
                        if (shape) bodyDragOriginalRingsRef.current[shapeId] = cloneRings(shape.shapeInstance.rings);
                    }
                    // Hide vertex dots (they'd stay frozen at the pre-drag position) and show a ghost
                    // of the original footprint instead.
                    const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
                    if (svgEl) {
                        const pointsGroup = svgEl.querySelector(':scope > .svg-points') as SVGElement | null;
                        if (pointsGroup) pointsGroup.style.display = 'none';
                        const ghostGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                        ghostGroup.setAttribute('class', 'body-drag-ghost');
                        ghostGroup.style.pointerEvents = 'none';
                        for (const shapeId of dragIds) {
                            const rings = bodyDragOriginalRingsRef.current[shapeId];
                            if (!rings) continue;
                            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                            path.setAttribute('d', ringsToPathD(rings));
                            path.setAttribute('fill-rule', 'evenodd');
                            ghostGroup.appendChild(path);
                        }
                        svgEl.appendChild(ghostGroup);
                        bodyDragGhostGroupRef.current = ghostGroup;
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
            if (Math.abs(distance) < 0.5) { setGhostPolygons(null); setGhostRecenter(true); setBboxDragPreview(null); return; }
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
                    setGhostRecenter(false);
                    setGhostPolygons(allPolys.length ? allPolys : null);
                    if (allPolys.length === 0) { setBboxDragPreview(null); return; }
                    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                    for (const poly of allPolys) for (const ring of poly) for (const [x, y] of ring) {
                        if (x < minX) minX = x; if (x > maxX) maxX = x;
                        if (y < minY) minY = y; if (y > maxY) maxY = y;
                    }
                    if (minX !== Infinity) setBboxDragPreview({ minX, maxX, minY, maxY });
                })
                // Not surfaced via setApiError: fires up to 5x/sec mid-drag; the next tick retries.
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

            if (drag.kind === 'rotate') {
                // Angle is measured from the bbox center; the pivot follows rotCenterMode, same as
                // handleRotateSelected. 'group' shares one centroid; other modes use per-shape centroids.
                const startAngle = Math.atan2(start.y - drag.centerY, start.x - drag.centerX);
                const curAngle = Math.atan2(cur.y - drag.centerY, cur.x - drag.centerX);
                let deltaDeg = ((curAngle - startAngle) * 180) / Math.PI;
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
            } else if (drag.kind === 'skew') {
                // Angle from the pivot to the cursor, measured from "straight down" (atan2(dx, dy)):
                // cursor directly below the pivot is skewDeg=0.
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
            }

            // Push the live bbox straight into the overlay DOM, not setState: a re-render per frame
            // re-rendered the whole P_Shapes tree and froze the browser mid-drag.
            let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
            for (const [shapeId] of selectedShapeIds) {
                const shape = shapesRef.current[shapeId];
                if (!shape) continue;
                for (const [x, y] of allExteriorPoints(shape.shapeInstance.rings)) {
                    pMinX = Math.min(pMinX, x); pMaxX = Math.max(pMaxX, x);
                    pMinY = Math.min(pMinY, y); pMaxY = Math.max(pMaxY, y);
                }
            }
            if (pMinX !== Infinity) updateBboxOverlayDom(svgEl, pMinX, pMaxX, pMinY, pMaxY);
        };

        /** Drags the pivot marker (distinct from transformDragRef, which drives the amount). The marker
         *  has no outward push, so it follows screen coords directly; the position is only committed
         *  to state (customRotCenter/skewPivot) on mouseup. */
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
            const marker = document.querySelector(`.pivot-marker-html`) as HTMLElement | null;
            if (marker) marker.style.transform = `translate(-50%, -50%) translate(${e.clientX}px, ${e.clientY}px)`;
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

                // Shift proportion-lock, corners only. The opposite corner stays fixed; the axis that
                // moved further (relative to the original aspect ratio) drives both dimensions.
                if (e.shiftKey && (corner === 'nw' || corner === 'ne' || corner === 'sw' || corner === 'se')) {
                    const anchorForLockX = (corner === 'nw' || corner === 'sw') ? startBbox.maxX : startBbox.minX;
                    const anchorForLockY = (corner === 'nw' || corner === 'ne') ? startBbox.maxY : startBbox.minY;
                    const oldWForLock = startBbox.maxX - startBbox.minX || 1;
                    const oldHForLock = startBbox.maxY - startBbox.minY || 1;
                    const aspect = oldWForLock / oldHForLock;
                    let rawW = Math.abs(newX - anchorForLockX);
                    let rawH = Math.abs(newY - anchorForLockY);
                    if (rawW / oldWForLock >= rawH / oldHForLock) rawH = rawW / aspect;
                    else rawW = rawH * aspect;
                    const lockedX = anchorForLockX + (newX >= anchorForLockX ? 1 : -1) * rawW;
                    const lockedY = anchorForLockY + (newY >= anchorForLockY ? 1 : -1) * rawH;
                    if (corner === 'nw' || corner === 'sw') newMinX = lockedX; else newMaxX = lockedX;
                    if (corner === 'nw' || corner === 'ne') newMinY = lockedY; else newMaxY = lockedY;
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

                // Ref write + direct DOM push, NOT setState (see bboxDragPreviewRef).
                bboxDragPreviewRef.current = { minX: newMinX, maxX: newMaxX, minY: newMinY, maxY: newMaxY };
                if (svgEl) updateBboxOverlayDom(svgEl, newMinX, newMaxX, newMinY, newMaxY);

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
                // The shapes being dragged are the ones recorded at the press (a picked-up shape is not in this render's selection yet).
                const draggedIds = Object.keys(bodyDragOriginalRingsRef.current) as ShapeId[];
                for (const shapeId of draggedIds) {
                    const shape = shapesRef.current[shapeId];
                    if (!shape) continue;
                    shape.shapeInstance.plot(transformRings(shape.shapeInstance.rings, ([x, y]) => [x + dx, y + dy]));
                }
                lastBodyCoordsRef.current = [curX, curY];
                // The bbox overlay is React-state driven (updates only on mouseup), so push live
                // geometry into it directly or it stays frozen at the pre-drag position.
                const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
                if (svgEl) {
                    let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
                    for (const shapeId of draggedIds) {
                        const shape = shapesRef.current[shapeId];
                        if (!shape) continue;
                        for (const [x, y] of allExteriorPoints(shape.shapeInstance.rings)) {
                            pMinX = Math.min(pMinX, x); pMaxX = Math.max(pMaxX, x);
                            pMinY = Math.min(pMinY, y); pMaxY = Math.max(pMaxY, y);
                        }
                    }
                    if (pMinX !== Infinity) updateBboxOverlayDom(svgEl, pMinX, pMaxX, pMinY, pMaxY);
                }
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
                    // Flat-index remap covers every ring/hole (not just rings[0].exterior).
                    const ptidsSet = new Set(ptids);
                    const flatPts = allShapePoints(curRings).map((pt, i) =>
                        ptidsSet.has(i) ? [pt[0] + difX, pt[1] + difY] as Point : pt
                    );
                    shapes[shapeId].shapeInstance.plot(rebuildRingsFromFlatPoints(curRings, flatPts));
                }
            }
            lastCoords[0] = currentX;
            lastCoords[1] = currentY;
        };

        const handleMouseUp = async (_e: MouseEvent) => {
            // Commit the pivot position once on mouseup; it's a tool setting, not undo-tracked.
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
                setIsPivotDragging(false);
                return;
            }
            // Finalize rotate/skew/buffer handle drag
            if (transformDragRef.current) {
                const { kind } = transformDragRef.current;
                const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapesRef.current);

                if (kind === 'buffer') {
                    // Shapes are untouched (only a preview was shown), so the buffer helper can read
                    // current state and push its own undo. Clear the stale preview now.
                    setGhostPolygons(null);
                    setGhostRecenter(true);
                    setBboxDragPreview(null);
                    const distance = transformLastMouseEventRef.current
                        ? computeBufferDragDistance(transformDragRef.current, transformLastMouseEventRef.current.clientX, transformLastMouseEventRef.current.clientY)
                        : 0;
                    if (Math.abs(distance) > 0.5) handleBufferSelectedRef.current?.(distance);
                } else {
                    // Already live-previewed via .plot(); commit by diffing original vs current rings.
                    // Must NOT call handleRotateSelected/handleSkewSelected: they'd double-apply.
                    const oldShapeArr: ShapeRecord[] = [];
                    const shapeUpdateArr: ShapeObjItem[] = [];
                    for (const id of ids) {
                        const original = transformOriginalRingsRef.current[id];
                        if (!original) continue;
                        // Skip no-op drags so they don't push an undoable entry.
                        if (ringsAreEqual(original, shapesRef.current[id].shapeInstance.rings)) continue;
                        oldShapeArr.push({ ...shapesRef.current[id], shapeInstance: shapesRef.current[id].shapeInstance });
                        shapeUpdateArr.push({
                            id,
                            shapeInstance: shapesRef.current[id].shapeInstance,
                            shapeClass: shapesRef.current[id].shapeClass,
                            label: shapesRef.current[id].label,
                        });
                    }
                    // Sync into the smart shape's rotation/skew_x args. 'shape' maps to 'centroid';
                    // 'custom'/'origin' to a fixed (x,y) tuple (apply_geom_transforms accepts both).
                    // Corner modes and 'group' have no backend equivalent, so they stay SVG-only.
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
                                            // Module shapes get a `rotate` op on the chain (see
                                            // rebuildModuleShapeWithOp), with an absolute origin so
                                            // repeated drags merge cleanly.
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
                                // Must match the live-preview pivot/formula or the angle jumps on commit.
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

                    if (shapeUpdateArr.length > 0) {
                        // Redo needs its own snapshot: undo overwrites rings in place.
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

                transformDragRef.current = null;
                transformOriginalRingsRef.current = {};
                setActiveTransformHandle(null);
                return;
            }

            // Finalize bbox drag; reads the preview ref, which is always fresh.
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

                // Dependency check must run BEFORE the geometry mutation: this handler plots inside its
                // own `setShapes` updater, so an early return aborts cleanly. Skipped for no-op resizes.
                if ((effScaleX !== 1 || effScaleY !== 1)) {
                    const changedIds = selectedShapeIds.map(([id]) => id).filter(id => id in shapesRef.current);
                    if (!(await confirmModifyDependents(shapesRef.current, changedIds))) return;
                }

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
                        // Fresh object reference so updatedAt sticks even for plain dumb shapes.
                        updated[shapeId] = { ...updated[shapeId], updatedAt: new Date().toISOString() };

                        // Sync scale_x/scale_y into the smart shape's args, or the resize is lost on
                        // the next regeneration. apply_geom_transforms scales around scale_origin
                        // ('center') while this handle scales around the drag corner; the pivot delta
                        // (corner - center) * (1 - scale) is folded into anchor_x/anchor_y. Approximate
                        // for organically-distorted shapes (wiggle etc.).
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
                            // Modules get a `scale` op appended to their chain; queued and rebuilt after
                            // this setShapes commits since the updater must stay side-effect-free.
                            moduleOpsToApply.push({ shapeId, params: { xfact: effScaleX, yfact: effScaleY, origin: [anchorX, anchorY] } });
                        }

                        shapeUpdateArr.push({ id: shapeId, shapeInstance: updated[shapeId].shapeInstance, shapeClass: updated[shapeId].shapeClass, label: updated[shapeId].label, origin });
                    }
                    sendSvgToBackend(shapeUpdateArr.map(({ id }) => updated[id]));
                    return updated;
                });
                for (const { shapeId, params } of moduleOpsToApply) rebuildModuleShapeWithOpRef.current?.(shapeId, 'scale', params);

                // Compare committed rings to originals rather than trusting scaleX/scaleY, so a
                // zero-net resize doesn't push an undoable no-op.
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
                document.body.classList.remove('shape-body-dragging');
                lastBodyCoordsRef.current = null;
                // Restore the vertex dots and remove the ghost; the next render re-derives vertex positions.
                {
                    const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
                    const pointsGroup = svgEl?.querySelector(':scope > .svg-points') as SVGElement | null | undefined;
                    if (pointsGroup) pointsGroup.style.display = '';
                    bodyDragGhostGroupRef.current?.remove();
                    bodyDragGhostGroupRef.current = null;
                }
                // Snapshot-based undo (oldRings/newRings), NOT UPDATE_SHAPES' shapeInstance swap:
                // .plot() mutates in place, so that aliases "old" and "new" and undo restores nothing.
                // Only pushes if something moved.
                const moves: Array<{
                    shapeId: ShapeId; oldRings: ShapeRings; newRings: ShapeRings;
                    oldOrigin?: ShapeOriginData; newOrigin?: ShapeOriginData;
                }> = [];
                for (const shapeId of Object.keys(bodyDragOriginalRingsRef.current) as ShapeId[]) {
                    const shape = shapesRef.current[shapeId];
                    const oldRings = bodyDragOriginalRingsRef.current[shapeId];
                    if (!shape || !oldRings) continue;
                    const newRings = cloneRings(shape.shapeInstance.rings);
                    if (ringsAreEqual(oldRings, newRings)) continue;

                    // Sync anchor_x/anchor_y args with the dragged position, or the offset-marker overlay
                    // doesn't follow and reopening props snaps back to the stale anchor. A body drag is
                    // a rigid translation, so any one point pair gives the exact (dx,dy).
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
                if (pickedUpIdRef.current !== null) {
                    useEditorStore.getState().setSelectedShapeIds([[pickedUpIdRef.current, [], []]]);
                    pickedUpIdRef.current = null;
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

        // Global fallbacks must cover every drag kind (bbox/transform/pivot/body). The pivot marker is
        // portaled to document.body, outside drawingArea, so a mouseup there never reaches
        // drawingArea's listener and the drag (or body-drag ghost outline) stays stuck.
        const globalMouseMove = (e: MouseEvent) => {
            if (bboxDragRef.current || transformDragRef.current || pivotDragRef.current || draggingBodyRef.current) {
                handleMouseMove(e);
            }
        };

        const globalMouseUp = (e: MouseEvent) => {
            if (bboxDragRef.current || transformDragRef.current || pivotDragRef.current || draggingBodyRef.current) {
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
            // This effect re-runs mid-drag (e.g. the dragged shape is deleted). The ghost group and
            // hidden vertex dots live outside React and were only cleaned in handleMouseUp, so treat
            // teardown as an aborted drag or they are orphaned permanently.
            if (draggingBodyRef.current) {
                draggingBodyRef.current = false;
                lastBodyCoordsRef.current = null;
                const svgEl = drawInstance.current?.node as SVGSVGElement | undefined;
                const pointsGroup = svgEl?.querySelector(':scope > .svg-points') as SVGElement | null | undefined;
                if (pointsGroup) pointsGroup.style.display = '';
            }
            bodyDragGhostGroupRef.current?.remove();
            bodyDragGhostGroupRef.current = null;
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- verbatim extraction, matches P_Shapes.tsx's original deps
    }, [selectedShapeIds, drawInstance, shapesInteractable]);
}

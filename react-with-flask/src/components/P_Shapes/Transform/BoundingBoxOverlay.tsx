import React, { useMemo, useEffect, useLayoutEffect, useRef, useState, memo } from 'react';
import { createPortal } from 'react-dom';
import type { ShapesDict, SelectedShapeEntry, ShapeId } from '../../../types';
import { allExteriorPoints } from '../VectorShape/svg_shape';
import { useEditorStore } from '../../../stores/editorStore';
import { useLiveScreenHandles } from '../../../hooks/useLiveScreenHandles';
import SelectionTypeBadges from './SelectionTypeBadges';
import { Tip } from '../../ui/Tooltip';

interface BoundingBox {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

export interface BboxDragState {
    corner: 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';
    startX: number;
    startY: number;
    startBbox: BoundingBox;
}

export type TransformHandleKind = 'rotate' | 'skew' | 'buffer';

interface BoundingBoxOverlayProps {
    svgRef: SVGSVGElement;
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    onDragStart: (dragState: BboxDragState) => void;
    onDragEnd?: () => void;  // Called when mouse is released
    dragPreview?: BoundingBox | null;  // Shows new bbox while dragging
    /** Mousedown on rotate/skew/buffer handles; the caller manages that drag. */
    onHandleDragStart?: (kind: TransformHandleKind, e: React.MouseEvent) => void;
    /** Click on the mirror button: flips the selection across a vertical axis through the bbox centre. */
    onMirror?: () => void;
    /** Click on the horizontal-mirror button: flips the selection across a horizontal axis through the bbox centre (up-down). */
    onMirrorHorizontal?: () => void;
    activeHandle?: TransformHandleKind | null;
    /** Rotate/skew pivot in SVG coords; null when there's no single shared pivot. */
    rotatePivot?: [number, number] | null;
    skewPivot?: [number, number] | null;
    onPivotDragStart?: (kind: 'rotate' | 'skew', e: React.MouseEvent) => void;
    /** While true, the pivot marker is excluded from `handleSpecs` so the stale `skewPivot` prop
     *  can't fight `processPivotDrag`'s direct DOM write (see useBboxDragHandlers.ts). */
    isPivotDragging?: boolean;
    /** When true, `.svg-points` is forced to the top of the paint order instead of this overlay, so
     *  a vertex coincident with a bbox corner drags the vertex rather than resizing. */
    vertexPriority?: boolean;
    /** Called from the same layout effect that moves this overlay to the end of the SVG root, so
     *  the caller can promote selected shapes after it. That effect has no deps array; a separate
     *  effect couldn't reliably stay "after" it. */
    onPromoteShapes?: (selectedIds: ShapeId[]) => void;
    /** Which of the rotate / skew / buffer handles to offer (all three when absent). Only matters when `onHandleDragStart` is given. */
    transformHandles?: TransformHandleKind[];
    /** Hide the shape-type badges (a synthetic selection has no type worth showing). */
    hideBadges?: boolean;
    /** Show the box and its handles only while the pointer is within this fraction of the box's size around it (e.g. 0.1), or while one is being dragged. */
    revealWithin?: number;
    /** The camera-locked group a not-yet-inserted ghost is drawn in: positions and the portaled box are relative to it instead of the root svg. */
    transformTarget?: SVGGraphicsElement | null;
}

/** Compute bounding box from selected shapes */
function computeBoundingBox(shapes: ShapesDict, selectedIds: (string | number)[]): BoundingBox | null {
    if (selectedIds.length === 0) return null;

    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const id of selectedIds) {
        if (!(id in shapes)) continue;
        const allPts = allExteriorPoints(shapes[id].shapeInstance.rings);
        for (const [x, y] of allPts) {
            minX = Math.min(minX, x);
            maxX = Math.max(maxX, x);
            minY = Math.min(minY, y);
            maxY = Math.max(maxY, y);
        }
    }

    if (minX === Infinity) return null;
    return { minX, maxX, minY, maxY };
}

/* Handles are plain HTML elements positioned live by useLiveScreenHandles inside a layout effect
 * that runs after CanvasViewSync's. Don't size/position them from a render-time getScreenCTM():
 * render runs before the viewBox write, so it is one tick stale and handles grow while zooming.
 * The bbox rect stays SVG geometry with vector-effect: non-scaling-stroke. Rotate/skew zones are
 * larger, lower-z-index circles under the resize handles, so the surrounding ring resolves to
 * rotate. */
// The true bbox (`displayBbox`) is the border stroke's INNER edge (see bboxRectMargin). Handles
// push outward by half their own size so their inner edge sits flush on that line.
// Must match canvas-handles.css's `.bbox-resize-html` size and index.css's `.bbox-rect` stroke-width.
const BBOX_STROKE_WIDTH_PX = 1.5;
const BBOX_HANDLE_SIZE_PX = 6;
// Corner push along the center-to-corner diagonal: sqrt(2) is exact only for a square bbox.
// The border stroke is drawn outside the true bbox, so handles start past its outer edge: one stroke width further out (per axis).
const RESIZE_HANDLE_PUSH_PX_EDGE = BBOX_HANDLE_SIZE_PX / 2 + BBOX_STROKE_WIDTH_PX;
// Corners: the handle's inner corner touches the inner corner of the border (the true bbox corner), so the handle covers the border's corner.
const RESIZE_HANDLE_PUSH_PX_CORNER = (BBOX_HANDLE_SIZE_PX / 2) * Math.SQRT2;
const ROTATE_ZONE_PUSH_PX = 8;
// Buffer handle size must match canvas-handles.css's `.transform-handle-html.buffer`.
const BUFFER_HANDLE_SIZE_PX = 14;
const BUFFER_HANDLE_PUSH_PX = BUFFER_HANDLE_SIZE_PX / 2 + BBOX_STROKE_WIDTH_PX;

export const BoundingBoxOverlay: React.FC<BoundingBoxOverlayProps> = ({
    svgRef,
    selectedShapeIds,
    shapes,
    onDragStart,
    onDragEnd,
    dragPreview,
    onHandleDragStart,
    onMirror,
    onMirrorHorizontal,
    activeHandle,
    rotatePivot: _rotatePivot,
    skewPivot,
    onPivotDragStart,
    isPivotDragging,
    vertexPriority,
    onPromoteShapes,
    transformHandles,
    hideBadges,
    revealWithin,
    transformTarget,
}) => {
    const zoom = useEditorStore(s => s.zoom);
    const ctmSource: SVGGraphicsElement = transformTarget ?? svgRef;
    const wantsHandle = (kind: TransformHandleKind) => !transformHandles || transformHandles.includes(kind);
    const ids = useMemo(
        () => selectedShapeIds.map(([id]) => id).filter(id => id in shapes),
        [selectedShapeIds, shapes]
    );

    const bbox = useMemo(() => computeBoundingBox(shapes, ids), [shapes, ids]);

    // SVG has no z-index; paint order is DOM order. Vertex points coincident with a bbox corner
    // (e.g. any rectangle) would swallow resize clicks, so keep this group last in the SVG root
    // unless vertexPriority flips it.
    const groupRef = useRef<SVGGElement | null>(null);
    useLayoutEffect(() => {
        const g = groupRef.current;
        if (!g || !g.parentNode) return;
        if (vertexPriority) {
            const pointsGroup = g.parentNode.querySelector(':scope > .svg-points');
            if (pointsGroup && g.parentNode.lastElementChild !== pointsGroup) {
                g.parentNode.appendChild(pointsGroup);
            }
        } else if (g.parentNode.lastElementChild !== g) {
            g.parentNode.appendChild(g);
        }
        // Must run here, not in a separate effect (see onPromoteShapes).
        onPromoteShapes?.(ids);
    });

    // Set up global mouseup listener to end drag
    useEffect(() => {
        if (!dragPreview) return; // Only listen when actively dragging

        const handleMouseUp = () => {
            onDragEnd?.();
        };

        window.addEventListener('mouseup', handleMouseUp);
        return () => window.removeEventListener('mouseup', handleMouseUp);
    }, [dragPreview, onDragEnd]);

    const displayBbox = dragPreview || bbox;

    // Hover reveal (revealWithin): the pointer is tested in screen pixels, so the margin looks the same at every zoom; a press on a handle keeps
    // everything visible until release, since the handles move away from the pointer while being dragged.
    const [near, setNear] = useState(false);
    const [held, setHeld] = useState(false);
    const bboxForRevealRef = useRef(displayBbox);
    bboxForRevealRef.current = displayBbox;
    useEffect(() => {
        if (revealWithin === undefined) return;
        const onMove = (e: MouseEvent) => {
            const b = bboxForRevealRef.current;
            const ctm = ctmSource.getScreenCTM();
            const svgEl = ctmSource instanceof SVGSVGElement ? ctmSource : ctmSource.ownerSVGElement;
            if (!b || !ctm || !svgEl) { setNear(false); return; }
            const pt = svgEl.createSVGPoint();
            pt.x = b.minX; pt.y = b.minY; const a = pt.matrixTransform(ctm);
            pt.x = b.maxX; pt.y = b.maxY; const c = pt.matrixTransform(ctm);
            const left = Math.min(a.x, c.x), right = Math.max(a.x, c.x), top = Math.min(a.y, c.y), bottom = Math.max(a.y, c.y);
            const mx = (right - left) * revealWithin, my = (bottom - top) * revealWithin;
            // The rotate zones reach a little beyond the corners: keep a minimum margin so they stay reachable.
            const padX = Math.max(mx, 14), padY = Math.max(my, 14);
            setNear(e.clientX >= left - padX && e.clientX <= right + padX && e.clientY >= top - padY && e.clientY <= bottom + padY);
        };
        window.addEventListener('mousemove', onMove);
        return () => window.removeEventListener('mousemove', onMove);
    }, [revealWithin, ctmSource]);
    const hold = () => {
        setHeld(true);
        window.addEventListener('mouseup', () => setHeld(false), { once: true });
    };
    const revealed = revealWithin === undefined || near || held || !!dragPreview || !!activeHandle;
    const hiddenClass = revealed ? '' : ' bbox-handle-hidden';

    // Gates the pivot marker and axis line: shown on skew drag or after a hover-and-hold on the
    // skew zone; hidden 5s after the drag ends or the hover leaves.
    const [pivotUiVisible, setPivotUiVisible] = useState(false);
    const pivotHoverRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pivotHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const PIVOT_HOVER_REVEAL_MS = 700;
    const PIVOT_HIDE_AFTER_MS = 5000;
    const clearPivotHideTimer = () => {
        if (pivotHideTimerRef.current) { clearTimeout(pivotHideTimerRef.current); pivotHideTimerRef.current = null; }
    };
    const schedulePivotHide = () => {
        clearPivotHideTimer();
        pivotHideTimerRef.current = setTimeout(() => setPivotUiVisible(false), PIVOT_HIDE_AFTER_MS);
    };
    // Reveal immediately on skew drag start; start the hide countdown when it ends.
    useEffect(() => {
        if (activeHandle === 'skew') {
            setPivotUiVisible(true);
            clearPivotHideTimer();
        } else {
            schedulePivotHide();
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- schedulePivotHide/clearPivotHideTimer are stable closures over refs/setState only
    }, [activeHandle]);
    useEffect(() => () => {
        if (pivotHoverRevealTimerRef.current) clearTimeout(pivotHoverRevealTimerRef.current);
        clearPivotHideTimer();
    }, []);

    // Corrects both rects' attributes from the live getScreenCTM() scale; the JSX `bboxRectMargin`
    // is only a first-paint fallback (its zoom-based conversion measured ~10x too small).
    // Declared before the `!bbox` early return since hooks can't be conditional.
    const bboxRectRef = useRef<SVGRectElement | null>(null);
    const bboxRectOldRef = useRef<SVGRectElement | null>(null);
    useLayoutEffect(() => {
        if (!bbox || !displayBbox) return;
        const ctm = ctmSource.getScreenCTM();
        if (!ctm || !ctm.a) return;
        const trueMargin = (BBOX_STROKE_WIDTH_PX / 2) / ctm.a;
        const applyMargin = (el: SVGRectElement | null, box: BoundingBox) => {
            if (!el) return;
            el.setAttribute('x', String(box.minX - trueMargin));
            el.setAttribute('y', String(box.minY - trueMargin));
            el.setAttribute('width', String(box.maxX - box.minX + trueMargin * 2));
            el.setAttribute('height', String(box.maxY - box.minY + trueMargin * 2));
        };
        applyMargin(bboxRectRef.current, displayBbox);
        applyMargin(bboxRectOldRef.current, bbox);
    }, [displayBbox, bbox, ctmSource, zoom]);
    const centerX = displayBbox ? (displayBbox.minX + displayBbox.maxX) / 2 : 0;
    const centerY = displayBbox ? (displayBbox.minY + displayBbox.maxY) / 2 : 0;

    const cornerPoints: Record<'nw' | 'ne' | 'sw' | 'se', [number, number]> = displayBbox ? {
        nw: [displayBbox.minX, displayBbox.minY],
        ne: [displayBbox.maxX, displayBbox.minY],
        sw: [displayBbox.minX, displayBbox.maxY],
        se: [displayBbox.maxX, displayBbox.maxY],
    } : { nw: [0, 0], ne: [0, 0], sw: [0, 0], se: [0, 0] };
    const edgePoints: Record<'n' | 's' | 'e' | 'w', [number, number]> = displayBbox ? {
        n: [(displayBbox.minX + displayBbox.maxX) / 2, displayBbox.minY],
        s: [(displayBbox.minX + displayBbox.maxX) / 2, displayBbox.maxY],
        e: [displayBbox.maxX, (displayBbox.minY + displayBbox.maxY) / 2],
        w: [displayBbox.minX, (displayBbox.minY + displayBbox.maxY) / 2],
    } : { n: [0, 0], s: [0, 0], e: [0, 0], w: [0, 0] };
    const bufferAnchor: [number, number] = displayBbox
        ? [displayBbox.minX + (displayBbox.maxX - displayBbox.minX) * 0.25, displayBbox.minY]
        : [0, 0];
    // The mirror button sits on the top edge, opposite the buffer handle (which is at 25%).
    const mirrorAnchor: [number, number] = displayBbox
        ? [displayBbox.minX + (displayBbox.maxX - displayBbox.minX) * 0.75, displayBbox.minY]
        : [0, 0];
    // The horizontal mirror button sits on the right edge, a quarter down.
    const mirrorHAnchor: [number, number] = displayBbox
        ? [displayBbox.maxX, displayBbox.minY + (displayBbox.maxY - displayBbox.minY) * 0.25]
        : [0, 0];
    const skewAnchor: [number, number] = edgePoints.s;
    // Skew is horizontal only, so n and s are two equivalent grab points for the same behavior.
    const SKEW_ZONE_EDGES = ['n', 's'] as const;

    const handleSpecs = displayBbox ? [
        ...(Object.entries(cornerPoints) as [keyof typeof cornerPoints, [number, number]][]).flatMap(([key, [x, y]]) => [
            { key: `resize-${key}`, fromX: centerX, fromY: centerY, toX: x, toY: y, pushPx: RESIZE_HANDLE_PUSH_PX_CORNER },
            ...(onHandleDragStart && wantsHandle('rotate') ? [{ key: `rotate-${key}`, fromX: centerX, fromY: centerY, toX: x, toY: y, pushPx: ROTATE_ZONE_PUSH_PX }] : []),
        ]),
        ...(Object.entries(edgePoints) as [keyof typeof edgePoints, [number, number]][]).map(([key, [x, y]]) => (
            { key: `resize-${key}`, fromX: centerX, fromY: centerY, toX: x, toY: y, pushPx: RESIZE_HANDLE_PUSH_PX_EDGE }
        )),
        ...(onHandleDragStart ? [
            ...(wantsHandle('buffer') ? [{ key: 'buffer', fromX: centerX, fromY: centerY, toX: bufferAnchor[0], toY: bufferAnchor[1], pushPx: BUFFER_HANDLE_PUSH_PX }] : []),
            ...(onMirror ? [{ key: 'mirror', fromX: centerX, fromY: centerY, toX: mirrorAnchor[0], toY: mirrorAnchor[1], pushPx: BUFFER_HANDLE_PUSH_PX }] : []),
            ...(onMirrorHorizontal ? [{ key: 'mirror-h', fromX: centerX, fromY: centerY, toX: mirrorHAnchor[0], toY: mirrorHAnchor[1], pushPx: BUFFER_HANDLE_PUSH_PX }] : []),
            ...(wantsHandle('skew') ? SKEW_ZONE_EDGES : []).map(pos => ({ key: `skew-${pos}`, fromX: centerX, fromY: centerY, toX: edgePoints[pos][0], toY: edgePoints[pos][1], pushPx: ROTATE_ZONE_PUSH_PX })),
        ] : []),
        ...(skewPivot && onPivotDragStart && !isPivotDragging ? [{ key: 'skew-pivot', fromX: skewPivot[0], fromY: skewPivot[1], toX: skewPivot[0], toY: skewPivot[1] }] : []),
    ] : [];
    const refFor = useLiveScreenHandles(ctmSource, handleSpecs);

    if (ids.length < 1 || !bbox || !displayBbox) return null;

    const handleMouseDown = (corner: BboxDragState['corner']) => (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        // Declutter-during-resize is a DOM class, not React state: driving it from the per-mousemove
        // `dragPreview` prop re-rendered the whole P_Shapes tree. Positions are kept live by
        // processBboxDrag via updateBboxOverlayDom.
        // The class also goes on document.body because the handles are HTML portaled there, out of
        // reach of a descendant selector on the SVG group.
        const g = groupRef.current;
        g?.classList.add('bbox-corner-dragging');
        document.body.classList.add('bbox-corner-dragging');
        const clearDraggingClass = () => {
            g?.classList.remove('bbox-corner-dragging');
            document.body.classList.remove('bbox-corner-dragging');
            window.removeEventListener('mouseup', clearDraggingClass);
        };
        window.addEventListener('mouseup', clearDraggingClass);
        onDragStart({
            corner,
            startX: e.clientX,
            startY: e.clientY,
            startBbox: bbox,
        });
    };

    // Long delay so tooltips don't pop up during a quick hover-and-drag.
    const HANDLE_TIP_DELAY_MS = 1500;
    const HANDLE_TIP: Record<BboxDragState['corner'], string> = {
        nw: 'Resize (corner)', ne: 'Resize (corner)', sw: 'Resize (corner)', se: 'Resize (corner)',
        n: 'Resize (height)', s: 'Resize (height)', e: 'Resize (width)', w: 'Resize (width)',
    };

    // Rotation is grabbed just outside a corner; the pivot defaults to the bbox center (resolved
    // in useBboxDragHandlers.ts). A custom pivot is set via ShapePropsPanel's Rotate section.
    const ROTATE_CURSOR = 'url("data:image/svg+xml;utf8,' +
        '<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'22\' height=\'22\' viewBox=\'0 0 22 22\'>' +
        '<path d=\'M5 11a6 6 0 1 1 2.2 4.6\' fill=\'none\' stroke=\'black\' stroke-width=\'2.2\'/>' +
        '<path d=\'M3.6 8.6l1 3.6 3.6-1z\' fill=\'black\'/>' +
        '</svg>") 11 11, pointer';

    const TRANSFORM_HANDLE_TIP: Record<TransformHandleKind, string> = {
        rotate: 'Rotate (drag)',
        skew: 'Skew (drag)',
        buffer: 'Drag upwards for positive buffer,\n downwards for negative buffer',
    };

    // Bigger zone z-ordered below the resize handle (index.css).
    const makeRotateZone = (pos: 'nw' | 'ne' | 'sw' | 'se') => {
        if (!onHandleDragStart || !wantsHandle('rotate')) return null;
        return createPortal(
            <Tip content="Rotate (drag)" delayDuration={HANDLE_TIP_DELAY_MS}>
                <div
                    key={'rotate-' + pos}
                    ref={refFor(`rotate-${pos}`)}
                    className={'html-canvas-handle bbox-rotate-html ' + pos + hiddenClass}
                    onMouseDown={e => { e.preventDefault(); e.stopPropagation(); hold(); onHandleDragStart('rotate', e); }}
                    style={{ cursor: ROTATE_CURSOR }}
                />
            </Tip>,
            document.body, `rotate-${pos}`
        );
    };

    // Invisible hover zone around the n/s resize handles, mirroring makeRotateZone; it also owns
    // the pivot hover-reveal timer.
    const makeSkewZone = (pos: 'n' | 's') => {
        if (!onHandleDragStart || !wantsHandle('skew')) return null;
        return createPortal(
            <Tip content="Skew (drag)" delayDuration={HANDLE_TIP_DELAY_MS}>
                <div
                    key={'skew-' + pos}
                    ref={refFor(`skew-${pos}`)}
                    className={'html-canvas-handle bbox-skew-html ' + pos + hiddenClass}
                    onMouseDown={e => { e.preventDefault(); e.stopPropagation(); hold(); onHandleDragStart('skew', e); }}
                    onMouseEnter={() => {
                        pivotHoverRevealTimerRef.current = setTimeout(() => {
                            setPivotUiVisible(true);
                            clearPivotHideTimer();
                        }, PIVOT_HOVER_REVEAL_MS);
                    }}
                    onMouseLeave={() => {
                        if (pivotHoverRevealTimerRef.current) {
                            clearTimeout(pivotHoverRevealTimerRef.current);
                            pivotHoverRevealTimerRef.current = null;
                        }
                        if (activeHandle !== 'skew') schedulePivotHide();
                    }}
                    style={{ cursor: 'ns-resize' }}
                />
            </Tip>,
            document.body, `skew-${pos}`
        );
    };

    const renderSkewPivotMarker = () => {
        if (!skewPivot || !onPivotDragStart || !pivotUiVisible) return null;
        return createPortal(
            <Tip content="Skew pivot (drag to move)" delayDuration={HANDLE_TIP_DELAY_MS}>
                <div
                    ref={refFor('skew-pivot')}
                    className="html-canvas-handle pivot-marker-html"
                    onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onPivotDragStart('skew', e); }}
                    onMouseEnter={clearPivotHideTimer}
                    onMouseLeave={() => { if (activeHandle !== 'skew') schedulePivotHide(); }}
                    style={{ cursor: 'pointer' }}
                />
            </Tip>,
            document.body, 'skew-pivot'
        );
    };

    const CORNER_POSITIONS = new Set<BboxDragState['corner']>(['nw', 'ne', 'sw', 'se']);
    const makeBboxHandle = (pos: BboxDragState['corner']) => {
        const handle = (
            <div
                key={pos}
                ref={refFor(`resize-${pos}`)}
                className={'html-canvas-handle bbox-resize-html ' + pos + hiddenClass}
                onMouseDown={e => { hold(); handleMouseDown(pos)(e); }}
            />
        );
        const tipContent = CORNER_POSITIONS.has(pos) ? 'Hold Shift to resize proportionally' : HANDLE_TIP[pos];
        return createPortal(
            <Tip content={tipContent} delayDuration={HANDLE_TIP_DELAY_MS}>{handle}</Tip>,
            document.body, `resize-${pos}`
        );
    };

    const makeBufferHandle = () => {
        if (!onHandleDragStart || !wantsHandle('buffer')) return null;
        const active = activeHandle === 'buffer';
        return createPortal(
            <Tip content={TRANSFORM_HANDLE_TIP.buffer} delayDuration={HANDLE_TIP_DELAY_MS}>
                <div
                    ref={refFor('buffer')}
                    className={'html-canvas-handle transform-handle-html buffer' + (active ? ' active' : '')}
                    onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onHandleDragStart('buffer', e); }}
                    style={{ cursor: 'pointer' }}
                >
                    ◎
                </div>
            </Tip>,
            document.body, 'buffer'
        );
    };

    const makeMirrorHandle = () => {
        if (!onMirror) return null;
        return createPortal(
            <Tip content="Mirror (flip left-right)" delayDuration={HANDLE_TIP_DELAY_MS}>
                <div
                    ref={refFor('mirror')}
                    className="html-canvas-handle transform-handle-html mirror"
                    onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={e => { e.stopPropagation(); onMirror(); }}
                    style={{ cursor: 'pointer' }}
                >
                    <svg viewBox="0 0 10 10" width="9" height="9" fill="currentColor" aria-hidden="true">
                        <path d="M0.5 1.5L4 5L0.5 8.5Z" /><path d="M9.5 1.5L6 5L9.5 8.5Z" />
                        <line x1="5" y1="0.5" x2="5" y2="9.5" stroke="currentColor" strokeWidth="0.9" strokeDasharray="1.4 1" />
                    </svg>
                </div>
            </Tip>,
            document.body, 'mirror'
        );
    };

    const makeMirrorHorizontalHandle = () => {
        if (!onMirrorHorizontal) return null;
        return createPortal(
            <Tip content="Mirror (flip up-down)" delayDuration={HANDLE_TIP_DELAY_MS}>
                <div
                    ref={refFor('mirror-h')}
                    className="html-canvas-handle transform-handle-html mirror"
                    onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={e => { e.stopPropagation(); onMirrorHorizontal(); }}
                    style={{ cursor: 'pointer' }}
                >
                    <svg viewBox="0 0 10 10" width="9" height="9" fill="currentColor" aria-hidden="true">
                        <path d="M1.5 0.5L5 4L8.5 0.5Z" /><path d="M1.5 9.5L5 6L8.5 9.5Z" />
                        <line x1="0.5" y1="5" x2="9.5" y2="5" stroke="currentColor" strokeWidth="0.9" strokeDasharray="1.4 1" />
                    </svg>
                </div>
            </Tip>,
            document.body, 'mirror-h'
        );
    };

    // Outset by half a stroke width so the centered stroke's inner edge lands on the true bbox.
    // `zoom` is not screen px per world unit (it depends on viewport width), so this is only a
    // first-paint fallback; the layout effect above corrects it from getScreenCTM().
    const bboxRectMargin = (BBOX_STROKE_WIDTH_PX / 2) / zoom;

    return (
        <>
            {createPortal(
                <g className={'selected-shapes-bbox' + hiddenClass} ref={groupRef}>
                    {/* Old bbox, greyed during drag. Always mounted: resize visibility is a CSS rule on
                        `bbox-corner-dragging` (index.css); the opacity here covers the buffer preview. */}
                    <rect
                        ref={bboxRectOldRef}
                        className="bbox-rect bbox-rect-old"
                        x={bbox.minX - bboxRectMargin}
                        y={bbox.minY - bboxRectMargin}
                        width={bbox.maxX - bbox.minX + bboxRectMargin * 2}
                        height={bbox.maxY - bbox.minY + bboxRectMargin * 2}
                        vectorEffect="non-scaling-stroke"
                        stroke="#999"
                        style={{ opacity: dragPreview ? 0.3 : undefined }}
                    />

                    {/* Current/new bounding box rect */}
                    <rect
                        ref={bboxRectRef}
                        className="bbox-rect"
                        x={displayBbox.minX - bboxRectMargin}
                        y={displayBbox.minY - bboxRectMargin}
                        width={displayBbox.maxX - displayBbox.minX + bboxRectMargin * 2}
                        height={displayBbox.maxY - displayBbox.minY + bboxRectMargin * 2}
                        vectorEffect="non-scaling-stroke"
                    />

                    {!hideBadges && <SelectionTypeBadges shapes={shapes} selectedShapeIds={selectedShapeIds} bbox={displayBbox} zoom={zoom} />}
                    {/* Skew axis from the s-edge anchor to the pivot; same pivotUiVisible gate as the marker. */}
                    {skewPivot && onPivotDragStart && pivotUiVisible && (
                        <line
                            className="skew-axis-line"
                            x1={skewAnchor[0]} y1={skewAnchor[1]}
                            x2={skewPivot[0]} y2={skewPivot[1]}
                        />
                    )}
                </g>,
                ctmSource
            )}
            {/* Rotate/skew zones sit under the resize handles; render them first. */}
            {(['nw', 'ne', 'sw', 'se'] as const).map(makeRotateZone)}
            {(['n', 's'] as const).map(makeSkewZone)}
            {(['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'] as const).map(makeBboxHandle)}
            {makeBufferHandle()}
            {makeMirrorHandle()}
            {makeMirrorHorizontalHandle()}
            {renderSkewPivotMarker()}
        </>
    );
};

export default memo(BoundingBoxOverlay);

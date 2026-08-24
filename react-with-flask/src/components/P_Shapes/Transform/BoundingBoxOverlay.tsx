import React, { useMemo, useEffect, useLayoutEffect, useRef, memo } from 'react';
import { createPortal } from 'react-dom';
import type { ShapesDict, SelectedShapeEntry, ShapeId } from '../../../types';
import { allExteriorPoints } from '../VectorShape/svg_shape';
import { useEditorStore } from '../../../stores/editorStore';

interface BoundingBox {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
}

interface BboxDragState {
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
    /** Rotate/skew/buffer handles along the top edge — mousedown starts that transform's own
     *  drag (managed entirely by the caller, separate from the resize drag above). */
    onHandleDragStart?: (kind: TransformHandleKind, e: React.MouseEvent) => void;
    activeHandle?: TransformHandleKind | null;
    /** Where rotate/skew currently pivot around, in SVG coords — null when there's no single
     *  shared pivot to show (e.g. rotCenterMode 'shape' with multiple shapes selected, each
     *  spinning around its own center). When present, a line + draggable marker are drawn from
     *  the handle to this point; dragging the marker relocates the pivot. */
    rotatePivot?: [number, number] | null;
    skewPivot?: [number, number] | null;
    onPivotDragStart?: (kind: 'rotate' | 'skew', e: React.MouseEvent) => void;
    /** When true, don't force this overlay to the top of the paint order — instead force the
     *  vertex-points group (`.svg-points`, rendered by SvgPoints) there instead. For an
     *  axis-aligned shape, its corner vertices sit exactly on top of the bbox's own corner
     *  resize-handles; when vertices are actually selected, dragging one of those coincident
     *  points should move the vertex, not resize the box. */
    vertexPriority?: boolean;
    /** Called with the currently-selected shape ids every time this overlay positions itself at
     *  the end of the SVG root -- lets the caller promote those shapes' own DOM nodes to be even
     *  later siblings, so a selected shape paints/hit-tests above this overlay's handles. Must be
     *  invoked from inside the same layout effect that positions this overlay (see below) --
     *  this effect has no dependency array and re-fires on unrelated renders too, so promoting
     *  from a separately-scheduled effect can't reliably stay "after" it. */
    onPromoteShapes?: (selectedIds: ShapeId[]) => void;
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

export const BoundingBoxOverlay: React.FC<BoundingBoxOverlayProps> = ({
    svgRef,
    selectedShapeIds,
    shapes,
    onDragStart,
    onDragEnd,
    dragPreview,
    onHandleDragStart,
    activeHandle,
    rotatePivot,
    skewPivot,
    onPivotDragStart,
    vertexPriority,
    onPromoteShapes,
}) => {
    const zoom = useEditorStore(s => s.zoom);
    const ids = useMemo(
        () => selectedShapeIds.map(([id]) => id).filter(id => id in shapes),
        [selectedShapeIds, shapes]
    );

    const bbox = useMemo(() => computeBoundingBox(shapes, ids), [shapes, ids]);

    // SVG has no z-index — paint order is DOM order. The per-vertex edit-point handles
    // (rendered elsewhere) can end up after us in the DOM and sit exactly on top of a bbox
    // corner handle whenever a shape's vertex coincides with its own bbox corner (e.g. any
    // rectangle), silently swallowing the resize-handle's clicks. Force this group to always be
    // the last child of the SVG root so it always paints (and hit-tests) on top — unless
    // vertexPriority flips that: vertices are actually selected, so the coincident point should
    // hit-test as a vertex-drag, not a bbox resize.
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
        // Promote selected shapes to sit even later than this overlay -- must happen right here,
        // immediately after the above, not from a separately-scheduled effect (see the
        // onPromoteShapes prop doc comment for why).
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

    if (ids.length < 1 || !bbox) return null;

    const handleMouseDown = (corner: BboxDragState['corner']) => (e: React.MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        onDragStart({
            corner,
            startX: e.clientX,
            startY: e.clientY,
            startBbox: bbox,
        });
    };

    const make_bbox_handle = (pos: BboxDragState['corner'], cx: number, cy: number) => (
        <circle
            key={pos}
            className={'bbox-handle ' + pos}
            cx={cx}
            cy={cy}
            r="calc(180px / var(--zoom, 1))"
            onMouseDown={handleMouseDown(pos)}
            style={{ pointerEvents: 'auto' }}
        />
    );

    const displayBbox = dragPreview || bbox;

    // Rotate/skew handles — a stick rising (rotate, top edge) or dropping (skew, bottom edge)
    // from the bbox, both at 50% width, with a symbol at the end. The buffer handle instead sits
    // directly on the top edge itself (no stick) at 25% — dragging it up/down maps straight to a
    // positive/negative buffer distance, so there's no "raised" position to imply.
    const topY = displayBbox.minY;
    const bottomY = displayBbox.maxY;
    const bboxWidth = displayBbox.maxX - displayBbox.minX;
    // Fixed absolute screen-space distance (not tied to the shape's own bbox size — a large shape
    // and a tiny one both get a stick that clears the top/bottom-center resize handles by the same
    // apparent amount on screen). world units = screen px / zoom, matching the same "180px /
    // var(--zoom, 1)" convention the handle circles below already use for their radius, just
    // computed here as a plain number since these values feed cy/y2 coordinates, not a CSS calc.
    // Must clear BOTH the bbox resize handle's own hit-radius (180px, `make_bbox_handle` below)
    // AND the rotate/skew handle's own hit-radius (150px, `transform-handle-hit` below) — the two
    // circles overlap whenever the stick is shorter than that sum, regardless of zoom or shape
    // size (previously 220, well under 180+150=330 -- always overlapping in practice, not just at
    // some zoom levels, which is why "there's enough space on screen" didn't help).
    const stickLen = 370 / zoom;
    const handleTopY = topY - stickLen;
    const handleBottomY = bottomY + stickLen;

    const make_transform_handle = (kind: TransformHandleKind, xFraction: number, symbol: string, pivot?: [number, number] | null) => {
        if (!onHandleDragStart) return null;
        const hx = displayBbox.minX + bboxWidth * xFraction;
        const active = activeHandle === kind;
        const onEdge = kind === 'buffer';
        const edgeY = kind === 'skew' ? bottomY : topY;
        const hy = onEdge ? edgeY : (kind === 'skew' ? handleBottomY : handleTopY);
        return (
            <g key={kind} className={'transform-handle ' + kind + (active ? ' active' : '')}>
                {/* Stick + hit-circle + symbol live in their own sub-group so a live drag can spin
                    them around the pivot (like a turn-knob) without touching the pivot-line/marker
                    below, which must stay independent — the pivot itself doesn't move just because
                    you're dragging the amount handle. See processTransformDrag's rotate/skew
                    branches, which set a transform="rotate(...)" on .transform-handle-inner. */}
                <g className="transform-handle-inner">
                    <circle
                        cx={hx}
                        cy={hy}
                        r="calc(150px / var(--zoom, 1))"
                        className="transform-handle-hit"
                        onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onHandleDragStart(kind, e); }}
                        style={{ pointerEvents: 'auto', cursor: kind === 'rotate' ? 'grab' : 'pointer' }}
                    />
                    <text
                        x={hx}
                        y={hy}
                        textAnchor="middle"
                        dominantBaseline="central"
                        style={{ pointerEvents: 'none', fontSize: 'calc(210px / var(--zoom, 1))', userSelect: 'none' }}
                        className="transform-handle-symbol"
                    >
                        {symbol}
                    </text>
                </g>
                {/* Pivot line + draggable marker — only for rotate/skew, only when there's a
                    single shared pivot point to show. The handle circle above stays put when
                    this marker is dragged; only the pivot itself moves. The line itself (not just
                    the small marker circle) is draggable too — a wide invisible hit-line
                    underneath the visible dashed one, same onPivotDragStart as the marker. */}
                {pivot && onPivotDragStart && (kind === 'rotate' || kind === 'skew') && (
                    <>
                        <line x1={hx} y1={hy} x2={pivot[0]} y2={pivot[1]} className="pivot-line-hit"
                            onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onPivotDragStart(kind, e); }}
                            style={{ pointerEvents: 'auto', cursor: 'pointer' }} />
                        <line x1={hx} y1={hy} x2={pivot[0]} y2={pivot[1]} className={'pivot-line ' + kind} style={{ pointerEvents: 'none' }} />
                        <circle
                            cx={pivot[0]}
                            cy={pivot[1]}
                            r="calc(60px / var(--zoom, 1))"
                            className={'pivot-marker ' + kind}
                            onMouseDown={e => { e.preventDefault(); e.stopPropagation(); onPivotDragStart(kind, e); }}
                            style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                        />
                    </>
                )}
            </g>
        );
    };

    return createPortal(
        <g className='selected-shapes-bbox' ref={groupRef}>
            {/* Old bounding box (greyed out during drag) */}
            {dragPreview && (
                <rect
                    className="bbox-rect bbox-rect-old"
                    x={bbox.minX}
                    y={bbox.minY}
                    width={bbox.maxX - bbox.minX}
                    height={bbox.maxY - bbox.minY}
                    opacity={0.3}
                    stroke="#999"
                />
            )}

            {/* Current/new bounding box rect */}
            <rect
                className="bbox-rect"
                x={displayBbox.minX}
                y={displayBbox.minY}
                width={displayBbox.maxX - displayBbox.minX}
                height={displayBbox.maxY - displayBbox.minY}
            />

            {/* Corner handles */}
            {make_bbox_handle('nw', displayBbox.minX, displayBbox.minY)}
            {make_bbox_handle('ne', displayBbox.maxX, displayBbox.minY)}
            {make_bbox_handle('sw', displayBbox.minX, displayBbox.maxY)}
            {make_bbox_handle('se', displayBbox.maxX, displayBbox.maxY)}
            {/* Edge midpoint handles */}
            {make_bbox_handle('n', (displayBbox.minX + displayBbox.maxX) / 2, displayBbox.minY)}
            {make_bbox_handle('s', (displayBbox.minX + displayBbox.maxX) / 2, displayBbox.maxY)}
            {make_bbox_handle('e', displayBbox.maxX, (displayBbox.minY + displayBbox.maxY) / 2)}
            {make_bbox_handle('w', displayBbox.minX, (displayBbox.minY + displayBbox.maxY) / 2)}
            {/* Buffer (top edge, 25%), rotate (top edge, 50%), skew (bottom edge, 50%) — hidden
                during a corner-resize drag (dragPreview set, activeHandle null) to declutter, but
                NOT during buffer's own drag: buffer now sets dragPreview too (its periodic
                preview), and activeHandle !== null there tells the two conditions apart. */}
            {(!dragPreview || activeHandle !== null) && make_transform_handle('buffer', 0.25, '◎')}
            {(!dragPreview || activeHandle !== null) && make_transform_handle('rotate', 0.5, '↻', rotatePivot)}
            {(!dragPreview || activeHandle !== null) && make_transform_handle('skew', 0.5, '◫', skewPivot)}
        </g>,
        svgRef
    );
};

export default memo(BoundingBoxOverlay);

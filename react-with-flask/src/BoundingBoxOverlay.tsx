import React, { useMemo, useEffect, useLayoutEffect, useRef, memo } from 'react';
import { createPortal } from 'react-dom';
import type { ShapesDict, SelectedShapeEntry } from './types';
import { allExteriorPoints } from './svg_shape';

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
}) => {
    const ids = useMemo(
        () => selectedShapeIds.map(([id]) => id).filter(id => id in shapes),
        [selectedShapeIds, shapes]
    );

    const bbox = useMemo(() => computeBoundingBox(shapes, ids), [shapes, ids]);

    // SVG has no z-index — paint order is DOM order. The per-vertex edit-point handles
    // (rendered elsewhere) can end up after us in the DOM and sit exactly on top of a bbox
    // corner handle whenever a shape's vertex coincides with its own bbox corner (e.g. any
    // rectangle), silently swallowing the resize-handle's clicks. Force this group to always be
    // the last child of the SVG root so it always paints (and hit-tests) on top.
    const groupRef = useRef<SVGGElement | null>(null);
    useLayoutEffect(() => {
        const g = groupRef.current;
        if (g && g.parentNode && g.parentNode.lastElementChild !== g) {
            g.parentNode.appendChild(g);
        }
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

    // Rotate/skew handles — a stick rising from the top edge with a symbol at the end,
    // positioned at 50% (rotate), 75% (skew) along the bbox width. Stick length scales with
    // the bbox so it stays proportionate at any shape size. The buffer handle instead sits
    // directly on the top edge itself (no stick) at 25% — dragging it up/down maps straight
    // to a positive/negative buffer distance, so there's no "raised" position to imply.
    const topY = displayBbox.minY;
    const bboxWidth = displayBbox.maxX - displayBbox.minX;
    const bboxHeight = displayBbox.maxY - displayBbox.minY;
    const stickLen = Math.max(bboxHeight * 0.25, bboxWidth * 0.1, 60) * 0.5;
    const handleTopY = topY - stickLen;

    const make_transform_handle = (kind: TransformHandleKind, xFraction: number, symbol: string) => {
        if (!onHandleDragStart) return null;
        const hx = displayBbox.minX + bboxWidth * xFraction;
        const active = activeHandle === kind;
        const onEdge = kind === 'buffer';
        const hy = onEdge ? topY : handleTopY;
        return (
            <g key={kind} className={'transform-handle ' + kind + (active ? ' active' : '')}>
                {!onEdge && <line x1={hx} y1={topY} x2={hx} y2={hy} className="transform-handle-stick" />}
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
            {/* Rotate/skew/buffer handles (top edge, 50%/75%/25%) */}
            {!dragPreview && make_transform_handle('buffer', 0.25, '◎')}
            {!dragPreview && make_transform_handle('rotate', 0.5, '↻')}
            {!dragPreview && make_transform_handle('skew', 0.75, '◫')}
        </g>,
        svgRef
    );
};

export default memo(BoundingBoxOverlay);

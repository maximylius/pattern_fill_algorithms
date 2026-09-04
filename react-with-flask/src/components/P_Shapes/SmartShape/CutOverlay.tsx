import { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { CutMarker } from './SmartShapeForm';

interface CutOverlayProps {
    svgRef: SVGSVGElement;
    /** Draggable cut-line handles for the currently-open SmartShapeForm in 'update' mode — see
     *  CutMarker's doc comment in SmartShapeForm.tsx for the underlying math and its known
     *  approximations. null when the shape has no (or a single) cut boundary. */
    markers: CutMarker[] | null;
}

/** Throttle for live onDrag calls — matches OffsetPointsOverlay's own reasoning: each call
 *  triggers a SmartShapeForm re-render + a debounced preview fetch, so this stays well below
 *  animation-frame rate. */
const DRAG_THROTTLE_MS = 60;

/** ROADMAP: "the handles distance to the centroid shall be increased by 10%" -- scales the
 *  rendered handle CIRCLES (not the cut line itself) 10% further from the shape's anchor. */
const HANDLE_DISTANCE_SCALE = 1.1;

type DragKind = 'angle' | 'position';
type DragState = { marker: CutMarker; kind: DragKind; endpointIndex: 0 | 1; lastCall: number };

/** On-canvas draggable cut-line editing for a selected CircleSegment-family smart shape
 *  (ROADMAP 0.3): each cut boundary renders as a line across the shape with two draggable
 *  endpoint handles (drag either one to rotate that individual cut — "explodes" cut_angles from
 *  a cycled/abbreviated value to one explicit entry per cut, see commitAngle in SmartShapeForm)
 *  and one draggable midpoint handle (drag to shift the cut along its own axis, changing its
 *  `cuts` fraction). The actively-dragged line "lights up" (a distinct highlight class) for the
 *  duration of the drag. Rendered after BoundingBoxOverlay/RingOverlay in DOM order (both portal
 *  into the same svgRef), so these handles sit in the foreground relative to the bbox handles. */
export default function CutOverlay({ svgRef, markers }: CutOverlayProps) {
    const [dragging, setDragging] = useState<{ key: string; kind: DragKind } | null>(null);
    const dragRef = useRef<DragState | null>(null);

    if (!markers || markers.length === 0) return null;

    const toSvgPoint = (clientX: number, clientY: number) => {
        const ctm = svgRef.getScreenCTM();
        if (!ctm) return { x: 0, y: 0 };
        const pt = svgRef.createSVGPoint();
        pt.x = clientX; pt.y = clientY;
        const p = pt.matrixTransform(ctm.inverse());
        return { x: p.x, y: p.y };
    };

    const startDrag = (marker: CutMarker, kind: DragKind, endpointIndex: 0 | 1) => {
        dragRef.current = { marker, kind, endpointIndex, lastCall: 0 };
        setDragging({ key: marker.key, kind });

        const handleMouseMove = (e: MouseEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            const now = Date.now();
            if (now - drag.lastCall < DRAG_THROTTLE_MS) return;
            drag.lastCall = now;
            const svgPt = toSvgPoint(e.clientX, e.clientY);
            if (drag.kind === 'angle') drag.marker.onDragAngle(svgPt.x, svgPt.y, drag.endpointIndex);
            else drag.marker.onDragPosition(svgPt.x, svgPt.y);
        };
        const handleMouseUp = (e: MouseEvent) => {
            const drag = dragRef.current;
            if (drag) {
                // Final, unthrottled commit so the release position is always exact — the
                // debounced fetchPreview in SmartShapeForm then auto-applies it as a single
                // committed change (and a single undo entry) once it resolves.
                const svgPt = toSvgPoint(e.clientX, e.clientY);
                if (drag.kind === 'angle') drag.marker.onDragAngle(svgPt.x, svgPt.y, drag.endpointIndex);
                else drag.marker.onDragPosition(svgPt.x, svgPt.y);
            }
            dragRef.current = null;
            setDragging(null);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
    };

    return createPortal(
        <g className="cut-overlay">
            {markers.map(m => {
                const isActive = dragging?.key === m.key;
                return (
                    <g key={m.key} className={isActive ? 'cut-marker-active' : undefined}>
                        {/* Cut axis line — click-drag anywhere on it (not just the midpoint dot)
                            to shift the cut along its own axis. Highlights while shifting. */}
                        <line
                            x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2}
                            className={'cut-line' + (isActive ? ' cut-line-shifting' : '')}
                            style={{ pointerEvents: 'stroke', cursor: 'ns-resize' }}
                            strokeWidth="calc(24px / var(--zoom, 1))"
                            onMouseDown={e => {
                                if (e.button !== 0) return;
                                e.preventDefault(); e.stopPropagation();
                                startDrag(m, 'position', 0);
                            }}
                        />
                        {/* Midpoint handle — visual affordance for the axis-shift drag above.
                            Rendered 10% further from the anchor than the true midpoint (ROADMAP:
                            "the handles distance to the centroid shall be increased by 10%") --
                            purely a bigger/easier-to-grab visual target, the cut axis LINE above
                            still renders at the true x1/y1/x2/y2. */}
                        <circle
                            cx={m.anchorX + (m.mx - m.anchorX) * HANDLE_DISTANCE_SCALE}
                            cy={m.anchorY + (m.my - m.anchorY) * HANDLE_DISTANCE_SCALE}
                            r="calc(28px / var(--zoom, 1))"
                            className={'cut-midpoint-handle' + (isActive && dragging?.kind === 'position' ? ' cut-line-shifting' : '')}
                            style={{ pointerEvents: 'auto', cursor: 'ns-resize' }}
                            onMouseDown={e => {
                                if (e.button !== 0) return;
                                e.preventDefault(); e.stopPropagation();
                                startDrag(m, 'position', 0);
                            }}
                        />
                        {/* Outermost-ring endpoint handles — drag either one to change this
                            individual cut's angle, keeping the OTHER endpoint fixed in place
                            (ROADMAP). 3x larger than before (36px -> 108px) for easier grabbing,
                            and rendered 10% further from the anchor than the true endpoint (same
                            "increased handle distance to centroid" ask as the midpoint above). */}
                        {([{ x: m.x1, y: m.y1 }, { x: m.x2, y: m.y2 }] as const).map((pt, i) => (
                            <circle
                                key={i}
                                cx={m.anchorX + (pt.x - m.anchorX) * HANDLE_DISTANCE_SCALE}
                                cy={m.anchorY + (pt.y - m.anchorY) * HANDLE_DISTANCE_SCALE}
                                r="calc(108px / var(--zoom, 1))"
                                className={'cut-endpoint-handle' + (isActive && dragging?.kind === 'angle' ? ' cut-endpoint-active' : '')}
                                style={{ pointerEvents: 'auto', cursor: 'grab' }}
                                onMouseDown={e => {
                                    if (e.button !== 0) return;
                                    e.preventDefault(); e.stopPropagation();
                                    startDrag(m, 'angle', i as 0 | 1);
                                }}
                            />
                        ))}
                    </g>
                );
            })}
        </g>,
        svgRef
    );
}

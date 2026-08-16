import { useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { RingMarker, AddMarker } from './SmartShapeForm';

interface RingHandleOverlayProps {
    svgRef: SVGSVGElement;
    /** Draggable ring-radius handles for the currently-open SmartShapeForm in 'update' mode — see
     *  RingMarker's doc comment in SmartShapeForm.tsx for the underlying math and its known
     *  approximations. null when the shape has no `rings` param. */
    ringMarkers: RingMarker[] | null;
    /** "+" add-cut/add-ring buttons — see AddMarker's doc comment. null when neither applies. */
    addMarkers: AddMarker[] | null;
}

/** Throttle for live onDrag calls — matches CutOverlay/OffsetPointsOverlay's own reasoning. */
const DRAG_THROTTLE_MS = 60;

/** On-canvas draggable ring-radius handles plus "+" add-cut/add-ring buttons for a selected smart
 *  shape (ROADMAP 0.3, remaining pieces of "Improved handles for smart shapes"). Rendered after
 *  RingOverlay/CutOverlay in DOM order (all portal into the same svgRef), so these handles sit in
 *  the foreground. */
export default function RingHandleOverlay({ svgRef, ringMarkers, addMarkers }: RingHandleOverlayProps) {
    const [draggingKey, setDraggingKey] = useState<string | null>(null);
    const dragRef = useRef<{ marker: RingMarker; lastCall: number } | null>(null);

    if ((!ringMarkers || ringMarkers.length === 0) && (!addMarkers || addMarkers.length === 0)) return null;

    const toSvgPoint = (clientX: number, clientY: number) => {
        const ctm = svgRef.getScreenCTM();
        if (!ctm) return { x: 0, y: 0 };
        const pt = svgRef.createSVGPoint();
        pt.x = clientX; pt.y = clientY;
        const p = pt.matrixTransform(ctm.inverse());
        return { x: p.x, y: p.y };
    };

    const startDrag = (marker: RingMarker) => {
        dragRef.current = { marker, lastCall: 0 };
        setDraggingKey(marker.key);

        const handleMouseMove = (e: MouseEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            const now = Date.now();
            if (now - drag.lastCall < DRAG_THROTTLE_MS) return;
            drag.lastCall = now;
            const svgPt = toSvgPoint(e.clientX, e.clientY);
            drag.marker.onDrag(svgPt.x, svgPt.y);
        };
        const handleMouseUp = (e: MouseEvent) => {
            const drag = dragRef.current;
            if (drag) {
                // Final, unthrottled commit so the release position is always exact.
                const svgPt = toSvgPoint(e.clientX, e.clientY);
                drag.marker.onDrag(svgPt.x, svgPt.y);
            }
            dragRef.current = null;
            setDraggingKey(null);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
    };

    return createPortal(
        <g className="ring-handle-overlay">
            {ringMarkers?.map(m => (
                <circle
                    key={m.key}
                    cx={m.x} cy={m.y}
                    r="calc(30px / var(--zoom, 1))"
                    className={'ring-radius-handle' + (draggingKey === m.key ? ' ring-radius-handle-active' : '')}
                    style={{ pointerEvents: 'auto', cursor: 'ns-resize' }}
                    onMouseDown={e => {
                        if (e.button !== 0) return;
                        e.preventDefault(); e.stopPropagation();
                        startDrag(m);
                    }}
                />
            ))}
            {addMarkers?.map(m => (
                <g key={m.key} transform={`translate(${m.x}, ${m.y})`} style={{ cursor: 'pointer' }}
                    onMouseDown={e => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); }}
                    onClick={e => { e.preventDefault(); e.stopPropagation(); m.onClick(); }}>
                    <circle r="calc(26px / var(--zoom, 1))" className="add-boundary-handle" />
                    <line x1="calc(-13px / var(--zoom, 1))" y1={0} x2="calc(13px / var(--zoom, 1))" y2={0} className="add-boundary-handle-glyph" />
                    <line x1={0} y1="calc(-13px / var(--zoom, 1))" x2={0} y2="calc(13px / var(--zoom, 1))" className="add-boundary-handle-glyph" />
                </g>
            ))}
        </g>,
        svgRef
    );
}

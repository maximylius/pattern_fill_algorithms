import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { OffsetMarker } from './SmartShapeForm';

interface OffsetPointsOverlayProps {
    svgRef: SVGSVGElement;
    /** Draggable anchor/vanishing_point/concentric_offset markers for the currently-open
     *  SmartShapeForm, in declaration order (anchor first) — see SmartShapeForm.tsx. */
    markers: OffsetMarker[] | null;
}

/** Screen-pixel radius within which a mousedown is considered to have hit a marker, and within
 *  which multiple markers are considered "coincident" (same screen spot) and trigger the picker
 *  popup instead of an unambiguous direct drag. */
const HIT_TOLERANCE_PX = 14;
/** Minimum ms between live onDrag calls during a drag — each one triggers a SmartShapeForm
 *  re-render + a debounced preview fetch, so this is throttled well below animation-frame rate to
 *  avoid hammering both on a fast mouse move (matches the lesson learned with the bbox handles:
 *  per-frame React state updates during a drag can bog down a large tree). The marker's own
 *  on-screen position still only updates at this same rate (a small compromise for simplicity —
 *  acceptable since these markers move over a much smaller range than a whole shape). */
const DRAG_THROTTLE_MS = 60;

type PopupState = {
    candidates: OffsetMarker[];
    selectedIndex: number;
    screenX: number;
    screenY: number;
};

/** On-canvas draggable markers for a smart shape's anchor/vanishing_point/concentric_offset
 *  params. When a mousedown lands where multiple markers coincide (common — they all default to
 *  the same point), a small keyboard-navigable popup opens to pick which one to drag; dragging
 *  without engaging the popup defaults to the first (topmost) candidate, which is always anchor
 *  when anchor is one of the coincident points, matching declaration order. */
export default function OffsetPointsOverlay({ svgRef, markers }: OffsetPointsOverlayProps) {
    const groupRef = useRef<SVGGElement | null>(null);
    const [popup, setPopup] = useState<PopupState | null>(null);
    const [draggingKey, setDraggingKey] = useState<string | null>(null);
    const dragRef = useRef<{ activeKey: string; candidates: OffsetMarker[]; lastCall: number } | null>(null);

    if (!markers || markers.length === 0) return null;

    const anchor = markers.find(m => m.key === 'anchor');
    const concentric = markers.find(m => m.key === 'concentric_offset');
    const concentricDragging = draggingKey === 'concentric_offset' ? concentric : null;

    const toScreenPoint = (svgX: number, svgY: number) => {
        const ctm = svgRef.getScreenCTM();
        if (!ctm) return { x: 0, y: 0 };
        const pt = svgRef.createSVGPoint();
        pt.x = svgX; pt.y = svgY;
        const p = pt.matrixTransform(ctm);
        return { x: p.x, y: p.y };
    };

    const toSvgPoint = (clientX: number, clientY: number) => {
        const ctm = svgRef.getScreenCTM();
        if (!ctm) return { x: 0, y: 0 };
        const pt = svgRef.createSVGPoint();
        pt.x = clientX; pt.y = clientY;
        const p = pt.matrixTransform(ctm.inverse());
        return { x: p.x, y: p.y };
    };

    // SVG hit-testing already determined which single marker's circle was clicked (this fires
    // from that marker's own onMouseDown), so coincidence is checked marker-center-to-marker-
    // center against the clicked one — not against the (less precise) raw click coordinates,
    // which would make edge-of-circle clicks miss the very marker that was actually clicked.
    const findCoincident = (clicked: OffsetMarker): OffsetMarker[] => {
        const clickedScreen = toScreenPoint(clicked.x, clicked.y);
        return markers!.filter(m => {
            const s = toScreenPoint(m.x, m.y);
            return Math.hypot(s.x - clickedScreen.x, s.y - clickedScreen.y) <= HIT_TOLERANCE_PX;
        });
    };

    const startDrag = (clicked: OffsetMarker) => {
        const nearby = findCoincident(clicked);
        // Preserve declaration order (anchor first) rather than whatever order the hit-test found.
        const ordered = markers!.filter(m => nearby.some(c => c.key === m.key));
        const candidates = ordered.length > 0 ? ordered : [clicked];

        dragRef.current = { activeKey: candidates[0].key, candidates, lastCall: 0 };
        setDraggingKey(candidates[0].key);
        if (candidates.length > 1) {
            const s = toScreenPoint(candidates[0].x, candidates[0].y);
            setPopup({ candidates, selectedIndex: 0, screenX: s.x, screenY: s.y });
        }

        const handleMouseMove = (e: MouseEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            const now = Date.now();
            if (now - drag.lastCall < DRAG_THROTTLE_MS) return;
            drag.lastCall = now;
            const svgPt = toSvgPoint(e.clientX, e.clientY);
            drag.candidates.find(m => m.key === drag.activeKey)?.onDrag(svgPt.x, svgPt.y);
        };
        const handleMouseUp = (e: MouseEvent) => {
            const drag = dragRef.current;
            if (drag) {
                // Final, unthrottled commit so the release position is always exact.
                const svgPt = toSvgPoint(e.clientX, e.clientY);
                drag.candidates.find(m => m.key === drag.activeKey)?.onDrag(svgPt.x, svgPt.y);
            }
            dragRef.current = null;
            setPopup(null);
            setDraggingKey(null);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
    };

    const movePopupSelection = (delta: number) => {
        setPopup(prev => {
            if (!prev) return prev;
            const newIndex = Math.max(0, Math.min(prev.candidates.length - 1, prev.selectedIndex + delta));
            if (dragRef.current) dragRef.current.activeKey = prev.candidates[newIndex].key;
            return { ...prev, selectedIndex: newIndex };
        });
    };

    // Icon glyph per marker kind, drawn on top of the (now ~2x bigger) marker circle:
    //  - anchor: a simple crosshair/anchor-like plus
    //  - concentric_offset: concentric rings glyph (matches what it actually controls)
    //  - vanishing_point: a "V" with its narrow tip pointing at the point itself and the open
    //    end toward the anchor (rotated to face the anchor direction)
    const markerIcon = (m: OffsetMarker) => {
        const r = 45; // local icon-space radius, scaled by the marker's own transform below
        if (m.key === 'anchor') {
            return (
                <g style={{ pointerEvents: 'none' }}>
                    <line x1={-r * 0.6} y1={0} x2={r * 0.6} y2={0} className="offset-marker-icon-stroke" />
                    <line x1={0} y1={-r * 0.6} x2={0} y2={r * 0.6} className="offset-marker-icon-stroke" />
                </g>
            );
        }
        if (m.key === 'concentric_offset') {
            return (
                <g style={{ pointerEvents: 'none' }}>
                    <circle cx={0} cy={0} r={r * 0.6} className="offset-marker-icon-stroke" fill="none" />
                    <circle cx={0} cy={0} r={r * 0.3} className="offset-marker-icon-stroke" fill="none" />
                </g>
            );
        }
        if (m.key === 'vanishing_point') {
            // Point the narrow tip at (0,0) (the marker itself) and open toward the anchor.
            const dx = anchor ? anchor.x - m.x : -1;
            const dy = anchor ? anchor.y - m.y : 0;
            const angle = Math.atan2(dy, dx) * 180 / Math.PI;
            return (
                <g style={{ pointerEvents: 'none' }} transform={`rotate(${angle})`}>
                    <path d={`M 0 0 L ${r * 0.9} ${-r * 0.45} L ${r * 0.55} 0 L ${r * 0.9} ${r * 0.45} Z`}
                        className="offset-marker-icon-stroke" fill="none" />
                </g>
            );
        }
        return null;
    };

    return (
        <>
            {createPortal(
                <g className="offset-points-overlay" ref={groupRef}>
                    {/* Connecting lines from anchor to vanishing_point/concentric_offset — makes
                        the anchor-relative relationship visible instead of two floating dots. */}
                    {anchor && markers.filter(m => m.key !== 'anchor').map(m => (
                        <line key={'line-' + m.key}
                            x1={anchor.x} y1={anchor.y} x2={m.x} y2={m.y}
                            className={'offset-marker-line offset-marker-line-' + m.key}
                            style={{ pointerEvents: 'none' }} />
                    ))}
                    {/* Tick marks along the anchor→concentric_offset line at each ring's funneled
                        position (ROADMAP 0.3, "improved handles" — read-only visual aid, no
                        interaction). Always shown whenever both the concentric_offset marker and a
                        `rings` arg are present, unlike the full ring-preview circles below which
                        only render during an active drag. Same funnel formula as those circles and
                        as RingMarker in SmartShapeForm — one tick per ring fraction, at
                        t = 1 - fraction along the anchor→offset segment. */}
                    {anchor && concentric?.ringFractions && concentric.ringFractions.length > 0 && (
                        <g style={{ pointerEvents: 'none' }} className="offset-marker-ticks">
                            {concentric.ringFractions.map((f, i) => {
                                const t = 1 - Math.max(f, 0);
                                const px = anchor.x + (concentric.x - anchor.x) * t;
                                const py = anchor.y + (concentric.y - anchor.y) * t;
                                // Perpendicular to the anchor→offset direction, fixed screen-space length.
                                const dx = concentric.x - anchor.x, dy = concentric.y - anchor.y;
                                const len = Math.hypot(dx, dy) || 1;
                                const perpX = -dy / len, perpY = dx / len;
                                const tickHalf = 16; // SVG world units — scales visually with zoom/pan like the shape itself
                                return (
                                    <line key={i}
                                        x1={px - perpX * tickHalf} y1={py - perpY * tickHalf}
                                        x2={px + perpX * tickHalf} y2={py + perpY * tickHalf}
                                        className="offset-marker-tick"
                                        style={{ strokeWidth: 'calc(4px / var(--zoom, 1))' }} />
                                );
                            })}
                        </g>
                    )}
                    {/* Ring borders funneling toward the concentric_offset point, shown live only
                        while that marker is actively being dragged. */}
                    {concentricDragging?.ringFractions && concentricDragging.rOuter && anchor && (
                        <g style={{ pointerEvents: 'none' }} className="offset-ring-preview">
                            {concentricDragging.ringFractions.map((f, i) => {
                                // Linear-interpolate each ring's center between the true outer
                                // boundary (anchor) and the concentric_offset point, at the ring's
                                // own radius fraction — matches how the backend's concentric-
                                // offset funnel behaves (outer boundary fixed, inner rings pulled
                                // toward the offset point as radius shrinks).
                                const cx = anchor.x + (concentricDragging.x - anchor.x) * (1 - Math.max(f, 0));
                                const cy = anchor.y + (concentricDragging.y - anchor.y) * (1 - Math.max(f, 0));
                                return (
                                    <circle key={i} cx={cx} cy={cy} r={Math.max(f, 0) * concentricDragging.rOuter!}
                                        className="offset-ring-preview-circle" />
                                );
                            })}
                        </g>
                    )}
                    {markers.map(m => (
                        <g key={m.key} transform={`translate(${m.x}, ${m.y})`}>
                            <circle
                                className={'offset-marker offset-marker-' + m.key}
                                cx={0}
                                cy={0}
                                r="calc(90px / var(--zoom, 1))"
                                onMouseDown={e => {
                                    // Left button only -- a middle-click pan gesture that happens
                                    // to start on top of a marker (e.g. the anchor marker sitting
                                    // at world (0,0), a common shape-insert spot) must fall through
                                    // to the canvas's own pan handler instead of being hijacked
                                    // into a marker drag.
                                    if (e.button !== 0) return;
                                    e.preventDefault(); e.stopPropagation(); startDrag(m);
                                }}
                                style={{ pointerEvents: 'auto', cursor: 'pointer' }}
                            />
                            {markerIcon(m)}
                        </g>
                    ))}
                </g>,
                svgRef
            )}
            {popup && createPortal(
                <div
                    tabIndex={-1}
                    ref={el => el?.focus()}
                    onKeyDown={e => {
                        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); movePopupSelection(-1); }
                        else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); movePopupSelection(1); }
                    }}
                    onWheel={e => { e.preventDefault(); movePopupSelection(e.deltaY > 0 ? 1 : -1); }}
                    style={{
                        position: 'fixed', left: popup.screenX + 14, top: popup.screenY - 10,
                        background: 'white', border: '1px solid #999', borderRadius: '4px',
                        boxShadow: '0 2px 8px rgba(0,0,0,0.25)', zIndex: 2000, fontSize: '0.75rem',
                        minWidth: '140px', overflow: 'hidden', outline: 'none',
                    }}
                >
                    {popup.candidates.map((c, i) => (
                        <div key={c.key} style={{
                            padding: '4px 8px',
                            background: i === popup.selectedIndex ? '#dbeafe' : 'white',
                            fontWeight: i === popup.selectedIndex ? 600 : 400,
                            color: i === popup.selectedIndex ? '#1d4ed8' : '#333',
                        }}>
                            {c.label}
                        </div>
                    ))}
                </div>,
                document.body
            )}
        </>
    );
}

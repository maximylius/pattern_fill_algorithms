import { useState, useRef, useEffect } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { OffsetMarker } from './SmartShapeForm';
import { useLiveScreenHandles } from '../../../hooks/useLiveScreenHandles';
import { registerCanvasHandle, unregisterCanvasHandle } from '../Selection/canvasHandleRegistry';

interface OffsetPointsOverlayProps {
    svgRef: SVGSVGElement;
    /** Draggable anchor/vanishing_point/concentric_offset markers for the currently-open
     *  SmartShapeForm, in declaration order (anchor first) — see SmartShapeForm.tsx. */
    markers: OffsetMarker[] | null;
    /** See CutOverlay.tsx's own doc comment on this same prop -- identical convention: set only
     *  for the not-yet-inserted INSERT-mode ghost, which CanvasViewSync.tsx renders inside a
     *  transformed `<g>`. Only affects the marker handles (the picker popup below already portals
     *  to `document.body` in fixed screen coordinates, unaffected either way). */
    transformTarget?: SVGGraphicsElement | null;
}

/** Screen-pixel radius within which a mousedown is considered to have hit a marker, and within
 *  which multiple markers are considered "coincident" (same screen spot) -- used only to decide
 *  drag priority (declaration order, anchor first) now that the on-canvas disambiguation POPUP
 *  itself is gone (direct ask: "the select option ... shall replace that pivot point menu" --
 *  right-click "Select..." on the canvas context menu is now the sole way to tell coincident
 *  markers apart; see `canvasHandleRegistry.ts`/`P_Shapes.tsx`). */
const HIT_TOLERANCE_PX = 14;
/** Minimum ms between live onDrag calls during a drag — each one triggers a SmartShapeForm
 *  re-render + a debounced preview fetch, so this is throttled well below animation-frame rate to
 *  avoid hammering both on a fast mouse move (matches the lesson learned with the bbox handles:
 *  per-frame React state updates during a drag can bog down a large tree). The marker's own
 *  on-screen position still only updates at this same rate (a small compromise for simplicity —
 *  acceptable since these markers move over a much smaller range than a whole shape). */
const DRAG_THROTTLE_MS = 60;
/** Direct ask ("handles are UI elements, not proper shapes... positioned outside their anchor
 *  coordinate to not overlap the shape"): every non-anchor marker (vanishing_point,
 *  concentric_offset, cut_axis) renders this many SCREEN pixels further from the anchor than its
 *  true point -- they all default to the SAME point as anchor, so without this every marker would
 *  render exactly on top of the anchor's own handle. The anchor marker itself is never pushed (it
 *  IS the reference point). */
const MARKER_PUSH_PX = 34;

/** Extends `to` (screen coords) `pushPx` further from `from` (screen coords) along their own
 *  direction -- shared by both the live DOM positioning (`useLiveScreenHandles`) and this
 *  component's own coincidence/popup math below, which both need to agree on where a marker
 *  ACTUALLY renders, not just its true (unpushed) world point. */
function pushScreenPoint(from: { x: number; y: number }, to: { x: number; y: number }, pushPx: number) {
    if (pushPx === 0) return to;
    const dx = to.x - from.x, dy = to.y - from.y;
    const len = Math.hypot(dx, dy);
    if (len <= 0.001) return to;
    return { x: to.x + (dx / len) * pushPx, y: to.y + (dy / len) * pushPx };
}

/** On-canvas draggable markers for a smart shape's anchor/vanishing_point/concentric_offset
 *  params. When a mousedown lands where multiple markers coincide (common — they all default to
 *  the same point), drag always targets the first (topmost) candidate in declaration order (anchor,
 *  when anchor is one of the coincident points) -- disambiguating which coincident marker is which
 *  is the canvas right-click "Select..." menu's job now (direct ask: "it shall replace that pivot
 *  point menu" -- this component used to show its own small keyboard-navigable popup on a
 *  coincident mousedown; removed in favor of that one shared mechanism, see
 *  `canvasHandleRegistry.ts`/`P_Shapes.tsx`). Marker handles are plain HTML elements (fixed screen
 *  size, pushed outward from the anchor -- see CutOverlay.tsx's identical reasoning) rather than
 *  SVG shapes; the connecting lines/ring-preview circles/ring-tick diameter markers stay real SVG
 *  geometry, since their position and extent genuinely represent the shape's own configuration and
 *  must scale with it. */
export default function OffsetPointsOverlay({ svgRef, markers, transformTarget }: OffsetPointsOverlayProps) {
    const groupRef = useRef<SVGGElement | null>(null);
    const [draggingKey, setDraggingKey] = useState<string | null>(null);
    const dragRef = useRef<{ activeKey: string; candidates: OffsetMarker[]; lastCall: number } | null>(null);
    const markerNodesRef = useRef<Record<string, HTMLDivElement | null>>({});
    // See CutOverlay.tsx's identical `ctmSource` for why.
    const ctmSource: SVGGraphicsElement = transformTarget ?? svgRef;

    const anchor = markers?.find(m => m.key === 'anchor');
    const concentric = markers?.find(m => m.key === 'concentric_offset');
    const concentricDragging = draggingKey === 'concentric_offset' ? concentric : null;

    const pushPxFor = (m: OffsetMarker) => (m.key === 'anchor' ? 0 : MARKER_PUSH_PX);
    const handleSpecs = (markers ?? []).map(m => ({
        key: m.key,
        fromX: anchor ? anchor.x : m.x, fromY: anchor ? anchor.y : m.y,
        toX: m.x, toY: m.y,
        pushPx: pushPxFor(m),
    }));
    const refFor = useLiveScreenHandles(ctmSource, handleSpecs);

    // ROADMAP (direct ask: "when right clicking in the canvas it should also show a 'select...'
    // option if elements are closeby... like anchor, vanishing point or concentric offset"):
    // registers each currently-rendered marker's live DOM node into the shared registry
    // (`canvasHandleRegistry.ts`) so `P_Shapes.tsx`'s right-click handler can find it. Keyed on the
    // marker keys' own identity (not every render) -- the registry reads the node's LIVE
    // `getBoundingClientRect()` at query time, so it doesn't need re-registering on every pan/zoom
    // tick, only when which markers exist at all changes (a param opened/closed).
    const markerKeysSignature = (markers ?? []).map(m => m.key).join(',');
    useEffect(() => {
        const ids: string[] = [];
        for (const m of markers ?? []) {
            const node = markerNodesRef.current[m.key];
            if (!node) continue;
            const id = `offset-marker-${m.key}`;
            ids.push(id);
            registerCanvasHandle(id, {
                node,
                label: m.label,
                activate: () => {
                    node.classList.add('canvas-handle-highlight');
                    window.setTimeout(() => node.classList.remove('canvas-handle-highlight'), 900);
                },
            });
        }
        return () => { for (const id of ids) unregisterCanvasHandle(id); };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally keyed on the marker
        // KEYS' identity only (markerKeysSignature), not the `markers` array itself (a fresh
        // object every render) or `m.label` individually -- re-registering on every render would
        // work but is unnecessary churn for something that only needs updating when markers are
        // added/removed.
    }, [markerKeysSignature]);

    if (!markers || markers.length === 0) return null;

    const toScreenPoint = (svgX: number, svgY: number) => {
        const ctm = ctmSource.getScreenCTM();
        if (!ctm) return { x: 0, y: 0 };
        const pt = svgRef.createSVGPoint();
        pt.x = svgX; pt.y = svgY;
        const p = pt.matrixTransform(ctm);
        return { x: p.x, y: p.y };
    };
    // The screen point a marker ACTUALLY renders at (after the outward push above) -- coincidence
    // detection and the popup's own position must agree with this, not the true (unpushed) point,
    // since that's what the user actually sees and clicks.
    const toRenderedScreenPoint = (m: OffsetMarker) => {
        const from = anchor ? toScreenPoint(anchor.x, anchor.y) : toScreenPoint(m.x, m.y);
        const to = toScreenPoint(m.x, m.y);
        return pushScreenPoint(from, to, pushPxFor(m));
    };

    const toSvgPoint = (clientX: number, clientY: number) => {
        const ctm = ctmSource.getScreenCTM();
        if (!ctm) return { x: 0, y: 0 };
        const pt = svgRef.createSVGPoint();
        pt.x = clientX; pt.y = clientY;
        const p = pt.matrixTransform(ctm.inverse());
        return { x: p.x, y: p.y };
    };

    // Coincidence is checked against RENDERED (pushed) marker-center-to-marker-center distance,
    // not raw click coordinates -- an edge-of-handle click must still find the very marker that
    // was actually clicked.
    const findCoincident = (clicked: OffsetMarker): OffsetMarker[] => {
        const clickedScreen = toRenderedScreenPoint(clicked);
        return markers!.filter(m => {
            const s = toRenderedScreenPoint(m);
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
            setDraggingKey(null);
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
        };
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
    };

    // Icon glyph per marker kind, rendered inside a small fixed-size (viewBox -45..45) inline SVG
    // within the marker's own HTML handle div -- unchanged geometry from before, just no longer
    // living inside the big ancestor-scaled SVG group.
    //  - anchor: a simple crosshair/anchor-like plus
    //  - concentric_offset: concentric rings glyph (matches what it actually controls)
    //  - vanishing_point: a "V" with its narrow tip pointing at the point itself and the open
    //    end toward the anchor (rotated to face the anchor direction)
    const markerIcon = (m: OffsetMarker) => {
        const r = 45;
        let inner: ReactNode = null;
        if (m.key === 'anchor') {
            inner = (
                <g>
                    <line x1={-r * 0.6} y1={-r * 0.6} x2={r * 0.6} y2={r * 0.6} className="offset-marker-icon-stroke-html" />
                    <line x1={-r * 0.6} y1={r * 0.6} x2={r * 0.6} y2={-r * 0.6} className="offset-marker-icon-stroke-html" />
                </g>
            );
        } else if (m.key === 'concentric_offset') {
            inner = (
                <g>
                    <circle cx={0} cy={0} r={r * 0.6} className="offset-marker-icon-stroke-html" fill="none" />
                    <circle cx={0} cy={0} r={r * 0.3} className="offset-marker-icon-stroke-html" fill="none" />
                </g>
            );
        } else if (m.key === 'cut_axis') {
            // The direction of the whole cut assembly's shared axis: an orange circle, in the colour of the cuts it belongs to.
            inner = <circle cx={0} cy={0} r={r * 0.4} className="offset-marker-icon-stroke-html" fill="none" />;
        } else if (m.key === 'vanishing_point') {
            // Point the narrow tip at (0,0) (the marker itself) and open toward the anchor.
            const dx = anchor ? anchor.x - m.x : -1;
            const dy = anchor ? anchor.y - m.y : 0;
            const angle = Math.atan2(dy, dx) * 180 / Math.PI;
            inner = (
                <g transform={`rotate(${angle})`}>
                    <path d={`M 0 0 L ${r * 0.9} ${-r * 0.45} L ${r * 0.55} 0 L ${r * 0.9} ${r * 0.45} Z`}
                        className="offset-marker-icon-stroke-html" fill="none" />
                </g>
            );
        }
        if (!inner) return null;
        // The glyph twice: a wide, faint copy behind it that only shows on hover (the "shadow").
        return <svg viewBox={`${-r} ${-r} ${r * 2} ${r * 2}`}><g className="offset-marker-shadow">{inner}</g>{inner}</svg>;
    };

    return (
        <>
            {createPortal(
                <g className="offset-points-overlay" ref={groupRef}>
                    {/* ROADMAP: persistent background ring circles at each ring's actual radius,
                        centered on the anchor/concentric-offset funnel geometry -- rendered FIRST
                        (behind the connecting lines below) and low-opacity so they're a visible
                        reference at all times without cluttering the preview shape, not just
                        during an active concentric_offset drag (that livelier variant is the
                        `offset-ring-preview` block right below, unchanged). */}
                    {concentric?.ringFractions && concentric.rOuter && anchor && (
                        <g style={{ pointerEvents: 'none' }} className="offset-ring-background">
                            {concentric.ringFractions.map((f, i) => {
                                const cx = anchor.x + (concentric.x - anchor.x) * (1 - Math.max(f, 0));
                                const cy = anchor.y + (concentric.y - anchor.y) * (1 - Math.max(f, 0));
                                return (
                                    <circle key={i} cx={cx} cy={cy} r={Math.max(f, 0) * concentric.rOuter!}
                                        className="offset-ring-background-circle" />
                                );
                            })}
                        </g>
                    )}
                    {/* Connecting lines from anchor to vanishing_point/concentric_offset — makes
                        the anchor-relative relationship visible instead of two floating dots. */}
                    {anchor && markers.filter(m => m.key !== 'anchor').map(m => (
                        <line key={'line-' + m.key}
                            x1={anchor.x} y1={anchor.y} x2={m.x} y2={m.y}
                            className={m.key === 'cut_axis' ? 'cut-line-lead' : 'offset-marker-line offset-marker-line-' + m.key}
                            style={{ pointerEvents: 'none' }} />
                    ))}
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
                    {/* Tick marks along the anchor→concentric_offset line at each ring's funneled
                        position (ROADMAP 0.3, "improved handles" — visual aid, plus a draggable
                        center-dot per tick via concentric.onDragRing, ROADMAP — a second,
                        more compact way to adjust the same `rings` fraction RingMarker's own
                        full-circle handles already control, see commitRingFraction's own doc
                        comment in SmartShapeForm.tsx for the shared commit logic and the projection
                        math). These stay real SVG geometry (the diameter reflects the ring's own
                        true current radius) with a small always-fixed-size center-dot handle. */}
                    {anchor && concentric?.ringFractions && concentric.ringFractions.length > 0 && (
                        <g style={{ pointerEvents: 'none' }} className="offset-marker-ticks">
                            {concentric.ringFractions.map((f, i) => {
                                const t = 1 - Math.max(f, 0);
                                const px = anchor.x + (concentric.x - anchor.x) * t;
                                const py = anchor.y + (concentric.y - anchor.y) * t;

                                const dx = concentric.x - anchor.x;
                                const dy = concentric.y - anchor.y;
                                const len = Math.hypot(dx, dy) || 1;
                                const perpX = -dy / len;
                                const perpY = dx / len;

                                const currentRadius = Math.max(f, 0) * (concentric.rOuter || 100);

                                return (
                                    <g key={i} className="offset-marker-composite">
                                        <line
                                            x1={px - perpX * currentRadius}
                                            y1={py - perpY * currentRadius}
                                            x2={px + perpX * currentRadius}
                                            y2={py + perpY * currentRadius}
                                            className="diameter-line"
                                        />
                                        <circle
                                            cx={px}
                                            cy={py}
                                            className="center-dot"
                                            style={concentric.onDragRing ? { pointerEvents: 'auto', cursor: 'ew-resize' } : undefined}
                                            onMouseDown={concentric.onDragRing ? e => {
                                                if (e.button !== 0) return;
                                                e.preventDefault(); e.stopPropagation();
                                                const onDragRing = concentric.onDragRing!;
                                                const start = toSvgPoint(e.clientX, e.clientY);
                                                const handleMouseMove = (ev: MouseEvent) => {
                                                    const p = toSvgPoint(ev.clientX, ev.clientY);
                                                    onDragRing(i, p.x, p.y, start.x, start.y);
                                                };
                                                const handleMouseUp = (ev: MouseEvent) => {
                                                    const p = toSvgPoint(ev.clientX, ev.clientY);
                                                    onDragRing(i, p.x, p.y, start.x, start.y);
                                                    window.removeEventListener('mousemove', handleMouseMove);
                                                    window.removeEventListener('mouseup', handleMouseUp);
                                                };
                                                window.addEventListener('mousemove', handleMouseMove);
                                                window.addEventListener('mouseup', handleMouseUp);
                                            } : undefined}
                                        />
                                    </g>
                                );
                            })}
                        </g>
                    )}
                </g>,
                transformTarget ?? svgRef
            )}
            {markers.map(m => createPortal(
                <div
                    key={m.key}
                    ref={node => { refFor(m.key)(node); markerNodesRef.current[m.key] = node; }}
                    // BUG FIX (direct catch: "the cut axis rotate handle is missing" -- it existed
                    // but shared the same pale purple styling as anchor/vanishing_point/
                    // concentric_offset, making it blend in and easy to miss next to the bold
                    // orange cut-endpoint scissors it's functionally part of): its own modifier
                    // class gives it that same orange family instead.
                    className={'html-canvas-handle offset-marker-html'
                        + (m.key === 'cut_axis' ? ' offset-marker-cut-axis' : '')

                        + (draggingKey === m.key ? ' active' : '')}
                    style={{ cursor: 'pointer' }}
                    onMouseDown={e => {
                        // Left button only -- a middle-click pan gesture that happens to start on
                        // top of a marker (e.g. the anchor marker sitting at world (0,0), a common
                        // shape-insert spot) must fall through to the canvas's own pan handler
                        // instead of being hijacked into a marker drag.
                        if (e.button !== 0) return;
                        e.preventDefault(); e.stopPropagation(); startDrag(m);
                    }}
                >
                    {markerIcon(m)}
                </div>,
                document.body, m.key
            ))}
        </>
    );
}

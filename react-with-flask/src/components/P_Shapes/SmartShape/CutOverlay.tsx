import { useState, useRef, useLayoutEffect } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { createPortal } from 'react-dom';
import type { CutMarker } from './SmartShapeForm';
import { useLiveScreenHandles } from '../../../hooks/useLiveScreenHandles';
import { Tip } from '../../ui/Tooltip';

interface CutOverlayProps {
    svgRef: SVGSVGElement;
    /** Draggable cut-line handles for the currently-open SmartShapeForm in 'update' mode — see
     *  CutMarker's doc comment in SmartShapeForm.tsx for the underlying math and its known
     *  approximations. null when the shape has no (or a single) cut boundary. */
    markers: CutMarker[] | null;
    /** Direct ask ("ghost handles must follow the preview perfectly synchronously"): when these
     *  markers belong to the not-yet-inserted INSERT-mode ghost (which CanvasViewSync.tsx renders
     *  inside a transformed `<g>` -- recentered to the view and/or rescaled by "size follows
     *  camera"), the handles must render inside that SAME group and use ITS OWN
     *  `getScreenCTM()` (which already includes that transform, since getScreenCTM() on any
     *  element gives its full local-to-screen transform, ancestors included) for all drag-math and
     *  on-screen-size calculations -- otherwise the handles visually sit at the transformed
     *  position but compute drag deltas as if untransformed, and offer stale on-screen sizing.
     *  `undefined`/`null` (the default, used for 'update'-mode markers on an already-placed shape,
     *  which is never camera-locked) keeps the original behavior: portal into `svgRef` itself and
     *  use its own CTM. */
    transformTarget?: SVGGraphicsElement | null;
}

/** Throttle for live onDrag calls — matches OffsetPointsOverlay's own reasoning: each call
 *  triggers a SmartShapeForm re-render + a debounced preview fetch, so this stays well below
 *  animation-frame rate. */
const DRAG_THROTTLE_MS = 60;

/** Direct ask ("handles are UI elements, not proper shapes -- their SCREEN size shouldn't be tied
 *  to zoom, and they should sit OUTSIDE their anchor coordinate instead of on top of it"): these
 *  handles are now plain HTML elements (fixed CSS px, no scale tracking needed at all -- unlike
 *  the SVG circles they replace) positioned via `useLiveScreenHandles`, pushed this many SCREEN
 *  pixels further from the shape's anchor than the true endpoint/midpoint they represent, so the
 *  handle renders clearly outside the shape's own boundary instead of on top of it. Tunable. */
/* Direct ask ("for cuts at fraction 0.0/1.0 the scissors of both sides sit on top of each other --
 * grabbing there shall prefer the cut LINE, not the cut points; the points should sit a little
 * further outside the shape so you can choose one or the other"): endpoints pushed further out
 * than before, and `.cut-midpoint-html` is given z-index priority over `.cut-endpoint-html` in
 * index.css so a click in the (now smaller) overlap between a line's own hit-stroke and an
 * endpoint's circle resolves to the line/midpoint first. */
// BUG FIX (direct catch: "the scissors are aligned correctly (although still a bit too far
// outside)"): brought down from 56 -- the earlier "for cuts at fraction 0/1 the scissors of both
// sides sit on top of each other" fix pushed endpoints further out to separate them, but 56 reads
// as excessive now that the direction itself is actually correct (see the alignment fix below) --
// the misalignment before was masking how far out they actually sat.
const ENDPOINT_PUSH_PX = 32;
// BUG FIX (direct catch: "the cut points are still not aligned with cut lines"): 0, not 24 --
// see this file's own doc comment on `handleSpecs` below for why any nonzero push here can't be
// "aligned" with the line at all, unlike the endpoint fix above.
const MIDPOINT_PUSH_PX = 0;

/** ROADMAP (direct ask: "add tooltips to the cut and ring handles when only hovered for some
 *  time"): same longer-than-default delay `BoundingBoxOverlay.tsx`'s own drag handles use, and now
 *  `RingHandleOverlay.tsx`'s ring-radius handles too -- a quick hover-then-drag shouldn't have a
 *  tooltip popping up and getting in the way. */
const HANDLE_TIP_DELAY_MS = 1500;

type DragKind = 'angle' | 'position';
type DragState = { marker: CutMarker; kind: DragKind; endpointIndex: 0 | 1; lastCall: number };

/** On-canvas draggable cut-line editing for a selected CircleSegment-family smart shape
 *  (ROADMAP 0.3): each cut boundary renders as a line across the shape (real SVG geometry, scales
 *  naturally with the shape) plus two draggable endpoint handles (drag either one to rotate that
 *  individual cut — "explodes" cut_angles from a cycled/abbreviated value to one explicit entry
 *  per cut, see commitAngle in SmartShapeForm) and one draggable midpoint handle (drag to shift
 *  the cut along its own axis, changing its `cuts` fraction) — the three handles are plain HTML
 *  elements (fixed screen size, positioned outside the anchor, see the doc comments above) rather
 *  than SVG shapes, since they're UI chrome, not part of the shape's own geometry. The actively-
 *  dragged line "lights up" (a distinct highlight class) for the duration of the drag. */
export default function CutOverlay({ svgRef, markers, transformTarget }: CutOverlayProps) {
    const [dragging, setDragging] = useState<{ key: string; kind: DragKind } | null>(null);
    const dragRef = useRef<DragState | null>(null);
    // ROADMAP (direct ask: "hovering the midpoint or the cut-line shall make its stroke 4px
    // wide"): the line's own `:hover` alone would cover hovering the line directly (plain CSS), but
    // the midpoint handle is a SEPARATE element (portaled to document.body, not a descendant of
    // the line's own `<g>`) so hovering IT can't widen the line via CSS alone -- tracked here in
    // React instead, one shared source of truth for both triggers rather than mixing a CSS-only
    // rule for one and a class-driven rule for the other.
    const [hoveredKey, setHoveredKey] = useState<string | null>(null);

    // `ctmSource` is whichever element's LOCAL coordinate space these markers are actually drawn
    // in -- `transformTarget` (the ghost's own transformed group) when set, `svgRef` (the root, no
    // extra transform) otherwise. getScreenCTM() on either already includes every ancestor
    // transform, so this one switch is enough to keep both sizing and drag-math correct.
    const ctmSource: SVGGraphicsElement = transformTarget ?? svgRef;

    // BUG FIX (direct catch: "the midpoints and cut end points are currently not perfectly
    // aligned with the cuts"): `useLiveScreenHandles`'s `pushPx` pushes a handle from `fromX,fromY`
    // outward THROUGH `toX,toY`, along whatever direction that from->to vector happens to be — the
    // endpoint handles used the shape's `anchor` as `from`, but anchor->endpoint is generally NOT
    // the same direction as the cut LINE itself (the line's own direction is e2->e1; anchor->e1 is
    // that same direction only when the cut passes exactly through the anchor, i.e. only for a cut
    // at fraction 0.5). Any other cut position pushed the endpoint handle off at an angle, visibly
    // detached from the line it's meant to sit on. Using each endpoint's OWN opposite endpoint as
    // `from` instead pushes it further out ALONG the line's real direction, past the true endpoint
    // -- always exactly collinear with what's actually drawn.
    //
    // FOLLOW-UP (direct catch: "the cut points are still not aligned with cut lines" -- after the
    // endpoint fix above shipped): anchor->mid is the line's PERPENDICULAR direction, not its own
    // direction (mid sits at the line's actual midpoint, so there's no "further along the line"
    // to push toward the way an endpoint has). Any nonzero push here necessarily moves the handle
    // OFF the visible dashed line, to the side of it -- that's what "not aligned" meant for this
    // handle specifically, unlike the endpoint case (which was a wrong angle, not an inherently
    // off-line direction). `MIDPOINT_PUSH_PX` is 0 now: the handle renders exactly at the line's
    // true midpoint, sitting ON the line the way its own visible geometry already does, rather
    // than trying to also read as "outside the shape" the way every other handle family here does.
    const handleSpecs = (markers ?? []).flatMap(m => [
        { key: `${m.key}-mid`, fromX: m.anchorX, fromY: m.anchorY, toX: m.mx, toY: m.my, pushPx: MIDPOINT_PUSH_PX },
        { key: `${m.key}-ep0`, fromX: m.x2, fromY: m.y2, toX: m.x1, toY: m.y1, pushPx: ENDPOINT_PUSH_PX },
        { key: `${m.key}-ep1`, fromX: m.x1, fromY: m.y1, toX: m.x2, toY: m.y2, pushPx: ENDPOINT_PUSH_PX },
    ]);
    const refFor = useLiveScreenHandles(ctmSource, handleSpecs);

    // Thin leads from each line's end out to the scissors handle (which sits ENDPOINT_PUSH_PX screen pixels past the end): in canvas units that length
    // depends on the zoom, so the far end is written in a layout effect after the camera moved (same timing as useLiveScreenHandles).
    const leadRefs = useRef<Map<string, SVGLineElement>>(new Map());
    const zoom = useEditorStore(s => s.zoom);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const ghostExtraScale = useEditorStore(s => s.ghostExtraScale);
    const markersRef = useRef(markers);
    markersRef.current = markers;
    useLayoutEffect(() => {
        const ctm = ctmSource.getScreenCTM();
        if (!ctm) return;
        const pxPerUnit = Math.hypot(ctm.a, ctm.b) || 1;
        const lead = ENDPOINT_PUSH_PX / pxPerUnit;
        for (const m of markersRef.current ?? []) {
            const len = Math.hypot(m.x1 - m.x2, m.y1 - m.y2);
            if (len < 1e-9) continue;
            const ux = (m.x1 - m.x2) / len, uy = (m.y1 - m.y2) / len;
            const set = (k: string, fx: number, fy: number, tx: number, ty: number) => {
                const el = leadRefs.current.get(k);
                if (!el) return;
                el.setAttribute('x1', String(fx)); el.setAttribute('y1', String(fy));
                el.setAttribute('x2', String(tx)); el.setAttribute('y2', String(ty));
            };
            set(`${m.key}-lead1`, m.x1, m.y1, m.x1 + ux * lead, m.y1 + uy * lead);
            set(`${m.key}-lead0`, m.x2, m.y2, m.x2 - ux * lead, m.y2 - uy * lead);
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- markers re-render this on every change; the camera values cover pan/zoom
    }, [markers, zoom, viewBoxCenter, ghostExtraScale, ctmSource]);

    if (!markers || markers.length === 0) return null;

    const toSvgPoint = (clientX: number, clientY: number) => {
        const ctm = ctmSource.getScreenCTM();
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

    return (
        <>
            {createPortal(
                <g className="cut-overlay">
                    {markers.flatMap(m => ['lead0', 'lead1'].map(k => (
                        <line key={`${m.key}-${k}`} ref={el => { if (el) leadRefs.current.set(`${m.key}-${k}`, el); else leadRefs.current.delete(`${m.key}-${k}`); }}
                            vectorEffect="non-scaling-stroke" className="cut-line-lead" style={{ pointerEvents: 'none' }} />
                    )))}
                    {markers.map(m => {
                        const isActive = dragging?.key === m.key;
                        return (
                            <line
                                key={m.key}
                                x1={m.x1} y1={m.y1} x2={m.x2} y2={m.y2}
                                vectorEffect="non-scaling-stroke"
                                className={'cut-line'
                                    + (isActive && dragging?.kind === 'position' ? ' cut-line-shifting' : '')
                                    + (hoveredKey === m.key ? ' cut-line-hover' : '')}
                                style={{ pointerEvents: 'stroke', cursor: 'ns-resize' }}
                                onMouseDown={e => {
                                    if (e.button !== 0) return;
                                    e.preventDefault(); e.stopPropagation();
                                    startDrag(m, 'position', 0);
                                }}
                                onMouseEnter={() => setHoveredKey(m.key)}
                                onMouseLeave={() => setHoveredKey(k => k === m.key ? null : k)}
                            />
                        );
                    })}
                </g>,
                transformTarget ?? svgRef
            )}
            {markers.flatMap(m => {
                const isActive = dragging?.key === m.key;
                return [
                    createPortal(
                        <Tip content="Cut position (drag)" delayDuration={HANDLE_TIP_DELAY_MS}>
                            <div
                                key={`${m.key}-mid`}
                                ref={refFor(`${m.key}-mid`)}
                                className={'html-canvas-handle cut-midpoint-html' + (isActive && dragging?.kind === 'position' ? ' active' : '')}
                                style={{ cursor: 'ns-resize' }}
                                onMouseDown={e => {
                                    if (e.button !== 0) return;
                                    e.preventDefault(); e.stopPropagation();
                                    startDrag(m, 'position', 0);
                                }}
                                onMouseEnter={() => setHoveredKey(m.key)}
                                onMouseLeave={() => setHoveredKey(k => k === m.key ? null : k)}
                            />
                        </Tip>,
                        document.body, `${m.key}-mid`
                    ),
                    // Outermost-ring endpoint handles — drag either one to change this individual
                    // cut's angle, keeping the OTHER endpoint fixed in place (ROADMAP). A scissors
                    // glyph on each ("how can we visualize intuitively that these are cuts?") --
                    // same convention as the rotate/skew/buffer transform handles' own text-glyph
                    // symbols (↻/◫/◎ in BoundingBoxOverlay.tsx).
                    ...([0, 1] as const).map(i => createPortal(
                        <Tip content="Cut angle (drag)" delayDuration={HANDLE_TIP_DELAY_MS}>
                            <div
                                key={`${m.key}-ep${i}`}
                                ref={refFor(`${m.key}-ep${i}`)}
                                className={'html-canvas-handle cut-endpoint-html' + (isActive && dragging?.kind === 'angle' ? ' active' : '')}
                                style={{ cursor: 'grab' }}
                                onMouseDown={e => {
                                    if (e.button !== 0) return;
                                    e.preventDefault(); e.stopPropagation();
                                    startDrag(m, 'angle', i as 0 | 1);
                                }}
                            >
                                {/* U+FE0E (text presentation selector) forces the plain glyph instead
                                    of the browser's default full-color emoji rendering for U+2702 --
                                    without it, `color` is a no-op (a color emoji ignores CSS color
                                    entirely), so the handle could never actually read as "orange." */}
                                {'✂︎'}
                            </div>
                        </Tip>,
                        document.body, `${m.key}-ep${i}`
                    )),
                ];
            })}
        </>
    );
}

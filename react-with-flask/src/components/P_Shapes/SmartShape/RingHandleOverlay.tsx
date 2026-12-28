import { useState, useRef, useLayoutEffect } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { createPortal } from 'react-dom';
import type { RingMarker, AddMarker } from './SmartShapeForm';
import { useLiveScreenHandles } from '../../../hooks/useLiveScreenHandles';
import { Tip } from '../../ui/Tooltip';

interface RingHandleOverlayProps {
    svgRef: SVGSVGElement;
    /** Draggable ring-radius handles for the currently-open SmartShapeForm in 'update' mode — see
     *  RingMarker's doc comment in SmartShapeForm.tsx for the underlying math and its known
     *  approximations. null when the shape has no `rings` param. */
    ringMarkers: RingMarker[] | null;
    /** "+" add-cut/add-ring buttons — see AddMarker's doc comment. null when neither applies. */
    addMarkers: AddMarker[] | null;
    /** See CutOverlay.tsx's own doc comment on this same prop -- identical convention: set only
     *  for the not-yet-inserted INSERT-mode ghost, which CanvasViewSync.tsx renders inside a
     *  transformed `<g>`. */
    transformTarget?: SVGGraphicsElement | null;
}

/** Throttle for live onDrag calls — matches CutOverlay/OffsetPointsOverlay's own reasoning. */
const DRAG_THROTTLE_MS = 60;

/** ROADMAP (direct ask: "add tooltips to the cut and ring handles when only hovered for some
 *  time"): same longer-than-default delay `BoundingBoxOverlay.tsx`'s own drag handles already use
 *  for the identical reason -- a quick hover-then-drag (the overwhelmingly common interaction with
 *  these) shouldn't have a tooltip popping up and getting in the way. */
const HANDLE_TIP_DELAY_MS = 1500;

/** Direct ask ("handles are UI elements, not proper shapes"): pushed this many SCREEN pixels
 *  further from the ring's own funneled center than the true radius point, so the handle renders
 *  clearly outside the ring's boundary stroke instead of sitting on top of it. */
const RING_HANDLE_PUSH_PX = 0;

/** The ring handle is a short piece of the ring itself (an annular sector): ON the ring, `RING_SECTOR_LENGTH_PX` long along it and
 *  `RING_SECTOR_THICKNESS_PX` thick, bent to the ring's own on-screen radius, so its size stays constant while the angle it covers does not. */
const RING_SECTOR_LENGTH_PX = 3;
/** The grabbable area around it: a sector of this length and (at most) this thickness, thinner where rings are closer than that. */
const RING_HIT_LENGTH_PX = 10;
const RING_HIT_THICKNESS_PX = 10;
const RING_SECTOR_THICKNESS_PX = 1.1;

/** Direct ask ("the plus to add rings shall be outside of the shape"): same push mechanism as
 *  `RING_HANDLE_PUSH_PX` above, applied to the add-cut/add-ring "+" buttons so they render past
 *  the shape's own boundary instead of sitting on top of it. */
const ADD_MARKER_PUSH_PX = 30;

const ADD_MARKER_LABEL: Record<AddMarker['key'], string> = {
    'add-ring': 'Add ring',
    'add-cut': 'Add cut',
};
/** Small type-glyph shown next to the "+" (direct ask: "both shall be a plus and then an extra
 *  icon for their type next to it") -- plain unicode rather than a new SVG asset, matching this
 *  overlay's existing "+"-as-text-glyph convention. */
const ADD_MARKER_ICON: Record<AddMarker['key'], string> = {
    'add-ring': '◎',
    'add-cut': '✂',
};

/** On-canvas draggable ring-radius handles plus "+" add-cut/add-ring buttons for a selected smart
 *  shape (ROADMAP 0.3, remaining pieces of "Improved handles for smart shapes"). Handles are plain
 *  HTML elements (fixed screen size, positioned via `useLiveScreenHandles.ts`) rather than SVG
 *  shapes -- see CutOverlay.tsx's identical reasoning. */
export default function RingHandleOverlay({ svgRef, ringMarkers, addMarkers, transformTarget }: RingHandleOverlayProps) {
    const [draggingKey, setDraggingKey] = useState<string | null>(null);
    const dragRef = useRef<{ marker: RingMarker; lastCall: number } | null>(null);

    const ctmSource: SVGGraphicsElement = transformTarget ?? svgRef;

    const handleSpecs = [
        ...(ringMarkers ?? []).map(m => ({
            key: m.key, fromX: m.centerX, fromY: m.centerY, toX: m.x, toY: m.y, pushPx: RING_HANDLE_PUSH_PX,
        })),
        ...(addMarkers ?? []).map(m => ({
            key: m.key, fromX: m.centerX, fromY: m.centerY, toX: m.x, toY: m.y, pushPx: ADD_MARKER_PUSH_PX,
        })),
    ];
    const refFor = useLiveScreenHandles(ctmSource, handleSpecs);

    // The sector outline depends on the ring's on-screen radius (zoom) and direction: written after the camera moved, same timing as the handle positions.
    const sectorRefs = useRef<Map<string, SVGPathElement[]>>(new Map());
    const zoom = useEditorStore(s => s.zoom);
    const viewBoxCenter = useEditorStore(s => s.viewBoxCenter);
    const ghostExtraScale = useEditorStore(s => s.ghostExtraScale);
    const markersRef = useRef(ringMarkers);
    markersRef.current = ringMarkers;
    useLayoutEffect(() => {
        const ctm = ctmSource.getScreenCTM();
        const svg = ctmSource instanceof SVGSVGElement ? ctmSource : ctmSource.ownerSVGElement;
        if (!ctm || !svg) return;
        const pt = svg.createSVGPoint();
        const toScreen = (x: number, y: number) => { pt.x = x; pt.y = y; const p = pt.matrixTransform(ctm); return { x: p.x, y: p.y }; };
        // On-screen radius of every ring first: a handle's hit area may only be as thick as the gap to the nearest other ring, so tight rings never overlap.
        const items = (markersRef.current ?? []).map(m => {
            const c = toScreen(m.centerX, m.centerY), h = toScreen(m.x, m.y);
            return { m, c, h, R: Math.hypot(h.x - c.x, h.y - c.y) };
        });
        for (const { m, c, h, R } of items) {
            const els = sectorRefs.current.get(m.key);
            if (!els) continue;
            if (R < 1e-6) { els.forEach(e => e.setAttribute('d', '')); continue; }
            const gap = items.reduce((g, o) => (o.m.key === m.key ? g : Math.min(g, Math.abs(o.R - R))), Infinity);
            const hitThickness = Math.max(1.5, Math.min(RING_HIT_THICKNESS_PX, gap));
            const ux = (h.x - c.x) / R, uy = (h.y - c.y) / R;     // outward, along centre -> handle
            const tx = -uy, ty = ux;                              // along the ring
            // Annular sector of the given on-screen length / thickness, bent to this ring's radius, relative to the handle centre (screen px).
            const sector = (length: number, thickness: number) => {
                const half = Math.min(length / R, 2.2) / 2;
                const r0 = R - thickness / 2, r1 = R + thickness / 2;
                const at = (r: number, a: number) => {
                    const along = r * Math.cos(a) - R, across = r * Math.sin(a);
                    return [along * ux + across * tx, along * uy + across * ty] as const;
                };
                const steps = 10, pts: (readonly [number, number])[] = [];
                for (let k = 0; k <= steps; k++) pts.push(at(r1, -half + (2 * half * k) / steps));
                for (let k = steps; k >= 0; k--) pts.push(at(r0, -half + (2 * half * k) / steps));
                return 'M' + pts.map(p => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L') + 'Z';
            };
            els[0]?.setAttribute('d', sector(RING_HIT_LENGTH_PX, hitThickness));       // the hit area / hover shadow
            els[1]?.setAttribute('d', sector(RING_SECTOR_LENGTH_PX, RING_SECTOR_THICKNESS_PX)); // the visible handle
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- markers re-render this on every change; the camera values cover pan/zoom
    }, [ringMarkers, zoom, viewBoxCenter, ghostExtraScale, ctmSource]);

    if ((!ringMarkers || ringMarkers.length === 0) && (!addMarkers || addMarkers.length === 0)) return null;

    const toSvgPoint = (clientX: number, clientY: number) => {
        const ctm = ctmSource.getScreenCTM();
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

    return (
        <>
            {ringMarkers?.map(m => createPortal(
                <Tip content={`Ring ${m.index + 1} radius (drag)`} delayDuration={HANDLE_TIP_DELAY_MS}>
                    <div
                        key={m.key}
                        ref={refFor(m.key)}
                        className={'html-canvas-handle ring-radius-html' + (draggingKey === m.key ? ' active' : '')}
                        style={{ cursor: 'ns-resize' }}
                        onMouseDown={e => {
                            if (e.button !== 0) return;
                            e.preventDefault(); e.stopPropagation();
                            startDrag(m);
                        }}
                    >
                        <svg className="ring-radius-sector" aria-hidden="true">
                            <path className="ring-radius-shadow" ref={el => { if (el) sectorRefs.current.set(m.key, [el, ...(sectorRefs.current.get(m.key)?.slice(1) ?? [])]); }} />
                            <path className="ring-radius-body" ref={el => { if (el) sectorRefs.current.set(m.key, [...(sectorRefs.current.get(m.key)?.slice(0, 1) ?? []), el]); else sectorRefs.current.delete(m.key); }} />
                        </svg>
                    </div>
                </Tip>,
                document.body, m.key
            ))}
            {addMarkers?.map(m => createPortal(
                <div
                    key={m.key}
                    ref={refFor(m.key)}
                    className="html-canvas-handle add-boundary-html"
                    style={{ cursor: 'pointer' }}
                    title={ADD_MARKER_LABEL[m.key]}
                    onMouseDown={e => { if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); }}
                    onClick={e => { e.preventDefault(); e.stopPropagation(); m.onClick(); }}
                >
                    +
                    <span className="add-boundary-html-kind-icon">{ADD_MARKER_ICON[m.key]}</span>
                </div>,
                document.body, m.key
            ))}
        </>
    );
}

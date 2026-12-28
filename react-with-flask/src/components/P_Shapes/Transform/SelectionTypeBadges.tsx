import React from 'react';
import { TbGeometry } from 'react-icons/tb';
import { FaPen, FaLink } from 'react-icons/fa';
import type { ShapesDict, SelectedShapeEntry } from '../../../types';
import { Tip } from '../../ui/Tooltip';

interface BoundingBox { minX: number; maxX: number; minY: number; maxY: number; }

interface TypeGroup {
    key: string;
    label: string;
    icon: React.ReactNode;
    count: number;
}

/** ROADMAP ("lets remove the color logic for different shape types... bbox shall show... an icon
 *  for each shape type... small number on top right... if too little space show most common and
 *  '...'"): the badge-cluster HALF of that item, buildable independently of the color-removal
 *  architecture decision (see ROADMAP.md's own note on this) -- a first draft, not the original
 *  full spec. Groups the current selection by `shapeClass` (`dumb-shape`/`smart-shape`/module),
 *  refined by `origin.shapeName`/`type` where available for a more specific label (e.g. "N-Sided
 *  Polygon" instead of just "Smart Shape"). Icons reuse `ShapesList.tsx`'s existing
 *  smart-shape/dumb-shape convention (`TbGeometry`/`FaPen`) plus a new module icon (`FaLink`) --
 *  a genuinely per-kind icon (circle vs rectangle vs...) isn't possible yet since a dumb shape's
 *  specific drawn kind (circle/rectangle/...) isn't tracked anywhere on `ShapeRecord` after
 *  creation, only at draw time -- flagged as a known gap, not silently guessed at. */
function classifyShape(shapes: ShapesDict, id: string | number): { key: string; label: string; icon: React.ReactNode } {
    const rec = shapes[id];
    if (!rec) return { key: 'unknown', label: 'Shape', icon: <FaPen /> };
    if (rec.shapeClass === 'smart-shape') {
        if (rec.origin?.type === 'smart') return { key: `smart:${rec.origin.shapeName}`, label: rec.origin.shapeName, icon: <TbGeometry /> };
        if (rec.origin?.type === 'lattice') return { key: `lattice:${rec.origin.latticeElementType}`, label: rec.origin.latticeElementType, icon: <TbGeometry /> };
        return { key: 'smart', label: 'Smart Shape', icon: <TbGeometry /> };
    }
    if (rec.shapeClass === 'module-shape' || rec.shapeClass === 'chain-shape' || rec.shapeClass === 'ShapeModule') {
        return { key: 'module', label: 'Module', icon: <FaLink /> };
    }
    if (rec.origin?.type === 'text') return { key: 'text', label: 'Text', icon: <FaPen /> };
    if (rec.origin?.type === 'line') return { key: 'line', label: 'Line', icon: <FaPen /> };
    return { key: 'dumb', label: 'Shape', icon: <FaPen /> };
}

export default function SelectionTypeBadges({ shapes, selectedShapeIds, bbox, zoom }: {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    bbox: BoundingBox;
    zoom: number;
}) {
    if (selectedShapeIds.length < 1) return null;

    const groups = new Map<string, TypeGroup>();
    for (const [id] of selectedShapeIds) {
        const { key, label, icon } = classifyShape(shapes, id);
        const existing = groups.get(key);
        if (existing) existing.count += 1;
        else groups.set(key, { key, label, icon, count: 1 });
    }
    const sorted = [...groups.values()].sort((a, b) => b.count - a.count);

    // "centered between middle and right" -- xFraction 0.75 of the bbox width; "at the height of
    // the skew handles" -- same handleBottomY math BoundingBoxOverlay itself uses for the skew
    // stick (370 world-px / zoom below the bbox's own bottom edge).
    const stickLen = 370 / zoom;
    const centerX = bbox.minX + (bbox.maxX - bbox.minX) * 0.75;
    const y = bbox.maxY + stickLen;

    // Not enough room for every distinct type -- keep as many as fit and collapse the rest into
    // an ellipsis entry showing the remaining count, per the ROADMAP's own "...^N" fallback.
    const bboxWidth = bbox.maxX - bbox.minX;
    const slotWidth = 420 / zoom;
    const maxSlots = Math.max(1, Math.floor((bboxWidth * 0.5) / slotWidth));
    const shown = sorted.slice(0, maxSlots);
    const overflowCount = sorted.length - shown.length;

    const slots: { icon: React.ReactNode; count: number; title: string }[] = shown.map(g => ({ icon: g.icon, count: g.count, title: `${g.count} × ${g.label}` }));
    if (overflowCount > 0) {
        const overflowTotal = sorted.slice(maxSlots).reduce((sum, g) => sum + g.count, 0);
        slots.push({ icon: <span style={{ fontWeight: 700 }}>…</span>, count: overflowTotal, title: `${overflowTotal} more (${overflowCount} more type${overflowCount === 1 ? '' : 's'})` });
    }

    const totalWidth = slotWidth * slots.length;
    const startX = centerX - totalWidth / 2;

    return (
        <g className="selection-type-badges" style={{ pointerEvents: 'none' }}>
            {slots.map((slot, i) => {
                const cx = startX + slotWidth * (i + 0.5);
                return (
                    <g key={i} transform={`translate(${cx}, ${y})`}>
                        {/* BUG FIX (reported live: "<text> attribute x: Expected length, 'calc(150px
                            / var(--zoom, 1)…'" -- a real, actively-firing console-spam error, not
                            just a cosmetic one): SVG presentation attributes like `x`/`y`/`cx`/`cy`
                            on `<text>`/`<circle>` do NOT accept a CSS `calc()` string the way a
                            `style` property does -- only `r`/`width`/`height`/`font-size` happened
                            to tolerate it here (still fragile/inconsistent). `zoom` is already a
                            plain number prop on this component (see `stickLen`/`slotWidth` just
                            above, already computed the plain-JS-division way) -- every one of these
                            offsets now matches that same established convention instead. */}
                        <circle r={180 / zoom} className="selection-type-badge-bg" />
                        <foreignObject
                            x={-110 / zoom} y={-110 / zoom}
                            width={220 / zoom} height={220 / zoom}
                            style={{ overflow: 'visible', pointerEvents: 'auto' }}
                        >
                            {/* ROADMAP (direct ask: "the shape counter should get a delayed tooltip
                                where it informs on the selected shapes"): the shared `Tip` component
                                (Radix, same 1.5s delay as the bbox handles) replaces the old bare
                                SVG `<title>` -- richer content now (count + label, e.g. "3 × Circle"
                                instead of just the label), and a consistent custom hover delay
                                instead of the browser's own inconsistent native SVG title timing.
                                Wrapped around this `foreignObject`'s own real HTML div (Radix needs
                                a real DOM element to attach hover listeners to; the outer `<g>` is
                                plain SVG) -- `pointerEvents: 'auto'` above overrides the whole
                                cluster's own `pointerEvents: 'none'` (decorative, non-interactive by
                                default) just for this one hoverable area. */}
                            <Tip content={slot.title} delayDuration={1500}>
                                <div style={{
                                    width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    fontSize: 220 / zoom, color: 'var(--bs-body-color, #333)',
                                }}>
                                    {slot.icon}
                                </div>
                            </Tip>
                        </foreignObject>
                        <circle cx={150 / zoom} cy={-150 / zoom}
                            r={110 / zoom} className="selection-type-badge-count-bg" />
                        <text x={150 / zoom} y={-150 / zoom}
                            textAnchor="middle" dominantBaseline="central"
                            style={{ fontSize: 150 / zoom, fontWeight: 700, userSelect: 'none' }}
                            className="selection-type-badge-count-text">
                            {slot.count}
                        </text>
                    </g>
                );
            })}
        </g>
    );
}

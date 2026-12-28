import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import type { ShapeId, ShapesDict, SelectedShapeEntry } from '../../../types';
import { ringsToPathD } from '../VectorShape/svg_shape';
import { getShapeBoundingBox } from '../VectorShape/shapeGeometry';

// ROADMAP (direct ask: "i want the hover outline be the same color when selected vs hovered" --
// the more conventional route most vector editors take: ONE accent color, differentiated by
// weight/thickness rather than a second hue). Gold is the DOMINANT color (ties into this app's
// existing bbox-handle/pivot-marker color) -- discussed at length ("lets make one color the
// dominant one that only gets dodged for say 10-20% of color space which is too close... maybe
// there is a solution where we stay on one side of the spectrum all the time... use bright gold as
// default and reuse our --glass-icon-blue as alternative"): gold is used for every shape EXCEPT
// when the shape's own fill hue sits within a narrow band around gold's own hue (where a gold
// outline would visually collide with the fill) -- only THAT narrow band switches to
// `--glass-icon-blue` (already this app's own "active" identity color elsewhere). Blue's hue
// (~190°, cyan-blue) sits far from gold's (~50°), so it only needs to clear THIS specific
// collision, not carry universal contrast on its own -- `mix-blend-mode: difference` (applied to
// both colors identically, below) independently handles contrast against whatever background is
// actually behind the shape; this hue-pick only solves the fill-collision half of the problem.
const GOLD = '#ffd700';
const GOLD_HUE = 51; // approx hue of #ffd700
const CLASH_HALF_WIDTH = 27; // ~15% of 360°, i.e. the total clash band is ~30% -- narrow, gold stays dominant

function hexToHue(hex: string): number | null {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (!m) return null;
    const r = parseInt(m[1].slice(0, 2), 16) / 255;
    const g = parseInt(m[1].slice(2, 4), 16) / 255;
    const b = parseInt(m[1].slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d === 0) return null; // achromatic (grey/black/white) -- no hue to clash on
    let h: number;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    return h < 0 ? h + 360 : h;
}

function rgbStringToHex(rgb: string): string | null {
    const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(rgb);
    if (!m) return null;
    const toHex = (n: string) => Number(n).toString(16).padStart(2, '0');
    return `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`;
}

function hueDistance(a: number, b: number): number {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
}

/** Resolves BOTH accent colors for one shape at once, based on that shape's OWN resolved fill
 *  color (read directly off its live DOM node -- already fully resolved by the browser, no need
 *  to re-derive it from styleOverride/resolvedColors/layer-color CSS vars/etc ourselves): `outline`
 *  is gold unless it clashes with the fill (see the file-level comment above), `vertex` is always
 *  whichever of the pair `outline` did NOT pick. ROADMAP (direct ask, selected-vertex color
 *  redesign): a selected vertex sits ON TOP OF the fill (unlike the outline, which is drawn
 *  outside the shape's silhouette specifically to dodge this), so it needs to be visually
 *  distinguishable from the outline/edge color at a glance, not share it -- using the pair's OTHER
 *  member gives that for free, no separate clash-detection needed for the vertex specifically. */
function resolveAccentColors(node: Element): { outline: string; vertex: string } {
    const blue = getComputedStyle(document.documentElement).getPropertyValue('--glass-icon-blue').trim() || '#a3e7fc';
    const fillRgb = getComputedStyle(node).fill;
    const fillHex = fillRgb ? rgbStringToHex(fillRgb) : null;
    const fillHue = fillHex ? hexToHue(fillHex) : null;
    const clashes = fillHue != null && hueDistance(fillHue, GOLD_HUE) <= CLASH_HALF_WIDTH;
    return clashes ? { outline: blue, vertex: GOLD } : { outline: GOLD, vertex: blue };
}

// ROADMAP (bbox color-coding pass, follow-up correction): this used to also be exported for
// BoundingBoxOverlay.tsx's resize/skew handles (a gold/blue per-shape pick, matching the
// outline) -- live-tested and reverted, direct ask: "the bbox handles should get a dark blue
// outline - not a golden one." Handles now use one fixed color in index.css instead; this stays
// internal to this file (outline/hover-bbox only).
function pickOutlineColor(node: Element): string {
    return resolveAccentColors(node).outline;
}

/** See `resolveAccentColors`'s doc comment -- exported for `svg_points.tsx`'s selected-vertex
 *  dots, which need the OTHER color of the gold/blue pair, not the outline's own choice. */
export function pickVertexColor(node: Element): string {
    return resolveAccentColors(node).vertex;
}

/** ROADMAP (contrast-safe hover/selected outlines, direct ask + discussion): "that outline shall
 *  be controlled by us. but it would be good... if that outline notices its actually in front of a
 *  background colored like it and therefore would need to change... potentially everywhere."
 *  Chosen approach (discussed, user-confirmed "Blend-mode overlay"): `mix-blend-mode: difference`
 *  is the standard CSS technique for a guaranteed-visible outline against ANY backdrop -- it
 *  auto-inverts per-pixel against whatever is actually underneath, no color-sampling/heuristic
 *  logic needed. Blend-mode applies to an element's WHOLE paint, though, so it can't be scoped to
 *  just the `outline` sub-layer of the real shape (`index.css`'s `.hovered`/`.selected`, which also
 *  has its own fill that must render normally) -- hence this separate overlay layer.
 *
 *  One stroke-only `<path>` per hovered/selected shape (built from that shape's own `rings` via
 *  the shared `ringsToPathD`, not a `<use>` -- shapes carry no stable DOM `id` to reference, and a
 *  multi-part group shape has no single element a `<use>` could point at anyway), mounted as the
 *  LAST child of the live SVG root so it always paints on top of every real shape.
 *
 *  Live geometry is re-synced every animation frame while at least one shape is hovered/selected --
 *  necessary (not just cheap insurance) because an active drag mutates `shapeInstance.rings`
 *  directly outside React state until the drag commits (see `shapeGeometry.ts`'s bbox-cache doc
 *  comment for the same underlying fact) -- a plain effect keyed on React state alone would show a
 *  stale outline for the whole duration of a drag. The actual per-tick cost is a handful of
 *  attribute/style writes, not a rasterize -- nowhere near the cost this file's `GlassBackdropSync`
 *  sibling guards against. */
export function useHoverSelectOutlineOverlay(
    shapesRef: RefObject<ShapesDict>,
    hoveredShapeId: ShapeId | number,
    selectedShapeIds: SelectedShapeEntry[],
    drawInstance: RefObject<Svg | null>,
    svgIsReady: boolean,
) {
    const groupRef = useRef<SVGGElement | null>(null);

    // Overlay `<g>` lifecycle -- created once the SVG is ready, torn down on unmount.
    useEffect(() => {
        if (!svgIsReady || !drawInstance.current) return;
        const svgRoot = drawInstance.current.node as SVGSVGElement;
        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.setAttribute('class', 'hover-select-outline-overlay');
        g.style.pointerEvents = 'none';
        const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
        g.appendChild(defs);
        svgRoot.appendChild(g);
        groupRef.current = g;
        return () => {
            g.remove();
            groupRef.current = null;
        };
    }, [svgIsReady, drawInstance]);

    // Per-frame content sync (add/remove/update overlay paths, keep the group last-child).
    useEffect(() => {
        if (!svgIsReady) return;
        let raf = 0;
        let cancelled = false;
        const selectedSet = new Set(selectedShapeIds.map(([id]) => id));

        const sync = () => {
            if (cancelled) return;
            const g = groupRef.current;
            const svgRoot = drawInstance.current?.node as SVGSVGElement | undefined;
            if (g && svgRoot) {
                // BUG FIX (reported live: "the bbox border and the shape edge overlap - and then
                // they activate their color mix blend mode - that shouldnt happen"): this group
                // used to just re-append itself as the SVG root's absolute LAST child every frame,
                // which put it ON TOP of `.selected-shapes-bbox` (BoundingBoxOverlay.tsx re-asserts
                // ITSELF as last child too, on every relevant render -- the two were fighting for
                // "last," and whichever happened to win most recently painted over the other).
                // With the outline on top, its `mix-blend-mode: difference` was differencing
                // against the bbox rect's own solid paint wherever the two coincide (an axis-
                // aligned rectangle shape's own outline sits exactly on its bbox), producing the
                // same "spurious color" collision already fixed once before for the shape's own
                // default border. `isolation: isolate` on `.selected-shapes-bbox` does NOT prevent
                // this -- it only stops blend-mode elements INSIDE that group from reaching
                // backdrop content behind the group as a whole; it does nothing to stop a LATER
                // sibling's blend-mode from reading the group's own rendered pixels as ITS
                // backdrop, which is exactly what was happening here.
                // Fix: always position this group immediately BEFORE `.selected-shapes-bbox`
                // (never after) -- the outline paints first and differences against the real
                // backdrop only (bbox doesn't exist yet at that point in paint order), then the
                // bbox rect/handles paint on top as normal opaque content, fully overriding
                // (not blending with) the outline wherever they geometrically overlap. No bbox
                // group yet (nothing selected) falls back to the old "just be last" behavior.
                const bboxGroup = svgRoot.querySelector(':scope > .selected-shapes-bbox');
                if (bboxGroup) {
                    if (g.nextElementSibling !== bboxGroup) svgRoot.insertBefore(g, bboxGroup);
                } else if (svgRoot.lastElementChild !== g) {
                    svgRoot.appendChild(g);
                }

                const activeIds = new Set<ShapeId>(selectedSet);
                if (hoveredShapeId !== -1 && hoveredShapeId != null) activeIds.add(hoveredShapeId as ShapeId);

                for (const child of Array.from(g.children)) {
                    if (child.tagName === 'defs' || child.hasAttribute('data-hover-bbox')) continue; // handled separately
                    const id = child.getAttribute('data-shape-id');
                    if (!id || !activeIds.has(id as ShapeId)) child.remove();
                }

                const ctm = svgRoot.getScreenCTM();
                const pxPerWorld = ctm ? Math.hypot(ctm.a, ctm.b) : 1;
                const defs = g.querySelector('defs') as SVGDefsElement;

                for (const id of activeIds) {
                    const rec = shapesRef.current[id];
                    if (!rec) continue;
                    const isSelected = selectedSet.has(id);
                    const isHovered = id === hoveredShapeId;
                    // ROADMAP (direct ask, corrected: "i want the outline to be thicker when
                    // hovered: 2px hover, 1.5px selected, 2.5px both") -- hover is intentionally
                    // THICKER than plain selected here, distinguishable by weight alone (color is
                    // shared across all three, see `pickOutlineColor`'s own doc comment).
                    const width = isSelected && isHovered ? 2.5 : isSelected ? 1.5 : 2;

                    let path = g.querySelector(`[data-shape-id="${CSS.escape(id)}"]`) as SVGPathElement | null;
                    if (!path) {
                        path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                        path.setAttribute('data-shape-id', id);
                        path.setAttribute('fill', 'none');
                        path.setAttribute('fill-rule', 'evenodd');
                        path.setAttribute('vector-effect', 'non-scaling-stroke');
                        g.appendChild(path);
                    }
                    const d = ringsToPathD(rec.shapeInstance.rings);
                    if (path.getAttribute('d') !== d) path.setAttribute('d', d);
                    path.style.stroke = pickOutlineColor(rec.shapeInstance.node as Element);
                    path.style.mixBlendMode = 'difference';

                    // ROADMAP (discussed at length: outline stroke drawn OUTSIDE the shape's own
                    // silhouette -- "preserves the true outline" while still letting
                    // mix-blend-mode fully contrast against the background, matching how most
                    // editors draw THEIR OWN selection/hover chrome specifically, as opposed to a
                    // user's own decorative stroke). SVG has no native "stroke position: outside",
                    // so this doubles the stroke width (centered, as always) then clips away the
                    // inner half via a `clipPath` whose content is a generous rect MINUS the
                    // shape's own path (`clip-rule="evenodd"`) -- only the portion of the stroke
                    // that falls OUTSIDE the shape's silhouette survives. The rect margin is sized
                    // from the CURRENT live screen-px-per-world-unit scale so it always safely
                    // exceeds the doubled stroke's actual world-space reach, regardless of zoom.
                    path.style.strokeWidth = `${width * 2}px`;
                    const bbox = getShapeBoundingBox(rec.shapeInstance);
                    const margin = (width * 3) / pxPerWorld;
                    const clipId = `hover-select-outline-clip-${id}`;
                    const clipD = `M${bbox.minX - margin},${bbox.minY - margin} H${bbox.maxX + margin} V${bbox.maxY + margin} H${bbox.minX - margin} Z ${d}`;
                    let clipPath = defs.querySelector(`#${CSS.escape(clipId)}`) as SVGClipPathElement | null;
                    let clipPathD: SVGPathElement;
                    if (!clipPath) {
                        clipPath = document.createElementNS('http://www.w3.org/2000/svg', 'clipPath');
                        clipPath.setAttribute('id', clipId);
                        clipPathD = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                        clipPathD.setAttribute('clip-rule', 'evenodd');
                        clipPath.appendChild(clipPathD);
                        defs.appendChild(clipPath);
                    } else {
                        clipPathD = clipPath.firstElementChild as SVGPathElement;
                    }
                    if (clipPathD.getAttribute('d') !== clipD) clipPathD.setAttribute('d', clipD);
                    path.setAttribute('clip-path', `url(#${clipId})`);
                }

                // Prune clipPaths for shapes no longer active (mirrors the outline-path cleanup
                // loop above -- same activeIds set, just against `defs`'s own children instead).
                for (const clipPath of Array.from(defs.children)) {
                    const clipId = clipPath.getAttribute('id') ?? '';
                    const shapeId = clipId.replace(/^hover-select-outline-clip-/, '');
                    if (!activeIds.has(shapeId as ShapeId)) clipPath.remove();
                }

                // ROADMAP (direct ask: "what i want for sure is that thin bbox line for the
                // hovered shape"): only for hover, and only when that shape ISN'T also selected --
                // a selected shape already gets the full interactive resize/rotate/skew rig
                // (`BoundingBoxOverlay.tsx`), which already draws its own real bbox rect; a second
                // thin one on top of that would be redundant. Plain, non-interactive, thin --
                // this is purely a "here's what you'd select" preview, not a handle.
                const hoverBboxId = (hoveredShapeId !== -1 && hoveredShapeId != null && !selectedSet.has(hoveredShapeId as ShapeId))
                    ? hoveredShapeId as ShapeId : null;
                let hoverRect = g.querySelector('[data-hover-bbox]') as SVGRectElement | null;
                if (hoverBboxId != null && shapesRef.current[hoverBboxId]) {
                    const hoverRec = shapesRef.current[hoverBboxId];
                    const bbox = getShapeBoundingBox(hoverRec.shapeInstance);
                    if (!hoverRect) {
                        hoverRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                        hoverRect.setAttribute('data-hover-bbox', '1');
                        hoverRect.setAttribute('fill', 'none');
                        hoverRect.setAttribute('vector-effect', 'non-scaling-stroke');
                        hoverRect.style.strokeWidth = '1px';
                        hoverRect.style.mixBlendMode = 'difference';
                        g.appendChild(hoverRect);
                    }
                    hoverRect.style.stroke = pickOutlineColor(hoverRec.shapeInstance.node as Element);
                    // ROADMAP (direct ask: "lets make the bbox for the hover... an outside border
                    // bbox"): a plain axis-aligned rect doesn't need the clip-path trick the
                    // per-shape silhouette outline above needs -- just inflate the rect's own
                    // geometry outward by half the visual stroke width (converted to world units
                    // via the live scale) so the stroke's INNER edge lands exactly on the true
                    // bbox boundary and the whole visible line sits outside it.
                    const hoverHalfWorld = 0.5 / pxPerWorld; // half of the 1px stroke width, in world units
                    hoverRect.setAttribute('x', String(bbox.minX - hoverHalfWorld));
                    hoverRect.setAttribute('y', String(bbox.minY - hoverHalfWorld));
                    hoverRect.setAttribute('width', String(bbox.maxX - bbox.minX + hoverHalfWorld * 2));
                    hoverRect.setAttribute('height', String(bbox.maxY - bbox.minY + hoverHalfWorld * 2));
                } else if (hoverRect) {
                    hoverRect.remove();
                }
            }
            raf = requestAnimationFrame(sync);
        };
        raf = requestAnimationFrame(sync);
        return () => {
            cancelled = true;
            cancelAnimationFrame(raf);
        };
    }, [svgIsReady, hoveredShapeId, selectedShapeIds, shapesRef, drawInstance]);
}

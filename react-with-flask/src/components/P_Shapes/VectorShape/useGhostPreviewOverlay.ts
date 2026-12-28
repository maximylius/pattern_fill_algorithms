import { useLayoutEffect } from 'react';
import type { RefObject } from 'react';
import { backendPolygonsToRings, ringsToPathD } from './svg_shape';
import { svgPathDToRings } from './textToRings';
import { minMax } from '../../../utils/mathUtils';

export interface GhostBounds { minX: number; minY: number; maxX: number; maxY: number }

export interface UseGhostPreviewOverlayArgs {
    // drawInstance holds an untyped svg.js instance, matching svg_shape.ts's own established
    // convention.
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    ghostGroupRef: RefObject<SVGGElement | null>;
    ghostPolygons: number[][][][] | null;
    /** Per-part fill colors, index-aligned with `backendPolygonsToRings(ghostPolygons)` (i.e. one
     *  entry per part/ring, same order as `ghostPolygons` itself) -- lets a grouped smart shape's
     *  pending/committed GroupColorRule preview its actual resolved colors on the drag-preview
     *  ghost, instead of the flat placeholder fill every other ghost preview uses. `null`/absent
     *  entries fall back to that same default fill. */
    ghostColors?: (string | undefined)[] | null;
    ghostTextPathD: string | null;
    /** Set for the Background Lattice preview: which polygon is the centre cell. The lattice is drawn as two merged paths (cells, centre)
     *  in the background-lattice style instead of one filled path per part. */
    latticeCenterIndex?: number | null;
    /** The pointer is over the lattice panel's Center element section / insert button: the centre cell draws highlighted. */
    latticeCenterHighlight?: boolean;
    /** The ghost is the Create Pattern preview: thousands of small parts, drawn as thin unfilled outlines (a fill per part piles up into one solid blue mass). */
    patternPreview?: boolean;
    /** Written by this hook's build effect for `CanvasViewSync.tsx` to read -- the ghost's raw
     *  (pre-viewBoxCenter, pre-ghostExtraScale) bbox, owned by the CALLER (not created internally
     *  here) so the positioning logic that reacts to zoom/viewBoxCenter can live in a completely
     *  separate component/effect from this content-build one without needing its own copy. */
    bboxRef: RefObject<GhostBounds | null>;
}

/** Builds the drag-preview `<g>` + child `<path>` content shown while dragging a new smart-shape/
 *  text-shape insert before it's actually committed to the canvas -- straight svg.js/DOM
 *  primitives (not the normal React shape-rendering path), rebuilt on every ghostPolygons/
 *  ghostTextPathD change. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction
 *  item — pick up opportunistically whenever a handler is touched/self-contained).
 *
 *  Direct ask ("pan and zoom must affect the ghost preview at the exact same moment as the main
 *  SVG, not just usually"): POSITIONING (reacting to viewBoxCenter/zoom/ghostExtraScale) used to
 *  live in this same hook, in a second effect, relying on React scheduling two independent
 *  `useLayoutEffect`s (this hook's, and the main-SVG viewbox sync's) to land in the same commit.
 *  That's true in practice but not a hard guarantee -- moved out entirely into
 *  `CanvasViewSync.tsx`, which updates the main SVG's viewbox AND the ghost's transform in the
 *  SAME function call, removing any dependency on effect-scheduling coincidence. This hook is now
 *  build-only and has NO zoom/viewBoxCenter dependency at all, so it no longer needs to be a
 *  separately-subscribing component either -- call it directly from wherever owns
 *  ghostPolygons/ghostColors/ghostTextPathD (P_Shapes.tsx's own body is fine). */
export function useGhostPreviewOverlay(args: UseGhostPreviewOverlayArgs) {
    const { drawInstance, ghostGroupRef, ghostPolygons, ghostColors, ghostTextPathD, bboxRef, latticeCenterIndex, latticeCenterHighlight, patternPreview } = args;

    useLayoutEffect(() => {
        if (ghostGroupRef.current) {
            ghostGroupRef.current.remove();
            ghostGroupRef.current = null;
        }
        bboxRef.current = null;
        if (!drawInstance.current) return;

        const hasPolygons = ghostPolygons?.length;
        const hasTextPath = !!ghostTextPathD;
        if (!hasPolygons && !hasTextPath) return;

        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.classList.add('ghost-overlay');
        if (patternPreview) g.classList.add('pattern-ghost');

        if (hasPolygons && ghostPolygons) {
            const polyRings = backendPolygonsToRings(ghostPolygons);
            // BUG FIX (direct ask: "when i insert them they dont appear where the preview is" --
            // a previous pass here explicitly left this ghost rendering at RAW/untranslated
            // backend coordinates, reasoning that "insert mode... still correctly raw/untranslated
            // -- matching the ghost overlay's own accepted preview-only gap" -- that gap is exactly
            // what's being reported again now, so fix it for real instead of leaving it accepted).
            // `insertSmartShape` (`useSmartShapeInsertion.ts`) centers the shape's bounding box on
            // `viewBoxCenter` -- `CanvasViewSync.tsx` applies the IDENTICAL bounding-box-center-to-
            // viewBoxCenter translation, as one `transform` on the whole ghost group, so the
            // preview lands exactly where the real committed shape will.
            const allPts = polyRings.flatMap(r => [...r.exterior, ...r.holes.flat()]);
            if (allPts.length > 0) {
                const [minX, maxX] = minMax(allPts.map(p => p[0]));
                const [minY, maxY] = minMax(allPts.map(p => p[1]));
                bboxRef.current = { minX, maxX, minY, maxY };
            }
            // Each poly is [exterior, ...holes] (backend polygon format) — rendering only poly[0]
            // as a plain <polygon> silently dropped every hole, so ring-shaped smart shapes (e.g.
            // circle rings) previewed as solid fills with no gaps between rings. Build a proper
            // evenodd <path> per part instead, same construction the real shape rendering uses.
            if (latticeCenterIndex !== undefined && latticeCenterIndex !== null) {
                g.classList.add('lattice-ghost');
                const cells: string[] = [];
                let center = '';
                polyRings.forEach((poly, i) => {
                    if (poly.exterior.length < 2) return;
                    const d = ringsToPathD([poly]);
                    if (i === latticeCenterIndex) center = d; else cells.push(d);
                });
                const mk = (d: string, cls: string) => {
                    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                    p.setAttribute('d', d);
                    p.setAttribute('class', cls);
                    return p;
                };
                if (cells.length) g.appendChild(mk(cells.join(' '), 'lattice-ghost-cells'));
                if (center) g.appendChild(mk(center, 'lattice-ghost-center' + (latticeCenterHighlight ? ' highlighted' : '')));
            } else
            polyRings.forEach((poly, i) => {
                if (poly.exterior.length < 2) return;
                const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                svgPath.setAttribute('d', ringsToPathD([poly]));
                svgPath.setAttribute('fill-rule', 'evenodd');
                const color = ghostColors?.[i];
                if (color) {
                    // Slightly translucent — reads as a live preview swatch, not the final
                    // committed fill, while still clearly showing which color goes where.
                    svgPath.style.fill = color;
                    svgPath.style.fillOpacity = '0.7';
                }
                g.appendChild(svgPath);
            });
        }

        if (hasTextPath && ghostTextPathD) {
            // ROADMAP bug fix: this used to fit the path to a fixed on-screen pixel box
            // (`targetSize`), rescaling proportionally to compensate for the path's own actual
            // size -- so bumping `fontSize` made the raw path bigger but the compensating scale
            // shrink in lockstep, making the ON-SCREEN preview look completely unaffected by
            // fontSize, and bumping `letterSpacing` (which widens the path) had the same
            // compensating shrink applied uniformly to both axes, making the GLYPHS themselves
            // look smaller instead of just more spaced out. `useTextShapeInsertion.ts`'s real
            // insert never scales at all ("Path is already at fontSize scale -- just centre in
            // the viewport") -- mirror that exactly here so the preview matches what actually
            // gets committed, and fontSize/letterSpacing visibly do what they say.
            const rings = svgPathDToRings(ghostTextPathD);
            if (rings.length > 0) {
                const allPts = rings.flatMap(r => r.exterior);
                const [minX, maxX] = minMax(allPts.map(p => p[0]));
                const [minY, maxY] = minMax(allPts.map(p => p[1]));
                const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                svgPath.setAttribute('d', ghostTextPathD);
                g.appendChild(svgPath);
                // Text's own bbox is in a different local frame (no shared bboxRef with the
                // polygon branch, and the two are mutually exclusive per hasPolygons/hasTextPath
                // anyway) -- stash it the same way for CanvasViewSync to reuse.
                bboxRef.current = { minX, maxX, minY, maxY };
            }
        }

        drawInstance.current.node.appendChild(g);
        ghostGroupRef.current = g;
    }, [ghostPolygons, ghostColors, ghostTextPathD, drawInstance, ghostGroupRef, bboxRef, latticeCenterIndex, latticeCenterHighlight, patternPreview]);
}

/** Thin wrapper rendering `useGhostPreviewOverlay` as a real sibling component instead of calling
 *  the hook inline in some other component's body -- purely so React's layout-effect ordering is
 *  determined by DECLARATION ORDER (this rendered BEFORE `<CanvasViewSync>` in P_Shapes.tsx's
 *  JSX), not by parent/child ambiguity (a hook called inline in a parent's body runs its layout
 *  effect as part of the PARENT's list, and child layout effects fire before parent ones in
 *  React's bottom-up flush -- if this were instead called inline in P_Shapes.tsx while
 *  CanvasViewSync stayed a child, CanvasViewSync's positioning effect could fire BEFORE this
 *  build effect, positioning a stale/about-to-be-replaced ghost). As two siblings, both real
 *  rendered components, build-before-position is enforced by simply listing this one first. */
export default function GhostContentSync(props: UseGhostPreviewOverlayArgs) {
    useGhostPreviewOverlay(props);
    return null;
}

import { useEffect } from 'react';
import type { RefObject } from 'react';
import { backendPolygonsToRings, ringsToPathD } from './svg_shape';
import { svgPathDToRings } from './textToRings';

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
    viewBoxCenter: { x: number; y: number };
    zoom: number;
}

/** Renders the drag-preview `<g>` shown while dragging a new smart-shape/text-shape insert before
 *  it's actually committed to the canvas -- a live-updating outline built straight from svg.js
 *  DOM primitives (not the normal React shape-rendering path) since it's discarded on every
 *  ghostPolygons/ghostTextPathD change. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes
 *  extraction item — pick up opportunistically whenever a handler is touched/self-contained). */
export function useGhostPreviewOverlay(args: UseGhostPreviewOverlayArgs) {
    // `zoom` no longer read here directly -- the text-preview branch used to compute its own
    // fit-to-viewport scale from it (a bug, see below), and the polygon branch never needed it
    // since it renders in raw canvas coordinates, relying on the parent SVG's own viewBox for
    // zoom/pan. Kept in the args type since callers already pass it, harmless if unused.
    const { drawInstance, ghostGroupRef, ghostPolygons, ghostColors, ghostTextPathD, viewBoxCenter } = args;

    useEffect(() => {
        if (ghostGroupRef.current) {
            ghostGroupRef.current.remove();
            ghostGroupRef.current = null;
        }
        if (!drawInstance.current) return;

        const hasPolygons = ghostPolygons?.length;
        const hasTextPath = !!ghostTextPathD;
        if (!hasPolygons && !hasTextPath) return;

        const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        g.classList.add('ghost-overlay');

        if (hasPolygons && ghostPolygons) {
            // Each poly is [exterior, ...holes] (backend polygon format) — rendering only poly[0]
            // as a plain <polygon> silently dropped every hole, so ring-shaped smart shapes (e.g.
            // circle rings) previewed as solid fills with no gaps between rings. Build a proper
            // evenodd <path> per part instead, same construction the real shape rendering uses.
            backendPolygonsToRings(ghostPolygons).forEach((poly, i) => {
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
                const xs = allPts.map(p => p[0]), ys = allPts.map(p => p[1]);
                const minX = Math.min(...xs), maxX = Math.max(...xs);
                const minY = Math.min(...ys), maxY = Math.max(...ys);
                const pw = maxX - minX || 1, ph = maxY - minY || 1;
                const tx = viewBoxCenter.x - (minX + pw / 2);
                const ty = viewBoxCenter.y - (minY + ph / 2);
                const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                svgPath.setAttribute('d', ghostTextPathD);
                svgPath.setAttribute('transform', `translate(${tx},${ty})`);
                g.appendChild(svgPath);
            }
        }

        drawInstance.current.node.appendChild(g);
        ghostGroupRef.current = g;
    }, [ghostPolygons, ghostColors, ghostTextPathD, viewBoxCenter, drawInstance, ghostGroupRef]);
}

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
    const { drawInstance, ghostGroupRef, ghostPolygons, ghostTextPathD, viewBoxCenter, zoom } = args;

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
            for (const poly of backendPolygonsToRings(ghostPolygons)) {
                if (poly.exterior.length < 2) continue;
                const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                svgPath.setAttribute('d', ringsToPathD([poly]));
                svgPath.setAttribute('fill-rule', 'evenodd');
                g.appendChild(svgPath);
            }
        }

        if (hasTextPath && ghostTextPathD) {
            // Compute bounding box from the path rings and scale to view
            const rings = svgPathDToRings(ghostTextPathD);
            if (rings.length > 0) {
                const allPts = rings.flatMap(r => r.exterior);
                const xs = allPts.map(p => p[0]), ys = allPts.map(p => p[1]);
                const minX = Math.min(...xs), maxX = Math.max(...xs);
                const minY = Math.min(...ys), maxY = Math.max(...ys);
                const pw = maxX - minX || 1, ph = maxY - minY || 1;
                const targetSize = Math.min(zoom * 300, Math.min(window.innerWidth, window.innerHeight) * 0.3);
                const scale = targetSize / Math.max(pw, ph);
                const tx = viewBoxCenter.x - (minX + pw / 2) * scale;
                const ty = viewBoxCenter.y - (minY + ph / 2) * scale;
                const svgPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
                svgPath.setAttribute('d', ghostTextPathD);
                svgPath.setAttribute('transform', `translate(${tx},${ty}) scale(${scale})`);
                g.appendChild(svgPath);
            }
        }

        drawInstance.current.node.appendChild(g);
        ghostGroupRef.current = g;
        // zoom is read above to compute targetSize -- was missing from deps, meaning the ghost
        // preview's size didn't update live if you zoomed while it was showing (e.g. dragging a
        // new text-shape preview). Real bug, not a stale-but-safe omission: fixed by adding it.
    }, [ghostPolygons, ghostTextPathD, viewBoxCenter, zoom, drawInstance, ghostGroupRef]);
}

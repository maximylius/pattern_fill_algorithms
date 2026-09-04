import { useEffect } from 'react';
import type { Svg } from '@svgdotjs/svg.js';
import type { ShapesDict } from '../types';

/** Mechanical extraction out of `P_Shapes.tsx` (ROADMAP: "continue refactoring P_Shapes into
 *  smaller components") -- exports the shapes SVG as a PNG screenshot into `localStorage` so the
 *  Image Processing page can overlay it. No behavior change from the original inline effect. */
export function useShapesScreenshotExport(
    drawInstance: React.MutableRefObject<Svg | null>,
    svgIsReady: boolean,
    shapes: ShapesDict,
) {
    useEffect(() => {
        if (!drawInstance.current || !svgIsReady) return;
        const svgEl = drawInstance.current.node as SVGSVGElement;
        const rect = svgEl.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return;

        const clone = svgEl.cloneNode(true) as SVGSVGElement;
        clone.setAttribute('width', String(rect.width));
        clone.setAttribute('height', String(rect.height));
        // Inline the essential shape CSS so the serialized SVG renders correctly
        const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
        styleEl.textContent = `
            .shape { stroke: #000; stroke-width: 2; fill-opacity: 0.5; vector-effect: non-scaling-stroke; }
            .shape.dumb-shape  { fill: rgba(106,146,255,0.4); }
            .shape.smart-shape { fill: rgba(100,200,130,0.4); }
            .shape.chain-shape, .shape.module-shape { fill: rgba(255,150,40,0.4); }
        `;
        clone.insertBefore(styleEl, clone.firstChild);

        const svgData = new XMLSerializer().serializeToString(clone);
        const blob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
            const c = document.createElement('canvas');
            c.width = rect.width; c.height = rect.height;
            const ctx = c.getContext('2d');
            if (!ctx) { URL.revokeObjectURL(url); return; }
            ctx.drawImage(img, 0, 0, rect.width, rect.height);
            try {
                localStorage.setItem('shapesBackground', JSON.stringify({
                    src: c.toDataURL('image/png'), width: rect.width, height: rect.height,
                }));
            } catch { /* quota exceeded */ }
            URL.revokeObjectURL(url);
        };
        img.onerror = () => URL.revokeObjectURL(url);
        img.src = url;
    }, [drawInstance, svgIsReady, shapes]);
}

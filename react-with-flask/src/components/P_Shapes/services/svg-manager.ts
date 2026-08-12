import { SVG } from '@svgdotjs/svg.js';
import type { Svg } from '@svgdotjs/svg.js';

/**
 * Service for SVG initialization and lifecycle management
 */
export class SvgManager {
    /**
     * Initialize SVG canvas in the given container
     */
    static initializeSvg(container: HTMLDivElement): Svg {
        const svg = SVG()
            .addTo(container)
            .size('100%', '100%')
            .viewbox(-5000, -5000, 10000, 10000);

        return svg as Svg;
    }

    /**
     * Update SVG viewbox based on zoom and pan
     */
    static updateViewbox(
        svg: Svg,
        zoom: number,
        viewBoxCenter: { x: number; y: number }
    ): void {
        if (!svg) return;

        const vbSize = 10000 / zoom;
        svg.viewbox(
            viewBoxCenter.x - vbSize / 2,
            viewBoxCenter.y - vbSize / 2,
            vbSize,
            vbSize
        );
    }

    /**
     * Update SVG background based on grid visibility
     */
    static updateGridBackground(svg: Svg, showGrid: boolean): void {
        if (!svg) return;

        if (!showGrid) {
            svg.fill('#ffffff');
        } else {
            svg.fill('none');
        }
    }

    /**
     * Get SVG screen coordinates from client coordinates
     */
    static getCoords(svg: Svg, clientX: number, clientY: number): [number, number] {
        const svgEl = svg.node as SVGSVGElement;
        const pt = svgEl.createSVGPoint();
        pt.x = clientX;
        pt.y = clientY;
        const svgP = pt.matrixTransform(svgEl.getScreenCTM()!.inverse());
        return [svgP.x, svgP.y];
    }

    /**
     * Get SVG viewbox state
     */
    static getViewbox(svg: Svg): { x: number; y: number; width: number; height: number } {
        if (!svg) return { x: 0, y: 0, width: 10000, height: 10000 };
        return svg.viewbox();
    }
}

import { createPortal } from 'react-dom';
import { getScaledAndRotatedTip, type LinePenOptions } from '../utils/line-polygon';

interface BrushTipPreviewOverlayProps {
    svgRef: SVGSVGElement;
    show: boolean;
    center: { x: number; y: number };
    linePenOptions: LinePenOptions;
}

/** ROADMAP: "when the mouse is in the brush tool configuration panel the current brush tip shall
 *  be visible in the center of the svg s.t. you can immediately see how its size etc changes" --
 *  a static preview of the brush tip (same geometry `getScaledAndRotatedTip` builds for a real
 *  stroke) centered on the canvas while the brush config menu is open. Not a live cursor-follow
 *  preview (that's a different, bigger ask) — just enough to see size/shape/rotation changes
 *  immediately without having to draw a test stroke. */
export default function BrushTipPreviewOverlay({ svgRef, show, center, linePenOptions }: BrushTipPreviewOverlayProps) {
    if (!show) return null;

    const tipPoints = getScaledAndRotatedTip(linePenOptions);
    if (tipPoints.length === 0) return null;

    const pointsAttr = tipPoints.map(([x, y]) => `${center.x + x},${center.y + y}`).join(' ');

    return createPortal(
        <polygon
            className="brush-tip-preview"
            points={pointsAttr}
            style={{
                pointerEvents: 'none',
                fill: 'rgba(13,110,253,0.25)',
                stroke: '#0d6efd',
                strokeWidth: 'calc(2px / var(--zoom, 1))',
                strokeDasharray: 'calc(6px / var(--zoom, 1))',
            }}
        />,
        svgRef
    );
}

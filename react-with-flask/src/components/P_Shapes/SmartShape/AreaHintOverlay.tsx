import { useEffect } from 'react';
import { useEditorStore } from '../../../stores/editorStore';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** While an area input is hovered (`areaHint`, set by ParamRow): a square of exactly that area at the centre of the view, drawn like the bounding boxes (the
 *  `bbox-rect` yellow), so what "drop pieces smaller than this" means can be seen against the preview. The area is in the generating shape's own units; the
 *  preview is shown (and the shape inserted) at `ghostExtraScale` times that, so the side is scaled the same way. */
export default function AreaHintOverlay({ svgRef }: { svgRef: SVGSVGElement }) {
    const area = useEditorStore(s => s.areaHint);
    const centre = useEditorStore(s => s.viewBoxCenter);
    const k = useEditorStore(s => s.ghostExtraScale) || 1;
    useEffect(() => {
        if (area === null || !(area > 0)) return;
        const side = Math.sqrt(area) * k;
        const rect = document.createElementNS(SVG_NS, 'rect');
        rect.setAttribute('class', 'area-hint-rect');
        // The bounding box's own look (gold, solid, constant screen width); inline because `.bbox-rect` is styled inside the handle overlay's container.
        rect.setAttribute('fill', 'none');
        rect.setAttribute('vector-effect', 'non-scaling-stroke');
        rect.style.stroke = 'var(--accent-gold)';
        rect.style.strokeWidth = '1.5px';
        rect.setAttribute('x', String(centre.x - side / 2));
        rect.setAttribute('y', String(centre.y - side / 2));
        rect.setAttribute('width', String(side));
        rect.setAttribute('height', String(side));
        rect.setAttribute('pointer-events', 'none');
        svgRef.appendChild(rect);
        return () => { rect.remove(); };
    }, [area, centre.x, centre.y, k, svgRef]);
    return null;
}

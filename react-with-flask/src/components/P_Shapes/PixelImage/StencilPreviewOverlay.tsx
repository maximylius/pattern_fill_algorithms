import { createPortal } from 'react-dom';
import { stencilDataToLayerRings, type StencilPipelineJson } from './useStencilDetection';
import { ringsToPathD } from '../VectorShape/svg_shape';

interface Props {
    svgRef: SVGSVGElement;
    /** Null when there's nothing pending -- generalized preview-before-insert (ROADMAP: "i want
     *  the preview in all cases, not only for the case where i use the Detail Map"): every Extract
     *  Stencil Layers generation lands here first, real shapes only get created once the user
     *  explicitly clicks "Insert into Layer" in `ImageServicesPanel.tsx`. */
    imgLayer: { svgX: number; svgY: number; svgW: number; svgH: number } | null;
    stencilData: StencilPipelineJson | null;
}

/** Real-colored preview of a pending Extract Stencil Layers result, portaled into the main SVG
 *  canvas -- built from the exact same `stencilDataToLayerRings` conversion the real insert
 *  (`useStencilDetection.ts`'s `insertStencilLayers`) uses, so what's previewed is pixel-identical
 *  to what actually gets inserted. Deliberately its own component rather than reusing the generic
 *  `useGhostPreviewOverlay`/`ghostPolygons` mechanism -- that one is monochrome (fine for a single
 *  drag-preview outline), but a stencil result is multiple stacked, differently-colored layers,
 *  and losing the colors in preview would defeat the point of previewing before committing. */
export default function StencilPreviewOverlay({ svgRef, imgLayer, stencilData }: Props) {
    if (!imgLayer || !stencilData) return null;
    const layerRings = stencilDataToLayerRings(imgLayer, stencilData);
    if (layerRings.length === 0) return null;

    return createPortal(
        <g className="stencil-preview-overlay" style={{ pointerEvents: 'none', opacity: 0.85 }}>
            {layerRings.map((layer, i) => (
                <path
                    key={i}
                    d={ringsToPathD(layer.rings.map(r => ({ exterior: r.exterior, holes: r.holes })))}
                    fill={layer.hex_color}
                    fillRule="nonzero"
                    stroke="#fff"
                    strokeWidth="calc(1px / var(--zoom, 1))"
                    strokeDasharray="calc(8px / var(--zoom, 1))"
                />
            ))}
        </g>,
        svgRef
    );
}

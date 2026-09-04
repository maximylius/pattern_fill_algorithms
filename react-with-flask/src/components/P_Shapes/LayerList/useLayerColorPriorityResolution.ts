import { useEffect } from 'react';
import type { ShapesDict, ShapeStyleOverride } from '../../../types';
import { DEFAULT_COLOR_PRIORITY, type UnifiedLayer } from './useUnifiedLayers';
import { applyShapeStyleOverride } from '../VectorShape/svg_shape';

/** Mechanical extraction out of `P_Shapes.tsx` (ROADMAP: "continue refactoring P_Shapes into
 *  smaller components") -- ROADMAP 45's "which color wins?" resolution effect. Resolves each
 *  shapes-layer's ordered `colorPriority` (`ColorSource[]`: 'groupRule' | 'individual' | 'layer' |
 *  'type') against every shape it contains; the first source (front to back) that actually HAS a
 *  value for a given shape wins -- 'groupRule' only if the shape carries a populated
 *  `resolvedColors`, 'individual' only if `styleOverride.color` is set, 'layer' only if this
 *  layer's own `color` is set, 'type' always (the final fallback, `index.css`'s own
 *  `--default-*-color` class rule). When the winner is 'individual' or 'groupRule' this effect
 *  skips the shape entirely -- every shape-mutation call site (createShapes, updateShapes,
 *  applyStyleToIds, ...) already applies the shape's own styleOverride/resolvedColors correctly
 *  for those cases, so re-doing it here would just be redundant, not wrong. For any other winner
 *  it re-applies an EFFECTIVE override on top of whatever those call sites just set (inline always
 *  beats the CSS class cascade those per-shape calls rely on). No behavior change from the
 *  original inline effect -- same logic, verbatim, now living alongside `useShapesLayerGroups.ts`
 *  (the other half of this same "shapes layer" concern) instead of inline in `P_Shapes.tsx`. */
export function useLayerColorPriorityResolution(uniLayers: UnifiedLayer[], shapes: ShapesDict) {
    useEffect(() => {
        for (const layer of uniLayers) {
            if (layer.kind !== 'shapes') continue;
            const priority = layer.colorPriority ?? DEFAULT_COLOR_PRIORITY;
            const layerColor = layer.color ? `rgb(${layer.color.trim().split(/\s+/).join(',')})` : undefined;
            const layerEdgeColor = layer.edgeColor ? `rgb(${layer.edgeColor.trim().split(/\s+/).join(',')})` : undefined;
            for (const shape of Object.values(shapes)) {
                if (shape.layerId !== layer.id) continue;
                const hasGroupRule = !!(shape.resolvedColors && Object.keys(shape.resolvedColors).length > 0);
                const hasIndividual = !!shape.styleOverride?.color;
                const hasLayer = !!layerColor;
                const winner = priority.find(source =>
                    (source === 'groupRule' && hasGroupRule) ||
                    (source === 'individual' && hasIndividual) ||
                    (source === 'layer' && hasLayer) ||
                    source === 'type'
                ) ?? 'type';
                // 'groupRule' and 'individual' winners: leave rendering as-is (already correct via
                // the shape's own shapeInstance / the mutation call sites' styleOverride apply).
                if (winner === 'groupRule' || winner === 'individual') continue;
                const effective: ShapeStyleOverride = winner === 'layer'
                    ? { ...shape.styleOverride, color: layerColor, edgecolor: layerEdgeColor }
                    : { ...shape.styleOverride, color: undefined, edgecolor: undefined };
                applyShapeStyleOverride(shape.shapeInstance.node as SVGElement, effective);
            }
        }
    }, [shapes, uniLayers]);
}

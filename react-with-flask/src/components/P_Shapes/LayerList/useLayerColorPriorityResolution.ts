import { useEffect } from 'react';
import type { ShapesDict, ShapeStyleOverride } from '../../../types';
import type { ColorMode, UnifiedLayer } from './useUnifiedLayers';
import { applyShapeStyleOverride } from '../VectorShape/svg_shape';

/** Resolves each shapes-layer's independent fill/edge color modes (`ColorMode`, see
 *  `useUnifiedLayers.ts`'s own doc comment on the 3-state design) against every shape it contains.
 *  Replaces the old single shared `colorPriority` ordered-list resolution -- fill and edge are
 *  now two fully independent computations, each with its own fixed chain:
 *    - FILL:  'off' -> groupRule > individual > type; 'default' -> groupRule > individual > layer
 *             > type (the original pre-this-ask chain); 'enforced' -> layer always wins.
 *    - EDGE:  'off' -> individual > type; 'default' -> individual > layer > type; 'enforced' ->
 *             layer always wins. No 'groupRule' slot for edge -- confirmed no "group border rule"
 *             concept exists anywhere in this app (Phase 5's GroupColorRule only ever resolves
 *             fill).
 *  Mechanical extraction out of `P_Shapes.tsx` originally (ROADMAP: "continue refactoring
 *  P_Shapes into smaller components"), this file itself unchanged in that respect -- only the
 *  resolution RULE changed, not where it lives or when it runs. */
export function useLayerColorPriorityResolution(uniLayers: UnifiedLayer[], shapes: ShapesDict) {
    useEffect(() => {
        for (const layer of uniLayers) {
            if (layer.kind !== 'shapes') continue;
            const layerColor = layer.color ? `rgb(${layer.color.trim().split(/\s+/).join(',')})` : undefined;
            const layerEdgeColor = layer.edgeColor ? `rgb(${layer.edgeColor.trim().split(/\s+/).join(',')})` : undefined;
            const fillMode: ColorMode = layer.fillColorMode ?? (layer.color ? 'default' : 'off');
            const edgeMode: ColorMode = layer.edgeColorMode ?? (layer.edgeColor ? 'default' : 'off');

            for (const shape of Object.values(shapes)) {
                if (shape.layerId !== layer.id) continue;
                const hasGroupRule = !!(shape.resolvedColors && Object.keys(shape.resolvedColors).length > 0);
                const hasIndividualFill = !!shape.styleOverride?.color;
                const hasIndividualEdge = !!shape.styleOverride?.edgecolor;

                // FILL
                let resolvedFillColor: string | undefined;
                let fillIsShapeOwn = false;
                if (fillMode === 'enforced' && layerColor) {
                    resolvedFillColor = layerColor;
                } else if (hasGroupRule || hasIndividualFill) {
                    // Leave as-is -- a groupRule shape's real per-part fills live on its own
                    // per-path elements, NOT `styleOverride.color` at all (see `preserveFill`'s
                    // own doc comment in svg_shape.ts); an individual color is already correct
                    // via the mutation call site that set it.
                    fillIsShapeOwn = true;
                } else if (fillMode === 'default' && layerColor) {
                    resolvedFillColor = layerColor;
                }
                // else: no layer contribution and no shape-own color -> falls through to the
                // plain CSS 'type' default (resolvedFillColor stays undefined).

                // EDGE (no groupRule slot -- edge has no per-part group-rule concept)
                let resolvedEdgeColor: string | undefined;
                let edgeIsShapeOwn = false;
                if (edgeMode === 'enforced' && layerEdgeColor) {
                    resolvedEdgeColor = layerEdgeColor;
                } else if (hasIndividualEdge) {
                    edgeIsShapeOwn = true;
                } else if (edgeMode === 'default' && layerEdgeColor) {
                    resolvedEdgeColor = layerEdgeColor;
                }

                if (fillIsShapeOwn && edgeIsShapeOwn) continue; // nothing for this layer to do

                const effective: ShapeStyleOverride = {
                    ...shape.styleOverride,
                    color: fillIsShapeOwn ? shape.styleOverride?.color : resolvedFillColor,
                    edgecolor: edgeIsShapeOwn ? shape.styleOverride?.edgecolor : resolvedEdgeColor,
                };
                // `preserveFill: fillIsShapeOwn` -- REQUIRED whenever fill is the shape's own
                // (not just an optimization): `applyShapeStyleOverride`'s default behavior
                // propagates `color` onto every descendant <path> of a group shape, which would
                // silently ERASE a groupRule shape's real per-part colors the moment this effect
                // runs for its EDGE channel alone (see that function's own doc comment for the
                // exact bug this same flag already protects against elsewhere in this codebase).
                applyShapeStyleOverride(shape.shapeInstance.node as SVGElement, effective, fillIsShapeOwn, shape.shapeInstance.isLine);
            }
        }
    }, [shapes, uniLayers]);
}

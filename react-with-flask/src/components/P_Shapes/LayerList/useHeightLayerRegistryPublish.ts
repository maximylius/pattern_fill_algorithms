import { useEffect } from 'react';
import { draftToSpec } from '../FloatingPanels/HeightMapLabPanel';
import { useHeightLayerRegistry } from '../../../stores/heightLayerRegistry';
import type { HeightMapLayerMeta } from './useUnifiedLayers';

/** Publishes {id, name, specs, bounds, blendMode} for every Height Map layer into the tiny
 *  one-way `heightLayerRegistry` -- lets the (fully independent) 3D editor page import a live 2D
 *  height map as a real mesh without either page's actual layer/undo state touching the other.
 *  Same convention/reasoning as `PixelImage/useImageLayerRegistryPublish.ts`, just for height map
 *  layers instead of image layers. Also publishes `shapesFullData` (direct ask: "the user shall
 *  be able to draw which parts of the height maps shall be active") -- needed so the 3D editor's
 *  own import fetch can resolve a layer's `mask` field the same way `/api/height-layers/preview`
 *  already does elsewhere; a separate arg (not folded per-entry) since it's shared, not per-layer. */
export function useHeightLayerRegistryPublish(heightMapLayers: HeightMapLayerMeta[], shapesFullData: Record<string, unknown>) {
  useEffect(() => {
    useHeightLayerRegistry.getState().setLayers(
      heightMapLayers.map(l => ({
        id: l.id, name: l.name, specs: l.layers.map(draftToSpec), bounds: l.bounds,
        blendMode: l.blendMode ?? 'override',
      })),
    );
  }, [heightMapLayers]);

  useEffect(() => {
    useHeightLayerRegistry.getState().setShapesFullData(shapesFullData);
  }, [shapesFullData]);
}

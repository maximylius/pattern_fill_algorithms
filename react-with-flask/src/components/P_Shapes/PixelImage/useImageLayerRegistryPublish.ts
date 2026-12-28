import { useEffect } from 'react';
import type { ImageLayerOption } from '../LatticePattern/CreatePatternPanel';
import { useImageLayerRegistry } from '../../../stores/imageLayerRegistry';

/** Publishes {id, name, dataUrl} for every image layer into the tiny one-way `imageLayerRegistry`
 *  -- lets the (fully independent) 3D editor page project a live 2D image layer without either
 *  page's actual image/undo state touching the other. Same convention/reasoning as
 *  `LayerList/useLayerNamesRegistryPublish.ts`, just for image layers instead of shapes layers. */
export function useImageLayerRegistryPublish(imageLayerOptions: ImageLayerOption[]) {
  useEffect(() => {
    useImageLayerRegistry.getState().setLayers(
      imageLayerOptions.map(l => ({ id: l.id, name: l.name, dataUrl: l.dataUrl })),
    );
  }, [imageLayerOptions]);
}

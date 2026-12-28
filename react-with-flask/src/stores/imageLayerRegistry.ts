import { create } from 'zustand';

export interface ImageLayerRegistryEntry {
  id: string;
  name: string;
  /** Cached PNG data URL for this image layer's current pixels (`ImageLayer.dataUrl`), or null if
   *  the layer has no pixels loaded yet. */
  dataUrl: string | null;
}

interface ImageLayerRegistryState {
  layers: ImageLayerRegistryEntry[];
  setLayers: (layers: ImageLayerRegistryEntry[]) => void;
}

/** Same one-way, names-(and-here-pixels)-only bridge as `layerNamesRegistry.ts`, for the 2D
 *  editor's IMAGE layers instead of its shapes layers: `P_Shapes.tsx` publishes {id, name,
 *  dataUrl} for every image layer here whenever it changes (see
 *  `PixelImage/useImageLayerRegistryPublish.ts`); the 3D editor's `image2d` object
 *  (`Panels/Image2DPanel.tsx`) only ever reads it, for its "project a live 2D image layer" source
 *  picker -- mirrors `DecalConfig.layerId`'s "stays connected" behavior for shapes layers, just for
 *  raster image layers instead of vector shapes. Not a step toward merging `editorStore.ts` and
 *  `scene3DStore.ts` -- see `layerNamesRegistry.ts`'s own doc comment for why that's deliberate. */
export const useImageLayerRegistry = create<ImageLayerRegistryState>(set => ({
  layers: [],
  setLayers: layers => set({ layers }),
}));

import { create } from 'zustand';

export interface LayerNameEntry {
  id: string;
  name: string;
  /** Layer-level face/edge color, "r g b" (0-255) format matching `ShapesLayerMeta`, or null if
   *  unset. Used as a fallback when a shape being projected has no `styleOverride` of its own --
   *  NOT the full color-resolution pipeline (group color rules, channel bindings) that
   *  `useShapesLayerGroups.ts` implements; see `import2DLayer.ts`'s known-limitations note. */
  color?: string | null;
  edgeColor?: string | null;
  /** The shapes-layer's "Layer Color" background rect fill (ROADMAP 45), same "r g b" format, or
   *  null/unset if the layer has no background. */
  backgroundColor?: string | null;
}

interface LayerNamesRegistryState {
  layers: LayerNameEntry[];
  setLayers: (layers: LayerNameEntry[]) => void;
}

/** Deliberately tiny and one-directional: `P_Shapes.tsx` publishes its current shapes-layer
 *  {id, name} list here whenever it changes; any other page (the 3D editor) only ever reads it.
 *  This is NOT a step toward merging `editorStore.ts` and `scene3DStore.ts` -- it exists so a
 *  layer PICKER elsewhere in the app can show real names instead of raw layer ids, without either
 *  store's actual shape/undo/selection logic touching the other. Actual shape geometry still comes
 *  straight from `useEditorStore`'s `shapesPerLayer` when needed -- this store only ever holds
 *  names. */
export const useLayerNamesRegistry = create<LayerNamesRegistryState>(set => ({
  layers: [],
  setLayers: layers => set({ layers }),
}));

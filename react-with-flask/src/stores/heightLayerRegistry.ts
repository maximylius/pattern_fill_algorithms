import { create } from 'zustand';

export interface HeightLayerRegistryEntry {
  id: string;
  name: string;
  /** Already `draftToSpec`-converted wire-format entries (`HeightMapLabPanel.tsx`) -- plain JSON,
   *  ready to send straight to `POST /api/height-layers/preview` as its `layers` field. Kept in
   *  this already-converted shape (rather than the raw `LayerDraft[]`) so this registry stays
   *  plain-data-only, matching `imageLayerRegistry.ts`/`layerNamesRegistry.ts`'s own deliberate
   *  "no cross-page type imports" convention. May contain a `mask` field referencing shape ids
   *  from `shapesFullData` below (direct ask: "the user shall be able to draw which parts of the
   *  height maps shall be active"). */
  specs: Record<string, unknown>[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  blendMode: 'override' | 'max' | 'min' | 'add';
}

interface HeightLayerRegistryState {
  layers: HeightLayerRegistryEntry[];
  /** Every 2D shape's own current geometry (`shapesDataForPattern`, `useShapesDerivedData.ts`),
   *  needed only so the 3D Editor's "Import Height Map" (`InsertMenu.tsx`) can resolve a layer's
   *  own `mask` reference the same way `/api/height-layers/preview` does elsewhere -- kept
   *  separate from `layers` (not duplicated per-entry) since it's the SAME shared data regardless
   *  of which height layer is being imported. */
  shapesFullData: Record<string, unknown>;
  setLayers: (layers: HeightLayerRegistryEntry[]) => void;
  setShapesFullData: (shapesFullData: Record<string, unknown>) => void;
}

/** Same one-way, names-(and-here-specs)-only bridge as `imageLayerRegistry.ts`/
 *  `layerNamesRegistry.ts`, for the 2D editor's HEIGHT MAP layers: `P_Shapes.tsx` publishes every
 *  height-map layer's {id, name, specs, bounds, blendMode} here whenever it changes (see
 *  `LayerList/useHeightLayerRegistryPublish.ts`); the 3D editor's "Import Height Map" button
 *  (`Panels/InsertMenu.tsx`) only ever reads it -- fetches a fresh sampled grid from
 *  `/api/height-layers/preview` itself at import time (not stored here, since a dense grid is
 *  heavy and would go stale the moment the 2D layer changes) and bakes it into a real mesh. Not a
 *  step toward merging `editorStore.ts` and `scene3DStore.ts` -- see the other registries' own doc
 *  comments for why that's deliberate. */
export const useHeightLayerRegistry = create<HeightLayerRegistryState>(set => ({
  layers: [],
  shapesFullData: {},
  setLayers: layers => set({ layers }),
  setShapesFullData: shapesFullData => set({ shapesFullData }),
}));

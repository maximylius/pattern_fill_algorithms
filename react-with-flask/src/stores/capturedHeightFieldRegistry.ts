import { create } from 'zustand';

/** One completed `HeightFieldCapture` result, ready to be pulled into the 2D editor as a real
 *  layer. Plain data only -- no cross-page type imports, same deliberate convention every other
 *  registry here (`heightLayerRegistry.ts`/`imageLayerRegistry.ts`) already follows. */
export interface CapturedHeightFieldEntry {
  id: string;
  name: string;
  data: number[][];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  originX: number;
  originY: number;
  cellSize: number;
}

interface CapturedHeightFieldRegistryState {
  entries: CapturedHeightFieldEntry[];
  publishCapture: (entry: CapturedHeightFieldEntry) => void;
  removeCapture: (id: string) => void;
}

/** The MIRROR IMAGE of `heightLayerRegistry.ts` -- that one is 2D-editor-layers -> 3D-editor
 *  (read-only mirror, overwritten wholesale whenever the 2D editor's own layer list changes); this
 *  one is 3D-editor-captures -> 2D-editor, in the OTHER direction, and works differently on
 *  purpose: entries here are APPENDED (`publishCapture`), never wholesale-replaced, and the 2D
 *  editor only ever READS from this to let the user explicitly IMPORT one entry into its own real,
 *  persisted layer list (`AddHeightLayerPanel`'s "Import from 3D Editor" control) -- it is not a
 *  live mirror the 2D editor's rendering reacts to directly. This is deliberate, not an oversight:
 *  a captured grid becoming a real 2D-editor layer only at an explicit user action (not
 *  automatically, and not overwritable by anything else) is what avoids the earlier bug where
 *  pushing directly into `heightLayerRegistry` got silently wiped out the moment the 2D editor's
 *  own publish effect next ran (see `ROADMAP_SDF_BLEND.md`'s "The new direction" section). Once
 *  imported, the resulting layer lives in the 2D editor's own real state -- entries left here
 *  un-imported are just pending options, safe to ignore or delete. */
export const useCapturedHeightFieldRegistry = create<CapturedHeightFieldRegistryState>(set => ({
  entries: [],
  publishCapture: entry => set(state => ({ entries: [...state.entries, entry] })),
  removeCapture: id => set(state => ({ entries: state.entries.filter(e => e.id !== id) })),
}));

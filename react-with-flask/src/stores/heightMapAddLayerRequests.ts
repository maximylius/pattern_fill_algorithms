import { create } from 'zustand';
import type { PresetKind, PresetLayerDraft, LayerTransform, LayerDraft } from '../components/P_Shapes/FloatingPanels/HeightMapLabPanel';

/** Request for a fully-formed `LayerDraft` (Import from 3D Editor); separate from `AddLayerRequest`
 *  because it carries absolute bounds and needs no click-to-place. `reqId` is a fire-once counter. */
export interface PrebuiltLayerRequest {
  reqId: number;
  draft: LayerDraft;
}

/** Size fields configured in the Add Shape panel, applied on top of `defaultPresetLayer(preset)`
 *  at placement (`useHeightMapAddLayerConsumer.ts`). centerX/centerY always come from the click. */
export type PresetSizeOverrides = Partial<Pick<PresetLayerDraft,
    'radius' | 'halfWidth' | 'halfDepth' | 'height' | 'majorRadius' | 'tubeRadius' | 'baseZ'>>;

/** Fire-once request (`reqId` counter) from the Add Shape panel to the Layer Settings panel, which
 *  owns `layers`. Flow: the panel calls `armPlacement`; P_Shapes.tsx (which has canvas coordinates)
 *  watches `armedPlacement`, and on the next canvas click calls `requestAddLayer` with world (x, y). */
export interface AddLayerRequest {
  reqId: number;
  kind: 'preset' | 'custom';
  preset?: PresetKind;
  /** World (x, y) of the placement click. */
  position?: { x: number; y: number };
  /** Only set for `kind === 'preset'`. */
  sizeOverrides?: PresetSizeOverrides;
  transform?: LayerTransform;
}

export interface ArmedPlacement {
  compositeId: string;
  kind: 'preset' | 'custom';
  preset?: PresetKind;
  sizeOverrides?: PresetSizeOverrides;
  transform?: LayerTransform;
}

interface HeightMapAddLayerRequestsState {
  requestsByCompositeId: Record<string, AddLayerRequest>;
  requestAddLayer: (compositeId: string, kind: 'preset' | 'custom', preset: PresetKind | undefined, position?: { x: number; y: number }, sizeOverrides?: PresetSizeOverrides, transform?: LayerTransform) => void;
  armedPlacement: ArmedPlacement | null;
  armPlacement: (compositeId: string, kind: 'preset' | 'custom', preset?: PresetKind, sizeOverrides?: PresetSizeOverrides, transform?: LayerTransform) => void;
  clearArmedPlacement: () => void;
  prebuiltRequestsByCompositeId: Record<string, PrebuiltLayerRequest>;
  requestAddPrebuiltLayer: (compositeId: string, draft: LayerDraft) => void;
}

export const useHeightMapAddLayerRequests = create<HeightMapAddLayerRequestsState>((set, get) => ({
  requestsByCompositeId: {},
  requestAddLayer: (compositeId, kind, preset, position, sizeOverrides, transform) => {
    const prevReqId = get().requestsByCompositeId[compositeId]?.reqId ?? 0;
    set(state => ({
      requestsByCompositeId: {
        ...state.requestsByCompositeId,
        [compositeId]: { reqId: prevReqId + 1, kind, preset, position, sizeOverrides, transform },
      },
    }));
  },
  prebuiltRequestsByCompositeId: {},
  requestAddPrebuiltLayer: (compositeId, draft) => {
    const prevReqId = get().prebuiltRequestsByCompositeId[compositeId]?.reqId ?? 0;
    set(state => ({
      prebuiltRequestsByCompositeId: {
        ...state.prebuiltRequestsByCompositeId,
        [compositeId]: { reqId: prevReqId + 1, draft },
      },
    }));
  },
  armedPlacement: null,
  armPlacement: (compositeId, kind, preset, sizeOverrides, transform) => set({ armedPlacement: { compositeId, kind, preset, sizeOverrides, transform } }),
  clearArmedPlacement: () => set({ armedPlacement: null }),
}));

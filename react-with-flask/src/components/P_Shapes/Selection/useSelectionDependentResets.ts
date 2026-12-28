import { useEffect } from 'react';
import type { SelectedShapeEntry } from '../../../types';
import type { RotCenterMode } from '../../../stores/editorStore';

export interface UseSelectionDependentResetsArgs {
    selectedShapeIds: SelectedShapeEntry[];
    setRotCenterMode: (mode: RotCenterMode) => void;
}

/** Reset a piece of selection/transform state in response to a selection change. */
export function useSelectionDependentResets({
    selectedShapeIds, setRotCenterMode,
}: UseSelectionDependentResetsArgs) {
    // Default rotation center: group centroid when multiple shapes selected, shape centroid otherwise
    useEffect(() => {
        setRotCenterMode(selectedShapeIds.length > 1 ? 'group' : 'shape');
    }, [selectedShapeIds.length, setRotCenterMode]);
    // ROADMAP (direct ask: "the pop over windows shall close when leaving a layer ... when
    // re-entering that layer the pop ups shall be restored"): "clear selection when switching to a
    // different layer" used to be its own unconditional effect here, keyed on `uniActiveId` alone
    // -- it ran in the SAME commit as (and, by declaration order, strictly AFTER) P_Shapes.tsx's own
    // per-layer shape-edit-panel restore effect, which also reacts to `uniActiveId` and deliberately
    // sets a non-empty selection back when restoring. Two independent effects racing on the same
    // dependency with opposite intents always resolved in this file's favor (declared later =
    // always wins), silently wiping the just-restored selection on every single return-to-a-layer.
    // Folded the clear into that SAME effect (P_Shapes.tsx) instead of trying to sequence two
    // separate ones -- one authoritative place decides what `selectedShapeIds` becomes on an
    // active-layer change, so there's no ordering race left to have.
}

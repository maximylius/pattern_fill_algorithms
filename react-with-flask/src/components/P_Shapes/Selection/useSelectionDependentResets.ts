import { useEffect } from 'react';
import type { SelectedShapeEntry } from '../../../types';
import type { RotCenterMode } from '../../../stores/editorStore';

export interface UseSelectionDependentResetsArgs {
    selectedShapeIds: SelectedShapeEntry[];
    setRotCenterMode: (mode: RotCenterMode) => void;
    uniActiveId: string;
    setSelectedShapeIds: (ids: SelectedShapeEntry[]) => void;
}

/** Two small, adjacent effects grouped into one hook (verbatim move, no behavior change) -- both
 *  reset a piece of selection/transform state in response to a selection or active-layer change,
 *  the same "bundle small adjacent effects" convention already used by
 *  `SidePanel/useSidePanelTabEffects.ts`/`LatticePattern/useLatticePanelEffects.ts`. */
export function useSelectionDependentResets({
    selectedShapeIds, setRotCenterMode, uniActiveId, setSelectedShapeIds,
}: UseSelectionDependentResetsArgs) {
    // Default rotation center: group centroid when multiple shapes selected, shape centroid otherwise
    useEffect(() => {
        setRotCenterMode(selectedShapeIds.length > 1 ? 'group' : 'shape');
    }, [selectedShapeIds.length, setRotCenterMode]);

    // Clear selection when switching to a different layer
    useEffect(() => {
        setSelectedShapeIds([]);
    }, [uniActiveId, setSelectedShapeIds]);
}

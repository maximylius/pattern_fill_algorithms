import { useEffect } from 'react';
import type { SelectedShapeEntry } from '../../../types';

// ROADMAP: lattice generator display name -> the API/registry name its preloaded data is keyed
// by. Kept alongside the effect that's its only consumer (verbatim move out of P_Shapes.tsx).
const LATTICE_TYPE_TO_API_NAME: Record<string, string> = {
    'Square': 'Quadrilateral Lattice',
    'Hexagon': 'Hexagon Lattice',
    'Triangle': 'Triangle Lattice',
    'Cairo Pentagon': 'Cairo-Pentagon Lattice',
    'Octa-Square: Octagon': 'Octagon Square Lattice',
    'Octa-Square: Square': 'Octagon Square Lattice',
};

export interface UseLatticePanelEffectsArgs {
    latticeElementType: string;
    preGeneratedLattices: Record<string, { polygons: number[][][][]; centered_index: number }>;
    setLatticeElementParams: (params: Record<string, unknown>) => void;
    selectedShapeIds: SelectedShapeEntry[];
    setLatticePanelCollapsed: (collapsed: boolean) => void;
}

/** Two small, unrelated-but-adjacent lattice-panel effects, grouped into one hook per this
 *  repo's own precedent for bundling several small effects rather than one near-empty file each
 *  (see `SidePanel/useSidePanelTabEffects.ts`). Verbatim move, no behavior change. */
export function useLatticePanelEffects({
    latticeElementType, preGeneratedLattices, setLatticeElementParams,
    selectedShapeIds, setLatticePanelCollapsed,
}: UseLatticePanelEffectsArgs) {
    // Load pre-generated lattice data when type is selected
    useEffect(() => {
        if (latticeElementType) {
            const apiName = LATTICE_TYPE_TO_API_NAME[latticeElementType];
            if (apiName && preGeneratedLattices[apiName]) {
                const latticeData = preGeneratedLattices[apiName];
                setLatticeElementParams({
                    name: apiName,
                    polygons: latticeData.polygons,
                    centered_index: latticeData.centered_index,
                    args: {},
                    row_index: 0,
                    col_index: 0,
                });
            }
        }
    }, [latticeElementType, preGeneratedLattices, setLatticeElementParams]);

    // Auto-collapse lattice panel when other panels open
    useEffect(() => {
        if (selectedShapeIds.length >= 2) {
            setLatticePanelCollapsed(true);
        }
    }, [selectedShapeIds.length, setLatticePanelCollapsed]);
}

import { useEffect } from 'react';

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
}

/** ROADMAP (direct ask: "remove everything above dropdown" -- `LatticeElementPanel.tsx`'s own
 *  collapsible header was the only thing that ever called `setLatticePanelCollapsed`, so the
 *  auto-collapse-on-multi-select effect this hook used to also own is dead without it -- removed
 *  alongside it rather than left collapsing a panel with no way left to un-collapse it). Now just
 *  the one real effect: load pre-generated lattice data when type is selected. Kept as its own
 *  hook (not folded back into `P_Shapes.tsx`) since a second small lattice-panel effect may land
 *  here again later, same precedent as `SidePanel/useSidePanelTabEffects.ts`. */
export function useLatticePanelEffects({
    latticeElementType, preGeneratedLattices, setLatticeElementParams,
}: UseLatticePanelEffectsArgs) {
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
}

import { useState } from 'react';

export function useLatticeState() {
    const [showLatticeElement, setShowLatticeElement] = useState<boolean>(true);
    const [latticePanelCollapsed, setLatticePanelCollapsed] = useState<boolean>(false);
    const [latticeElementType, setLatticeElementType] = useState<'Square' | 'Hexagon' | 'Triangle' | 'Kairo Pentagon' | 'Octa-Square: Octagon' | 'Octa-Square: Square' | ''>('');
    const [latticeElementParams, setLatticeElementParams] = useState<Record<string, any>>({});
    const [preGeneratedLattices, setPreGeneratedLattices] = useState<Record<string, { polygons: number[][][][]; centered_index: number }>>({});

    return {
        showLatticeElement,
        setShowLatticeElement,
        latticePanelCollapsed,
        setLatticePanelCollapsed,
        latticeElementType,
        setLatticeElementType,
        latticeElementParams,
        setLatticeElementParams,
        preGeneratedLattices,
        setPreGeneratedLattices,
    };
}

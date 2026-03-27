import React, { forwardRef } from 'react';
import { Button } from 'react-bootstrap';
import LatticeElementForm, { type LatticesData } from './LatticeElementForm';

interface LatticeElementPanelProps {
    preloadedLatticesData?: LatticesData;
    show?: boolean;
    onClose?: () => void;
    onUpdate?: (latticeData: { name: string; args: Record<string, unknown>; row_index: number; col_index: number }) => void;
    onInsertCenterElement?: (polygons: number[][][][], latticeName: string) => void;
    onInsertLattice?: (polygons: number[][][][], latticeName: string) => void;
}

const LatticeElementPanel = forwardRef<HTMLDivElement, LatticeElementPanelProps>(
    ({ preloadedLatticesData, show = false, onClose, onUpdate, onInsertCenterElement, onInsertLattice }, ref) => {
        if (!show) return null;

        return (
            <div ref={ref} style={{ borderTop: '1px solid #dee2e6', paddingTop: '1rem', marginTop: '1rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                    <h5 style={{ margin: 0, fontSize: '1rem', fontWeight: 600 }}>Lattice Element</h5>
                    <Button variant="close" onClick={onClose} size="sm" />
                </div>
                <LatticeElementForm
                    preloadedLatticesData={preloadedLatticesData}
                    onUpdate={(latticeData) => {
                        onUpdate?.(latticeData);
                    }}
                    onInsertCenterElement={(polygons, latticeName) => {
                        onInsertCenterElement?.(polygons, latticeName);
                        onClose?.();
                    }}
                    onInsertLattice={(polygons, latticeName) => {
                        onInsertLattice?.(polygons, latticeName);
                        onClose?.();
                    }}
                    onClose={onClose}
                />
            </div>
        );
    }
);

LatticeElementPanel.displayName = 'LatticeElementPanel';

export default LatticeElementPanel;

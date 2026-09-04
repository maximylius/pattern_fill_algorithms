import React, { forwardRef } from 'react';
import { Button } from 'react-bootstrap';
import LatticeElementForm, { type LatticesData, type CurvatureHandle } from './LatticeElementForm';

interface LatticeElementPanelProps {
    preloadedLatticesData?: LatticesData;
    onClose?: () => void;
    collapsed?: boolean;
    setCollapsed?: (collapsed: boolean) => void;
    onUpdate?: (latticeData: { name: string; args: Record<string, unknown>; row_index: number; col_index: number }) => void;
    onInsertCenterElement?: (polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][], args?: Record<string, unknown>) => void;
    onInsertLattice?: (polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][], args?: Record<string, unknown>) => void;
    onCurvatureHandleChange?: (handle: CurvatureHandle | null) => void;
    onStartAnchorPick?: (callback: (x: number, y: number) => void) => void;
    onCancelAnchorPick?: () => void;
    /** External request to select a lattice type (+ optional args) -- see LatticeElementForm. */
    externalSelection?: { name: string; args?: Record<string, unknown> } | null;
    onExternalSelectionApplied?: () => void;
}

const LatticeElementPanel = forwardRef<HTMLDivElement, LatticeElementPanelProps>(
    ({ preloadedLatticesData, onClose, collapsed = false, setCollapsed, onUpdate, onInsertCenterElement, onInsertLattice, onCurvatureHandleChange, onStartAnchorPick, onCancelAnchorPick, externalSelection, onExternalSelectionApplied }, ref) => {

        return (
            <div ref={ref} style={{ borderTop: '1px solid #dee2e6', paddingTop: '0.5rem', marginTop: '0.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.5rem', cursor: 'pointer' }} onClick={() => setCollapsed?.(!collapsed)}>
                    <h5 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, flex: 1 }}>
                        Lattice Element
                    </h5>
                    <span style={{ fontSize: '0.75rem', color: '#666', marginRight: '0.5rem' }}>
                        {collapsed ? '+' : '−'}
                    </span>
                    <Button variant="close" onClick={(e) => { e.stopPropagation(); onClose?.(); }} size="sm" style={{ padding: 0 }} />
                </div>
                {/* Keep mounted while collapsed so state is preserved — just hide visually */}
                <div style={{ display: collapsed ? 'none' : undefined, paddingBottom: '0.5rem' }}>
                    <LatticeElementForm
                        preloadedLatticesData={preloadedLatticesData}
                        onUpdate={(latticeData) => {
                            onUpdate?.(latticeData);
                        }}
                        onInsertCenterElement={(polygons, latticeName, cellPositions, args) => {
                            onInsertCenterElement?.(polygons, latticeName, cellPositions, args);
                        }}
                        onInsertLattice={(polygons, latticeName, cellPositions, args) => {
                            onInsertLattice?.(polygons, latticeName, cellPositions, args);
                            onClose?.();
                        }}
                        onClose={onClose}
                        onCurvatureHandleChange={onCurvatureHandleChange}
                        onStartAnchorPick={onStartAnchorPick}
                        onCancelAnchorPick={onCancelAnchorPick}
                        externalSelection={externalSelection}
                        onExternalSelectionApplied={onExternalSelectionApplied}
                    />
                </div>
            </div>
        );
    }
);

LatticeElementPanel.displayName = 'LatticeElementPanel';

export default LatticeElementPanel;

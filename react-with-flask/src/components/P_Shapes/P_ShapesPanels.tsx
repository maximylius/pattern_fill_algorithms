import React from 'react';
import SmartShapeForm, { type SmartShapesData, type RandomizersData, type ShapeParams } from '../../SmartShapeForm';
import CombinationPanel, { type CombinationOp } from '../../CombinationPanel';
import ShapeModulePanel from '../../ChainModulesPanel';
import type { ShapeModuleData, ChainNodeData } from '../../types';
import ShapePropsPanel from '../../ShapePropsPanel';
import LatticeElementPanel from '../../LatticeElementPanel';
import ShapesList from '../../ShapesList';
import type {
    ShapeId, SelectedShapeEntry, ShapesDict, ShapeObjItem,
} from '../../types';

interface P_ShapesPanelsProps {
    // Shape Props Panel
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    onCopy: () => void;
    onCut: () => void;
    onRotate: (angle: number) => void;
    onScale: (scaleX: number, scaleY: number) => void;
    onSkew: (skewX: number, skewY: number) => void;
    onBuffer: (distance: number) => void;
    onSimplify: (tolerance: number) => void;
    onSkeleton: () => void;
    rotCenterMode: string;
    setRotCenterMode: (mode: string) => void;
    customRotCenter: { x: number; y: number } | null;
    setCustomRotCenter: (center: { x: number; y: number } | null) => void;
    pickingRotCenter: boolean;
    onStartPickCenter: () => void;
    onDeselect: () => void;
    onRemoveCollinear: (kwargs: { tolerance: number }) => void;
    onDensifyPolygon: (kwargs: { points_per_segment: number }) => void;
    onDensifySmart: (kwargs: { iterations: number; curvature_influence: number; sharp_corner_threshold: number }) => void;
    selectedSmartOrigin?: any;
    onReroll: () => void;
    onUpdateSmartShape: (polygons: number[][][][], dumb?: boolean, shapeName?: string, args?: Record<string, unknown>) => void;
    onPreviewSmartUpdate: (polygons: number[][][][] | null) => void;
    preloadedShapesData?: SmartShapesData;
    preloadedRandomizersData?: RandomizersData;
    preloadedWiggleDefaults?: ShapeParams;

    // Smart Shape Form Props
    showSmartShapeForm: boolean;
    setShowSmartShapeForm: (show: boolean) => void;
    onSmartShapeInsert: (polygons: number[][][][], shapeName: string) => void;

    // Shape Module Props
    showShapeModule: boolean;
    setShowShapeModule: (show: boolean) => void;
    shapeEntries?: { id: string; label: string }[];
    shapesFullData?: Record<string, any>;
    onChainInsert: (polygons: number[][][][], label: string, dumb?: boolean, module?: ShapeModuleData, chainNode?: ChainNodeData) => void;
    selectedModuleOrigin?: ChainNodeData;
    onUpdateModule: (polygons: number[][][][], label: string, dumb?: boolean, module?: ShapeModuleData, chainNode?: ChainNodeData) => void;
    onStartChainPicking: () => void;
    onChainHoverShape: (id: ShapeId | null) => void;

    // Combination Panel Props
    onCombination: (op: CombinationOp) => void;

    // Shape List Props
    hoveredShapeId: ShapeId | number;
    setHoveredShapeId: (id: ShapeId | number) => void;
    editingLabelId: string | null;
    setEditingLabelId: (id: string | null) => void;
    editingLabelVal: string;
    setEditingLabelVal: (val: string) => void;
    shapesListCollapsed: boolean;
    setShapesListCollapsed: (collapsed: boolean) => void;
    hiddenShapeIds: Set<ShapeId>;
    onToggleVisibility: (id: ShapeId) => void;
    onToggleAllVisibility: () => void;
    unlockedGroupIds: Set<ShapeId>;
    onToggleGroupUnlock: (id: ShapeId) => void;
    onToggleAllGroupLock: () => void;
    onSelectShape: (id: string, e: React.MouseEvent) => void;
    onDeleteShape: (id: string) => void;
    onRenameShape: (id: string, label: string) => void;
    onUngroup: (id: string) => void;
    onClearAll: () => void;

    // Lattice Element Props
    showLatticeElement: boolean;
    setShowLatticeElement: (show: boolean) => void;
    latticePanelCollapsed: boolean;
    setLatticePanelCollapsed: (collapsed: boolean) => void;
    preloadedLatticesData?: Record<string, any>;
    onLatticeUpdate?: (data: any) => void;
    onInsertCenterElement?: (polygons: number[][][][], latticeName: string) => void;
    onInsertLattice?: (polygons: number[][][][], latticeName: string) => void;
}

/**
 * Right panel component
 * Contains Shape Properties, Smart Shapes, Chain Modules, Shape List, Combination, and Lattice panels
 */
export const P_ShapesPanels: React.FC<P_ShapesPanelsProps> = ({
    // Shape Props
    selectedShapeIds, shapes, onCopy, onCut, onRotate, onScale, onSkew, onBuffer, onSimplify,
    onSkeleton, rotCenterMode, setRotCenterMode, customRotCenter, setCustomRotCenter,
    pickingRotCenter, onStartPickCenter, onDeselect, onRemoveCollinear, onDensifyPolygon, onDensifySmart,
    selectedSmartOrigin, onReroll, onUpdateSmartShape, onPreviewSmartUpdate,
    preloadedShapesData, preloadedRandomizersData, preloadedWiggleDefaults,

    // Smart Shape
    showSmartShapeForm, setShowSmartShapeForm, onSmartShapeInsert,

    // Shape Module
    showShapeModule, setShowShapeModule, shapeEntries, shapesFullData,
    onChainInsert, selectedModuleOrigin, onUpdateModule, onStartChainPicking, onChainHoverShape,

    // Combination
    onCombination,

    // Shape List
    hoveredShapeId, setHoveredShapeId, editingLabelId, setEditingLabelId, editingLabelVal, setEditingLabelVal,
    shapesListCollapsed, setShapesListCollapsed, hiddenShapeIds, onToggleVisibility, onToggleAllVisibility,
    unlockedGroupIds, onToggleGroupUnlock, onToggleAllGroupLock, onSelectShape, onDeleteShape, onRenameShape, onUngroup, onClearAll,

    // Lattice
    showLatticeElement, setShowLatticeElement, latticePanelCollapsed, setLatticePanelCollapsed,
    preloadedLatticesData, onLatticeUpdate, onInsertCenterElement, onInsertLattice,
}) => {
    return (
        <>
            {selectedShapeIds.length > 0 && (
                <ShapePropsPanel
                    selectedCount={selectedShapeIds.length}
                    onCopy={onCopy}
                    onCut={onCut}
                    onRotate={onRotate}
                    onScale={onScale}
                    onSkew={onSkew}
                    onBuffer={onBuffer}
                    onSimplify={onSimplify}
                    onSkeleton={onSkeleton}
                    rotCenterMode={rotCenterMode}
                    setRotCenterMode={setRotCenterMode}
                    customRotCenter={customRotCenter}
                    setCustomRotCenter={setCustomRotCenter}
                    pickingRotCenter={pickingRotCenter}
                    onStartPickCenter={onStartPickCenter}
                    onDeselect={onDeselect}
                    onRemoveCollinear={onRemoveCollinear}
                    onDensifyPolygon={onDensifyPolygon}
                    onDensifySmart={onDensifySmart}
                    selectedSmartOrigin={selectedSmartOrigin}
                    onReroll={onReroll}
                    onUpdateSmartShape={onUpdateSmartShape}
                    onPreviewSmartUpdate={onPreviewSmartUpdate}
                    preloadedShapesData={preloadedShapesData}
                    preloadedRandomizersData={preloadedRandomizersData}
                    preloadedWiggleDefaults={preloadedWiggleDefaults}
                />
            )}

            {showShapeModule && (
                <ShapeModulePanel
                    onClose={() => setShowShapeModule(false)}
                    shapeEntries={shapeEntries || []}
                    shapesFullData={shapesFullData || {}}
                    onInsert={onChainInsert}
                    selectedShapeIds={selectedShapeIds.map(([id]) => id)}
                    onStartPicking={onStartChainPicking}
                    onHoverShape={onChainHoverShape}
                    selectedModuleOrigin={selectedModuleOrigin}
                    onUpdateModule={onUpdateModule}
                />
            )}

            {showSmartShapeForm && (
                <SmartShapeForm
                    onClose={() => {
                        setShowSmartShapeForm(false);
                        onPreviewSmartUpdate(null);
                    }}
                    onPreviewUpdate={onPreviewSmartUpdate}
                    onInsert={onSmartShapeInsert}
                    existingLabels={Object.values(shapes).map(s => s.label ?? '')}
                    preloadedShapesData={preloadedShapesData}
                    preloadedRandomizersData={preloadedRandomizersData}
                    preloadedWiggleDefaults={preloadedWiggleDefaults}
                />
            )}

            {selectedShapeIds.length >= 2 && (
                <CombinationPanel
                    selectedShapeIds={selectedShapeIds}
                    shapes={shapes}
                    onApply={onCombination}
                    onHoverShape={setHoveredShapeId}
                    onClearSelection={() => {
                        // Clear selection handled by parent
                    }}
                />
            )}

            <ShapesList
                shapes={shapes}
                selectedShapeIds={selectedShapeIds}
                hoveredShapeId={hoveredShapeId}
                setHoveredShapeId={setHoveredShapeId}
                editingLabelId={editingLabelId}
                setEditingLabelId={setEditingLabelId}
                editingLabelVal={editingLabelVal}
                setEditingLabelVal={setEditingLabelVal}
                collapsed={shapesListCollapsed}
                setCollapsed={setShapesListCollapsed}
                onSelectShape={onSelectShape}
                onDelete={onDeleteShape}
                onRename={onRenameShape}
                onUngroup={onUngroup}
                hiddenShapeIds={hiddenShapeIds}
                onToggleVisibility={onToggleVisibility}
                onToggleAllVisibility={onToggleAllVisibility}
                unlockedGroupIds={unlockedGroupIds}
                onToggleGroupUnlock={onToggleGroupUnlock}
                onToggleAllGroupLock={onToggleAllGroupLock}
                onClearAll={onClearAll}
            />

            {showLatticeElement && (
                <LatticeElementPanel
                    show={showLatticeElement}
                    onClose={() => setShowLatticeElement(false)}
                    collapsed={latticePanelCollapsed}
                    setCollapsed={setLatticePanelCollapsed}
                    preloadedLatticesData={preloadedLatticesData}
                    onUpdate={onLatticeUpdate}
                    onInsertCenterElement={onInsertCenterElement}
                    onInsertLattice={onInsertLattice}
                />
            )}
        </>
    );
};

P_ShapesPanels.displayName = 'P_ShapesPanels';

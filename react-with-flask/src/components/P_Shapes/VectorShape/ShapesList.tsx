import { FitText } from '../utils/FitText';
import React, { memo, useRef, useState } from 'react';
import { ListGroup, Badge } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
// BUG FIX (direct catch: "the tooltips still partly render behind the floating panels"): see
// CreatePatternPanel.tsx's identical fix for the full writeup.
import { Tip, TipText } from '../../ui/Tooltip';
import ShapesTable, { type LayerColors } from './ShapesTable';
import type { ShapeStyleOverride } from '../../../types';
import { PanelChoice } from '../GlassForm/PanelChoice';
import { MdDeleteForever, MdCallSplit, MdVisibility, MdVisibilityOff, MdLock, MdLockOpen, MdCenterFocusStrong, MdViewList, MdTableRows, MdLayers, MdCollectionsBookmark } from 'react-icons/md';
import { TbGeometry } from 'react-icons/tb';
import { FaPen } from 'react-icons/fa';
import type { ShapeId, ShapesDict, SelectedShapeEntry } from '../../../types';
import { SvgNestedGroupShape } from './svg_shape';
import { useCloseOnOutsideClick } from '../../../hooks/useCloseOnOutsideClick';

interface ShapesListProps {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    hoveredShapeId: ShapeId | number;
    setHoveredShapeId: (id: ShapeId | number) => void;
    onSelectShape: (id: string, e: React.MouseEvent) => void;
    onDelete: (id: string) => void;
    onRename: (id: string, label: string) => void;
    onUngroup: (id: string) => void;
    /** Phase A (right-click-to-edit): right-clicking a shape row here selects it (if not already)
     *  and opens the same unified edit panel the canvas's own right-click -> Edit context-menu
     *  item opens -- mirrors the canvas behavior in this second entry point per the design ask. */
    onEditShape: (id: string) => void;
    hiddenShapeIds: Set<ShapeId>;
    onToggleVisibility: (id: ShapeId) => void;
    onToggleAllVisibility: () => void;
    unlockedGroupIds: Set<ShapeId>;
    onToggleGroupUnlock: (id: ShapeId) => void;
    onToggleAllGroupLock: () => void;
    onClearAll: () => void;
    /** Fits the view to the shape (its bounding box plus a margin). A double click on a row does this too. */
    onZoomToShape: (id: string) => void;
    /** The panel is maximized: the shapes show as a table with every stored property. */
    maximized?: boolean;
    layerNames?: Record<string, string>;
    /** Every shape of every shapes layer (the list can show them all, see the scope switch in the header). */
    allShapes?: ShapesDict;
    activeLayerId?: string;
    /** A click on a shape of another layer makes its layer the active one; changes to it are made from there. */
    onActivateLayer?: (layerId: string) => void;
    layerColors?: Record<string, LayerColors>;
    onStyleShape?: (id: string, patch: Partial<ShapeStyleOverride>) => void;
}

function ShapesList({
    shapes: layerShapes, selectedShapeIds, hoveredShapeId, setHoveredShapeId,
    onSelectShape: pSelect, onDelete: pDelete, onRename: pRename, onUngroup: pUngroup, onEditShape: pEdit,
    hiddenShapeIds, onToggleVisibility: pVisibility, onToggleAllVisibility,
    unlockedGroupIds, onToggleGroupUnlock: pLock, onToggleAllGroupLock,
    onClearAll, onZoomToShape, maximized = false, layerNames = {}, layerColors = {}, onStyleShape: pStyle = () => {},
    allShapes, activeLayerId, onActivateLayer = () => {},
}: ShapesListProps) {
    // Scope: this layer's shapes (default) or those of every shapes layer.
    const [scope, setScope] = useState<'layer' | 'all'>('layer');
    const shapes = scope === 'all' && allShapes ? allShapes : layerShapes;
    const isForeign = (id: string) => scope === 'all' && !!activeLayerId && shapes[id]?.layerId !== undefined && shapes[id].layerId !== activeLayerId;
    // The actions work on the active layer: on a shape of another layer they switch to that layer instead.
    const guard = <A extends unknown[]>(fn: (id: string, ...a: A) => void) => (id: string, ...a: A) => {
        if (isForeign(id)) onActivateLayer(shapes[id].layerId!); else fn(id, ...a);
    };
    const onSelectShape = guard(pSelect);
    const onDelete = guard(pDelete);
    const onRename = guard(pRename);
    const onUngroup = guard(pUngroup);
    const onEditShape = guard(pEdit);
    const onToggleVisibility = guard(pVisibility);
    const onToggleGroupUnlock = guard(pLock);
    const onStyleShape = guard(pStyle);
    // ROADMAP ("continue refactoring P_Shapes into smaller components" -- prioritize state that
    // causes re-renders): these 3 used to live in P_Shapes.tsx purely to be threaded down here as
    // props -- nothing else ever read them, so every keystroke while renaming a shape re-rendered
    // the whole ~3,300-line parent. Now fully local: renaming only re-renders this list.
    const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
    const [editingLabelVal, setEditingLabelVal] = useState('');
    const [collapsed, setCollapsed] = useState(false);
    // Maximized, the list is a table; the switch in the header brings the plain list back.
    const [forceList, setForceList] = useState(false);
    const showTable = maximized && !forceList;
    // Phase A (right-click-to-edit): a tiny 1-item context menu, same "Edit" affordance the
    // canvas's own right-click menu offers, mirrored here per the design ask.
    const [editMenu, setEditMenu] = useState<{ id: string; x: number; y: number } | null>(null);
    const editMenuRef = useRef<HTMLDivElement>(null);
    useCloseOnOutsideClick(!!editMenu, editMenuRef, () => setEditMenu(null));
    const selectedIds = selectedShapeIds.map(([sid]) => sid);
    const allIds = Object.keys(shapes);
    const allHidden = allIds.length > 0 && allIds.every(id => hiddenShapeIds.has(id));
    const groupIds = allIds.filter(id =>
        shapes[id].shapeInstance instanceof SvgNestedGroupShape ||
        (shapes[id].shapeInstance.rings.length > 1 && shapes[id].shapeClass !== 'smart-shape')
    );
    const allLocked = groupIds.length > 0 && groupIds.every(id => !unlockedGroupIds.has(id));

    return (
        <div className="border rounded mb-2">
            <div className="d-flex align-items-center px-2 py-1 border-bottom gap-1"
                style={{ cursor: 'pointer' }}
                onClick={() => setCollapsed(c => !c)}>
                <span style={{ fontSize: '0.8rem', fontWeight: 600, flex: 1 }}>
                    Shapes <Badge bg="secondary" style={{ fontSize: '0.65rem' }}>{allIds.length}</Badge>
                </span>
                <span onClick={e => e.stopPropagation()}>
                    <PanelChoice value={scope} onChange={setScope}
                        options={[
                            { value: 'layer' as const, title: 'This layer', hint: 'Only the shapes of the active layer.', icon: <MdLayers /> },
                            { value: 'all' as const, title: 'All layers', hint: 'The shapes of every shapes layer. Click one of another layer to switch to that layer.', icon: <MdCollectionsBookmark /> },
                        ]} />
                </span>
                {allIds.length > 0 && (
                    <>
                        {maximized && (
                            <span onClick={e => e.stopPropagation()}>
                                <PanelChoice value={showTable ? 'table' : 'list'} onChange={v => setForceList(v === 'list')}
                                    options={[
                                        { value: 'table' as const, title: 'Table', hint: 'Every stored property of each shape, with a preview.', icon: <MdTableRows /> },
                                        { value: 'list' as const, title: 'List', hint: 'The compact list.', icon: <MdViewList /> },
                                    ]} />
                            </span>
                        )}
                        <Tip content={<TipText title={allHidden ? 'Show all' : 'Hide all'}>Toggles every shape in the layer.</TipText>}>
                            <GlassButton variant="outline-secondary" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }}
                                onClick={e => { e.stopPropagation(); onToggleAllVisibility(); }}>
                                {allHidden ? <MdVisibility /> : <MdVisibilityOff />}
                            </GlassButton>
                        </Tip>
                        {groupIds.length > 0 && (
                            <Tip content={<TipText title={allLocked ? 'Unlock all groups' : 'Lock all groups'}>Multi-part shapes then move all their parts together, or each part alone.</TipText>}>
                                <GlassButton variant={allLocked ? 'outline-warning' : 'outline-secondary'} size="sm" style={{ padding: '1px 4px', flexShrink: 0 }}
                                    onClick={e => { e.stopPropagation(); onToggleAllGroupLock(); }}>
                                    {allLocked ? <MdLock /> : <MdLockOpen />}
                                </GlassButton>
                            </Tip>
                        )}
                        <Tip content={<TipText title="Clear all">Deletes every shape in the layer.</TipText>}>
                            <GlassButton variant="outline-danger" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }}
                                onClick={e => { e.stopPropagation(); onClearAll(); }}>
                                <MdDeleteForever />
                            </GlassButton>
                        </Tip>
                    </>
                )}
                <span style={{ fontSize: '0.8rem', color: '#666' }} onClick={e => { e.stopPropagation(); setCollapsed(c => !c); }}>{collapsed ? '+' : '−'}</span>
            </div>

            {!collapsed && showTable && (
                <ShapesTable shapes={shapes} selectedIds={selectedIds} hoveredShapeId={hoveredShapeId} setHoveredShapeId={setHoveredShapeId}
                    layerNames={layerNames} layerColors={layerColors} onStyle={onStyleShape} hiddenShapeIds={hiddenShapeIds} unlockedGroupIds={unlockedGroupIds} foreignIds={scope === 'all' ? new Set(Object.keys(shapes).filter(isForeign)) : undefined}
                    editingLabelId={editingLabelId} editingLabelVal={editingLabelVal}
                    setEditingLabel={(id, value) => { setEditingLabelId(id); if (value !== undefined) setEditingLabelVal(value); }}
                    onSelectShape={onSelectShape}
                    onContextMenuShape={(id, e) => { e.preventDefault(); if (!selectedIds.includes(id)) onSelectShape(id, e); setEditMenu({ id, x: e.clientX, y: e.clientY }); }}
                    onRename={onRename} onZoomTo={onZoomToShape} onToggleVisibility={onToggleVisibility}
                    onToggleGroupUnlock={onToggleGroupUnlock} onUngroup={onUngroup} onEditShape={onEditShape} onDelete={onDelete} />
            )}
            {!collapsed && !showTable && (
                <ListGroup variant="flush">
                    {Object.entries(shapes).map(([id, shape]) => {
                        const isNested = shape.shapeInstance instanceof SvgNestedGroupShape;
                        const isMulti = shape.shapeInstance.rings.length > 1;
                        const canUngroup = (isNested || isMulti) && (isNested || shape.shapeClass !== 'smart-shape');
                        const partCount = isNested
                            ? (shape.shapeInstance as SvgNestedGroupShape).cells.length
                            : shape.shapeInstance.rings.length;

                        return (
                            <ListGroup.Item key={id}
                                onClick={(e) => onSelectShape(id, e)}
                                onDoubleClick={() => onZoomToShape(id)}
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    if (!selectedIds.includes(id)) onSelectShape(id, e);
                                    setEditMenu({ id, x: e.clientX, y: e.clientY });
                                }}
                                onMouseEnter={() => setHoveredShapeId(id)}
                                onMouseLeave={() => setHoveredShapeId(-1)}
                                className={`px-2 py-1 shape-list-item ${isForeign(id) ? 'foreign' : ''} ${hoveredShapeId === id ? 'hovered' : ''} ${selectedIds.includes(id) ? 'selected' : ''} ${shape.shapeInstance.node.classList.contains('lattice-shape') ? 'lattice-shape' : shape.shapeClass}`}>
                                <div className="d-flex align-items-center gap-1">
                                    {/* Label */}
                                    <div className="flex-grow-1 text-truncate" style={{ minWidth: 0 }}>
                                        {editingLabelId === id ? (
                                            <input
                                                autoFocus
                                                value={editingLabelVal}
                                                className="form-control form-control-sm fw-bold"
                                                style={{ fontSize: '0.75rem', padding: '0 4px', height: '1.4rem', width: `${Math.max(editingLabelVal.length + 2, 4)}ch` }}
                                                onChange={e => setEditingLabelVal(e.target.value)}
                                                onBlur={() => { onRename(id, editingLabelVal); setEditingLabelId(null); }}
                                                onKeyDown={e => {
                                                    if (e.key === 'Enter') { onRename(id, editingLabelVal); setEditingLabelId(null); }
                                                    if (e.key === 'Escape') setEditingLabelId(null);
                                                    e.stopPropagation();
                                                }}
                                                onClick={e => e.stopPropagation()}
                                            />
                                        ) : (
                                            <FitText baseSize="0.75rem" className="fw-semibold shape-id"
                                                title={shape.label ?? id}
                                                style={{ cursor: 'text' }}
                                                onClick={e => { e.stopPropagation(); setEditingLabelId(id); setEditingLabelVal(shape.label ?? id); }}>
                                                {shape.label ?? id}
                                            </FitText>
                                        )}
                                    </div>
                                    {/* Badges */}
                                    {scope === 'all' && shape.layerId && <Badge bg="light" text="dark" style={{ fontSize: '0.6rem', flexShrink: 0 }}>{layerNames[shape.layerId] ?? shape.layerId}</Badge>}
                                    <Badge bg="secondary" style={{ fontSize: '0.6rem', flexShrink: 0 }}>
                                        {shape.shapeClass === 'smart-shape' ? <TbGeometry /> : <FaPen />}
                                    </Badge>
                                    {isMulti && (
                                        <Tip side="left" content={<TipText title={`${partCount} parts`} />}>
                                            <Badge bg="info" style={{ fontSize: '0.6rem', flexShrink: 0 }}>×{partCount}</Badge>
                                        </Tip>
                                    )}
                                    {/* Action buttons */}
                                    <Tip side="left" content={<TipText title="Zoom to shape">Fits the view to it. A double click on the row does the same.</TipText>}>
                                        <GlassButton variant="outline-secondary" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }} onClick={e => { e.stopPropagation(); onZoomToShape(id); }}>
                                            <MdCenterFocusStrong />
                                        </GlassButton>
                                    </Tip>
                                    <Tip side="left" content={<TipText title={hiddenShapeIds.has(id) ? 'Show' : 'Hide'} />}>
                                        <GlassButton variant="outline-secondary" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }} onClick={e => { e.stopPropagation(); onToggleVisibility(id); }}>
                                            {hiddenShapeIds.has(id) ? <MdVisibilityOff /> : <MdVisibility />}
                                        </GlassButton>
                                    </Tip>
                                    {isMulti && shape.shapeClass !== 'smart-shape' && (
                                        <Tip side="left" content={<TipText title={unlockedGroupIds.has(id) ? 'Move all parts together' : 'Move parts independently'} />}>
                                            <GlassButton variant={unlockedGroupIds.has(id) ? 'outline-secondary' : 'outline-warning'} size="sm" style={{ padding: '1px 4px', flexShrink: 0 }} onClick={e => { e.stopPropagation(); onToggleGroupUnlock(id); }}>
                                                {unlockedGroupIds.has(id) ? <MdLockOpen /> : <MdLock />}
                                            </GlassButton>
                                        </Tip>
                                    )}
                                    {canUngroup && (
                                        <Tip side="left" content={<TipText title={`Ungroup (${partCount} ${isNested ? 'cells' : 'parts'})`}>Splits the shape into separate shapes.</TipText>}>
                                            <GlassButton variant="outline-primary" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }} onClick={e => { e.stopPropagation(); onUngroup(id); }}>
                                                <MdCallSplit />
                                            </GlassButton>
                                        </Tip>
                                    )}
                                    <Tip side="left" content={<TipText title="Delete shape" />}>
                                        <GlassButton variant="danger" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }} onClick={e => { e.stopPropagation(); onDelete(id); }}>
                                            <MdDeleteForever />
                                        </GlassButton>
                                    </Tip>
                                </div>
                            </ListGroup.Item>
                        );
                    })}
                </ListGroup>
            )}
            {editMenu && (
                <div ref={editMenuRef} className="border rounded shadow-sm"
                    style={{ position: 'fixed', left: editMenu.x, top: editMenu.y, zIndex: 2000, minWidth: '110px', padding: '4px 0', fontSize: '0.78rem', background: '#fff' }}>
                    <button
                        onClick={() => { onEditShape(editMenu.id); setEditMenu(null); }}
                        className="d-flex align-items-center w-100 border-0 bg-transparent text-start px-3 py-1">
                        Edit
                    </button>
                </div>
            )}
        </div>
    );
}

export default memo(ShapesList);

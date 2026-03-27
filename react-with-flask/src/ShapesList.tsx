import { Button, ListGroup, Badge, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { MdDeleteForever, MdCallSplit, MdVisibility, MdVisibilityOff, MdLock, MdLockOpen } from 'react-icons/md';
import { TbGeometry } from 'react-icons/tb';
import { FaPen } from 'react-icons/fa';
import type { ShapeId, ShapesDict, SelectedShapeEntry } from './types';

interface ShapesListProps {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    hoveredShapeId: ShapeId | number;
    setHoveredShapeId: (id: ShapeId | number) => void;
    editingLabelId: string | null;
    setEditingLabelId: (id: string | null) => void;
    editingLabelVal: string;
    setEditingLabelVal: (v: string) => void;
    collapsed: boolean;
    setCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
    onSelectShape: (id: string, e: React.MouseEvent) => void;
    onDelete: (id: string) => void;
    onRename: (id: string, label: string) => void;
    onUngroup: (id: string) => void;
    hiddenShapeIds: Set<ShapeId>;
    onToggleVisibility: (id: ShapeId) => void;
    onToggleAllVisibility: () => void;
    unlockedGroupIds: Set<ShapeId>;
    onToggleGroupUnlock: (id: ShapeId) => void;
    onToggleAllGroupLock: () => void;
    onClearAll: () => void;
    substractMode: boolean;
    setSubstractMode: (v: boolean) => void;
}

export default function ShapesList({
    shapes, selectedShapeIds, hoveredShapeId, setHoveredShapeId,
    editingLabelId, setEditingLabelId, editingLabelVal, setEditingLabelVal,
    collapsed, setCollapsed,
    onSelectShape, onDelete, onRename, onUngroup,
    hiddenShapeIds, onToggleVisibility, onToggleAllVisibility,
    unlockedGroupIds, onToggleGroupUnlock, onToggleAllGroupLock,
    onClearAll,
    substractMode, setSubstractMode,
}: ShapesListProps) {
    const selectedIds = selectedShapeIds.map(([sid]) => sid);
    const allIds = Object.keys(shapes);
    const allHidden = allIds.length > 0 && allIds.every(id => hiddenShapeIds.has(id));
    const groupIds = allIds.filter(id => shapes[id].shapeInstance.rings.length > 1 && shapes[id].shapeClass !== 'smart-shape');
    const allLocked = groupIds.length > 0 && groupIds.every(id => !unlockedGroupIds.has(id));

    return (
        <div className="border rounded mb-2">
            <div className="d-flex align-items-center px-2 py-1 border-bottom bg-white gap-1"
                style={{ cursor: 'pointer' }}
                onClick={() => setCollapsed(c => !c)}>
                <span style={{ fontSize: '0.8rem', fontWeight: 600, flex: 1 }}>
                    Shapes <Badge bg="secondary" style={{ fontSize: '0.65rem' }}>{allIds.length}</Badge>
                </span>
                {allIds.length > 0 && (
                    <>
                        <OverlayTrigger placement="top" overlay={<Tooltip>{allHidden ? 'Show All' : 'Hide All'}</Tooltip>}>
                            <Button variant="outline-secondary" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }}
                                onClick={e => { e.stopPropagation(); onToggleAllVisibility(); }}>
                                {allHidden ? <MdVisibility /> : <MdVisibilityOff />}
                            </Button>
                        </OverlayTrigger>
                        {groupIds.length > 0 && (
                            <OverlayTrigger placement="top" overlay={<Tooltip>{allLocked ? 'Unlock All Groups' : 'Lock All Groups'}</Tooltip>}>
                                <Button variant={allLocked ? 'outline-warning' : 'outline-secondary'} size="sm" style={{ padding: '1px 4px', flexShrink: 0 }}
                                    onClick={e => { e.stopPropagation(); onToggleAllGroupLock(); }}>
                                    {allLocked ? <MdLock /> : <MdLockOpen />}
                                </Button>
                            </OverlayTrigger>
                        )}
                        <OverlayTrigger placement="top" overlay={<Tooltip>Clear All</Tooltip>}>
                            <Button variant="outline-danger" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }}
                                onClick={e => { e.stopPropagation(); onClearAll(); }}>
                                <MdDeleteForever />
                            </Button>
                        </OverlayTrigger>
                    </>
                )}
                <span style={{ fontSize: '0.8rem', color: '#666' }} onClick={e => { e.stopPropagation(); setCollapsed(c => !c); }}>{collapsed ? '+' : '−'}</span>
            </div>

            {!collapsed && (
                <ListGroup variant="flush">
                    {Object.entries(shapes).map(([id, shape]) => {
                        const isMulti = shape.shapeInstance.rings.length > 1;
                        const canUngroup = isMulti && shape.shapeClass !== 'smart-shape';
                        const partCount = shape.shapeInstance.rings.length;

                        return (
                            <ListGroup.Item key={id}
                                onClick={(e) => onSelectShape(id, e)}
                                onMouseEnter={() => setHoveredShapeId(id)}
                                onMouseLeave={() => setHoveredShapeId(-1)}
                                className={`px-2 py-1 shape-list-item ${hoveredShapeId === id ? 'hovered' : ''} ${selectedIds.includes(id) ? 'selected' : ''} ${shape.shapeClass}`}>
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
                                            <span className="fw-semibold d-inline-block text-truncate shape-id"
                                                title={shape.label ?? id}
                                                style={{ cursor: 'text', fontSize: '0.75rem', maxWidth: '100%', verticalAlign: 'middle' }}
                                                onClick={e => { e.stopPropagation(); setEditingLabelId(id); setEditingLabelVal(shape.label ?? id); }}>
                                                {shape.label ?? id}
                                            </span>
                                        )}
                                    </div>
                                    {/* Badges */}
                                    <Badge bg="secondary" style={{ fontSize: '0.6rem', flexShrink: 0 }}>
                                        {shape.shapeClass === 'smart-shape' ? <TbGeometry /> : <FaPen />}
                                    </Badge>
                                    {isMulti && (
                                        <OverlayTrigger placement="left" overlay={<Tooltip>{partCount} parts</Tooltip>}>
                                            <Badge bg="info" style={{ fontSize: '0.6rem', flexShrink: 0 }}>×{partCount}</Badge>
                                        </OverlayTrigger>
                                    )}
                                    {/* Action buttons */}
                                    <OverlayTrigger placement="left" overlay={<Tooltip>{hiddenShapeIds.has(id) ? 'Show' : 'Hide'}</Tooltip>}>
                                        <Button variant="outline-secondary" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }} onClick={e => { e.stopPropagation(); onToggleVisibility(id); }}>
                                            {hiddenShapeIds.has(id) ? <MdVisibilityOff /> : <MdVisibility />}
                                        </Button>
                                    </OverlayTrigger>
                                    {isMulti && shape.shapeClass !== 'smart-shape' && (
                                        <OverlayTrigger placement="left" overlay={<Tooltip>{unlockedGroupIds.has(id) ? 'Move all parts together' : 'Move parts independently'}</Tooltip>}>
                                            <Button variant={unlockedGroupIds.has(id) ? 'outline-secondary' : 'outline-warning'} size="sm" style={{ padding: '1px 4px', flexShrink: 0 }} onClick={e => { e.stopPropagation(); onToggleGroupUnlock(id); }}>
                                                {unlockedGroupIds.has(id) ? <MdLockOpen /> : <MdLock />}
                                            </Button>
                                        </OverlayTrigger>
                                    )}
                                    {canUngroup && (
                                        <OverlayTrigger placement="left" overlay={<Tooltip>Ungroup ({partCount} parts)</Tooltip>}>
                                            <Button variant="outline-primary" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }} onClick={e => { e.stopPropagation(); onUngroup(id); }}>
                                                <MdCallSplit />
                                            </Button>
                                        </OverlayTrigger>
                                    )}
                                    <OverlayTrigger placement="left" overlay={<Tooltip>Delete Shape</Tooltip>}>
                                        <Button variant="danger" size="sm" style={{ padding: '1px 4px', flexShrink: 0 }} onClick={e => { e.stopPropagation(); onDelete(id); }}>
                                            <MdDeleteForever />
                                        </Button>
                                    </OverlayTrigger>
                                </div>
                            </ListGroup.Item>
                        );
                    })}
                </ListGroup>
            )}
            <div style={{ borderTop: '1px solid #ddd', padding: '8px 12px', backgroundColor: '#f8f9fa' }}>
                <Button
                    size="sm"
                    variant={substractMode ? 'danger' : 'success'}
                    onClick={() => setSubstractMode(!substractMode)}
                    style={{ width: '100%' }}
                >
                    {substractMode ? 'Mode: Substract' : 'Mode: Add'}
                </Button>
            </div>
        </div>
    );
}

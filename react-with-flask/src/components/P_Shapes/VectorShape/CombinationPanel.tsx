import { useState, useEffect } from 'react';
import { Button, OverlayTrigger, Tooltip, Badge } from 'react-bootstrap';
import { MdJoinInner, MdJoinLeft, MdJoinRight, MdOutlineJoinFull } from 'react-icons/md';
import { FaObjectGroup } from 'react-icons/fa';
import type { ShapesDict, SelectedShapeEntry } from '../../../types';

export type CombinationOp = 'group' | 'union' | 'intersection' | 'difference-left' | 'difference-right' | 'difference-symmetric';

const OPS: { op: CombinationOp; label: string; icon: React.ReactNode }[] = [
    { op: 'group',                label: 'Group',                  icon: <FaObjectGroup /> },
    { op: 'union',                label: 'Union',                  icon: <MdOutlineJoinFull /> },
    { op: 'intersection',         label: 'Intersection',           icon: <MdJoinInner /> },
    { op: 'difference-left',      label: 'Difference (left)',       icon: <MdJoinLeft /> },
    { op: 'difference-right',     label: 'Difference (right)',      icon: <MdJoinRight /> },
    { op: 'difference-symmetric', label: 'Difference (symmetric)',  icon: <MdJoinRight style={{ transform: 'scaleX(-1)' }} /> },
];

interface Props {
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    onApply: (op: CombinationOp, leftIds: string[], rightIds: string[]) => void;
    onHoverShape: (id: string | null) => void;
    onClearSelection: () => void;
}

export default function CombinationPanel({ selectedShapeIds, shapes, onApply, onHoverShape, onClearSelection }: Props) {
    const validIds = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
    const [collapsed, setCollapsed] = useState(false);

    const [leftIds,  setLeftIds]  = useState<string[]>(() => validIds.slice(0, 1));
    const [rightIds, setRightIds] = useState<string[]>(() => validIds.slice(1));

    // Re-initialise when the selection changes
    useEffect(() => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        setLeftIds(ids.slice(0, 1));
        setRightIds(ids.slice(1));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedShapeIds]);

    const [dragId,        setDragId]        = useState<string | null>(null);
    const [dragFrom,      setDragFrom]      = useState<'left' | 'right' | null>(null);
    const [dragOverGroup, setDragOverGroup] = useState<'left' | 'right' | null>(null);

    const moveToLeft  = (id: string) => { setRightIds(p => p.filter(x => x !== id)); setLeftIds(p => p.includes(id) ? p : [...p, id]); };
    const moveToRight = (id: string) => { setLeftIds(p => p.filter(x => x !== id)); setRightIds(p => p.includes(id) ? p : [...p, id]); };

    const handleDrop = (to: 'left' | 'right') => {
        if (dragId) (to === 'left' ? moveToLeft : moveToRight)(dragId);
        setDragId(null); setDragFrom(null); setDragOverGroup(null);
    };

    const label = (id: string) => shapes[id]?.label ?? id;
    const canApply = leftIds.length > 0 && rightIds.length > 0;

    return (
        <div className="border rounded mb-2">
            {/* Header */}
            <div className="px-2 py-1 border-bottom bg-white d-flex align-items-center gap-1"
                style={{ cursor: 'pointer' }} onClick={() => setCollapsed(c => !c)}>
                <span style={{ fontSize: '0.8rem', fontWeight: 600, flex: 1 }}>
                    Combination
                </span>
                <Badge bg="secondary" style={{ fontSize: '0.65rem' }}>{validIds.length}</Badge>
                <button onClick={e => { e.stopPropagation(); onClearSelection(); }}
                    style={{ background: 'none', border: 'none', padding: '0 2px', fontSize: '0.8rem', color: '#888', cursor: 'pointer', lineHeight: 1 }}
                    title="Clear selection">×</button>
                <span style={{ fontSize: '0.8rem', color: '#666' }}>{collapsed ? '+' : '−'}</span>
            </div>

            {!collapsed && <>
                {/* Left / Right columns */}
                <div className="d-flex gap-1 p-1">
                    {(['left', 'right'] as const).map(group => {
                        const ids = group === 'left' ? leftIds : rightIds;
                        const isOver = dragOverGroup === group && dragFrom !== group;
                        return (
                            <div key={group}
                                className="flex-grow-1 border rounded"
                                style={{
                                    minHeight: '2.5rem', background: isOver ? 'rgba(13,110,253,0.06)' : '#fafafa',
                                    borderColor: isOver ? '#0d6efd' : undefined, transition: 'background 0.1s',
                                }}
                                onDragOver={e => { e.preventDefault(); setDragOverGroup(group); }}
                                onDragLeave={() => setDragOverGroup(null)}
                                onDrop={() => handleDrop(group)}>
                                <div className="px-1 py-1 border-bottom"
                                    style={{ fontSize: '0.65rem', fontWeight: 700, color: '#666', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                    {group === 'left' ? 'Left' : 'Right'}
                                </div>
                                {ids.map(id => (
                                    <div key={id}
                                        draggable
                                        onDragStart={() => { setDragId(id); setDragFrom(group); }}
                                        onDragEnd={() => { setDragId(null); setDragFrom(null); setDragOverGroup(null); }}
                                        onMouseEnter={() => onHoverShape(id)}
                                        onMouseLeave={() => onHoverShape(null)}
                                        className="d-flex align-items-center gap-1 px-1"
                                        style={{ cursor: 'grab', fontSize: '0.72rem', borderTop: '1px solid #eee', minHeight: '1.6rem' }}>
                                        <span className="text-truncate flex-grow-1" style={{ minWidth: 0 }}>{label(id)}</span>
                                        <button
                                            onClick={() => group === 'left' ? moveToRight(id) : moveToLeft(id)}
                                            style={{ background: 'none', border: 'none', padding: '0 2px', fontSize: '0.65rem', color: '#888', cursor: 'pointer', flexShrink: 0 }}>
                                            {group === 'left' ? '→' : '←'}
                                        </button>
                                    </div>
                                ))}
                            </div>
                        );
                    })}
                </div>

                {/* Operation buttons */}
                <div className="d-flex gap-1 px-1 pb-1">
                    {OPS.map(({ op, label: tip, icon }) => (
                        <OverlayTrigger key={op} placement="top" overlay={<Tooltip style={{ fontSize: '0.72rem' }}>{tip}</Tooltip>}>
                            <Button variant="outline-secondary" size="sm" className="flex-grow-1"
                                style={{ padding: '2px 4px', fontSize: '1rem' }}
                                disabled={!canApply}
                                onClick={() => onApply(op, leftIds, rightIds)}>
                                {icon}
                            </Button>
                        </OverlayTrigger>
                    ))}
                </div>
            </>}
        </div>
    );
}

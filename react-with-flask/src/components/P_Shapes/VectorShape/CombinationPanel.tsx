import { useState, useEffect } from 'react';
import { Badge } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
// BUG FIX (direct catch: "the tooltips still partly render behind the floating panels"): see
// CreatePatternPanel.tsx's identical fix for the full writeup.
import { Tip } from '../../ui/Tooltip';
import { MdJoinInner, MdJoinLeft, MdJoinRight, MdOutlineJoinFull } from 'react-icons/md';
import { FaObjectGroup, FaObjectUngroup } from 'react-icons/fa';
import { SvgNestedGroupShape } from './svg_shape';
import { MdAlignHorizontalLeft, MdAlignHorizontalCenter, MdAlignHorizontalRight, MdAlignVerticalTop, MdAlignVerticalCenter, MdAlignVerticalBottom, MdCenterFocusWeak } from 'react-icons/md';
import { PanelButton } from '../GlassForm/PanelButton';
import type { AlignAxis, AlignMode, AlignReference } from '../Transform/alignMath';
import type { ShapesDict, SelectedShapeEntry } from '../../../types';

export type CombinationOp = 'group' | 'union' | 'intersection' | 'difference-left' | 'difference-right' | 'difference-symmetric';

/** The default left/right split every Combination Tools entry point uses: the first selected shape
 *  goes to "left", every other selected shape goes to "right". Shared so the 3 header quick-access
 *  buttons (Group/Union/Intersection -- see CanvasHeaderTools.tsx) and this panel's own drag-to-
 *  reassign UI always start from the identical assignment -- extracted out of this component's own
 *  `useState` initializer/reset-effect below rather than duplicated inline at the header. */
export function computeDefaultSplit(validIds: string[]): { leftIds: string[]; rightIds: string[] } {
    return { leftIds: validIds.slice(0, 1), rightIds: validIds.slice(1) };
}

// ROADMAP (Postponed/Shelved: "Add tooltips to the Combination panel (with a small explanation)."):
// `explain` is shown under each op's own bold label -- the icons alone (join glyphs) don't make
// the actual boolean-op semantics obvious to anyone not already familiar with them.
const OPS: { op: CombinationOp; label: string; explain: string; icon: React.ReactNode }[] = [
    { op: 'group', label: 'Group', explain: 'Bundles the selected shapes into one nested group, editable as a single unit.', icon: <FaObjectGroup /> },
    { op: 'union', label: 'Union', explain: 'Merges the shapes into one, keeping their combined outline.', icon: <MdOutlineJoinFull /> },
    { op: 'intersection', label: 'Intersection', explain: 'Keeps only the area where the shapes overlap.', icon: <MdJoinInner /> },
    { op: 'difference-left', label: 'Difference (left)', explain: 'Subtracts the Right shapes from the Left ones, keeping what remains of Left.', icon: <MdJoinLeft /> },
    { op: 'difference-right', label: 'Difference (right)', explain: 'Subtracts the Left shapes from the Right ones, keeping what remains of Right.', icon: <MdJoinRight /> },
    { op: 'difference-symmetric', label: 'Difference (symmetric)', explain: 'Keeps everything except the overlapping area (XOR).', icon: <MdJoinRight style={{ transform: 'scaleX(-1)' }} /> },
];

interface Props {
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    onApply: (op: CombinationOp, leftIds: string[], rightIds: string[]) => void;
    onHoverShape: (id: string | null) => void;
    onClearSelection: () => void;
    /** ROADMAP (direct ask: "the combinations tool panel shall receive the ungroup action aswell"):
     *  same `useUngroupShape` handler `CanvasHeaderTools.tsx`'s own quick-access button already
     *  calls -- exposed here too. Ungroup is a per-SHAPE op (unlike Group/Union/Intersection/
     *  Difference, which combine the left/right split above), so it's scoped to "exactly one shape
     *  selected overall", not to either column. */
    onUngroup?: (id: string) => void;
    /** Align the selected shapes along an axis by an edge / centre / centroid, to the whole selection or to the first selected shape. */
    onAlign?: (axis: AlignAxis, mode: AlignMode, reference: AlignReference) => void;
}

export default function CombinationPanel({ selectedShapeIds, shapes, onApply, onHoverShape, onClearSelection, onUngroup, onAlign }: Props) {
    const validIds = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
    const [collapsed, setCollapsed] = useState(false);

    // Ungroup eligibility -- same check `CanvasHeaderTools.tsx`'s own quick-access button uses:
    // exactly one shape selected, and it's either a nested group or genuinely multi-part (and, if
    // not nested, not a smart-shape -- ungrouping THOSE would silently strand the shape with no way
    // back to its parametric form).
    const ungroupTargetId = validIds.length === 1 ? validIds[0] : null;
    const ungroupTargetShape = ungroupTargetId ? shapes[ungroupTargetId] : null;
    const canUngroupTarget = !!ungroupTargetShape && (() => {
        const isNested = ungroupTargetShape.shapeInstance instanceof SvgNestedGroupShape;
        const isMulti = ungroupTargetShape.shapeInstance.rings.length > 1;
        return (isNested || isMulti) && (isNested || ungroupTargetShape.shapeClass !== 'smart-shape');
    })();

    const [leftIds,  setLeftIds]  = useState<string[]>(() => computeDefaultSplit(validIds).leftIds);
    const [rightIds, setRightIds] = useState<string[]>(() => computeDefaultSplit(validIds).rightIds);

    // Re-initialise when the selection changes
    useEffect(() => {
        const ids = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
        const { leftIds: l, rightIds: r } = computeDefaultSplit(ids);
        setLeftIds(l);
        setRightIds(r);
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

    const [alignReference, setAlignReference] = useState<AlignReference>('group');
    const label = (id: string) => shapes[id]?.label ?? id;
    const canApply = leftIds.length > 0 && rightIds.length > 0;

    return (
        <div className="border rounded mb-2">
            {/* Header */}
            <div className="px-2 py-1 border-bottom d-flex align-items-center gap-1"
                style={{ cursor: 'pointer' }} onClick={() => setCollapsed(c => !c)}>
                <Tip content="Drag shapes between Left/Right below to choose which side of the operation each one is on, then pick an operation.">
                    <span style={{ fontSize: '0.8rem', fontWeight: 600, flex: 1 }}>
                        Combination
                    </span>
                </Tip>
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
                    {OPS.map(({ op, label: tip, explain, icon }) => (
                        <Tip key={op} content={
                            <div style={{ maxWidth: '13rem' }}>
                                <div className="fw-semibold">{tip}</div>
                                <div style={{ fontSize: '0.7rem', opacity: 0.85 }}>{explain}</div>
                            </div>
                        }>
                            <GlassButton variant="outline-secondary" size="sm" className="flex-grow-1"
                                style={{ padding: '2px 4px', fontSize: '1rem' }}
                                disabled={!canApply}
                                onClick={() => onApply(op, leftIds, rightIds)}>
                                {icon}
                            </GlassButton>
                        </Tip>
                    ))}
                </div>

                {onAlign && (
                    <div className="px-1 pb-1" data-testid="combination-align">
                        <div className="d-flex align-items-center gap-1 mb-1">
                            <span style={{ fontSize: '0.65rem', fontWeight: 700, color: '#666', textTransform: 'uppercase', letterSpacing: '0.04em', flex: 1 }}>Align to</span>
                            {([['group', 'Group', 'The edges / centre / centroid of the whole selection.'], ['first', 'First shape', 'The same edge / centre / centroid of the first selected shape, which stays where it is.']] as const).map(([ref, text, explain]) => (
                                <Tip key={ref} content={explain}>
                                    <PanelButton look="small" pressed={alignReference === ref} data-testid={`align-reference-${ref}`} onClick={() => setAlignReference(ref)}>{text}</PanelButton>
                                </Tip>
                            ))}
                        </div>
                        {([
                            ['x', [['start', 'Left edges', <MdAlignHorizontalLeft />], ['centre', 'Horizontal centres', <MdAlignHorizontalCenter />], ['centroid', 'Horizontal centroids', <MdCenterFocusWeak />], ['end', 'Right edges', <MdAlignHorizontalRight />]]],
                            ['y', [['start', 'Top edges', <MdAlignVerticalTop />], ['centre', 'Vertical centres', <MdAlignVerticalCenter />], ['centroid', 'Vertical centroids', <MdCenterFocusWeak />], ['end', 'Bottom edges', <MdAlignVerticalBottom />]]],
                        ] as const).map(([axis, modes]) => (
                            <div key={axis} className="d-flex gap-1 mb-1">
                                {modes.map(([mode, tip, icon]) => (
                                    <Tip key={mode} content={`Align ${tip.toLowerCase()}${validIds.length < 2 ? ' (select 2 or more shapes)' : ''}`}>
                                        <PanelButton look="icon" className="flex-grow-1" disabled={validIds.length < 2} data-testid={`align-${axis}-${mode}`} aria-label={`Align ${tip}`}
                                            onClick={() => onAlign(axis, mode, alignReference)}>{icon}</PanelButton>
                                    </Tip>
                                ))}
                            </div>
                        ))}
                    </div>
                )}

                {onUngroup && (
                    <div className="d-flex gap-1 px-1 pb-1">
                        <Tip content={`Ungroup${!canUngroupTarget ? ' (select 1 grouped/multi-part shape)' : ''}`}>
                            <GlassButton variant="outline-secondary" size="sm" className="flex-grow-1"
                                style={{ padding: '2px 4px', fontSize: '1rem' }}
                                disabled={!canUngroupTarget}
                                onClick={() => { if (canUngroupTarget && ungroupTargetId) onUngroup(ungroupTargetId); }}>
                                <FaObjectUngroup />
                            </GlassButton>
                        </Tip>
                    </div>
                )}
            </>}
        </div>
    );
}

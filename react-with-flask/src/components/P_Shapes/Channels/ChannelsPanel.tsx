import { useState } from 'react';
import { Button, Form, Badge } from 'react-bootstrap';
import { useEditorStore } from '../../../stores/editorStore';
import { channelDependentShapeIds } from './channelDependents';
import type { AnyChannel, RandomChannel, ReactiveChannel, ManualChannel, OptimizingChannel, CalcChannel } from '../../../types';

// ---------------------------------------------------------------------------
// ChannelsPanel -- ROADMAP #41. The project-wide "where do I even see my channels"
// home: every channel created via a param's "Save as reusable channel" checkbox lands
// here too (same Zustand channels slice), plus this is where a Manual channel gets
// created and its slider lives (there's no per-param authoring flow for Manual the way
// there is for Random/Reactive, since a manual value has no "distribution" to configure --
// it's just this panel's slider). Kept as its own top-level tab (not nested under Smart
// Shape) since channels are project-scoped and shared across every shape, not owned by
// whichever shape happened to create them.
// ---------------------------------------------------------------------------

function summarize(channel: AnyChannel): string {
    if (channel.kind === 'random') {
        const d = (channel as RandomChannel).distribution;
        return d.__type__?.replace(/^Randomizer/, '') ?? 'random';
    }
    if (channel.kind === 'reactive') {
        const c = channel as ReactiveChannel;
        return `${c.source.rel}/${c.source.subtype}`;
    }
    if (channel.kind === 'manual') {
        const c = channel as ManualChannel;
        return `${c.min} – ${c.max}`;
    }
    if (channel.kind === 'calc') {
        const c = channel as CalcChannel;
        return c.calculation.expr || `${c.calculation.tokens.length} token(s)`;
    }
    const c = channel as OptimizingChannel;
    return `${c.mode} [${c.bounds[0]}, ${c.bounds[1]}]`;
}

export const KIND_COLOR: Record<AnyChannel['kind'], string> = {
    random: '#7c3aed', reactive: '#0f766e', manual: '#be185d', optimizing: '#b45309', calc: '#495057',
};

export default function ChannelsPanel() {
    const channels = useEditorStore(s => s.channels);
    const addChannel = useEditorStore(s => s.addChannel);
    const updateChannel = useEditorStore(s => s.updateChannel);
    const removeChannel = useEditorStore(s => s.removeChannel);
    const setHoveredChannelId = useEditorStore(s => s.setHoveredChannelId);
    const shapesPerLayer = useEditorStore(s => s.shapesPerLayer);
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [renameDraft, setRenameDraft] = useState('');

    const handleDelete = (channel: AnyChannel) => {
        const dependents = channelDependentShapeIds(shapesPerLayer, channel.id);
        if (dependents.length > 0) {
            const ok = window.confirm(
                `"${channel.name}" is used by ${dependents.length} shape${dependents.length === 1 ? '' : 's'}. ` +
                `Deleting it will leave those params without a source. Delete anyway?`
            );
            if (!ok) return;
        }
        removeChannel(channel.id);
    };

    const list = Object.values(channels);

    const addManualChannel = () => {
        const id = `ch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const name = `Channel Manual ${list.length + 1}`;
        addChannel({ id, name, kind: 'manual', value: 0.5, min: 0, max: 1, default: 0.5 });
    };

    // Optimizing channel creation -- deliberately no reference-shape picker yet (see ROADMAP #41
    // notes): the objective expression can already reference area/perimeter/bbox_w/bbox_h with no
    // reference shape needed at all, so shipping without that picker is a real, usable slice, not
    // a broken stub. Editing an existing Optimizing channel's fields happens inline in its row.
    const [showNewOptimizing, setShowNewOptimizing] = useState(false);
    const [optDraft, setOptDraft] = useState({ lo: '0', hi: '1', maxIter: '10', mode: 'minimize' as 'minimize' | 'maximize' | 'min_abs_diff', objective: 'area', target: '0' });
    const addOptimizingChannel = () => {
        const id = `ch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const name = `Channel Optimizing ${list.length + 1}`;
        addChannel({
            id, name, kind: 'optimizing',
            bounds: [Number(optDraft.lo) || 0, Number(optDraft.hi) || 1],
            max_iter: Math.max(1, Number(optDraft.maxIter) || 10),
            mode: optDraft.mode,
            objectiveExpr: optDraft.objective || 'area',
            target: optDraft.mode === 'min_abs_diff' ? Number(optDraft.target) || 0 : undefined,
            referenceShapeIds: [],
        });
        setShowNewOptimizing(false);
        setOptDraft({ lo: '0', hi: '1', maxIter: '10', mode: 'minimize', objective: 'area', target: '0' });
    };

    return (
        <div className="p-2" style={{ fontSize: '0.8rem' }}>
            <div className="d-flex justify-content-between align-items-center mb-2 gap-1">
                <strong>Channels</strong>
                <div className="d-flex gap-1">
                    <Button size="sm" variant="outline-secondary" onClick={addManualChannel}>+ Manual</Button>
                    <Button size="sm" variant="outline-secondary" onClick={() => setShowNewOptimizing(v => !v)}>+ Optimizing</Button>
                </div>
            </div>
            {showNewOptimizing && (
                <div className="border rounded p-2 mb-2" style={{ fontSize: '0.75rem' }}>
                    <div className="d-flex gap-2 mb-1">
                        <Form.Control size="sm" type="number" placeholder="min" value={optDraft.lo} onChange={e => setOptDraft(d => ({ ...d, lo: e.target.value }))} />
                        <Form.Control size="sm" type="number" placeholder="max" value={optDraft.hi} onChange={e => setOptDraft(d => ({ ...d, hi: e.target.value }))} />
                        <Form.Control size="sm" type="number" placeholder="iterations" value={optDraft.maxIter} onChange={e => setOptDraft(d => ({ ...d, maxIter: e.target.value }))} />
                    </div>
                    <div className="d-flex gap-2 mb-1">
                        <Form.Select size="sm" value={optDraft.mode} onChange={e => setOptDraft(d => ({ ...d, mode: e.target.value as typeof d.mode }))}>
                            <option value="minimize">minimize</option>
                            <option value="maximize">maximize</option>
                            <option value="min_abs_diff">min abs diff to target</option>
                        </Form.Select>
                        {optDraft.mode === 'min_abs_diff' && (
                            <Form.Control size="sm" type="number" placeholder="target" value={optDraft.target} onChange={e => setOptDraft(d => ({ ...d, target: e.target.value }))} />
                        )}
                    </div>
                    <Form.Control size="sm" className="mb-1" placeholder="objective expression (e.g. area, perimeter, bbox_w/bbox_h)"
                        value={optDraft.objective} onChange={e => setOptDraft(d => ({ ...d, objective: e.target.value }))} />
                    <Button size="sm" variant="primary" onClick={addOptimizingChannel}>Create</Button>
                </div>
            )}
            {list.length === 0 && (
                <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                    No channels yet. Randomize or bind a param and check "Save as reusable channel",
                    or add a Manual channel above.
                </div>
            )}
            {list.map(channel => (
                <div key={channel.id} className="d-flex align-items-center gap-2 border rounded px-2 py-1 mb-1"
                    onMouseEnter={() => setHoveredChannelId(channel.id)}
                    onMouseLeave={() => setHoveredChannelId(null)}
                >
                    <Badge style={{ background: KIND_COLOR[channel.kind] }}>{channel.kind}</Badge>
                    {renamingId === channel.id ? (
                        <Form.Control
                            size="sm" autoFocus value={renameDraft}
                            onChange={e => setRenameDraft(e.target.value)}
                            onBlur={() => { updateChannel(channel.id, { name: renameDraft.trim() || channel.name }); setRenamingId(null); }}
                            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                            style={{ maxWidth: '160px' }}
                        />
                    ) : (
                        <span
                            className="flex-grow-1"
                            style={{ cursor: 'pointer' }}
                            title="Double-click to rename"
                            onDoubleClick={() => { setRenamingId(channel.id); setRenameDraft(channel.name); }}
                        >
                            {channel.name}
                        </span>
                    )}
                    <span className="text-muted" style={{ fontSize: '0.7rem' }}>{summarize(channel)}</span>
                    {channel.kind === 'manual' && (
                        <Form.Range
                            style={{ maxWidth: '120px' }}
                            min={(channel as ManualChannel).min}
                            max={(channel as ManualChannel).max}
                            step={((channel as ManualChannel).max - (channel as ManualChannel).min) / 200 || 0.01}
                            value={(channel as ManualChannel).value}
                            onChange={e => updateChannel(channel.id, { value: Number(e.target.value) } as Partial<ManualChannel>)}
                        />
                    )}
                    {channel.kind === 'optimizing' && (
                        <>
                            <Form.Select size="sm" style={{ maxWidth: '110px', fontSize: '0.7rem' }}
                                value={(channel as OptimizingChannel).mode}
                                onChange={e => updateChannel(channel.id, { mode: e.target.value } as Partial<OptimizingChannel>)}>
                                <option value="minimize">minimize</option>
                                <option value="maximize">maximize</option>
                                <option value="min_abs_diff">min abs diff</option>
                            </Form.Select>
                            <Form.Control size="sm" style={{ maxWidth: '140px', fontSize: '0.7rem' }}
                                value={(channel as OptimizingChannel).objectiveExpr}
                                onChange={e => updateChannel(channel.id, { objectiveExpr: e.target.value } as Partial<OptimizingChannel>)}
                                title="Objective expression" />
                        </>
                    )}
                    <button
                        className="btn btn-sm btn-outline-danger py-0 px-1"
                        title="Delete channel"
                        onClick={() => handleDelete(channel)}
                    >
                        ×
                    </button>
                </div>
            ))}
        </div>
    );
}

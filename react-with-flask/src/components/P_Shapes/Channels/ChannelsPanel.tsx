import React, { useContext, useState } from 'react';
import { MdTableRows, MdViewList } from 'react-icons/md';
import { PanelChoice } from '../GlassForm/PanelChoice';
import '../../../styles/shapes-table.css';
import { Form, Badge } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
import { useEditorStore } from '../../../stores/editorStore';
import { askConfirm } from '../../../stores/confirmStore';
import { channelDependentShapeIds } from './channelDependents';
import ManualChannelControl from './ManualChannelControl';
import { describeManual } from './manualAdmissible';
import { RandomizerPicker } from '../SmartShape/SmartShapeForm';
import { ReactivePicker } from '../ParamValueEditors/ReactivePicker';
import { CalcPicker } from '../ParamValueEditors/CalcPicker';
import type { AnyChannel, RandomChannel, ReactiveChannel, ManualChannel, OptimizingChannel, CalcChannel } from '../../../types';
import type { RandomizerValue } from '../../../parameterHelpers';
import { ReactiveLayersContext, type ReactiveValue } from '../../../reactiveHelpers';
import ReactiveValuesPreview from '../ParamValueEditors/ReactiveValuesPreview';
import type { ImageLayerOption } from '../LatticePattern/CreatePatternPanel';
import type { CalculationValue } from '../../../calcHelpers';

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
        return describeManual(channel as ManualChannel);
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

/** What a random channel draws / what an image gives a reactive one (raw: 0..1 before any field maps it), as a histogram under the channel's own editor. */
function ChannelValuesPreview({ channel }: { channel: AnyChannel }) {
    const layers = useContext(ReactiveLayersContext).imageLayers as ImageLayerOption[];
    if (channel.kind === 'random') {
        const dist = (channel as RandomChannel).distribution as unknown as Record<string, unknown>;
        return <div className="mt-2"><ReactiveValuesPreview distribution={dist} /></div>;
    }
    const source = (channel as ReactiveChannel).source as unknown as Record<string, unknown>;
    return (
        <div className="mt-2">
            <ReactiveValuesPreview reactive={{ ...source, start_val: 0, factor: 1, easing_fun: 'none' }} imageLayers={layers}
                title="Values the image gives this channel (before a field maps them)" />
        </div>
    );
}

export default function ChannelsPanel({ maximized = false }: { maximized?: boolean }) {
    const [forceList, setForceList] = useState(false);
    const showTable = maximized && !forceList;
    const channels = useEditorStore(s => s.channels);
    const addChannel = useEditorStore(s => s.addChannel);
    const updateChannel = useEditorStore(s => s.updateChannel);
    const removeChannel = useEditorStore(s => s.removeChannel);
    const setHoveredChannelId = useEditorStore(s => s.setHoveredChannelId);
    const shapesPerLayer = useEditorStore(s => s.shapesPerLayer);
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [renameDraft, setRenameDraft] = useState('');
    // ROADMAP ("in the channels list when clicking a channel the channel shall expand below its
    // list item -- it shall function like an accordion there"): only Random/Reactive/Calc channels
    // have a real settings form to expand (Manual/Optimizing already edit inline in their own row,
    // unchanged above) -- clicking any other part of the row (rename, delete, the manual slider,
    // the optimizing selects) must not toggle this, so the row's own onClick only fires from a
    // dedicated click-target, not the whole flex row.
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const randomizersData = useEditorStore(s => s.preloadedRandomizersData) ?? {};

    const handleDelete = (channel: AnyChannel) => {
        const dependents = channelDependentShapeIds(shapesPerLayer, channel.id);
        if (dependents.length > 0) {
            void askConfirm({
                title: 'Delete a channel that shapes use?', confirmLabel: 'Delete anyway', danger: true,
                message: `"${channel.name}" is used by ${dependents.length} shape${dependents.length === 1 ? '' : 's'}. Deleting it will leave those params without a source.`,
            }).then(ok => { if (ok) removeChannel(channel.id); });
            return;
        }
        removeChannel(channel.id);
    };

    // Local channels belong to a saved shape (set in its own form), not to the project.
    const list = Object.values(channels).filter(c => !c.local);

    const addManualChannel = () => {
        const id = `ch_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const name = `Channel Manual ${list.length + 1}`;
        // Steps of 1 by default (0 to 10); the editor can change the step, or switch to a free range, a list or texts.
        addChannel({ id, name, kind: 'manual', value: 5, min: 0, max: 10, default: 5, step: 1 });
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
                {maximized && (
                    <PanelChoice value={showTable ? 'table' : 'list'} onChange={v => setForceList(v === 'list')}
                        options={[
                            { value: 'table' as const, title: 'Table', hint: 'Every property of each channel, with the shapes that use it.', icon: <MdTableRows /> },
                            { value: 'list' as const, title: 'List', hint: 'The compact list.', icon: <MdViewList /> },
                        ]} />
                )}
                <div className="d-flex gap-1">
                    <GlassButton id="channels-add-manual" data-testid="channels-add-manual" size="sm" variant="outline-secondary" title="Add manual channel" hint="A value you set by hand and bind to parameters." onClick={addManualChannel}>+ Manual</GlassButton>
                    <GlassButton id="channels-add-optimizing" data-testid="channels-add-optimizing" size="sm" variant="outline-secondary" title="Add optimizing channel" hint="A value found by optimizing against reference shapes." onClick={() => setShowNewOptimizing(v => !v)}>+ Optimizing</GlassButton>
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
                    <GlassButton id="channels-new-optimizing-create" data-testid="channels-new-optimizing-create" size="sm" variant="primary" onClick={addOptimizingChannel}>Create</GlassButton>
                </div>
            )}
            {list.length === 0 && (
                <div className="text-muted" style={{ fontSize: '0.75rem' }}>
                    No channels yet. Randomize or bind a param and check "Save as reusable channel",
                    or add a Manual channel above.
                </div>
            )}
            {showTable && list.length > 0 && (
                <div className="shapes-table-wrap" data-testid="channels-table">
                    <table className="shapes-table">
                        <thead>
                            <tr><th>Name</th><th>Kind</th><th>Definition</th><th>Value</th><th className="num">Used by</th><th className="actions-col">Actions</th></tr>
                        </thead>
                        <tbody>
                            {list.map(channel => {
                                const expandable = channel.kind === 'random' || channel.kind === 'reactive' || channel.kind === 'calc';
                                const isExpanded = expandable && expandedId === channel.id;
                                const used = channelDependentShapeIds(shapesPerLayer, channel.id).length;
                                return (
                                    <React.Fragment key={channel.id}>
                                        <tr data-testid={`channels-table-row-${channel.id}`} className={isExpanded ? 'selected' : ''}
                                            onMouseEnter={() => setHoveredChannelId(channel.id)} onMouseLeave={() => setHoveredChannelId(null)}>
                                            <td className="name-col">
                                                {renamingId === channel.id ? (
                                                    <Form.Control size="sm" autoFocus value={renameDraft} onChange={e => setRenameDraft(e.target.value)}
                                                        onBlur={() => { updateChannel(channel.id, { name: renameDraft.trim() || channel.name }); setRenamingId(null); }}
                                                        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                                                        style={{ fontSize: '0.75rem', padding: '0 4px', height: '1.4rem' }} />
                                                ) : (
                                                    <span className="shapes-table-name" title="Click to rename" onClick={() => { setRenamingId(channel.id); setRenameDraft(channel.name); }}>{channel.name}</span>
                                                )}
                                            </td>
                                            <td><Badge style={{ background: KIND_COLOR[channel.kind] }}>{channel.kind}</Badge></td>
                                            <td className="shapes-table-sub" style={{ maxWidth: '18rem', overflow: 'hidden', textOverflow: 'ellipsis' }} title={summarize(channel)}>{summarize(channel)}</td>
                                            <td>
                                                {channel.kind === 'manual' && (
                                                    <ManualChannelControl channel={channel as ManualChannel}
                                                        onChange={value => updateChannel(channel.id, { value } as Partial<ManualChannel>)} />
                                                )}
                                            </td>
                                            <td className="num" title={used ? `${used} shape(s) reference this channel` : 'Not used by any shape'}>{used}</td>
                                            <td className="actions-col">
                                                <div className="shapes-table-actions">
                                                    {expandable && (
                                                        <GlassButton size="sm" variant="outline-secondary" title={isExpanded ? 'Collapse' : 'Edit'} hint="Opens the channel's settings below its row."
                                                            onClick={() => setExpandedId(id => id === channel.id ? null : channel.id)}>{isExpanded ? '▾' : '▸'}</GlassButton>
                                                    )}
                                                    <GlassButton size="sm" variant="outline-danger" title="Delete channel" data-testid={`channel-delete-${channel.id}`} onClick={() => handleDelete(channel)}>×</GlassButton>
                                                </div>
                                            </td>
                                        </tr>
                                        {isExpanded && (
                                            <tr><td colSpan={6} style={{ background: 'rgba(0,0,0,0.02)', whiteSpace: 'normal' }}>
                                                {channel.kind === 'random' && (
                                                    <RandomizerPicker value={(channel as RandomChannel).distribution as RandomizerValue}
                                                        onChange={v => updateChannel(channel.id, { distribution: v } as Partial<RandomChannel>)} randomizersData={randomizersData} />
                                                )}
                                                {channel.kind === 'reactive' && (
                                                    <ReactivePicker value={{ __reactive__: true, ...(channel as ReactiveChannel).source } as ReactiveValue}
                                                        onChange={v => {
                                                            const { __reactive__: _r, ...source } = v as ReactiveValue & { __reactive__?: true };
                                                            void _r;
                                                            updateChannel(channel.id, { source: source as ReactiveChannel['source'] } as Partial<ReactiveChannel>);
                                                        }} />
                                                )}
                                                {(channel.kind === 'random' || channel.kind === 'reactive') && <ChannelValuesPreview channel={channel} />}
{channel.kind === 'calc' && (
                                                    <CalcPicker value={(channel as CalcChannel).calculation as CalculationValue}
                                                        onChange={v => updateChannel(channel.id, { calculation: v } as Partial<CalcChannel>)} randomizersData={randomizersData} />
                                                )}
                                            </td></tr>
                                        )}
                                    </React.Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {!showTable && list.map(channel => {
                const expandable = channel.kind === 'random' || channel.kind === 'reactive' || channel.kind === 'calc';
                const isExpanded = expandable && expandedId === channel.id;
                return (
                <div key={channel.id} className="border rounded mb-1">
                <div className="d-flex align-items-center gap-2 px-2 py-1"
                    onMouseEnter={() => setHoveredChannelId(channel.id)}
                    onMouseLeave={() => setHoveredChannelId(null)}
                >
                    <Badge
                        style={{ background: KIND_COLOR[channel.kind], cursor: expandable ? 'pointer' : undefined }}
                        title={expandable ? (isExpanded ? 'Collapse' : 'Click to edit this channel') : undefined}
                        onClick={expandable ? () => setExpandedId(id => id === channel.id ? null : channel.id) : undefined}
                    >
                        {expandable && (isExpanded ? '▾ ' : '▸ ')}{channel.kind}
                    </Badge>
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
                        <ManualChannelControl channel={channel as ManualChannel} sliderWidth={120}
                            onChange={value => updateChannel(channel.id, { value } as Partial<ManualChannel>)} />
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
                        id={`channel-delete-${channel.id}`} data-testid={`channel-delete-${channel.id}`}
                        className="btn btn-sm btn-outline-danger py-0 px-1"
                        title="Delete channel"
                        onClick={() => handleDelete(channel)}
                    >
                        ×
                    </button>
                </div>
                {isExpanded && (
                    <div className="border-top p-2" style={{ background: 'rgba(0,0,0,0.02)' }}>
                        {channel.kind === 'random' && (
                            <RandomizerPicker
                                value={(channel as RandomChannel).distribution as RandomizerValue}
                                onChange={v => updateChannel(channel.id, { distribution: v } as Partial<RandomChannel>)}
                                randomizersData={randomizersData}
                            />
                        )}
                        {channel.kind === 'reactive' && (
                            <ReactivePicker
                                value={{ __reactive__: true, ...(channel as ReactiveChannel).source } as ReactiveValue}
                                onChange={v => {
                                    const { __reactive__: _r, ...source } = v as ReactiveValue & { __reactive__?: true };
                                    void _r;
                                    updateChannel(channel.id, { source: source as ReactiveChannel['source'] } as Partial<ReactiveChannel>);
                                }}
                            />
                        )}
                        {(channel.kind === 'random' || channel.kind === 'reactive') && <ChannelValuesPreview channel={channel} />}
{channel.kind === 'calc' && (
                            <CalcPicker
                                value={(channel as CalcChannel).calculation as CalculationValue}
                                onChange={v => updateChannel(channel.id, { calculation: v } as Partial<CalcChannel>)}
                                randomizersData={randomizersData}
                            />
                        )}
                    </div>
                )}
                </div>
                );
            })}
        </div>
    );
}

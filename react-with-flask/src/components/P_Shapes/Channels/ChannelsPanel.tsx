import { useState } from 'react';
import { Button, Form, Badge } from 'react-bootstrap';
import { useEditorStore } from '../../../stores/editorStore';
import { channelDependentShapeIds } from './channelDependents';
import type { AnyChannel, RandomChannel, ReactiveChannel, ManualChannel, OptimizingChannel } from '../../../types';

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
    const c = channel as OptimizingChannel;
    return `${c.mode} [${c.bounds[0]}, ${c.bounds[1]}]`;
}

const KIND_COLOR: Record<AnyChannel['kind'], string> = {
    random: '#7c3aed', reactive: '#0f766e', manual: '#be185d', optimizing: '#b45309',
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
        addChannel({ id, name, kind: 'manual', value: 0.5, min: 0, max: 1 });
    };

    return (
        <div className="p-2" style={{ fontSize: '0.8rem' }}>
            <div className="d-flex justify-content-between align-items-center mb-2">
                <strong>Channels</strong>
                <Button size="sm" variant="outline-secondary" onClick={addManualChannel}>+ New Manual Channel</Button>
            </div>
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

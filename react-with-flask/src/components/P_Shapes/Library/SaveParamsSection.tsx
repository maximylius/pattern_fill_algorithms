import type { ReactNode } from 'react';
import { GlassCheck } from '../GlassForm/GlassInput';
import { ChannelGlyph } from '../SmartShape/dynamicGlyphs';
import { isChannelBoundValue, type ParamInfo } from '../../../parameterHelpers';
import type { AnyChannel } from '../../../types';

/** One-line text for a parameter's current value. */
function describeValue(value: unknown, channels: Record<string, AnyChannel>): ReactNode {
    if (isChannelBoundValue(value)) return <span style={{ color: '#be185d' }}>{channels[value.channelId]?.name ?? 'a channel'}</span>;
    if (Array.isArray(value)) {
        const bound = value.find(isChannelBoundValue);
        if (bound) return <span style={{ color: '#be185d' }}>{value.length} entries, with {channels[bound.channelId]?.name ?? 'a channel'}</span>;
        return `[${value.slice(0, 4).map(v => (typeof v === 'number' ? +v.toPrecision(4) : typeof v === 'object' ? '…' : String(v))).join(', ')}${value.length > 4 ? ', …' : ''}]`;
    }
    if (typeof value === 'number') return String(+value.toPrecision(5));
    if (value && typeof value === 'object') return '{…}';
    return String(value ?? '');
}

/** The channel ids a value is bound to, only the manual ones (the ones that can be set in the shape's own form). */
export function manualChannelIdsOf(value: unknown, channels: Record<string, AnyChannel>, out: string[] = []): string[] {
    if (isChannelBoundValue(value)) { if (channels[value.channelId]?.kind === 'manual') out.push(value.channelId); return out; }
    if (Array.isArray(value)) value.forEach(v => manualChannelIdsOf(v, channels, out));
    return out;
}

/** The "Parameters" part of Save to library: which parameters a user of the saved shape gets as inputs (exposed), and which manual channels
 *  are set in the shape's own form instead of the global Channels panel (local). A parameter that is not exposed stays locked at its saved
 *  value until the user generalizes the shape. */
export default function SaveParamsSection({ params, args, channels, exposed, onExposedChange, local, onLocalChange }: {
    params: ParamInfo[];
    args: Record<string, unknown>;
    channels: Record<string, AnyChannel>;
    exposed: Set<string>;
    onExposedChange: (next: Set<string>) => void;
    /** Ids of the manual channels that are local to the saved shape. */
    local: Set<string>;
    onLocalChange: (next: Set<string>) => void;
}) {
    const rows = params.filter(p => p.name in args && !p.name.startsWith('_'));
    const toggle = (set: Set<string>, key: string, on: boolean) => { const next = new Set(set); if (on) next.add(key); else next.delete(key); return next; };
    return (
        <div data-testid="save-library-params" style={{ marginTop: 8 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 700, margin: '4px 0' }}>Parameters</div>
            <div style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.55)', marginBottom: 4 }}>
                <strong>Exposed</strong> parameters are inputs of the saved shape; the others stay locked at their saved value until you generalize it.
                A manual channel can be <strong>local</strong>: its slider (or list of choices) is then part of the shape itself, one per inserted copy,
                and not in the global Channels panel.
            </div>
            <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid rgba(0,0,0,0.1)', borderRadius: 4 }}>
                {rows.map(p => {
                    const manualIds = manualChannelIdsOf(args[p.name], channels);
                    return (
                        <div key={p.name} data-testid={`save-param-${p.name}`} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '3px 8px', borderBottom: '1px solid rgba(0,0,0,0.05)', fontSize: '0.72rem' }}>
                            <GlassCheck type="checkbox" id={`save-param-exposed-${p.name}`} data-testid={`save-param-exposed-${p.name}`} checked={exposed.has(p.name)}
                                onChange={e => onExposedChange(toggle(exposed, p.name, e.target.checked))} label="" />
                            <span style={{ fontWeight: 600, minWidth: '6.5rem' }} title={p.description}>{p.name}</span>
                            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'rgba(0,0,0,0.6)' }}>{describeValue(args[p.name], channels)}</span>
                            {manualIds.length > 0 && (
                                <label style={{ display: 'flex', alignItems: 'center', gap: 4, margin: 0, color: '#be185d', cursor: 'pointer', whiteSpace: 'nowrap' }}
                                    title="Set this channel in the shape's own form (one per inserted copy) instead of the global Channels panel">
                                    <input type="checkbox" data-testid={`save-param-local-${p.name}`} checked={manualIds.every(id => local.has(id))}
                                        onChange={e => onLocalChange(manualIds.reduce((acc, id) => toggle(acc, id, e.target.checked), local))} />
                                    <ChannelGlyph kind="manual" /> local
                                </label>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

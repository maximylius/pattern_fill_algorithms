import { GlassInput, GlassSelect } from '../GlassForm/GlassInput';
import { BROKEN_PILL_STYLE } from '../SmartShape/channelHealth';
import ManualChannelControl from '../Channels/ManualChannelControl';
import type { AnyChannel } from '../../../types';
import type { ImageLayerOption } from './CreatePatternPanel';

const KIND_LABEL: Record<string, string> = { random: 'Random', reactive: 'Reactive', optimizing: 'Optimizing', manual: 'Manual', calc: 'Calculation' };

/** The inputs of a pattern: the channels its face elements use (read out of the motif, never stored apart). Manual channels are sliders; a
 *  reactive channel that reads an image layer can be pointed at another layer of this project (the fix for a loaded pattern whose layer is
 *  not here); a channel the project lacks is listed as broken (its inputs use their defaults). */
export default function PatternInputs({ ids, channels, imageLayers, onChange }: {
    ids: string[];
    channels: Record<string, AnyChannel>;
    imageLayers: ImageLayerOption[];
    onChange: (id: string, patch: Partial<AnyChannel>) => void;
}) {
    if (ids.length === 0) {
        return <div style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.5)' }} data-testid="pattern-inputs-empty">The face elements use no channels: bind a parameter to a channel to make it an input of the pattern.</div>;
    }
    return (
        <div data-testid="pattern-inputs" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {ids.map(id => {
                const ch = channels[id];
                if (!ch) {
                    return (
                        <div key={id} data-broken="true" style={{ ...BROKEN_PILL_STYLE, borderRadius: 4, padding: '2px 6px', fontSize: '0.72rem' }}>
                            ⚠ Channel {id} is not in this project: the inputs bound to it use their defaults.
                        </div>
                    );
                }
                const layerId = ch.kind === 'reactive' && ch.source.rel === 'pixel' && ch.source.layer_id != null ? String(ch.source.layer_id) : null;
                const layerMissing = layerId !== null && layerId !== 'main_image' && !imageLayers.some(l => String(l.id) === layerId);
                return (
                    <div key={id} data-testid={`pattern-input-${id}`} data-broken={layerMissing ? 'true' : undefined}
                        style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.74rem', ...(layerMissing ? { ...BROKEN_PILL_STYLE, borderRadius: 4, padding: '2px 6px' } : {}) }}>
                        <span style={{ minWidth: '5rem', fontWeight: 600 }} title={`${KIND_LABEL[ch.kind] ?? ch.kind} channel`}>{layerMissing ? '⚠ ' : ''}{ch.name}</span>
                        <span style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.45)' }}>{KIND_LABEL[ch.kind] ?? ch.kind}</span>
                        {ch.kind === 'manual' && (
                            <ManualChannelControl channel={ch} sliderWidth="100%" onChange={value => onChange(id, { value } as Partial<AnyChannel>)} />
                        )}
                        {layerId !== null && (
                            <GlassSelect size="sm" style={{ flex: 1, minWidth: 0 }} data-testid={`pattern-input-layer-${id}`} value={layerMissing ? '' : layerId}
                                title={layerMissing ? 'This image layer is not in the project: the default is used until you pick one' : 'The image layer this channel reads'}
                                onChange={e => { if (e.target.value && ch.kind === 'reactive') onChange(id, { source: { ...ch.source, layer_id: e.target.value } } as Partial<AnyChannel>); }}>
                                {layerMissing && <option value="">— pick an image layer —</option>}
                                {imageLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                            </GlassSelect>
                        )}
                    </div>
                );
            })}
        </div>
    );
}

import { useEffect, useState } from 'react';
import { GlassInput, GlassSelect } from '../GlassForm/GlassInput';
import type { ManualChannel } from '../../../types';
import { manualKind, snapManualValue } from './manualAdmissible';

/** The control of a manual channel, the same everywhere it appears (Channels panel, a pattern's inputs): a slider plus an input field for an
 *  own value (snapped to what the channel allows when you leave the field), a list of the allowed values, or the texts to choose from. */
export default function ManualChannelControl({ channel, onChange, sliderWidth }: {
    channel: ManualChannel;
    onChange: (value: number) => void;
    sliderWidth?: number | string;
}) {
    const kind = manualKind(channel);
    const [draft, setDraft] = useState(String(channel.value));
    useEffect(() => { setDraft(String(+channel.value.toPrecision(10))); }, [channel.value]);

    if (kind === 'choices') {
        return (
            <GlassSelect size="sm" data-testid={`manual-choice-${channel.id}`} style={{ minWidth: '6rem' }} value={String(snapManualValue(channel, channel.value))}
                onChange={e => onChange(Number(e.target.value))}>
                {channel.choices!.map((text, i) => <option key={i} value={i}>{text}</option>)}
            </GlassSelect>
        );
    }
    if (kind === 'values') {
        const current = snapManualValue(channel, channel.value);
        return (
            <GlassSelect size="sm" data-testid={`manual-values-${channel.id}`} style={{ minWidth: '5rem' }} value={String(current)} onChange={e => onChange(Number(e.target.value))}>
                {channel.values!.map(v => <option key={v} value={v}>{v}</option>)}
            </GlassSelect>
        );
    }
    const commit = () => {
        const parsed = parseFloat(draft.replace(',', '.'));
        const snapped = snapManualValue(channel, Number.isFinite(parsed) ? parsed : channel.value);
        setDraft(String(snapped));
        if (snapped !== channel.value) onChange(snapped);
    };
    return (
        <span className="d-flex align-items-center gap-1" style={{ minWidth: 0 }}>
            <input type="range" data-testid={`manual-slider-${channel.id}`} style={{ width: sliderWidth ?? 120, minWidth: 0 }} min={channel.min} max={channel.max}
                step={kind === 'step' ? channel.step : ((channel.max - channel.min) / 200 || 0.01)} value={channel.value}
                onChange={e => onChange(snapManualValue(channel, Number(e.target.value)))} />
            <GlassInput size="sm" type="number" data-testid={`manual-input-${channel.id}`} style={{ width: '4.6rem' }} step={kind === 'step' ? channel.step : 'any'}
                min={channel.min} max={channel.max} value={draft} onChange={e => setDraft(e.target.value)} onBlur={commit}
                onKeyDown={e => { if (e.key === 'Enter') commit(); }} />
        </span>
    );
}

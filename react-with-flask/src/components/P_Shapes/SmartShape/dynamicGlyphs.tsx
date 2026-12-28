import { TbListNumbers, TbDice5, TbCalculator, TbTargetArrow, TbAdjustmentsHorizontal } from 'react-icons/tb';
import { MdSensors } from 'react-icons/md';
import { ChannelsIcon } from '../FloatingPanels/PanelIcons';
import { useEditorStore } from '../../../stores/editorStore';
import type { ChannelKind } from '../../../types';
import type { ReactElement } from 'react';
import { Tip, TipText } from '../../ui/Tooltip';

/** The icon of a channel kind: a die for random, a calculator for calculation, a slider for manual; reactive (a sensor that reads the drawing) and
 *  optimizing (a target that is aimed at) are a related pair of "reading something out / searching for it" icons. */
export function ChannelKindIcon({ kind }: { kind: ChannelKind }) {
    switch (kind) {
        case 'random': return <TbDice5 />;
        case 'calc': return <TbCalculator />;
        case 'reactive': return <MdSensors />;
        case 'optimizing': return <TbTargetArrow />;
        case 'manual': return <TbAdjustmentsHorizontal />;
    }
}
export const CHANNEL_KIND_NAME: Record<ChannelKind, string> = { random: 'Random', calc: 'Calculation', reactive: 'Reactive', optimizing: 'Optimizing', manual: 'Manual' };

/** The channel icon (the one of the Channels panel button in the footer) for a dynamic value; with a warning sign in front when broken. */
export function ChannelGlyph({ broken = false, channelId, kind }: { broken?: boolean; channelId?: string; kind?: ChannelKind }) {
    const ownKind = useEditorStore(s => (channelId ? s.channels[channelId]?.kind : undefined));
    const shownKind = kind ?? ownKind;
    return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
            {broken && <span>⚠</span>}<ChannelsIcon />
            {shownKind && <span style={{ display: 'inline-flex', fontSize: '0.9em' }}><ChannelKindIcon kind={shownKind} /></span>}
        </span>
    );
}

/** The sequence icon (the one of "Add Sequence"). */
export function SeqGlyph() { return <TbListNumbers />; }

/** A sequence that has a dynamic start, stop or num: sequence icon x channel icon. */
export function DynamicSeqGlyph({ broken = false }: { broken?: boolean }) {
    return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}><SeqGlyph /><span style={{ fontSize: '0.7em' }}>×</span><ChannelGlyph broken={broken} /></span>;
}

/** The standard (black) tooltip of a channel chip / token: the channel's name as its title, then its kind and `extra` (a warning, or what a click does). */
export function ChannelTip({ channelId, extra, children }: { channelId: string | undefined; extra?: string | null; children: ReactElement }) {
    const channel = useEditorStore(s => (channelId ? s.channels[channelId] : undefined));
    const detail = [channel ? `${CHANNEL_KIND_NAME[channel.kind]} channel` : null, extra].filter(Boolean).join(' · ');
    return <Tip side="top" content={<TipText title={channel?.name ?? 'Channel'}>{detail}</TipText>}>{children}</Tip>;
}

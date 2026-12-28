import { useEditorStore } from '../../../stores/editorStore';
import { useImageLayerRegistry } from '../../../stores/imageLayerRegistry';
import { isChannelBoundValue } from '../../../parameterHelpers';

/** Why a dynamic (channel-bound) value cannot do its job in this project, or null when it can. A broken input does not fail: the backend
 *  falls back to the input's default (a pattern or shape loaded into a project that lacks the channel or its image layer), so the pill
 *  has to look different, or the user would never notice the input is dead. */
export function useChannelBrokenReason(value: unknown): string | null {
    const channels = useEditorStore(s => s.channels);
    const imageLayers = useImageLayerRegistry(s => s.layers);
    if (!isChannelBoundValue(value)) return null;
    const channel = channels[value.channelId];
    if (!channel) return 'This input is bound to a channel that does not exist in this project: its default value is used.';
    if (channel.kind === 'reactive' && channel.source.rel === 'pixel' && channel.source.layer_id != null && channel.source.layer_id !== 'main_image') {
        const wanted = String(channel.source.layer_id);
        if (!imageLayers.some(l => String(l.id) === wanted)) return `The channel "${channel.name}" reads an image layer that is not in this project: its default value is used.`;
    }
    return null;
}

/** Look of a dynamic pill that is broken: amber, dashed, with a warning sign. */
export const BROKEN_PILL_STYLE = { background: '#fffbeb', border: '1px dashed #d97706', color: '#b45309' } as const;

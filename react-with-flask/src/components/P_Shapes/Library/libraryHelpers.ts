import { useEditorStore } from '../../../stores/editorStore';
import type { AnyChannel } from '../../../types';

/** Payload of a library item of kind 'shape': a generator with the settings it was saved with and the channels those settings use. */
export interface LibraryShapePayload {
    generator: string;
    args: Record<string, unknown>;
    /** The preset the shape was made from, if any (informational). */
    basePresetId?: string;
    /** The parameters a user of the saved shape gets as inputs; the others are locked until the shape is generalized. */
    exposedParams: string[];
    channels: Record<string, AnyChannel>;
    /** Family tags (what Browse Shapes groups by), search keywords and a free note: the fields of the Save to library dialog. */
    tags: string[];
    keywords: string[];
    description?: string;
}

/** Every channel id a value refers to (a parameter bound to a channel is `{ __channelBinding__: true, channelId }` anywhere inside
 *  args, chain nodes, lattice settings), including channels those channels read through their own definition. */
export function collectChannelIds(value: unknown, out: Set<string> = new Set(), depth = 0): Set<string> {
    if (value === null || typeof value !== 'object' || depth > 60) return out;
    if (Array.isArray(value)) {
        // Plain numbers (geometry, number lists) cannot refer to a channel. Only an ALL-number array is skipped: a list mixing numbers with a
        // sequence chip or a channel binding (`[0.2, {__seq__, num: {channelBinding}}]`) has to be walked.
        if (value.every(v => typeof v === 'number')) return out;
        for (const v of value) collectChannelIds(v, out, depth + 1);
        return out;
    }
    const o = value as Record<string, unknown>;
    if (o['__channelBinding__'] === true && typeof o['channelId'] === 'string') out.add(o['channelId']);
    for (const [k, v] of Object.entries(o)) if (k !== 'geom') collectChannelIds(v, out, depth + 1);
    return out;
}

/** The definitions of the channels `values` refer to (closed over channels that refer to channels), taken from the project. A channel
 *  the project does not have is left out: such an input is already broken and stays so. */
export function channelsUsedBy(values: unknown[]): Record<string, AnyChannel> {
    const registry = useEditorStore.getState().channels;
    const ids = new Set<string>();
    for (const v of values) collectChannelIds(v, ids);
    const out: Record<string, AnyChannel> = {};
    const queue = [...ids];
    while (queue.length > 0) {
        const id = queue.pop()!;
        const ch = registry[id];
        if (!ch || out[id]) continue;
        out[id] = JSON.parse(JSON.stringify(ch)) as AnyChannel;
        for (const inner of collectChannelIds(ch)) if (!out[inner]) queue.push(inner);
    }
    return out;
}

/** Brings the channels a loaded library item carries into the project. A channel the project already has under that id is kept as it is
 *  (the same item loaded twice, or the channel was edited since). */
export function importChannels(channels: Record<string, AnyChannel> | undefined): void {
    if (!channels) return;
    const { channels: existing, setChannels } = useEditorStore.getState();
    const missing = Object.entries(channels).filter(([id]) => !(id in existing));
    if (missing.length === 0) return;
    setChannels({ ...existing, ...Object.fromEntries(missing) });
}

/** The parameters of `args` that are bound to a channel: the inputs a user of a saved shape gets to tweak. */
export function channelBoundParamNames(args: Record<string, unknown>): string[] {
    return Object.entries(args).filter(([, v]) => collectChannelIds(v).size > 0).map(([k]) => k);
}

/** `value` with every channel binding pointing at a key of `map` re-pointed at the mapped id (a deep copy of the parts that change). */
export function remapChannelIds<T>(value: T, map: Map<string, string>): T {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(v => remapChannelIds(v, map)) as unknown as T;
    const o = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(o)) out[k] = k === 'channelId' && typeof v === 'string' && map.has(v) ? map.get(v)! : remapChannelIds(v, map);
    return out as T;
}

/** A shape that is inserted gets its own copy of the local channels of what it was made from (a saved shape's manual channels set in its form):
 *  every inserted copy has its own value. Returns args pointing at the copies; args without local channels come back unchanged. */
export function localizeChannels<T>(args: T): T {
    const { channels, addChannel } = useEditorStore.getState();
    const map = new Map<string, string>();
    for (const id of collectChannelIds(args)) {
        if (channels[id]?.local) map.set(id, `ch_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`);
    }
    if (map.size === 0) return args;
    for (const [id, nid] of map) addChannel({ ...(JSON.parse(JSON.stringify(channels[id])) as AnyChannel), id: nid });
    return remapChannelIds(args, map);
}

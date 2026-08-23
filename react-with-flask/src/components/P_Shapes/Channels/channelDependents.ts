import type { ShapesDict, ShapeId } from '../../../types';

/** Recursively scan a value (a shape's origin.args, or any nested part of it -- wiggle_args
 *  dicts, list-of-randomizer args, etc.) for a ChannelBinding referencing `channelId`.
 *  ROADMAP #41 dependency visualization -- deliberately only walks the args a shape was actually
 *  CREATED with (shape.origin), not its live in-memory args post-edit, since origin.args is what
 *  actually gets sent to the backend and is the single source of truth for "what does this shape
 *  currently reference." */
function containsChannelRef(v: unknown, channelId: string): boolean {
    if (v && typeof v === 'object') {
        if ((v as Record<string, unknown>).__channelBinding__ === true) {
            return (v as Record<string, unknown>).channelId === channelId;
        }
        if (Array.isArray(v)) return v.some(item => containsChannelRef(item, channelId));
        return Object.values(v as Record<string, unknown>).some(item => containsChannelRef(item, channelId));
    }
    return false;
}

/** Every shape id (across every layer) whose origin currently references `channelId`. */
export function channelDependentShapeIds(
    shapesPerLayer: Record<string, ShapesDict>,
    channelId: string,
): ShapeId[] {
    const result: ShapeId[] = [];
    for (const dict of Object.values(shapesPerLayer)) {
        for (const [id, record] of Object.entries(dict)) {
            const origin = record.origin;
            if (!origin) continue;
            const args = 'args' in origin ? (origin as { args?: Record<string, unknown> }).args : undefined;
            if (args && containsChannelRef(args, channelId)) result.push(id);
        }
    }
    return result;
}

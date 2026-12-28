import { isRandomizerValue } from '../../../parameterHelpers';

/** Every smart-shape generator's wiggle params follow this naming convention (ngon/circle_rays/
 *  circle_sectors -- see their own Annotated[dict, ...] signatures): a non-empty
 *  dict here means real organic-distortion randomness is in play, same as the backend's own
 *  `if len(edge_wiggle) > 0:` gate. Not a RandomizerValue (`{__type__: ...}`), so the ordinary
 *  isRandomizerValue check alone doesn't see it -- this is what "re-roll not active when wiggle
 *  is true" (ROADMAP) turned out to actually mean: wiggle wasn't counted as a source of
 *  randomness at all when deciding whether re-roll has anything to do. */
export const WIGGLE_ARG_NAMES = ['edge_wiggle', 'ring_wiggle', 'cut_wiggle'] as const;

/** Whether re-rolling this smart shape's args would actually change anything. False when either
 *  (a) it has no randomness source at all (no Randomizer-valued arg, no configured wiggle), or
 *  (b) it does, but an explicit top-level `seed` pins the shape's ENTIRE generation call --
 *  `np.random.seed(seed)` at the start of a smart-shape generator affects every subsequent
 *  `np.random.*` call in that request, including a wiggle dict's own internal (unseeded) noise,
 *  so a seeded shape's wiggle is just as reproducible as everything else about it, and re-roll
 *  (a fresh generate call with unchanged args) is a guaranteed silent no-op -- correct behavior
 *  for a seeded shape, but the button shouldn't pretend it'll do something. */
export function isRerollMeaningful(args: Record<string, unknown>): boolean {
    if (args.seed !== null && args.seed !== undefined) return false;
    const hasRandomizerArg = Object.values(args).some(v => isRandomizerValue(v) ||
        (Array.isArray(v) && v.some(isRandomizerValue)));
    const hasWiggle = WIGGLE_ARG_NAMES.some(name => {
        const w = args[name];
        return w && typeof w === 'object' && Object.keys(w).length > 0;
    });
    return hasRandomizerArg || hasWiggle;
}

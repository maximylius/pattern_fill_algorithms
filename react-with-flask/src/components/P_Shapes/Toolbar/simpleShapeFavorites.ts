/** ROADMAP ("browse option in simple shapes... mark or unmark them as favorites. the favorite
 *  (by default what we currently have) are those that are available in this quick access simple
 *  shapes"): a user-starred set of simple-shape catalog entries, persisted per-browser -- same
 *  pattern as `SmartShape/smartShapeFavorites.ts`. Determines which kinds show in the toolbar's own
 *  quick-access dumb-shape dropdown; everything (favorited or not) is always browsable through
 *  `BrowseSimpleShapesModal.tsx`.
 *
 *  Phase 5 (catalog unification -- BrowseSimpleShapesModal now also lists smart-shape presets and
 *  full smart-shape generators, not just true dumb shapes): favorites generalized from a
 *  `Set<DumbShapeKind>` to a `Set<string>` of PREFIXED ids (`dumb:<kind>`, `preset:<id>`,
 *  `generator:<name>`) so all three catalog categories can be favorited through the same mechanism,
 *  without a name collision between e.g. a dumb-shape kind and a preset id. The toolbar's own
 *  quick-access dropdown still only ever shows `dumb:*` entries (unchanged behavior there) -- this
 *  widening only affects the Browse modal's own star toggle. */

const FAVORITES_KEY = 'simpleShapeFavorites.v3';
// ROADMAP ("we want to have a third category here: the default favorites -- they should get grey
// stars. clicking a grey star promotes it to a proper (yellow) favorite... when adding a NEW
// favorite (not among the default) it shall un-favorite the LAST ONE of the default favorites"):
// which default ids have been explicitly clicked/promoted to a real favorite -- a promoted
// default renders yellow and is never auto-evicted; an un-promoted default renders grey and is
// exactly what gets evicted to make room for a genuinely new favorite.
const PROMOTED_DEFAULTS_KEY = 'simpleShapeFavoritesPromotedDefaults.v3';

/** Every dumb-shape kind that existed before this generalization -- the default favorite set,
 *  matching "by default what we currently have." Kept here (not re-derived from DUMB_SHAPES in
 *  ShapeToolbar.tsx) so this module has no import-cycle back into the toolbar.
 *  ROADMAP ("add more shapes to the default shapes -- i used to have a list somewhere"): that
 *  specific extra list was never recovered/provided -- left as just circle and square, say the word once
 *  you have the list to hand. */
// The former simple shapes are smart-shape presets now, so the quick-access row defaults to those.
// No default favorites any more: the user stars what they want. Circle and Square used to be seeded as grey defaults; `LEGACY_DEFAULTS` removes
// those from an already stored list unless the user had confirmed them (promoted them to a yellow star).
const DEFAULT_FAVORITES: string[] = [];
const LEGACY_DEFAULTS = ['circle', 'square'].map(id => `preset:${id}`);
const DEFAULT_FAVORITES_SET = new Set(DEFAULT_FAVORITES);

export function presetFavoriteId(presetId: string): string { return `preset:${presetId}`; }
export function generatorFavoriteId(generatorName: string): string { return `generator:${generatorName}`; }

export function isDefaultFavorite(id: string): boolean { return DEFAULT_FAVORITES_SET.has(id); }

function getPromotedDefaults(): Set<string> {
    try {
        const raw = localStorage.getItem(PROMOTED_DEFAULTS_KEY);
        if (!raw) return new Set();
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set();
    } catch {
        return new Set();
    }
}
function persistPromotedDefaults(promoted: Set<string>): void {
    try { localStorage.setItem(PROMOTED_DEFAULTS_KEY, JSON.stringify([...promoted])); } catch { /* best-effort */ }
}

/** A default favorite that hasn't been explicitly promoted yet renders grey, not yellow --
 *  callers (the star icon) use this to pick which color to show. */
export function isGreyDefaultFavorite(id: string): boolean {
    return isDefaultFavorite(id) && !getPromotedDefaults().has(id);
}

export function getSimpleShapeFavorites(): Set<string> {
    try {
        const raw = localStorage.getItem(FAVORITES_KEY);
        if (!raw) return new Set(DEFAULT_FAVORITES);
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return new Set(DEFAULT_FAVORITES);
        const promoted = getPromotedDefaults();
        return new Set(parsed.filter((v): v is string => typeof v === 'string' && !(LEGACY_DEFAULTS.includes(v) && !promoted.has(v))));
    } catch {
        return new Set(DEFAULT_FAVORITES);
    }
}

function persistSimpleShapeFavorites(favorites: Set<string>): void {
    try {
        localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
    } catch { /* best-effort -- a full/blocked localStorage just means favorites aren't remembered */ }
}

export function toggleSimpleShapeFavorite(id: string): Set<string> {
    const favorites = getSimpleShapeFavorites();
    const promoted = getPromotedDefaults();

    // BUG FIX (a grey default starts ALREADY inside `favorites` from the moment it's seeded --
    // checking "is it already favorited" first meant clicking a grey star always hit the
    // remove-branch immediately, never reaching promotion at all): a grey (un-promoted) default's
    // star must be checked FIRST, regardless of its already-favorited status -- clicking it
    // promotes (stays favorited, just turns yellow) rather than removing on this first click.
    if (isDefaultFavorite(id) && !promoted.has(id)) {
        promoted.add(id);
        persistPromotedDefaults(promoted);
        favorites.add(id); // stays favorited -- should already be true, kept explicit for safety
    } else if (favorites.has(id)) {
        // Already yellow (a promoted default, or any non-default favorite) -- normal toggle-off.
        // Un-favoriting a promoted default resets it back to grey/un-promoted too, so re-adding
        // it later starts fresh rather than silently staying "promoted" with no favorite to show.
        favorites.delete(id);
        if (promoted.has(id)) { promoted.delete(id); persistPromotedDefaults(promoted); }
    } else {
        // A genuinely NEW favorite (not a default at all) -- evict the LAST still-grey default
        // (in DEFAULT_FAVORITE_KINDS order) to keep the total favorite count capped at the
        // original default count, per the direct ask.
        favorites.add(id);
        const greyDefaults = DEFAULT_FAVORITES.filter(d => favorites.has(d) && !promoted.has(d));
        const evict = greyDefaults[greyDefaults.length - 1];
        if (evict) favorites.delete(evict);
    }
    persistSimpleShapeFavorites(favorites);
    return favorites;
}

/** ROADMAP 35 ("implement the browsable! and allow this favorite list"): a user-starred set of
 *  smart shape names, persisted per-browser (not per-project -- a favorite shape is equally
 *  useful across every project, same reasoning as `fontPresets.ts`'s `getCustomFontPresets()` /
 *  `LatticeElementForm.tsx`'s `lsGetLEF()`). Surfaced in `SmartShapeForm.tsx`'s search dropdown as
 *  a pinned "Favorites" section above Functions/Lattice, each entry toggleable via a star icon. */

const FAVORITES_KEY = 'smartShapeFavorites';

export function getSmartShapeFavorites(): Set<string> {
    try {
        const raw = localStorage.getItem(FAVORITES_KEY);
        if (!raw) return new Set();
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return new Set();
        return new Set(parsed.filter((v): v is string => typeof v === 'string'));
    } catch {
        return new Set();
    }
}

function persistSmartShapeFavorites(favorites: Set<string>): void {
    try {
        localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
    } catch { /* best-effort -- a full/blocked localStorage just means favorites aren't remembered */ }
}

export function toggleSmartShapeFavorite(name: string): Set<string> {
    const favorites = getSmartShapeFavorites();
    if (favorites.has(name)) favorites.delete(name); else favorites.add(name);
    persistSmartShapeFavorites(favorites);
    return favorites;
}

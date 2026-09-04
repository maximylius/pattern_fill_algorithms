import type { DumbShapeKind } from '../../../types';

/** ROADMAP ("browse option in simple shapes... mark or unmark them as favorites. the favorite
 *  (by default what we currently have) are those that are available in this quick access simple
 *  shapes"): a user-starred set of simple-shape kinds, persisted per-browser -- same pattern as
 *  `SmartShape/smartShapeFavorites.ts`. Determines which kinds show in the toolbar's own
 *  quick-access dumb-shape dropdown; everything (favorited or not) is always browsable through
 *  `BrowseSimpleShapesModal.tsx`. */

const FAVORITES_KEY = 'simpleShapeFavorites';

/** Every kind that exists today -- the default favorite set, matching "by default what we
 *  currently have." Kept here (not re-derived from DUMB_SHAPES in ShapeToolbar.tsx) so this
 *  module has no import-cycle back into the toolbar. */
const DEFAULT_FAVORITES: DumbShapeKind[] = ['circle', 'ellipse', 'rectangle', 'square', 'triangle-eq', 'triangle-right', 'lozenge'];

export function getSimpleShapeFavorites(): Set<DumbShapeKind> {
    try {
        const raw = localStorage.getItem(FAVORITES_KEY);
        if (!raw) return new Set(DEFAULT_FAVORITES);
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return new Set(DEFAULT_FAVORITES);
        return new Set(parsed.filter((v): v is DumbShapeKind => typeof v === 'string'));
    } catch {
        return new Set(DEFAULT_FAVORITES);
    }
}

function persistSimpleShapeFavorites(favorites: Set<DumbShapeKind>): void {
    try {
        localStorage.setItem(FAVORITES_KEY, JSON.stringify([...favorites]));
    } catch { /* best-effort -- a full/blocked localStorage just means favorites aren't remembered */ }
}

export function toggleSimpleShapeFavorite(kind: DumbShapeKind): Set<DumbShapeKind> {
    const favorites = getSimpleShapeFavorites();
    if (favorites.has(kind)) favorites.delete(kind); else favorites.add(kind);
    persistSimpleShapeFavorites(favorites);
    return favorites;
}

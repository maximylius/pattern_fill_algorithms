import type { ShapeId, ShapesDict } from '../../../types';

export interface UseShapeVisibilityTogglesArgs {
    shapes: ShapesDict;
    hiddenShapeIds: Set<ShapeId>;
    setHiddenShapeIds: (updater: Set<ShapeId> | ((prev: Set<ShapeId>) => Set<ShapeId>)) => void;
    unlockedGroupIds: Set<ShapeId>;
    setUnlockedGroupIds: (updater: Set<ShapeId> | ((prev: Set<ShapeId>) => Set<ShapeId>)) => void;
}

/** Per-shape/all-shapes visibility and group-lock toggles for `ShapesList.tsx`'s own eye/lock
 *  icons. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction item -- pick up
 *  opportunistically whenever a self-contained cluster is found). */
export function useShapeVisibilityToggles(args: UseShapeVisibilityTogglesArgs) {
    const { shapes, hiddenShapeIds, setHiddenShapeIds, unlockedGroupIds, setUnlockedGroupIds } = args;

    const toggleGroupUnlock = (id: ShapeId) => {
        setUnlockedGroupIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const toggleAllVisibility = () => {
        const allIds = Object.keys(shapes);
        const allHidden = allIds.length > 0 && allIds.every(id => hiddenShapeIds.has(id));
        setHiddenShapeIds(allHidden ? new Set() : new Set(allIds));
    };

    const toggleAllGroupLock = () => {
        const groupIds = Object.entries(shapes)
            .filter(([, s]) => s.shapeInstance.rings.length > 1 && s.shapeClass !== 'smart-shape')
            .map(([id]) => id);
        const allLocked = groupIds.every(id => !unlockedGroupIds.has(id));
        setUnlockedGroupIds(allLocked ? new Set(groupIds) : new Set());
    };

    const toggleShapeVisibility = (id: ShapeId) => {
        setHiddenShapeIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    return { toggleGroupUnlock, toggleAllVisibility, toggleAllGroupLock, toggleShapeVisibility };
}

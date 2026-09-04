import { useEditorStore } from '../../../stores/editorStore';
import type { Point } from '../../../types';

/** ROADMAP ("add a snap to grid mode, you can choose any spacing level"): rounds a freshly
 *  captured drawing/editing point to the nearest multiple of the current snap spacing, a plain
 *  no-op when snapping is off. A non-reactive `getState()` read, not a hook -- called from inside
 *  mousemove/mousedown handlers (useSimpleShapeDrawing.ts, useOutlineVectorPathDrawing.ts, ...),
 *  the same pattern the rest of this codebase already uses for "read the current value at the
 *  moment of an event, don't subscribe" (see P_Shapes.tsx's own zoom/viewBoxCenter comments).
 *  Spacing is in SVG world units (the same space shape coordinates already live in), so a chosen
 *  spacing stays meaningful regardless of the current zoom level. */
export function snapPointToGrid([x, y]: Point): Point {
    const { snapToGrid, snapToGridSpacing, snapToGridOrigin } = useEditorStore.getState();
    if (!snapToGrid || snapToGridSpacing <= 0) return [x, y];
    // ROADMAP ("specify the anchor coordinate (origin of the snap-to-grid grid)"): round relative
    // to the configured origin, not always world (0,0) -- default origin (0,0) reproduces the
    // exact old behavior.
    return [
        Math.round((x - snapToGridOrigin.x) / snapToGridSpacing) * snapToGridSpacing + snapToGridOrigin.x,
        Math.round((y - snapToGridOrigin.y) / snapToGridSpacing) * snapToGridSpacing + snapToGridOrigin.y,
    ];
}

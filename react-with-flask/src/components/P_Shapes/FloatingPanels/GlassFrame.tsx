import type { CSSProperties, ReactNode, MouseEventHandler } from 'react';

/** ROADMAP (direct instruction: "properly finish rework the div structure" + "extract any foreign
 *  logic from any of those frame elements"): the toolbar/header/footer outer-shell + inner-content
 *  div pair used to be hand-duplicated across 3 separate files (`ShapeToolbar.tsx`, `P_Shapes.tsx`,
 *  `ShapeFooter.tsx`) -- functionally correct after the split, but not actually a single source of
 *  truth, so hand-tuning the frame shell meant editing 3 places in sync. This component is that
 *  one place.
 *
 *  Outer element: pure frame geometry -- `glass-chrome glass-chrome-<edge>` (position/clip-path/
 *  backdrop/filter, see glass.css) -- this is the ONLY element `GlassRefractionFilters.tsx`/
 *  `GlassBackdropSync.tsx` query, and its `getBoundingClientRect()` is the TRUE geometry those
 *  files need (see `glassDisplacementMap.ts`'s corner-invariant note for why this must stay the
 *  widened/miter box for header/footer, never a smaller "true content" rect).
 *  Inner element: `glass-frame-content glass-frame-content--<edge>` -- pure content layout (flex
 *  row/column + padding clearing whichever side(s) that edge's own diagonal cut occupies), holds
 *  the actual buttons/tools. `className`/`style` here extend the INNER element only -- the outer
 *  shell has no content-layout concerns to extend. */
import { openToolPanelForButton } from './toolPanelOpeners';

export type GlassFrameEdge = 'toolbar' | 'header' | 'footer';

interface GlassFrameProps {
    edge: GlassFrameEdge;
    onContextMenu?: MouseEventHandler<HTMLDivElement>;
    children: ReactNode;
}

/** No `className`/`style` escape hatch (direct instruction: "extract any foreign logic... you
 *  still reuse those bootstrap out of the box classes") -- every piece's content layout
 *  (justify-content/gap/padding) is a real CSS rule on `.glass-frame-content--<edge>` in glass.css,
 *  not a per-call-site Bootstrap utility class string. If a piece genuinely needs different
 *  layout, that belongs in glass.css, not passed in here. */
export function GlassFrame({ edge, onContextMenu, children }: GlassFrameProps) {
    // ROADMAP (direct instruction: "strip all css... that seems out of your control" + "why do
    // you need to abuse important"): ONLY toolbar's own outer div is a direct child of the
    // Bootstrap `<Row>` -- header/footer's outer div sits inside the `<Col>`, which already
    // cancels its own gutter, so they were never at risk and must NOT get this reset (their own
    // `margin-left` overlap, set in glass.css, needs to keep working normally). react-bootstrap's
    // grid CSS applies gutter padding/margin to `.row > *` generally, not just `.col` elements --
    // toolbar had no such cancellation. An inline style (unlike a plain stylesheet rule,
    // `!important` or not) always wins over any OTHER stylesheet rule regardless of specificity or
    // import order, so zeroing the box model here -- alongside the width this object already sets
    // -- removes that ambient influence for real, with no `!important` and no extra class needed.
    const shellStyle: CSSProperties = edge === 'toolbar'
        ? { margin: 0, padding: 0, border: 0, boxSizing: 'border-box', width: 'var(--glass-chrome-thickness)', flexShrink: 0 }
        : { flexShrink: 0, height: 'var(--glass-chrome-thickness)' };

    return (
        // BUG FIX (found while chasing "not see through" -- confirmed real, though not the actual
        // root cause of that report, which turned out to be `GlassBackdropSync` being commented
        // out in `P_Shapes.tsx`): `.glass-chrome-<edge>` itself carries `filter: drop-shadow(...)`
        // (the "cast a shadow on the svg" feature) -- but that SAME element is also the real
        // ancestor of its own `::before`/`::after` pseudo-elements, which rely on
        // `background-attachment: fixed` for the actual glass backdrop/tint. `filter` on an
        // element makes IT the containing block fixed backgrounds resolve against (the exact same
        // well-documented mechanism already described above for `transform`) -- so the chrome's
        // own backdrop was being computed relative to its own box instead of the viewport. Fixed
        // the same way as the button-socket precedent elsewhere in this file: split the drop-
        // shadow onto a separate, unfiltered OUTER wrapper (`glass-chrome-shadow-<edge>`, glass.css)
        // so `.glass-chrome-<edge>` itself stays filter-free and its pseudo-elements' fixed
        // backgrounds resolve correctly. Geometry is unchanged -- `GlassRefractionFilters.tsx`/
        // `GlassBackdropSync.tsx` still query `.glass-chrome-<edge>` directly, and the wrapper
        // exactly matches its size (no padding/border of its own).
        <div className={`glass-chrome-shadow glass-chrome-shadow-${edge}`} style={{ ...shellStyle, position: 'relative' }} onContextMenu={onContextMenu}
            onDoubleClick={edge === 'toolbar' ? (e) => openToolPanelForButton(e.target) : undefined}>
            <div className={`glass-chrome glass-chrome-${edge}`} style={{ position: 'absolute', inset: 0 }}>
                <div className={`glass-frame-content glass-frame-content--${edge}`}>
                    {children}
                </div>
            </div>
        </div>
    );
}

export default GlassFrame;

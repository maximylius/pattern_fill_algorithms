import { FaLayerGroup, FaListUl, FaObjectGroup, FaSlidersH } from 'react-icons/fa';
import { TbGeometry } from 'react-icons/tb';
import { SiJfrogpipelines } from 'react-icons/si';

/** ROADMAP ("add the icons to the bubble and panel title bars"): one shared icon per panel
 *  `kind`, reused for BOTH `FloatingPanel`'s titlebar/bubble AND the toolbar/footer button that
 *  opens it -- so the same glyph identifies a tool everywhere it appears, not just at its
 *  original trigger button. `LatticeIcon`/`PatternIcon`/`ChannelsIcon` are duplicated here (not
 *  imported from `ShapeToolbar.tsx`/`ShapeFooter.tsx`) since those files' own copies are inline,
 *  unexported JSX/local components -- small enough (a few SVG primitives) that a second copy is
 *  simpler than threading an export/re-render dependency between unrelated categories. */

export function LayersIcon() { return <FaLayerGroup />; }
export function ShapesListIcon() { return <FaListUl />; }
export function CombinationIcon() { return <FaObjectGroup />; }
/** Matches `ShapeToolbar.tsx`'s "Smart Shape"/"Shape Module"/text-tool button icons -- the
 *  `shape-edit` panel hosts all 3 sub-views (plus a non-tool "Edit" props view), so its icon
 *  varies by which sub-view is currently active rather than being one fixed glyph. */
export function SmartShapeIcon() { return <TbGeometry />; }
export function ShapeModuleIcon() { return <SiJfrogpipelines />; }
// BUG FIX (direct catch: "the Text module and panel has an 'A' as icon instead of the 'T' from
// the button"): `FaFont` (a generic font-glyph icon, drawn as a stylized "A") never actually
// matched `ShapeToolbar.tsx`'s own Text tool button, which renders a plain serif "T" character --
// matched here exactly instead of a different icon that merely SUGGESTS "text".
export function TextToolIcon() { return <span style={{ fontFamily: 'serif', fontWeight: 700, fontSize: '0.95em', lineHeight: 1 }}>T</span>; }
/** The non-tool "Edit" sub-view (right-click -> Edit) -- not tied to a toolbar button, so no
 *  existing icon to match; a plain sliders/properties glyph reads as "editing this shape's
 *  properties" without implying it's one of the 3 real drawing tools above. */
export function ShapePropsIcon() { return <FaSlidersH />; }

/** Matches `ShapeFooter.tsx`'s own `ChannelsIcon` exactly -- one source node fanning out to 3
 *  bound sinks, depicting "one shared value, several params bind to it". */
export function ChannelsIcon() {
    return (
        <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
            <circle cx="1.6" cy="5" r="1.3" fill="currentColor" />
            <line x1="2.8" y1="4.4" x2="7.2" y2="1.8" stroke="currentColor" strokeWidth="0.6" />
            <line x1="2.8" y1="5" x2="7.2" y2="5" stroke="currentColor" strokeWidth="0.6" />
            <line x1="2.8" y1="5.6" x2="7.2" y2="8.2" stroke="currentColor" strokeWidth="0.6" />
            <circle cx="8.4" cy="1.8" r="1" fill="none" stroke="currentColor" strokeWidth="0.6" />
            <circle cx="8.4" cy="5" r="1" fill="none" stroke="currentColor" strokeWidth="0.6" />
            <circle cx="8.4" cy="8.2" r="1" fill="none" stroke="currentColor" strokeWidth="0.6" />
        </svg>
    );
}

/** Matches `ShapeToolbar.tsx`'s "Background Lattice" tool button icon. */
export function LatticeIcon() {
    return (
        <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
            <rect x="1" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5" />
            <rect x="5" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5" />
            <rect x="1" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5" />
            <rect x="5" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5" />
        </svg>
    );
}

/** Matches `ShapeToolbar.tsx`'s "Create Pattern" tool button icon (3x3 diamond grid, outer 8
 *  bleeding past the viewBox edges so only the center one reads fully intact). */
export function PatternIcon() {
    return (
        <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
            {[1, 5, 9].flatMap((cy) => [1, 5, 9].map((cx) => (
                <polygon key={`${cx}-${cy}`}
                    points={`${cx},${cy - 2.8} ${cx + 2.8},${cy} ${cx},${cy + 2.8} ${cx - 2.8},${cy}`}
                    fill="none" stroke="currentColor" strokeWidth="0.6" />
            )))}
        </svg>
    );
}

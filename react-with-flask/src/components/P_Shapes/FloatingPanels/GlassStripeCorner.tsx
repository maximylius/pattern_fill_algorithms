import { computeCornerStripes, stripeColor, type CornerId } from './glassStripeMath';

interface GlassStripeCornerProps {
    /** Which corner of the parent this traces -- parent must be `position: relative` (or similar)
     *  since this renders as an absolutely-positioned overlay pinned to that corner. */
    corner: CornerId;
    /** Radius of the rounded corner, in px -- matches whatever `border-radius` this corner would
     *  otherwise have (e.g. `--glass-panel-radius`/`--glass-chrome-radius`). */
    radius: number;
    /** How many flat facets approximate the quarter-circle curve. */
    stripeCount?: number;
    /** Base tint of the two edges this corner bridges (e.g. the panel's own body tint for both,
     *  or two different chrome tints for a corner blending two different surfaces) -- stripes
     *  blend from `edgeAColor` (sweep=0, the "top" side) to `edgeBColor` (sweep=1, the "side"). */
    edgeAColor?: [number, number, number];
    edgeBColor?: [number, number, number];
    strokeWidth?: number;
}

const CORNER_POSITION: Record<CornerId, React.CSSProperties> = {
    'top-right': { top: 0, right: 0 },
    'top-left': { top: 0, left: 0 },
    'bottom-right': { bottom: 0, right: 0 },
    'bottom-left': { bottom: 0, left: 0 },
};

/** ROADMAP ("divide our rectangle into the fully flat parts... have the rounded edges by having
 *  multiple stripes with increasingly steep angles" + "color each stripe based on the side its on
 *  and its orientation"): renders a rounded corner as real faceted DOM stripes (an SVG overlay)
 *  instead of relying on `border-radius`'s smooth curve -- each stripe is a straight chord of the
 *  approximated quarter-circle, colored by blending the two edges it bridges (by how far around
 *  the sweep it sits) and lit via a Lambertian brightness against the app's standard top-left key
 *  light (see `glassStripeMath.ts`). Purely a visual overlay for now -- it draws ON TOP of
 *  whatever `border-radius` the real element already has, it doesn't yet replace the underlying
 *  clip; a later pass can flatten the real corner (clip-path) to match once the stripe look is
 *  agreed on. */
export default function GlassStripeCorner({
    corner, radius, stripeCount = 10,
    // BUG FIX (reported live via screenshot: stripes invisible against the panel's own white-ish
    // background): equal edge colors gave zero blend variation, and the old brightness formula
    // only ever lightened toward white -- on an already-white/light panel that's imperceptible.
    // Distinct edge tones (a light glass-blue vs. near-white) plus `stripeColor`'s new
    // darken-below-midpoint behavior give real, visible contrast regardless of backdrop.
    edgeAColor = [214, 232, 255], edgeBColor = [255, 255, 255],
    strokeWidth = 3,
}: GlassStripeCornerProps) {
    const stripes = computeCornerStripes(radius, stripeCount, corner);
    // Local coords have (0,0) at the circle's OWN center, which sits `radius` px inset from the
    // true corner point on both axes -- an SVG viewBox centered there needs that same inset baked
    // into its own placement so the stripes land exactly on the real rounded corner.
    const size = radius * 2;
    return (
        <svg
            width={size} height={size}
            viewBox={`${-radius} ${-radius} ${size} ${size}`}
            style={{ position: 'absolute', ...CORNER_POSITION[corner], pointerEvents: 'none', zIndex: 2 }}
            aria-hidden="true"
        >
            {stripes.map((s, i) => (
                <line
                    key={i}
                    x1={s.x0} y1={s.y0} x2={s.x1} y2={s.y1}
                    stroke={stripeColor(edgeAColor, edgeBColor, s.sweep, s.brightness)}
                    strokeWidth={strokeWidth}
                    strokeLinecap="round"
                />
            ))}
        </svg>
    );
}

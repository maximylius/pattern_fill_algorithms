/** "Liquid Glass" faceted-corner math (ROADMAP discussion: "divide our rectangle into the fully
 *  flat parts... have the rounded edges by having multiple stripes with increasingly steep
 *  angles" + a physical eye/light model on top). Shared by every `GlassStripeCorner` instance so
 *  the same geometry/shading rules apply everywhere a rounded glass corner is faceted into real
 *  DOM stripes instead of a plain CSS `border-radius` curve.
 *
 *  A corner's quarter-circle (radius `r`) is divided into `count` flat chord segments ("stripes"),
 *  swept from the FLAT-TOP tangent point (phi=0, tangent to one adjacent edge) to the
 *  FLAT-SIDE tangent point (phi=90deg, tangent to the other adjacent edge). Each stripe gets:
 *   - its own two endpoints (for drawing a straight `<line>`),
 *   - a `sweep` fraction 0..1 (how far around the curve it sits) driving a colorA->colorB blend
 *     between the two edges it bridges,
 *   - a Lambertian `brightness` against a fixed "top-left" key light, driving a highlight/shadow
 *     tint layered on top of that blend. */

export interface Stripe {
    x0: number; y0: number; x1: number; y1: number; // local coords, origin at the corner's own circle center
    sweep: number;     // 0 (flat-top edge) .. 1 (flat-side edge)
    brightness: number; // 0..1, Lambertian against the key light
}

export type CornerId = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

// Key light convention matching the rest of the app's glass bevels (GLASS_MOCKUP.html's own
// "key light top-left, fill light bottom-right" two-light-source rule) -- azimuth/elevation in
// degrees, expressed once here rather than re-derived per corner.
const LIGHT_AZIMUTH_DEG = 35; // how far around from straight-on, toward the left
const LIGHT_ELEVATION_DEG = 55; // how high above the surface plane

function lightVector() {
    const az = (LIGHT_AZIMUTH_DEG * Math.PI) / 180;
    const el = (LIGHT_ELEVATION_DEG * Math.PI) / 180;
    return {
        x: -Math.sin(az) * Math.cos(el),
        y: -Math.sin(el), // screen Y grows downward, "up" toward the light is negative Y
        z: Math.cos(az) * Math.cos(el),
    };
}

/** Per-corner sign flips so the SAME sweep parametrization (phi: 0=up, 90deg=right) works for all
 *  four corners of a rectangle -- e.g. `top-left` mirrors horizontally (its flat side points left,
 *  not right), `bottom-right` mirrors vertically, etc. */
const CORNER_SIGN: Record<CornerId, { sx: number; sy: number }> = {
    'top-right': { sx: 1, sy: -1 },
    'top-left': { sx: -1, sy: -1 },
    'bottom-right': { sx: 1, sy: 1 },
    'bottom-left': { sx: -1, sy: 1 },
};

/** Computes `count` stripes tracing one rounded corner of radius `r`, local coordinates (0,0 =
 *  the circle's own center, i.e. `r` px inset from the true corner point on both axes). */
export function computeCornerStripes(r: number, count: number, corner: CornerId): Stripe[] {
    const { sx, sy } = CORNER_SIGN[corner];
    const L = lightVector();
    const stripes: Stripe[] = [];
    for (let i = 0; i < count; i++) {
        const phi0 = (i / count) * (Math.PI / 2);
        const phi1 = ((i + 1) / count) * (Math.PI / 2);
        const phiMid = (phi0 + phi1) / 2;

        // phi=0 -> straight up (tangent to the "top" edge); phi=90deg -> straight right (tangent
        // to the "side" edge) -- BEFORE per-corner sign flips.
        const x0 = sx * r * Math.sin(phi0), y0 = sy * -r * Math.cos(phi0);
        const x1 = sx * r * Math.sin(phi1), y1 = sy * -r * Math.cos(phi1);

        // Outward surface normal at the stripe's midpoint, same sign convention as its position.
        const nx = sx * Math.sin(phiMid);
        const ny = sy * -Math.cos(phiMid);
        const nz = 0.55; // a rounded corner still bulges toward the viewer even mid-sweep

        const len = Math.hypot(nx, ny, nz);
        const brightness = Math.max(0, (nx * L.x + ny * L.y + nz * L.z) / len);

        stripes.push({ x0, y0, x1, y1, sweep: phiMid / (Math.PI / 2), brightness });
    }
    return stripes;
}

/** Blends two hex/rgb color strings by `t` (0=colorA, 1=colorB), then pushes the result toward a
 *  bright highlight OR a dim shadow depending on `brightness` (0.5 = neutral, the plain blend;
 *  above lightens toward white, below darkens toward the shadow tone) -- used to turn each
 *  stripe's (sweep, brightness) pair into one CSS color.
 *  BUG FIX (reported live: default white-to-white stripes were invisible against a white-ish
 *  panel): the old version only ever LIGHTENED toward white, so with equal edge colors and any
 *  background lighter than mid-grey, every stripe read as "very slightly whiter white" -- i.e.
 *  invisible. Real glass has both a highlight AND a shadow side; darkening the low-brightness half
 *  gives the faceted edge actual visible contrast regardless of what's behind it. */
export function stripeColor(colorA: [number, number, number], colorB: [number, number, number], t: number, brightness: number): string {
    const base = [0, 1, 2].map((i) => colorA[i] + (colorB[i] - colorA[i]) * t);
    const b = Math.max(0, Math.min(1, brightness));
    const lit = base.map((c) => {
        if (b >= 0.5) {
            const k = (b - 0.5) * 2; // 0..1
            return Math.round(c + (255 - c) * k);
        }
        const k = (0.5 - b) * 2; // 0..1
        return Math.round(c * (1 - k * 0.55)); // darken toward ~45% of original, never full black
    });
    return `rgb(${lit[0]}, ${lit[1]}, ${lit[2]})`;
}

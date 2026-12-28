/** Real glass refraction, position-aware (direct ask: "the real glass distortion is the main
 *  effect we need... the exact location is also important because the angle at which we look at
 *  a pixel depends on the relative position on the screen -- our view is centered on screen
 *  center... applying a uniform zoom is problematic especially over larger areas").
 *
 *  A flat CSS `transform`/background-position zoom is ONE number for an entire element -- correct
 *  only at that element's own center, increasingly wrong toward its edges once the element is
 *  large, since the true viewing angle (and therefore the true displacement) depends on each
 *  PIXEL's own distance from screen-center, not the element's. The real fix is a continuously-
 *  varying per-pixel displacement, which is exactly what SVG's `feDisplacementMap` computes --
 *  fed by a displacement map image whose RED channel encodes each pixel's own X displacement and
 *  GREEN channel its Y displacement, both derived from that pixel's real distance from
 *  screen-center via the same angle math used elsewhere in this glass system.
 *
 *  KEY INSIGHT (direct confirmation): "we build this only once and the svg can change underneath
 *  it but the pixel transformation stays the same" -- the map only depends on GEOMETRY (viewport
 *  size, screen-center position, this element's own on-screen rect), never on the actual canvas
 *  CONTENT, so it's built once on mount/resize and stays valid no matter how much the underlying
 *  SVG (`--glass-backdrop`) itself changes from panning/zooming/editing. The STRENGTH of the
 *  effect (tied to eye distance / glass height / refractive index) is kept as a separate,
 *  cheaply-live-tunable `feDisplacementMap scale` attribute rather than baked into the map image,
 *  so retuning it never requires regenerating the map. */

/** ROADMAP discussion ("the rounded roof of our frame... at the very edge the shapes meets its
 *  true shape... can we apply custom rules for the rounded edges"): a SECOND positional effect,
 *  independent of the screen-center-relative bend above -- near the frame's own TRUE outer edge,
 *  the glass cross-section thins to nothing, so a ray grazing that edge barely bends regardless
 *  of viewing angle. Rather than a second displacement map/filter, this collapses into the SAME
 *  one: the (dx, dy) this function already computes IS the full per-pixel displacement vector, so
 *  multiplying it by an edge-attenuation factor (1 in the band's interior, fading to 0 exactly at
 *  the true edge) before encoding bakes both effects into one map, one `feDisplacementMap`, one
 *  `scale` -- no second filter needed (confirmed via direct discussion: two effects that both
 *  ultimately manifest as one resultant vector per pixel compose by simple multiplication, not by
 *  chaining two filter stages -- and specifically, this multiplies onto the already-computed SHIFT
 *  `(px - centerX)`, not onto the raw pixel position `px` itself, so the shift shrinks toward zero
 *  as the attenuation factor drops toward zero, regardless of how large the un-attenuated shift
 *  would otherwise have been at that x).
 *
 *  CORRECTED (direct catch, first generation): only ONE edge of a chrome piece is a real
 *  "glass thins to nothing" boundary -- for header that's its BOTTOM edge (canvas-facing); its
 *  LEFT/RIGHT ends are miter SEAMS against toolbar/the window edge, a completely different kind
 *  of boundary already handled by the clip-path corner geometry, not a rounded bevel. The first
 *  version's `min` over all 4 rect-edge distances wrongly faded near those seams too, which is
 *  exactly why the effect read as strongly x-position-dependent (large near-canvas-edge shift on
 *  the side of the piece farthest from screen-center, since THAT side's un-attenuated shift was
 *  already huge, and the seam-driven attenuation there wasn't actually small enough to fully hide
 *  it) instead of uniformly small all along the true canvas-facing edge. Fixed: attenuation now
 *  depends on distance to that ONE edge only, via `canvasEdge`. */
/** Nominal CSS px per physical cm (96 CSS px/inch / 2.54 cm/inch) -- the same "unzoomed 96dpi"
 *  assumption implicit everywhere else cm values already feed this glass system
 *  (`computeDerivedZoom`/`computeDisplacementScale` treat cm as a plain heuristic input with no
 *  pixel conversion at all) -- here we genuinely need cm and px in the same space (the parallax
 *  projection below mixes physical depth/offset in cm with an on-screen distance that then has to
 *  line up with `rect`'s own real CSS px), so this is the one place that conversion has to exist. */
export const PX_PER_CM = 96 / 2.54;

/** ROADMAP (direct correction: "the wall determination... i dont see that the problem is with
 *  using the full function including all parameters. think of it like a fixed header: first the
 *  wall, then over the wall we add the round edge" + earlier: "it just has zero displacement at
 *  its very edge towards the svg... its visual footprint is bigger than the footprint of the
 *  wall... did you understand that?"):
 *
 *  A naive top-down projection makes a purely vertical wall have ZERO screen footprint -- wrong,
 *  because the eye isn't directly overhead, it's a real point at distance D (cm, straight out from
 *  the screen) offset by L (cm) along this edge's own axis. A physical point at horizontal reach X
 *  (cm, into the panel from the true edge) and depth Z (cm, how far the glass protrudes toward the
 *  viewer) projects, via the eye, onto the screen plane at apparent distance
 *  `(D*X - L*Z) / (D - Z)` from the true edge (which always projects to exactly 0, X=Z=0). For a
 *  pure wall (X=0, Z=z rising from 0 to wallHeightCm) this is `-L*z/(D-z)` -- nonzero and growing
 *  with z, even though the wall itself never moves in X: parallax alone gives it real screen
 *  width, which is the effect being modeled here.
 *
 *  Physical stacking (direct ask): the wall occupies the bottom `wallHeightCm` of the panel's
 *  physical height (X=0 throughout, purely vertical); ABOVE it (still stacked toward the viewer,
 *  not sideways) sits a quarter-circle rounded bevel of radius `roundHeightCm`, parametrized by
 *  angle phi from 0 (tangent vertical, matching the wall) to 90deg (tangent horizontal, matching
 *  the flat top): `X(phi) = R*(1-cos(phi))`, `Z(phi) = wallHeightCm + R*sin(phi)`. Attenuation
 *  (how much of the flat top's own lens effect shows) is `1 - cos(phi)` -- 0 at the wall junction,
 *  1 at the flat-top junction -- so it's the arc's own angle, not screen distance, that determines
 *  how "flat-top-like" a point behaves; screen distance only tells us WHICH phi we're looking at,
 *  via the same projection formula (inverted numerically below -- kept in its exact, un-approximated
 *  form throughout per direct instruction, no small-Z linearization). */
function apparentDistCm(xCm: number, zCm: number, lateralOffsetCm: number, eyeDistanceCm: number): number {
    return (eyeDistanceCm * xCm - lateralOffsetCm * zCm) / (eyeDistanceCm - zCm);
}

/** ROADMAP (direct ask: "a formula that tells us for each pixel what the angle of its surface
 *  is... combine that angle and location... to create the correct displacement" + "through how
 *  much glass the light travels"): a physical surface point -- how far above the screen it sits
 *  (`zCm`, the actual glass THICKNESS a ray travels through at this point) and which direction its
 *  surface faces, as a unit vector split into the component along this edge's own "outward" axis
 *  (toward the true edge -- 1 for the wall, fading to 0 at the flat top) and along Z (0 for the
 *  wall, 1 at the flat top). Replaces the old scalar `atten` -- direction now varies continuously
 *  with position instead of only magnitude fading against a fixed flat-top vector. */
interface SurfacePoint {
    zCm: number;
    /** How far the arc has reached AWAY from the true edge, along the outward axis (cm) -- 0
     *  throughout the wall (it never moves off X=0), `R*(1-cos phi)` through the rounded band.
     *  Needed to reconstruct the surface point's TRUE outward-axis position (direct ask: "the
     *  angle on the wall is dependent on whether the wall is close to the center or close to the
     *  corners... know the exact... angle of the glass at any given point, dont shortcut
     *  anything"). */
    reachCm: number;
    normalOutward: number;
    normalZ: number;
}

interface EdgeProfile {
    wallPx: number;
    falloffPx: number;
    /** `distCm` -- apparent screen distance (cm) from the true edge -- valid for any value from 0
     *  up to (not including) `falloffPx/PX_PER_CM`; the flat top itself (dist >= falloffPx) is
     *  handled separately by the caller, since it needs no bisection at all (constant surface). */
    surfaceForDistCm: (distCm: number) => SurfacePoint;
}

/** `edgeOffsetCm` -- how far the eye sits (cm, along this edge's own outward axis) from the TRUE
 *  edge itself. ROADMAP (direct ask: "it should all be fully derived from the 3d logic: we know
 *  where the eye sits... dont shortcut anything"): this used to be a manually-tuned constant (a
 *  Test Panel slider) -- now always DERIVED by the caller from real geometry (the piece's own true
 *  edge position minus the eye's own position, both relative to the window center this whole glass
 *  system already measures everything from), never a free-standing tunable. */
export function buildEdgeProfile(wallHeightCm: number, roundHeightCm: number, eyeDistanceCm: number, edgeOffsetCm: number): EdgeProfile {
    const R = Math.max(0, roundHeightCm);
    const wallDistCm = Math.abs(apparentDistCm(0, wallHeightCm, edgeOffsetCm, eyeDistanceCm));
    const falloffDistCm = Math.abs(apparentDistCm(R, wallHeightCm + R, edgeOffsetCm, eyeDistanceCm));

    // PROPER RAY-SURFACE INTERSECTION (direct ask: "do the proper ray surface intersection
    // pipeline... trace the ray through the pixel and see what it hits, by its angle we know which
    // of the 3 segments we have to compare it against"): ALL THREE segments (wall, rounded arc,
    // flat-top) are now tested as equal candidates for where the SAME ray (eye -> this exact
    // screen pixel) actually intersects the real cross-section, picking whichever is genuinely
    // hit FIRST (nearest the eye) -- flat-top used to be decided separately, by a threshold on the
    // pixel's own screen distance, BEFORE ever reaching this function (see `computeSurfaceGeometry`
    // below, now fixed to stop doing that). Every segment is a direct closed-form solve -- wall and
    // flat-top are literally straight lines, and the rounded arc is a circle (center (R,
    // wallHeightCm), radius R -- eliminate phi from X=R(1-cos),Z=wallHeightCm+R*sin and that's
    // exactly the circle equation), so intersecting a LINE against a CIRCLE is one quadratic
    // formula -- no bisection, no sampling, no search anywhere in this function anymore.
    const surfaceForDistCm = (distCm: number): SurfacePoint => {
        // The ray from eye=(edgeOffsetCm, eyeDistanceCm) through screen-point=(distCm, 0), as a
        // straight LINE in (outward X, depth Z) space: a point (X,Z) lies on it exactly when
        // `X = edgeOffsetCm + (distCm-edgeOffsetCm)*(D-Z)/D` -- simplifies to `X = distCm - k*Z`
        // with `k = (distCm-edgeOffsetCm)/D` (verified: X(0)=distCm, X(D)=edgeOffsetCm, matching
        // the screen point and the eye respectively).
        const k = (distCm - edgeOffsetCm) / eyeDistanceCm;
        const xOnRayAtZ = (zCm: number): number => distCm - k * zCm;

        // FIXED PRIORITY, not a Z-comparison (direct correction: "by construction and the choice
        // of our viewpoint it hits only one surface. if there is ever ambiguity its clear that
        // first the wall, then round edge, then flat top is hit"): the profile is one single,
        // monotonically-rising surface (wall -> round -> flat, strictly increasing outward reach
        // and height) seen from one eye, so a real ray hits it exactly once -- any candidate that
        // ALSO validates on a later segment is numerical noise near a shared boundary, not a
        // second real intersection. So check wall first and return immediately if valid; only
        // fall through to round, then flat, if the earlier segment has no valid hit. (Within the
        // round arc's own up-to-2 roots specifically, occlusion is real and meaningful -- a convex
        // arc genuinely can be crossed twice by one line -- so those two stay resolved by nearest-
        // to-eye, i.e. largest z, same as before; it's only the cross-segment ordering that's now
        // a fixed priority instead of a comparison.)

        // Wall segment: X=0 for z in [0, wallHeightCm] -- direct solve (0 = distCm - k*z).
        if (Math.abs(k) > 1e-12) {
            const z = distCm / k;
            // BUG FIX (direct catch: "our algorithm has inverted the walls such that their inner
            // side faces the canvas" -- confirmed by re-deriving the arc's normal below from first
            // principles: the true outward normal points toward DECREASING dist (toward/past the
            // true edge, over the canvas), not increasing dist (into the glass interior). The wall
            // is the arc's own X=0 limit, so it takes the same sign.
            if (z >= 0 && z <= wallHeightCm) return { zCm: z, reachCm: 0, normalOutward: -1, normalZ: 0 };
        }

        // Rounded arc: circle (X-R)^2 + (Z-wallHeightCm)^2 = R^2 intersected with X = distCm-k*Z.
        // Substituting gives a plain quadratic in Z: a*Z^2 + b*Z + c = 0, up to 2 real roots (a
        // line meets a circle at most twice) -- both checked for validity (z in the arc's own
        // height range, reach in [0,R]); among any that validate, nearest-to-eye (largest z) wins.
        if (R > 0) {
            const c0 = R - distCm; // R - X(Z=0)
            const a = k * k + 1;
            const b = 2 * c0 * k - 2 * wallHeightCm;
            const c = c0 * c0 + wallHeightCm * wallHeightCm - R * R;
            const disc = b * b - 4 * a * c;
            if (disc >= 0) {
                const sqrtDisc = Math.sqrt(disc);
                const arcCandidates: SurfacePoint[] = [];
                for (const z of [(-b + sqrtDisc) / (2 * a), (-b - sqrtDisc) / (2 * a)]) {
                    if (z < wallHeightCm - 1e-9 || z > wallHeightCm + R + 1e-9) continue;
                    const x = xOnRayAtZ(z);
                    if (x < -1e-9 || x > R + 1e-9) continue;
                    const clampedX = Math.min(R, Math.max(0, x));
                    const clampedZ = Math.min(wallHeightCm + R, Math.max(wallHeightCm, z));
                    arcCandidates.push({
                        // BUG FIX (same root cause as the wall above): the correct outward normal
                        // for this circle is (point-center)/R -- X-component (clampedX-R)/R, i.e.
                        // negative near the wall (points back over the true edge), rising to 0 at
                        // the flat top. The old `(R-clampedX)/R` was this negated.
                        zCm: clampedZ, reachCm: clampedX,
                        normalOutward: (clampedX - R) / R, normalZ: (clampedZ - wallHeightCm) / R,
                    });
                }
                if (arcCandidates.length > 0) {
                    arcCandidates.sort((a2, b2) => b2.zCm - a2.zCm);
                    return arcCandidates[0];
                }
            }
        }

        // Flat top: X >= R at z = wallHeightCm+R (the flat plateau's own height) -- direct solve,
        // valid only where the ray's own X there actually reaches past the arc's own far edge.
        {
            const zFlat = wallHeightCm + R;
            const xFlat = xOnRayAtZ(zFlat);
            if (xFlat >= R) return { zCm: zFlat, reachCm: xFlat, normalOutward: 0, normalZ: 1 };
        }

        // No valid intersection with any of the 3 segments (distCm outside this profile's own
        // real footprint) -- fall back to whichever end is nearer, rather than an arbitrary default.
        return distCm <= 0
            ? { zCm: 0, reachCm: 0, normalOutward: -1, normalZ: 0 }
            : { zCm: wallHeightCm + R, reachCm: R, normalOutward: 0, normalZ: 1 };
    };

    return { wallPx: wallDistCm * PX_PER_CM, falloffPx: falloffDistCm * PX_PER_CM, surfaceForDistCm };
}

/** CORRECTED (direct catch, first generation): only ONE edge of a chrome piece is a real
 *  "glass thins to nothing" boundary -- for header that's its BOTTOM edge (canvas-facing); its
 *  LEFT/RIGHT ends are miter SEAMS against toolbar/the window edge, a completely different kind
 *  of boundary already handled by the clip-path corner geometry, not a rounded bevel.
 *
 *  ROADMAP (direct correction: "the angle on the wall is dependent on whether the wall is close
 *  to the center or close to the corners... know the exact... height and angle of the glass at
 *  any given point, dont shortcut anything"): a pixel's TRUE 3D surface point is NOT simply
 *  `(px, py, zCm)` -- that would silently assume the along-edge axis (X for header/footer, Y for
 *  toolbar) moves 1:1 with screen position, which only holds for an eye infinitely far away. The
 *  real eye sits at a finite, KNOWN distance, so a point that sticks further toward the viewer
 *  (larger Z) shows MORE parallax spread than one flush with the screen -- exactly the same effect
 *  already modeled for the outward axis (`apparentDistCm`), just previously left uncorrected for
 *  the along-edge axis. This function derives the FULL true 3D point (all 3 axes) + the local
 *  surface normal, with no shortcuts: outward axis for wall/rounded comes directly from the exact
 *  bisected geometry above (edge position minus how far the arc has reached away from it); outward
 *  axis for the flat top, and the along-edge axis for EVERY zone, get the same
 *  `(eyeDistanceCm - zCm) / eyeDistanceCm` perspective correction applied to their raw
 *  screen-position-implied value -- which is why a wall/rounded pixel near a piece's own center
 *  now genuinely differs from one near a corner, at the exact same distance from the true edge.
 *
 *  SETTLED INVARIANT (direct correction, do not re-litigate): the physical cross-section --
 *  chromeHeightCm, wallFraction, the quarter-circle profile -- is ONE uniform shape shared by
 *  every edge of the frame. Given that, there is NO physical degree of freedom left for two
 *  adjacent pieces to legitimately disagree near a shared corner -- unlike an earlier (WRONG)
 *  claim in this codebase's own history that "some disagreement there is physically expected,
 *  like a real compound corner." That claim doesn't hold: with a single uniform profile, a
 *  correct computation would be fully determined and mutually consistent everywhere. The REAL,
 *  currently-unfixed gap is narrower and purely an implementation limitation: each piece models
 *  only ITS OWN one true edge (`canvasEdge`) and treats its other three sides as flat miter seams
 *  -- fine everywhere except exactly at a corner, where the OTHER adjacent piece's true edge is
 *  ALSO physically present and relevant, and this function has no way to know that or blend it
 *  in. That one-edge-per-piece simplification, not any inherent corner complexity, is the actual
 *  source of any corner mismatch. (Future fine-tuning may swap the quarter-circle for a different
 *  profile shape -- whatever it becomes, it still applies identically on every edge, so this
 *  invariant survives that change unchanged.) */
/** ROADMAP (glass buttons: "should also appear as physical objects... and respect the light
 *  sources"): the Snell's-law refraction + propagation-through-glass physics is identical
 *  regardless of WHAT surface shape produced the (normal, true 3D point) pair -- a chrome edge
 *  profile and a button's own rounded-dome profile both just need "given this surface point and
 *  normal, where does the ray actually land". Extracted so `glassButtonMap.ts` reuses the exact
 *  same physics instead of a second, drifting copy. */
export function refractAndPropagate(
    nx: number, ny: number, nz: number,
    trueXcm: number, trueYcm: number, trueZcm: number,
    eyeDistanceCm: number, refractiveIndexN: number,
): { shiftXcm: number; shiftYcm: number; pathLenCm: number } {
    // Incident ray direction, eye -> surface point.
    let dxr = trueXcm - 0, dyr = trueYcm - 0, dzr = trueZcm - eyeDistanceCm;
    const dlen = Math.hypot(dxr, dyr, dzr) || 1;
    dxr /= dlen; dyr /= dlen; dzr /= dlen;

    // Snell's law (vector form, air n=1 -> glass n=refractiveIndexN). `c1` = cos(theta_i); flip
    // the normal if it doesn't face the incident side (keeps the formula correct regardless of
    // the arbitrary sign convention chosen by the caller).
    let nnx = nx, nny = ny, nnz = nz;
    let c1 = -(nnx * dxr + nny * dyr + nnz * dzr);
    if (c1 < 0) { nnx = -nnx; nny = -nny; nnz = -nnz; c1 = -c1; }
    const eta = 1 / Math.max(1e-6, refractiveIndexN);
    const sin2t = eta * eta * (1 - c1 * c1);
    const c2 = Math.sqrt(Math.max(0, 1 - sin2t));
    const rx = eta * dxr + (eta * c1 - c2) * nnx;
    const ry = eta * dyr + (eta * c1 - c2) * nny;
    const rz = eta * dzr + (eta * c1 - c2) * nnz;

    // Propagate the refracted ray from the surface point down through the glass (thickness =
    // `trueZcm`, "how much glass the light travels through") until it reaches the real content
    // plane at Z=0 -- THAT landing spot, compared to the pixel's own naive position, is the true
    // per-pixel displacement.
    const t = Math.abs(rz) > 1e-6 ? -trueZcm / rz : 0;
    return { shiftXcm: t * rx, shiftYcm: t * ry, pathLenCm: Math.abs(t) };
}

function computeSurfaceGeometry(
    px: number, py: number, rectLeft: number, rectTop: number, rectWidth: number, rectHeight: number,
    centerX: number, centerY: number, canvasEdge: CanvasEdge, profile: EdgeProfile,
    eyeDistanceCm: number,
): { nx: number; ny: number; nz: number; trueXcm: number; trueYcm: number; trueZcm: number } {
    const alongEdgeIsX = canvasEdge === 'top' || canvasEdge === 'bottom';
    const outwardX = canvasEdge === 'right' ? 1 : canvasEdge === 'left' ? -1 : 0;
    const outwardY = canvasEdge === 'bottom' ? 1 : canvasEdge === 'top' ? -1 : 0;

    const dist = canvasEdge === 'left' ? px - rectLeft
        : canvasEdge === 'right' ? (rectLeft + rectWidth) - px
        : canvasEdge === 'top' ? py - rectTop
        : (rectTop + rectHeight) - py;

    const edgeAxisCm = canvasEdge === 'bottom' ? (rectTop + rectHeight - centerY) / PX_PER_CM
        : canvasEdge === 'top' ? (rectTop - centerY) / PX_PER_CM
        : canvasEdge === 'right' ? (rectLeft + rectWidth - centerX) / PX_PER_CM
        : (rectLeft - centerX) / PX_PER_CM;

    // BUG FIX (direct catch: "by its angle we know which of the 3 segments we have to compare it
    // against" -- flat-top used to be decided HERE, by a threshold on the pixel's own screen
    // distance, entirely separately from (and before) the wall/arc ray-intersection in
    // `buildEdgeProfile`. Now all 3 segments are equal candidates tested by the SAME ray-
    // intersection there -- this always defers to it, no separate pre-check.
    const s: SurfacePoint = profile.surfaceForDistCm(Math.max(0, dist) / PX_PER_CM);

    const perspectiveFactor = (eyeDistanceCm - s.zCm) / eyeDistanceCm;

    const alongEdgeRawCm = (alongEdgeIsX ? (px - centerX) : (py - centerY)) / PX_PER_CM;
    const alongEdgeTrueCm = alongEdgeRawCm * perspectiveFactor;

    // `s.reachCm` is now populated consistently for ALL 3 zones (0 for wall; the arc's/flat-top's
    // own real outward reach otherwise -- see `buildEdgeProfile`), so ONE formula applies
    // uniformly instead of a separate flat-top-only path.
    const outwardTrueCm = edgeAxisCm - s.reachCm * (alongEdgeIsX ? outwardY : outwardX);

    return {
        nx: -s.normalOutward * outwardX, ny: -s.normalOutward * outwardY, nz: s.normalZ,
        trueXcm: alongEdgeIsX ? alongEdgeTrueCm : outwardTrueCm,
        trueYcm: alongEdgeIsX ? outwardTrueCm : alongEdgeTrueCm,
        trueZcm: s.zCm,
    };
}

/** Which single side of a chrome piece's own rect actually faces the canvas */
export type CanvasEdge = 'left' | 'right' | 'top' | 'bottom';

/** ROADMAP ("a system that lets me know exactly if the change has landed" + direct correction:
 *  "the DOM based arrow cannot tell whether our displacement map has truly updated" + "they must
 *  all have the same source of truth for the arrow direction"): ONE shared table, used by BOTH
 *  the debug patch this file bakes into the actual map pixels (gated on the real SVG filter
 *  pipeline actually repainting) and `GlassRefractionFilters.tsx`'s separate DOM-rendered arrow
 *  (always correct, since it's a plain React render with no filter pipeline to go stale) -- the
 *  two are meant to be compared by eye: if they ever disagree, THAT proves the map didn't
 *  actually repaint, which is the whole point of having two independent indicators instead of
 *  one. Never reorder without updating both consumers. */
export const GLASS_DEBUG_DIRECTIONS: readonly { label: string; dx: number; dy: number }[] = [
    { label: 'UP', dx: 0, dy: -1 },
    { label: 'RIGHT', dx: 1, dy: 0 },
    { label: 'DOWN', dx: 0, dy: 1 },
    { label: 'LEFT', dx: -1, dy: 0 },
];

export function buildDisplacementMapDataUrl(
    rectLeft: number, rectTop: number, rectWidth: number, rectHeight: number,
    centerX: number, centerY: number,
    canvasEdge: CanvasEdge,
    resolution = 96,
  chromeHeightCm = 2,
  wallFraction = 0.5,
   eyeDistanceCm = 80,
   refractiveIndexN = 1.5,
       debugVersion?: number,
    chaosFlatTop = false,
    chaosRounded = false,
    chaosWall = false,
): { url: string; scale: number; maxPathLenCm: number } {
    const aspect = rectWidth > 0 ? rectHeight / rectWidth : 1;
    
    // Fix: Erhöht die Auflösung schmaler Bänder auf mindestens 64px für weiche Verläufe
    let w = Math.max(2, resolution);
    let h = Math.max(2, Math.round(resolution * aspect));
    
    if (rectWidth >= rectHeight && h < 64) {
        h = 64; w = Math.max(2, Math.round(64 / aspect));
    } else if (rectHeight > rectWidth && w < 64) {
        w = 64; h = Math.max(2, Math.round(64 * aspect));
    }

    const wallHeightCm = wallFraction * chromeHeightCm;
    const roundHeightCm = chromeHeightCm - wallHeightCm;
    // Derived, not tunable (direct ask, "dont shortcut anything") -- this piece's own true-edge
    // position, relative to the SAME window center the eye looks straight at.
    const rawEdgeOffsetCm = (canvasEdge === 'bottom' ? (rectTop + rectHeight - centerY)
        : canvasEdge === 'top' ? (rectTop - centerY)
        : canvasEdge === 'right' ? (rectLeft + rectWidth - centerX)
        : (rectLeft - centerX)) / PX_PER_CM;
    // BUG FIX (direct catch: footer's derived scale stayed anomalously small and got WORSE, not
    // better, as wallFraction rose -- unlike toolbar/header. Confirmed via real numbers: header
    // and footer's raw offsets were correctly equal-magnitude/opposite-sign (-5.966 vs +5.966),
    // yet falloffPx differed hugely (13.5 vs 2.0) -- verified by hand-deriving footer's own
    // correct projection formula from scratch, which comes out as `(D*x + L*z)/(D-z)`, NOT
    // `(D*x - L*z)/(D-z)` like `apparentDistCm` (and the whole ray-intersection pipeline reusing
    // it) assumes -- a sign flip on the L term specifically). Root cause: `apparentDistCm`
    // implicitly assumes "local outward reach increases as the relevant global screen coordinate
    // DECREASES" (true for 'right'/'bottom' -- toolbar/header -- which is why those two agreed
    // with each other), but 'top'/'left' (footer here) have the OPPOSITE relationship (reach
    // increases as global coordinate INCREASES), which the raw offset alone doesn't encode. The
    // same +1/-1 convention already exists as `outwardX`/`outwardY` in `computeSurfaceGeometry`
    // below (and correctly self-corrects there) -- applying that identical sign here, to the
    // scalar fed into `buildEdgeProfile`, is what was missing.
    const edgeSign = (canvasEdge === 'right' || canvasEdge === 'bottom') ? 1 : -1;
    const edgeOffsetCm = rawEdgeOffsetCm * edgeSign;
    const profile = buildEdgeProfile(wallHeightCm, roundHeightCm, eyeDistanceCm, edgeOffsetCm);

    const n = w * h;
    const shiftXCache = new Float32Array(n);
    const shiftYCache = new Float32Array(n);
    const nxCache = new Float32Array(n);
    const nyCache = new Float32Array(n);
    const nzCache = new Float32Array(n);
    // ROADMAP (direct ask: "how best make the blur correspond correctly to how much glass a ray
    // travels through"): `t` below is already the exact physical distance the refracted ray
    // travels through the glass before reaching the content plane (rx/ry/rz is a unit vector, so
    // the scalar parameter IS the real path length, not just a projection helper) -- cached here
    // so pass 2 can encode it into the map's otherwise-unused blue channel (previously a flat 128
    // filler with no data), giving the blur filter real per-pixel glass-thickness data for free,
    // no second map/pass needed.
    const pathLenCache = new Float32Array(n);
    let maxAbsShiftCm = 0;
    let maxPathLenCm = 0;
    for (let j = 0; j < h; j++) {
        const py = rectTop + ((j + 0.5) / h) * rectHeight;
        for (let i = 0; i < w; i++) {
            const px = rectLeft + ((i + 0.5) / w) * rectWidth;
            const idx = j * w + i;

            // Full, un-shortcut 3D surface point + normal (direct ask: "know the exact... angle
            // of the glass at any given point, dont shortcut anything" -- see this function's own
            // doc comment for why the along-edge axis needs the same perspective correction the
            // outward axis already had).
            const { nx, ny, nz, trueXcm, trueYcm, trueZcm } = computeSurfaceGeometry(
                px, py, rectLeft, rectTop, rectWidth, rectHeight, centerX, centerY,
                canvasEdge, profile, eyeDistanceCm,
            );

            const { shiftXcm, shiftYcm, pathLenCm } = refractAndPropagate(
                nx, ny, nz, trueXcm, trueYcm, trueZcm, eyeDistanceCm, refractiveIndexN,
            );

            // ATTEMPTED FIX, REVERTED (was aimed at the recurring "shapes reflect on the frame
            // before physically touching it" report): tried adding an outward-axis-only correction
            // for the gap between a pixel's screen distance from the true edge and the surface
            // point's own physical reach. Confirmed LIVE this broke the effect entirely (backdrop
            // fully opaque, filter `scale` jumped from ~10px to ~150-180px) -- the correction turns
            // out to be large across the ENTIRE flat-top zone (which is most of the panel), not
            // just near the edge, because it re-applies the same perspective foreshortening this
            // file's own top doc comment already describes as a SEPARATE, already-handled
            // screen-center-relative effect -- double-counting it, not fixing anything. Reverted to
            // plain `shiftXcm`/`shiftYcm`. The "reflects before touching" issue itself is still
            // open; needs a different, more carefully live-verified approach next time.
            shiftXCache[idx] = shiftXcm;
            shiftYCache[idx] = shiftYcm;
            nxCache[idx] = nx; nyCache[idx] = ny; nzCache[idx] = nz;
            maxAbsShiftCm = Math.max(maxAbsShiftCm, Math.abs(shiftXcm), Math.abs(shiftYcm));
            pathLenCache[idx] = pathLenCm;
            maxPathLenCm = Math.max(maxPathLenCm, pathLenCm);
        }
    }

    // The exact `feDisplacementMap scale` that reconstructs this true max shift with ZERO
    // clipping, using the full 8-bit channel range: decode(255) = scale*0.5 must equal
    // `maxAbsShiftCm * PX_PER_CM` (the real max shift, in px) -- so scale = 2 * that value. Guard
    // against a degenerate all-zero map (e.g. refractiveIndex=1, no shift anywhere) dividing by 0.
    const maxAbsShiftPx = Math.max(1e-6, maxAbsShiftCm * PX_PER_CM);
    const derivedScale = 2 * maxAbsShiftPx;

    // Built as a plain SVG-source data URI (not a canvas raster) -- BUG FIX: the SVG namespace
    // URI was `http://w3.org` (missing the real `/2000/svg` path), which is not a valid SVG
    // namespace at all -- a document using it may fail to parse as SVG, silently breaking
    // `feImage`. Corrected to the real namespace.
    let svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;

    // PASS 2: encode against the TRUE max found above (not an arbitrary, unrelated `maxDist`
    // heuristic) -- every pixel's shift is read back from the pass-1 cache, no recomputation.
    for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
            const idx = j * w + i;
            // BUG FIX (reported live: "our displacement map is inverted... we move a pixel [the
            // wrong way], same problem with up and down"): `feDisplacementMap` PULLS -- per spec,
            // `OUTPUT(x,y) = INPUT(x + scale*(Rval-0.5), y + scale*(Gval-0.5))`, i.e. a positive
            // encoded value samples content FROM further right/down and paints it at the current
            // pixel, which makes the image content appear to shift LEFT/UP, the opposite of what
            // `shiftXcm`/`shiftYcm`'s own physical meaning intends (the true landing spot of a
            // refracted ray -- content should appear to shift TOWARD that computed offset, a PUSH,
            // not away from it). Negated here, once, at the point of encoding -- `shiftXCache`/
            // `shiftYCache` themselves keep their real physical sign (still used unsigned via
            // `maxAbsShiftCm` just above, so this doesn't touch that).
            const dx = -(shiftXCache[idx] * PX_PER_CM) / maxAbsShiftPx;
            const dy = -(shiftYCache[idx] * PX_PER_CM) / maxAbsShiftPx;

            // 8-bit rounding bias: `feDisplacementMap`'s decode is `scale*(C/255-0.5)`, so true
            // zero needs C=127.5 exactly, impossible in 8 bits -- an irreducible +-0.00196
            // normalized bias regardless of base/multiplier choice. Investigated as a possible
            // cause of the reported down-right shift (both alone and combined with the separate,
            // confirmed `linearRGB` gamma-conversion fix in `GlassRefractionFilters.tsx`'s
            // `colorInterpolationFilters="sRGB"`) -- accepted as "good enough" after that fix
            // reduced the visible shift, without conclusively isolating this remainder further.
            let r = Math.max(0, Math.min(255, Math.round(127.5 + dx * 127.5)));
            let g = Math.max(0, Math.min(255, Math.round(127.5 + dy * 127.5)));
            // Blue channel: real per-pixel glass path length, normalized against this map's own
            // true max (0 = no glass traveled, 255 = this piece's own deepest ray) -- an unsigned
            // magnitude, unlike R/G, so no +-0.5 zero-bias needed here.
            const b = Math.max(0, Math.min(255, Math.round((pathLenCache[idx] / Math.max(1e-6, maxPathLenCm)) * 255)));

            // Chaos-zone proof (see the three `chaos*` params' own doc comment) -- zone membership
            // comes straight from the surface normal itself: purely-outward (wall), purely-Z
            // (flat top), or in between (rounded).
            const normalOutwardMag = Math.hypot(nxCache[idx], nyCache[idx]);
            const inWall = normalOutwardMag >= 1;
            const inFlatTop = nzCache[idx] >= 1;
            const inRounded = !inWall && !inFlatTop;
            if ((chaosWall && inWall) || (chaosRounded && inRounded) || (chaosFlatTop && inFlatTop)) {
                r = Math.floor(Math.random() * 256);
                g = Math.floor(Math.random() * 256);
            }

            // Wir zeichnen die Pixel direkt als scharfkantige Vektor-Quadrate
            svgContent += `<rect x="${i}" y="${j}" width="1" height="1" fill="rgb(${r},${g},${b})"/>`;
        }
    }

    // Debug "did this land" patch -- see this function's own `debugVersion` doc comment. Painted
    // AFTER the main grid (last in the SVG source = on top), dead center, a fixed small square
    // pushed HARD in one of `GLASS_DEBUG_DIRECTIONS`' 4 directions based on `debugVersion % 4`.
    if (debugVersion !== undefined) {
        const patchSize = Math.max(4, Math.round(Math.min(w, h) * 0.16));
        const cx = Math.round(w / 2 - patchSize / 2);
        const cy = Math.round(h / 2 - patchSize / 2);
        const EXTREME = 255; // max possible shift in one channel direction -- unmissable, not a subtle nudge
        const dir = GLASS_DEBUG_DIRECTIONS[((debugVersion % GLASS_DEBUG_DIRECTIONS.length) + GLASS_DEBUG_DIRECTIONS.length) % GLASS_DEBUG_DIRECTIONS.length];
        const pr = dir.dx === 0 ? 128 : dir.dx > 0 ? EXTREME : 0;
        const pg = dir.dy === 0 ? 128 : dir.dy > 0 ? EXTREME : 0;
        svgContent += `<rect x="${cx}" y="${cy}" width="${patchSize}" height="${patchSize}" fill="rgb(${pr},${pg},128)"/>`;
    }

    svgContent += `</svg>`;

    // Sicherer, unleserlicher Cache-Bypass via UTF-8 SVG-String-Eskalation
    return { url: 'data:image/svg+xml;utf8,' + encodeURIComponent(svgContent), scale: derivedScale, maxPathLenCm };
}

// REVERTED AGAIN (direct report: "you fucking introduced that same bug again"): disabling the
// debug patch did NOT fix the white-to-grey regression, so the patch was not the (sole) cause --
// ordinary pixels must ALSO be producing shifts large enough to break the backdrop once
// multiplied by a scale this size. Back to 60, the last confirmed-safe value. DO NOT raise this
// again without confirming live first.
export function computeDisplacementScale(
    glassHeightCm: number,
    eyeDistanceCm: number,
    refractiveIndex: number,
    sensitivity = 60,
): number {
    if (eyeDistanceCm <= 0) return 0;
    return Math.max(0, (refractiveIndex - 1) * (glassHeightCm / eyeDistanceCm) * sensitivity);
}

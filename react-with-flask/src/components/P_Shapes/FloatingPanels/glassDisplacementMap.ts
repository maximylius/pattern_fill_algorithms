/** Per-pixel glass refraction map for `feDisplacementMap`: RED encodes each pixel's X shift, GREEN
 *  its Y shift, derived from its true viewing angle (a uniform CSS zoom is only right at an
 *  element's center). The map depends only on GEOMETRY (viewport, screen center, element rect),
 *  never canvas content, so it is built on mount/resize only. Effect strength is a separate live
 *  `feDisplacementMap scale` attribute, so retuning needs no regeneration.
 *
 *  Only ONE edge per chrome piece (`canvasEdge`) is a real "glass thins to nothing" boundary; the
 *  other ends are miter seams handled by clip-path, so attenuation uses that one edge only. */
/** Nominal CSS px per physical cm (96dpi). Needed because the parallax projection below mixes cm
 *  depth/offset with on-screen distance that must line up with `rect`'s CSS px. */
export const PX_PER_CM = 96 / 2.54;

/** Parallax: the eye is a point at distance D (cm) from the screen, offset L (cm) along this edge's
 *  axis. A point at reach X (cm into the panel from the true edge) and depth Z (cm toward the
 *  viewer) projects to apparent distance `(D*X - L*Z) / (D - Z)` from the true edge, so even a
 *  pure wall (X=0) has real screen width.
 *
 *  Profile: the wall occupies the bottom `wallHeightCm` (X=0); above it sits a quarter-circle
 *  bevel of radius `roundHeightCm`: `X(phi) = R*(1-cos(phi))`, `Z(phi) = wallHeightCm + R*sin(phi)`.
 *  Kept exact (no small-Z linearization). */
function apparentDistCm(xCm: number, zCm: number, lateralOffsetCm: number, eyeDistanceCm: number): number {
    return (eyeDistanceCm * xCm - lateralOffsetCm * zCm) / (eyeDistanceCm - zCm);
}

/** A physical surface point: height above the screen (`zCm`, the glass thickness a ray crosses)
 *  and a unit normal split into the "outward" axis component and Z (wall: -1/0, flat top: 0/1). */
interface SurfacePoint {
    zCm: number;
    /** Distance the arc has reached away from the true edge along the outward axis (cm): 0 on the
     *  wall, `R*(1-cos phi)` on the rounded band. */
    reachCm: number;
    normalOutward: number;
    normalZ: number;
}

interface EdgeProfile {
    wallPx: number;
    falloffPx: number;
    /** `distCm` is the apparent screen distance (cm) from the true edge. */
    surfaceForDistCm: (distCm: number) => SurfacePoint;
}

/** `edgeOffsetCm`: eye offset (cm, along this edge's outward axis) from the TRUE edge; always
 *  derived from real geometry by the caller, never a free tunable. */
export function buildEdgeProfile(wallHeightCm: number, roundHeightCm: number, eyeDistanceCm: number, edgeOffsetCm: number): EdgeProfile {
    const R = Math.max(0, roundHeightCm);
    const wallDistCm = Math.abs(apparentDistCm(0, wallHeightCm, edgeOffsetCm, eyeDistanceCm));
    const falloffDistCm = Math.abs(apparentDistCm(R, wallHeightCm + R, edgeOffsetCm, eyeDistanceCm));

    // Ray-surface intersection: the ray (eye -> screen pixel) is tested against wall, rounded arc
    // and flat top, each a closed-form solve (line vs circle = one quadratic); no search.
    const surfaceForDistCm = (distCm: number): SurfacePoint => {
        // The ray in (outward X, depth Z) space: `X = distCm - k*Z`, `k = (distCm-edgeOffsetCm)/D`.
        const k = (distCm - edgeOffsetCm) / eyeDistanceCm;
        const xOnRayAtZ = (zCm: number): number => distCm - k * zCm;

        // Fixed priority wall -> round -> flat, not a Z comparison: the profile is one monotonically
        // rising surface seen from one eye, so a ray hits it once and a later-segment candidate is
        // numerical noise at a shared boundary. Only the arc's up-to-2 roots are real (convex arc
        // can be crossed twice); those resolve nearest-to-eye (largest z).

        // Wall segment: X=0 for z in [0, wallHeightCm] (0 = distCm - k*z).
        if (Math.abs(k) > 1e-12) {
            const z = distCm / k;
            // The outward normal points toward DECREASING dist (over the canvas), not into the
            // glass; the wall is the arc's X=0 limit so it takes the same sign.
            if (z >= 0 && z <= wallHeightCm) return { zCm: z, reachCm: 0, normalOutward: -1, normalZ: 0 };
        }

        // Rounded arc: circle (X-R)^2 + (Z-wallHeightCm)^2 = R^2 with X = distCm-k*Z gives a
        // quadratic in Z; both roots are range-checked and the largest valid z wins.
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
                        // Outward normal is (point-center)/R: X-component negative near the wall,
                        // rising to 0 at the flat top.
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

        // Flat top at z = wallHeightCm+R, valid only where the ray's X there is past the arc (>= R).
        {
            const zFlat = wallHeightCm + R;
            const xFlat = xOnRayAtZ(zFlat);
            if (xFlat >= R) return { zCm: zFlat, reachCm: xFlat, normalOutward: 0, normalZ: 1 };
        }

        // No valid intersection (distCm outside the footprint): fall back to the nearer end.
        return distCm <= 0
            ? { zCm: 0, reachCm: 0, normalOutward: -1, normalZ: 0 }
            : { zCm: wallHeightCm + R, reachCm: R, normalOutward: 0, normalZ: 1 };
    };

    return { wallPx: wallDistCm * PX_PER_CM, falloffPx: falloffDistCm * PX_PER_CM, surfaceForDistCm };
}

/** `computeSurfaceGeometry` below derives a pixel's TRUE 3D surface point: the along-edge axis (and
 *  the flat-top outward axis) get an `(eyeDistanceCm - zCm) / eyeDistanceCm` perspective correction,
 *  since the eye is at finite distance and raised points show more parallax.
 *
 *  Invariant: the cross-section (chromeHeightCm, wallFraction, quarter-circle) is ONE uniform shape
 *  on every edge, so adjacent pieces have no legitimate disagreement at a corner. Any corner
 *  mismatch comes from each piece modeling only its own `canvasEdge` and treating the rest as
 *  flat miter seams.
 *
 *  Snell's-law refraction + propagation through glass; shared with `glassButtonMap.ts` (any
 *  surface point + normal -> where the ray lands). */
export function refractAndPropagate(
    nx: number, ny: number, nz: number,
    trueXcm: number, trueYcm: number, trueZcm: number,
    eyeDistanceCm: number, refractiveIndexN: number,
    originalXcm: number, originalYcm: number,
): { shiftXcm: number; shiftYcm: number; pathLenCm: number } {
    // Ray from the eye through the *output/screen pixel* to the glass surface.
    let dx = trueXcm;
    let dy = trueYcm;
    let dz = trueZcm - eyeDistanceCm;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;

    // The normal is made to face the incoming ray. This removes any dependency on
    // whether the profile stores its outward normal with either sign convention.
    let nnx = nx, nny = ny, nnz = nz;
    let cosI = -(nnx * dx + nny * dy + nnz * dz);
    if (cosI < 0) {
        nnx = -nnx; nny = -nny; nnz = -nnz;
        cosI = -cosI;
    }

    const n = Math.max(1.000001, refractiveIndexN);
    const eta = 1 / n;
    const sin2T = eta * eta * Math.max(0, 1 - cosI * cosI);

    // Total internal reflection should not occur for air -> glass, but keep a
    // safe fallback in case a caller supplies unusual parameters.
    if (sin2T >= 1) {
        return {
            shiftXcm: 0,
            shiftYcm: 0,
            pathLenCm: 0,
        };
    }

    const cosT = Math.sqrt(Math.max(0, 1 - sin2T));
    const rx = eta * dx + (eta * cosI - cosT) * nnx;
    const ry = eta * dy + (eta * cosI - cosT) * nny;
    const rz = eta * dz + (eta * cosI - cosT) * nnz;

    // Continue the refracted ray until it reaches the actual content plane Z=0.
    // IMPORTANT: the displacement is NOT this travel vector. It is the difference
    // between the landing point and the original content point represented by the
    // current output pixel. For n=1 this therefore becomes exactly zero.
    if (rz >= -1e-8) {
        return {
            shiftXcm: 0,
            shiftYcm: 0,
            pathLenCm: 0,
        };
    }

    const t = -trueZcm / rz;
    const landingXcm = trueXcm + t * rx;
    const landingYcm = trueYcm + t * ry;

    return {
        shiftXcm: landingXcm - originalXcm,
        shiftYcm: landingYcm - originalYcm,
        pathLenCm: Math.max(0, t),
    };
}

function computeSurfaceGeometry(
    px: number, py: number, trueRectLeft: number, trueRectTop: number, trueRectWidth: number, trueRectHeight: number,
    centerX: number, centerY: number, canvasEdge: CanvasEdge, profile: EdgeProfile,
    eyeDistanceCm: number,
): { nx: number; ny: number; nz: number; trueXcm: number; trueYcm: number; trueZcm: number } {
    // `trueRect*` is ALWAYS the un-bled box: `dist`/`edgeAxisCm` must be measured from the real
    // edge, not the enlarged loop box, or wall/round pixels get misclassified as flat top.
    const alongEdgeIsX = canvasEdge === 'top' || canvasEdge === 'bottom';
    const outwardX = canvasEdge === 'right' ? 1 : canvasEdge === 'left' ? -1 : 0;
    const outwardY = canvasEdge === 'bottom' ? 1 : canvasEdge === 'top' ? -1 : 0;

    const dist = canvasEdge === 'left' ? px - trueRectLeft
        : canvasEdge === 'right' ? (trueRectLeft + trueRectWidth) - px
        : canvasEdge === 'top' ? py - trueRectTop
        : (trueRectTop + trueRectHeight) - py;

    const edgeAxisCm = canvasEdge === 'bottom' ? (trueRectTop + trueRectHeight - centerY) / PX_PER_CM
        : canvasEdge === 'top' ? (trueRectTop - centerY) / PX_PER_CM
        : canvasEdge === 'right' ? (trueRectLeft + trueRectWidth - centerX) / PX_PER_CM
        : (trueRectLeft - centerX) / PX_PER_CM;

    // Zone (wall/round/flat) is decided solely by the ray intersection in `buildEdgeProfile`.
    const s: SurfacePoint = profile.surfaceForDistCm(Math.max(0, dist) / PX_PER_CM);

    const perspectiveFactor = (eyeDistanceCm - s.zCm) / eyeDistanceCm;

    const alongEdgeRawCm = (alongEdgeIsX ? (px - centerX) : (py - centerY)) / PX_PER_CM;
    const alongEdgeTrueCm = alongEdgeRawCm * perspectiveFactor;

    // `s.reachCm` is populated for all 3 zones, so one formula applies.
    const outwardTrueCm = edgeAxisCm - s.reachCm * (alongEdgeIsX ? outwardY : outwardX);

    // Normal conversion local -> global needs `-outward{X,Y}` (d(outwardTrueCm)/d(reach)). A wrong
    // sign here is hidden at the wall (nz=0) by refractAndPropagate's flip-to-face-ray step but
    // makes the normal/shift jump where nz first becomes nonzero (wall/round seam); the normal must
    // sweep continuously, single-oriented, from wall to flat top.
    return {
        nx: -s.normalOutward * outwardX, ny: -s.normalOutward * outwardY, nz: s.normalZ,
        trueXcm: alongEdgeIsX ? alongEdgeTrueCm : outwardTrueCm,
        trueYcm: alongEdgeIsX ? outwardTrueCm : alongEdgeTrueCm,
        trueZcm: s.zCm,
    };
}

/** Which single side of a chrome piece's own rect actually faces the canvas */
export type CanvasEdge = 'left' | 'right' | 'top' | 'bottom';

/** Shared by the debug patch baked into the map pixels and GlassRefractionFilters' DOM arrow; if
 *  they disagree, the map didn't repaint. Never reorder without updating both. */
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
    // The piece's TRUE (un-bled) box for edge-reference math when rect* above is a bled box the loop
    // sweeps; defaults to the main rect.
    trueRectLeft = rectLeft, trueRectTop = rectTop, trueRectWidth = rectWidth, trueRectHeight = rectHeight,
    // Caps the outward-axis away-from-canvas shift (px) for pieces flush with the window edge, where
    // bleeding can't provide content to sample (a persistent white stripe otherwise). Undefined = no cap.
    maxAwayShiftPx?: number,
): { url: string; scale: number; maxPathLenCm: number } {
    const aspect = rectWidth > 0 ? rectHeight / rectWidth : 1;

    // Narrow bands get at least 64px resolution for smooth gradients.
    let w = Math.max(2, resolution);
    let h = Math.max(2, Math.round(resolution * aspect));

    if (rectWidth >= rectHeight && h < 64) {
        h = 64; w = Math.max(2, Math.round(64 / aspect));
    } else if (rectHeight > rectWidth && w < 64) {
        w = 64; h = Math.max(2, Math.round(64 * aspect));
    }

    const wallHeightCm = wallFraction * chromeHeightCm;
    const roundHeightCm = chromeHeightCm - wallHeightCm;
    // True-edge position (un-bled rect) relative to the window center the eye looks at.
    const rawEdgeOffsetCm = (canvasEdge === 'bottom' ? (trueRectTop + trueRectHeight - centerY)
        : canvasEdge === 'top' ? (trueRectTop - centerY)
        : canvasEdge === 'right' ? (trueRectLeft + trueRectWidth - centerX)
        : (trueRectLeft - centerX)) / PX_PER_CM;
    // `apparentDistCm` assumes outward reach increases as the global coordinate DECREASES (true for
    // 'right'/'bottom'); 'top'/'left' are the opposite, so the offset needs the sign flip or the
    // L term in the projection has the wrong sign (footer's falloff was wildly off).
    const edgeSign = (canvasEdge === 'right' || canvasEdge === 'bottom') ? 1 : -1;
    const edgeOffsetCm = rawEdgeOffsetCm * edgeSign;
    const profile = buildEdgeProfile(wallHeightCm, roundHeightCm, eyeDistanceCm, edgeOffsetCm);

    const n = w * h;
    const shiftXCache = new Float32Array(n);
    const shiftYCache = new Float32Array(n);
    const nxCache = new Float32Array(n);
    const nyCache = new Float32Array(n);
    const nzCache = new Float32Array(n);
    // Real glass path length (refracted ray is a unit vector, so `t` is the distance); encoded into
    // the blue channel in pass 2 for the blur filter.
    const pathLenCache = new Float32Array(n);
    let maxAbsShiftCm = 0;
    let maxPathLenCm = 0;
    // Same outward-axis convention as `computeSurfaceGeometry` (duplicated); used for the
    // `maxAwayShiftPx` clamp below.
    const alongEdgeIsX = canvasEdge === 'top' || canvasEdge === 'bottom';
    const outwardX = canvasEdge === 'right' ? 1 : canvasEdge === 'left' ? -1 : 0;
    const outwardY = canvasEdge === 'bottom' ? 1 : canvasEdge === 'top' ? -1 : 0;
    const maxAwayShiftCm = maxAwayShiftPx !== undefined ? maxAwayShiftPx / PX_PER_CM : undefined;
    for (let j = 0; j < h; j++) {
        const py = rectTop + ((j + 0.5) / h) * rectHeight;
        for (let i = 0; i < w; i++) {
            const px = rectLeft + ((i + 0.5) / w) * rectWidth;
            const idx = j * w + i;

            const { nx, ny, nz, trueXcm, trueYcm, trueZcm } = computeSurfaceGeometry(
                px, py, trueRectLeft, trueRectTop, trueRectWidth, trueRectHeight, centerX, centerY,
                canvasEdge, profile, eyeDistanceCm,
            );

            const originalXcm = (px - centerX) / PX_PER_CM;
            const originalYcm = (py - centerY) / PX_PER_CM;

            let { shiftXcm, shiftYcm, pathLenCm } = refractAndPropagate(
                nx, ny, nz, trueXcm, trueYcm, trueZcm,
                eyeDistanceCm, refractiveIndexN, originalXcm, originalYcm,
            );

            // Only the outward-axis component can point away from canvas, so only it is clamped.
            if (maxAwayShiftCm !== undefined) {
                if (alongEdgeIsX) {
                    const awayCm = -shiftYcm * outwardY; // positive = pointing away from canvas
                    if (awayCm > maxAwayShiftCm) shiftYcm = -maxAwayShiftCm * outwardY;
                } else {
                    const awayCm = -shiftXcm * outwardX;
                    if (awayCm > maxAwayShiftCm) shiftXcm = -maxAwayShiftCm * outwardX;
                }
            }

            // Do NOT add an outward-axis correction for screen-distance vs surface reach here: it
            // double-counts the perspective foreshortening already modeled and blows `scale` up
            // (~10px -> ~150px, backdrop fully opaque).
            shiftXCache[idx] = shiftXcm;
            shiftYCache[idx] = shiftYcm;
            nxCache[idx] = nx; nyCache[idx] = ny; nzCache[idx] = nz;
            maxAbsShiftCm = Math.max(maxAbsShiftCm, Math.abs(shiftXcm), Math.abs(shiftYcm));
            pathLenCache[idx] = pathLenCm;
            maxPathLenCm = Math.max(maxPathLenCm, pathLenCm);
        }
    }

    // Exact `scale` for zero clipping over the full 8-bit range: decode(255) = scale*0.5 = max shift
    // px. Guarded against a degenerate all-zero map (e.g. n=1).
    const maxAbsShiftPx = Math.max(1e-6, maxAbsShiftCm * PX_PER_CM);
    const derivedScale = 2 * maxAbsShiftPx;

    // Plain SVG-source data URI (not a canvas raster); the xmlns must be the full W3C namespace or
    // `feImage` silently fails to parse it.
    let svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;

    // PASS 2: encode against the true max from pass 1.
    for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
            const idx = j * w + i;
            // `feDisplacementMap` PULLS (`OUT(x,y) = IN(x + scale*(R-0.5), ...)`), so the encoded
            // sign is opposite the apparent content motion.
            const dx = (shiftXCache[idx] * PX_PER_CM) / maxAbsShiftPx;
            const dy = (shiftYCache[idx] * PX_PER_CM) / maxAbsShiftPx;

            // 8-bit bias: decode is `scale*(C/255-0.5)`, so true zero needs C=127.5, impossible in
            // 8 bits (irreducible +-0.00196 normalized bias).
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

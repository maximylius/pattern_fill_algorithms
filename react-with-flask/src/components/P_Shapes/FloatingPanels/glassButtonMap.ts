import { PX_PER_CM, buildEdgeProfile, refractAndPropagate } from './glassDisplacementMap';

/** ROADMAP ("let's implement the buttons in the chrome glass... they should also appear as
 *  physical objects that rise above chrome when not pressed and sink into it when pressed... I
 *  think each button has to have its both states pressed and not pressed in the displacement
 *  map"): a button-sized, button-LOCAL version of `glassDisplacementMap.ts`'s wall/round/flat-top
 *  physics -- same Snell's-law refraction (`refractAndPropagate`, shared, not duplicated), same
 *  `buildEdgeProfile` quarter-circle bevel, just applied RADIALLY around a rounded-rect boundary
 *  instead of along one straight chrome edge, since a key cap is a small dome on every side, not
 *  a single long wall.
 *
 *  SIMPLIFICATION (deliberate, not an oversight): the frame's per-pixel model corrects for the
 *  eye NOT sitting dead-center overhead (`computeSurfaceGeometry`'s perspective-corrected
 *  along-edge axis, `apparentDistCm`'s lateral offset) because that matters across a wide screen
 *  edge. A ~40px button is tiny relative to the assumed ~80cm eye distance -- the perspective
 *  difference across its own width is negligible, so this treats the eye as sitting directly
 *  overhead EACH button's own center (`edgeOffsetCm: 0` into `buildEdgeProfile`) and skips the
 *  along-tangent perspective correction entirely. Good enough at this scale; would need revisiting
 *  if buttons ever grow large enough for the difference to actually show. */

interface ButtonSurfacePoint { zCm: number; nx: number; ny: number; nz: number; trueXcm: number; trueYcm: number }

/** Rounded-rect SDF (signed distance, negative = inside) -- gives BOTH the distance from this
 *  pixel to the button's own true boundary (whichever side/corner is nearest) and the outward
 *  direction that boundary point lies in, which together stand in for chrome's single fixed
 *  `canvasEdge` normal -- here the "which way is outward" answer varies continuously with angle
 *  around the rounded rect instead of being one constant per piece. */
function roundedBoxSurface(
    localX: number, localY: number, w: number, h: number, cornerRadiusPx: number,
    profile: ReturnType<typeof buildEdgeProfile>,
): ButtonSurfacePoint {
    const cx = w / 2, cy = h / 2;
    const x = localX - cx, y = localY - cy;
    const hw = w / 2, hh = h / 2;
    const r = Math.min(cornerRadiusPx, hw, hh);
    const qx = Math.abs(x) - (hw - r);
    const qy = Math.abs(y) - (hh - r);
    const outsideX = Math.max(qx, 0), outsideY = Math.max(qy, 0);
    const dOut = Math.hypot(outsideX, outsideY) + Math.min(Math.max(qx, qy), 0) - r;
    const dInwardPx = Math.max(0, -dOut);

    // Outward unit direction -- the REAL gradient of the rounded-box SDF above, region by
    // region (BUG FIX, found live-testing: "each button appears twice... in glass highlight
    // version" -- a chaotic, speckled displacement map right at the rounded corners, confirmed by
    // rendering the map directly. Root cause: this used to approximate outward direction as
    // "from the button's own CENTER through this pixel" -- only actually correct exactly on the
    // diagonal; off-diagonal near a corner, the true outward normal comes from THAT CORNER
    // ARC's own circle center (offset from the button center by (hw-r, hh-r), not the button
    // center itself), so the old approximation was noticeably wrong-angled there, producing
    // wildly incorrect per-pixel refraction directions -- exactly the noisy corner pixels seen in
    // the rendered map, and the likely source of the offset "ghost" duplicate.):
    // - both qx>0 and qy>0 (rounded-corner region): direction is radially outward from THIS
    //   corner's own arc center, i.e. normalize(qx,qy) with each axis' original sign restored.
    // - only qx>0 (left/right straight edge): purely horizontal, sign(x)/0.
    // - only qy>0 (top/bottom straight edge): purely vertical, 0/sign(y).
    // - neither (deep interior): direction toward whichever straight edge is nearer.
    let ux: number, uy: number;
    const signX = x < 0 ? -1 : 1, signY = y < 0 ? -1 : 1;
    if (qx > 0 && qy > 0) {
        const lenQ = Math.hypot(qx, qy) || 1;
        ux = signX * (qx / lenQ); uy = signY * (qy / lenQ);
    } else if (qx > 0) {
        ux = signX; uy = 0;
    } else if (qy > 0) {
        ux = 0; uy = signY;
    } else {
        const distToVertEdge = hw - Math.abs(x), distToHorizEdge = hh - Math.abs(y);
        if (distToVertEdge < distToHorizEdge) { ux = signX; uy = 0; } else { ux = 0; uy = signY; }
    }

    const dCm = dInwardPx / PX_PER_CM;
    const s = profile.surfaceForDistCm(dCm);

    // True 3D point: walk from this pixel OUTWARD by `dInwardPx` to reach the true boundary,
    // then back INWARD (toward center) by the profile's own `reachCm` -- same "boundary point,
    // then how far the arc has reached away from it" construction `computeSurfaceGeometry` uses,
    // just without that function's window-center perspective correction (see this file's own
    // doc comment for why that's dropped at button scale).
    const boundaryXcm = (x + dInwardPx * ux) / PX_PER_CM;
    const boundaryYcm = (y + dInwardPx * uy) / PX_PER_CM;
    const trueXcm = boundaryXcm - s.reachCm * ux;
    const trueYcm = boundaryYcm - s.reachCm * uy;

    return { zCm: s.zCm, nx: s.normalOutward * ux, ny: s.normalOutward * uy, nz: s.normalZ, trueXcm, trueYcm };
}

/** Builds ONE button's displacement map for ONE state (raised or pressed) -- `pressed` scales
 *  `liftHeightCm` down to a shallow residual bevel rather than zero, so a pressed key still reads
 *  as a rounded glass cap flush in its socket, not a flat cutout. Returns `scale` the same way
 *  `buildDisplacementMapDataUrl` does (exact, zero-clipping, derived from this map's own real max
 *  shift) -- the two states generally need DIFFERENT scales, so each is applied to its own
 *  `<feDisplacementMap>` independently, never shared. */
export function buildButtonDisplacementMapDataUrl(
    widthPx: number, heightPx: number, cornerRadiusPx: number,
    liftHeightCm: number, wallFraction: number,
    eyeDistanceCm: number, refractiveIndexN: number,
    pressed: boolean,
    resolution = 48,
    baseGlassHeightCm = 0,
): { url: string; scale: number; maxPathLenCm: number } {
    const w = Math.max(4, Math.round(resolution));
    const h = Math.max(4, Math.round(resolution * (heightPx / Math.max(1, widthPx))));

    // ROADMAP ("sink into it when pressed"): pressed keeps a shallow residual dome (15% of the
    // raised height) rather than going perfectly flat -- a real physical key cap still has SOME
    // thickness/curvature when bottomed out in its socket, it doesn't disappear.
    const PRESSED_FRACTION = 0.15;
    // BUG FIX (direct catch: "the buttons are supposed to be thicker than the glass: their
    // thickness is the glass height + their height when pressed" -- exactly the "0.35cm vs
    // chrome's 2cm" discrepancy this file's own `buttonLiftHeightCmValue` doc comment already
    // flagged as suspicious but never actually fixed): a button key cap sits ON TOP of the chrome
    // glass pane, not instead of it -- its real total thickness a ray travels through is the
    // chrome's own base glass height PLUS however far the cap itself rises above that pane, not
    // the cap's rise alone. `PRESSED_FRACTION` scales only the CAP's own contribution (a pressed
    // key still sits nearly flush, contributing little extra height of its own) -- the base glass
    // pane's thickness doesn't compress just because the cap on top of it is pressed.
    const effectiveLiftCm = baseGlassHeightCm + (pressed ? liftHeightCm * PRESSED_FRACTION : liftHeightCm);
    const wallHeightCm = wallFraction * effectiveLiftCm;
    const roundHeightCm = effectiveLiftCm - wallHeightCm;
    // BUG FIX (reported live: "check our displacement map... that the wall segment displacement
    // converges to zero towards the svg" -- confirmed via direct numeric probe, real bug): a
    // LITERAL `edgeOffsetCm: 0` makes `buildEdgeProfile`'s wall-segment solve (`z = distCm / k`,
    // `k = (distCm - edgeOffsetCm) / eyeDistanceCm`) degenerate into a `0/0` form exactly AT the
    // true edge (`distCm === 0`, where `k` also becomes exactly 0) -- the `Math.abs(k) > 1e-12`
    // guard then treats "no wall segment found here" and falls through to the rounded-arc branch
    // instead, which starts at `z = wallHeightCm` (NOT zero) with a wall-like normal. Net effect:
    // the button's own true boundary reported a nonzero glass thickness there, exactly backwards
    // from "glass thins to nothing at the true edge" (verified broken numerically: thickness at
    // dist=0 was 0.315cm, not 0, and never dipped toward 0 for any dist>0 either). A tiny nonzero
    // offset is enough to escape the degenerate case and restore the same smooth wall->0
    // convergence the frame's own (non-zero-offset) profile already has -- negligible parallax
    // skew at button scale (the whole reason `edgeOffsetCm` was simplified away here in the first
    // place), so this doesn't reintroduce the complexity that simplification avoided.
    const BUTTON_EDGE_OFFSET_EPSILON_CM = 1;
    const profile = buildEdgeProfile(wallHeightCm, roundHeightCm, eyeDistanceCm, BUTTON_EDGE_OFFSET_EPSILON_CM);

    const n = w * h;
    const shiftXCache = new Float32Array(n);
    const shiftYCache = new Float32Array(n);
    // ROADMAP ("i think the buttons are now missing the dispersion per cm glass?" -- correct, this
    // was never actually wired for buttons, only the frame -- see `GlassButtonRefraction.tsx`'s
    // own matching addition): same per-pixel glass path length `glassDisplacementMap.ts` encodes
    // into its own blue channel, so buttons can drive the identical dispersion blur mask.
    const pathLenCache = new Float32Array(n);
    let maxAbsShiftCm = 0;
    let maxPathLenCm = 0;
    for (let j = 0; j < h; j++) {
        const py = ((j + 0.5) / h) * heightPx;
        for (let i = 0; i < w; i++) {
            const px = ((i + 0.5) / w) * widthPx;
            const idx = j * w + i;
            const { zCm, nx, ny, nz, trueXcm, trueYcm } = roundedBoxSurface(px, py, widthPx, heightPx, cornerRadiusPx, profile);
            // BUG FIX (real bug, found chasing "button dispersion has no visible effect"):
            // `refractAndPropagate` takes 10 args -- the last two, `originalXcm`/`originalYcm`
            // (the pixel's own unrefracted content-plane position, see its own doc comment: "the
            // displacement is... the difference between the landing point and the ORIGINAL content
            // point"), were never passed here at all. They came through as `undefined`, so every
            // `shiftXcm`/`shiftYcm` (`landingXcm - undefined`) computed to `NaN` for every single
            // button pixel -- confirmed live (`rgb(NaN,NaN,0)` in the actual generated map data).
            // `pathLenCm` doesn't depend on either arg, which is why the dispersion mask (driven by
            // the blue/path-length channel alone) looked fine while the R/G displacement channels
            // were silently broken -- a real, separate bug from whatever is still hiding the
            // dispersion blend itself. Mirrors `buildDisplacementMapDataUrl`'s own derivation
            // exactly: the pixel's local position relative to the button's own center, in cm.
            const originalXcm = (px - widthPx / 2) / PX_PER_CM;
            const originalYcm = (py - heightPx / 2) / PX_PER_CM;
            const { shiftXcm, shiftYcm, pathLenCm } = refractAndPropagate(nx, ny, nz, trueXcm, trueYcm, zCm, eyeDistanceCm, refractiveIndexN, originalXcm, originalYcm);
            shiftXCache[idx] = shiftXcm;
            shiftYCache[idx] = shiftYcm;
            maxAbsShiftCm = Math.max(maxAbsShiftCm, Math.abs(shiftXcm), Math.abs(shiftYcm));
            pathLenCache[idx] = pathLenCm;
            maxPathLenCm = Math.max(maxPathLenCm, pathLenCm);
        }
    }

    const maxAbsShiftPx = Math.max(1e-6, maxAbsShiftCm * PX_PER_CM);
    const derivedScale = 2 * maxAbsShiftPx;

    let svgContent = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`;
    for (let j = 0; j < h; j++) {
        for (let i = 0; i < w; i++) {
            const idx = j * w + i;
            // BUG FIX (same root cause and fix as `glassDisplacementMap.ts`'s own doc comment --
            // `feDisplacementMap` PULLS from `(x+scale*(R-0.5), y+scale*(G-0.5))`, the opposite
            // direction of what `shiftXcm`/`shiftYcm`'s physical meaning intends): negated here too.
            const dx = -(shiftXCache[idx] * PX_PER_CM) / maxAbsShiftPx;
            const dy = -(shiftYCache[idx] * PX_PER_CM) / maxAbsShiftPx;
            const r = Math.max(0, Math.min(255, Math.round(127.5 + dx * 127.5)));
            const g = Math.max(0, Math.min(255, Math.round(127.5 + dy * 127.5)));
            const b = Math.max(0, Math.min(255, Math.round((pathLenCache[idx] / Math.max(1e-6, maxPathLenCm)) * 255)));
            svgContent += `<rect x="${i}" y="${j}" width="1" height="1" fill="rgb(${r},${g},${b})"/>`;
        }
    }
    svgContent += `</svg>`;

    return { url: 'data:image/svg+xml;utf8,' + encodeURIComponent(svgContent), scale: derivedScale, maxPathLenCm };
}

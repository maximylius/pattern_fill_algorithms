import { PX_PER_CM, refractAndPropagate } from './glassDisplacementMap';

/** Displacement map for a flat water-drop lens (the floating-panel bubble): a shallow spherical cap
 *  on a circular footprint. Unlike a key cap (`glassButtonMap.ts`: flat top, bevelled rim) the
 *  surface is curved everywhere, so the background bends continuously: almost undistorted in the
 *  middle, more and more toward the rim, where the cap thins out to nothing.
 *
 *  Same physics and output encoding as the button maps (shared `refractAndPropagate`, R/G =
 *  displacement, B = glass path length for the dispersion mask), so the same SVG filter graph in
 *  `GlassButtonRefraction.tsx` consumes it unchanged.
 *
 *  Geometry: footprint radius R0 and centre height H. The cap lies on the sphere of radius
 *  Rs = (R0^2 + H^2) / (2H) through the rim and the apex; surface height above the base at radius r
 *  is sqrt(Rs^2 - r^2) - (Rs - H), and the outward
 *  normal there is (x, y, sqrt(Rs^2 - r^2)) / Rs. `refractiveIndexN` is the shared global glass index. The
 *  lens has no base slab under it (unlike a key cap on the chrome pane): its thickness is the cap
 *  height alone, which is exactly 0 at the rim, so it is a smooth drop with no wall. */
/** Height of the drop at its centre, like the key caps' lift (`getButtonLiftHeightCm`). The footprint
 *  radius is ~0.53 cm (20px at 96 dpi), so 0.45 cm is already close to a hemisphere; ~0.25 cm is flat. */
export const DROP_HEIGHT_CM = 0.4;

export function buildDropDisplacementMapDataUrl(
    sizePx: number,
    eyeDistanceCm: number,
    refractiveIndexN: number,
    /** Where the eye's vertical axis meets the screen, relative to this drop's centre (cm): the rays
     *  reach an off-centre drop at an angle, which makes its bend lopsided. */
    eyeOffsetXcm = 0,
    eyeOffsetYcm = 0,
    heightCm = DROP_HEIGHT_CM,
    resolution = 48,
): { url: string; scale: number; maxPathLenCm: number } {
    const pxPerCm = PX_PER_CM;
    const res = Math.max(8, Math.round(resolution));
    const r0Cm = (sizePx / 2) / pxPerCm;
    const capHeightCm = Math.min(heightCm, r0Cm * 0.98);
    // Sphere through the rim circle (radius R0) and the apex (height H): Rs = (R0^2 + H^2) / (2H).
    const sphereRCm = (r0Cm * r0Cm + capHeightCm * capHeightCm) / (2 * capHeightCm);
    const capOffsetCm = sphereRCm - capHeightCm;

    const shiftX = new Float32Array(res * res);
    const shiftY = new Float32Array(res * res);
    const pathLen = new Float32Array(res * res);
    let maxShiftCm = 0, maxPathCm = 0;
    for (let j = 0; j < res; j++) {
        for (let i = 0; i < res; i++) {
            const idx = j * res + i;
            const xCm = (((i + 0.5) / res) - 0.5) * sizePx / pxPerCm;
            const yCm = (((j + 0.5) / res) - 0.5) * sizePx / pxPerCm;
            const rCm = Math.hypot(xCm, yCm);
            if (rCm >= r0Cm) continue;
            const zc = Math.sqrt(Math.max(0, sphereRCm * sphereRCm - rCm * rCm));
            // Cap height only: zero at the rim, so the drop thins smoothly to nothing (no wall).
            const surfaceZCm = zc - capOffsetCm;
            const { shiftXcm, shiftYcm, pathLenCm } = refractAndPropagate(
                xCm / sphereRCm, yCm / sphereRCm, zc / sphereRCm,
                xCm + eyeOffsetXcm, yCm + eyeOffsetYcm, surfaceZCm,
                eyeDistanceCm, refractiveIndexN,
                xCm + eyeOffsetXcm, yCm + eyeOffsetYcm,
            );
            shiftX[idx] = shiftXcm;
            shiftY[idx] = shiftYcm;
            pathLen[idx] = pathLenCm;
            maxShiftCm = Math.max(maxShiftCm, Math.abs(shiftXcm), Math.abs(shiftYcm));
            maxPathCm = Math.max(maxPathCm, pathLenCm);
        }
    }

    const maxShiftPx = Math.max(1e-6, maxShiftCm * pxPerCm);
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${res}" height="${res}" viewBox="0 0 ${res} ${res}">`;
    for (let j = 0; j < res; j++) {
        for (let i = 0; i < res; i++) {
            const idx = j * res + i;
            // Negated: feDisplacementMap pulls from the opposite direction of the physical shift.
            const dx = -(shiftX[idx] * pxPerCm) / maxShiftPx;
            const dy = -(shiftY[idx] * pxPerCm) / maxShiftPx;
            const r = Math.max(0, Math.min(255, Math.round(127.5 + dx * 127.5)));
            const g = Math.max(0, Math.min(255, Math.round(127.5 + dy * 127.5)));
            const b = Math.max(0, Math.min(255, Math.round((pathLen[idx] / Math.max(1e-6, maxPathCm)) * 255)));
            svg += `<rect x="${i}" y="${j}" width="1" height="1" fill="rgb(${r},${g},${b})"/>`;
        }
    }
    svg += `</svg>`;
    return { url: 'data:image/svg+xml;utf8,' + encodeURIComponent(svg), scale: 2 * maxShiftPx, maxPathLenCm: maxPathCm };
}

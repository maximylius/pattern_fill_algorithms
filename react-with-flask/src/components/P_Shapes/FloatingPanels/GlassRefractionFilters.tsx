import { useEffect, useRef, useState } from 'react';
import { buildDisplacementMapDataUrl, buildEdgeProfile, PX_PER_CM, type CanvasEdge } from './glassDisplacementMap';
import { getRefractionScale, GLASS_REFRACTION_SCALE_EVENT, getWallFraction, getChromeHeightCm, getEyeDistanceCm, getRefractiveIndex, getChaosFlatTop, getChaosRounded, getChaosWall, GLASS_EDGE_FALLOFF_EVENT, getDispersionPerCm, GLASS_DISPERSION_EVENT } from './glassZoom';

// Fixed assumed viewport (no live measurement), so geometry is available synchronously at mount.
const ASSUMED_VIEWPORT_WIDTH = 1280;
const ASSUMED_VIEWPORT_HEIGHT = 585;

/** Bump on every edit to this file or `glassDisplacementMap.ts`. Read by a DOM arrow and a patch
 *  baked into the displacement map via the shared `GLASS_DEBUG_DIRECTIONS` table (don't reorder
 *  it); if the two disagree, the SVG filter didn't repaint. */
const GLASS_DEBUG_CODE_VERSION = 8;

/** Per-pixel glass refraction for the chrome frame (math in `glassDisplacementMap.ts`). Mounted
 *  ONCE (P_Shapes.tsx). Every piece uses the identical map call; only `canvasEdge` differs.
 *
 *  Each piece gets its OWN `<filter>` (map cropped to its rect) and sets
 *  `--glass-chrome-refraction: url(#glass-refraction-<piece>)` on its element for
 *  `.glass-chrome::before`.
 *
 *  Chromium quirk: a `<feImage>` doesn't reliably repaint when only its `href` data URI changes,
 *  so each rebuild bumps a `version` used in the `<filter>` React `key` to recreate the DOM node.
 *
 *  Rebuilt on window resize and edge-falloff/dispersion change, never on canvas pan/zoom. `scale`
 *  updates cheaply via `GLASS_REFRACTION_SCALE_EVENT` without a rebuild. */

const CHROME_PIECES: readonly { selector: string; id: string; canvasEdge: CanvasEdge }[] = [
    { selector: '.glass-chrome-toolbar', id: 'glass-refraction-toolbar', canvasEdge: 'right' },
    { selector: '.glass-chrome-header', id: 'glass-refraction-header', canvasEdge: 'bottom' },
    { selector: '.glass-chrome-footer', id: 'glass-refraction-footer', canvasEdge: 'top' },
];

/** One boundary line, precomputed in `rebuild()` (screen px). */
interface DebugLine { vertical: boolean; left: number; top: number; width: number; height: number; color: string }

/** ONE fixed key light (upper-left) for the frame's static bevel shading only; independent of the
 *  refraction eye/glass model. Higher elevation shrinks the XY component so walls of different
 *  orientation shade more similarly. */
const LIGHT_ELEVATION_DEG = 60;
const LIGHT_AZIMUTH_XY = -1 / Math.SQRT2; // upper-left: equal, negative X and Y components
const LIGHT_L = (() => {
    const elevRad = (LIGHT_ELEVATION_DEG * Math.PI) / 180;
    return { x: Math.cos(elevRad) * LIGHT_AZIMUTH_XY, y: Math.cos(elevRad) * LIGHT_AZIMUTH_XY, z: Math.sin(elevRad) };
})();

/** Fixed outward normal of each flat wall plane ('left' is currently unused). */
function wallNormalXY(canvasEdge: CanvasEdge): { x: number; y: number } {
    if (canvasEdge === 'right') return { x: 1, y: 0 };
    if (canvasEdge === 'left') return { x: -1, y: 0 };
    if (canvasEdge === 'bottom') return { x: 0, y: 1 };
    return { x: 0, y: -1 }; // 'top'
}

/** Signed dot product -> CSS overlay color. Near-black hue where only alpha varies (lit -> 0,
 *  shadowed -> bounded dark); no white wash, which would read as an opaque tint. */
function lightOverlayColor(dot: number): string {
    const c = Math.max(-0.7, Math.min(0.7, dot));
    const t = (c + 0.7) / 1.4; // 0 = deepest shadow, 1 = most directly lit
    const MAX_SHADOW_ALPHA = 0.35;
    const alpha = MAX_SHADOW_ALPHA * (1 - t);
    // Lit leans a hair warm, shadowed a hair cool; both stay within a few RGB units of black.
    const r = Math.round(8 + t * 6);
    const g = Math.round(9 + t * 3);
    const b = Math.round(12 - t * 4);
    return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

/** Writes the shading custom properties read by `.glass-chrome::after` in glass.css.
 *  `wallEndPx`/`roundEndPx` come from the same `buildEdgeProfile` result as the debug lines. */
function setShadingVars(
    el: HTMLElement, canvasEdge: CanvasEdge, vertical: boolean,
    rect: DOMRect, wallEndPx: number, roundEndPx: number,
): void {
    const thicknessPx = vertical ? rect.height : rect.width;
    const wallPct = Math.max(0, Math.min(100, (wallEndPx / thicknessPx) * 100));
    const roundEndPct = Math.max(wallPct, Math.min(100, (roundEndPx / thicknessPx) * 100));
    const dir = canvasEdge === 'right' ? 'to left' : canvasEdge === 'left' ? 'to right'
        : canvasEdge === 'bottom' ? 'to top' : 'to bottom';
    const n = wallNormalXY(canvasEdge);
    const wallDot = n.x * LIGHT_L.x + n.y * LIGHT_L.y; // wall normal has no Z component
    const flatDot = LIGHT_L.z; // flat top's normal is pure +Z -- same on every piece
    // The flat top never carries shading; the rounded band fades the wall's hue to transparent.
    // Footer is the exception: its wall is lit more than the flat top, so its band trends to the
    // lit color instead.
    const roundColor = canvasEdge === 'top' ? lightOverlayColor(flatDot) : 'transparent';
    el.style.setProperty('--glass-shade-dir', dir);
    el.style.setProperty('--glass-shade-wall-pct', `${wallPct}%`);
    el.style.setProperty('--glass-shade-round-end-pct', `${roundEndPct}%`);
    el.style.setProperty('--glass-shade-wall-color', lightOverlayColor(wallDot));
    el.style.setProperty('--glass-shade-flat-color', 'transparent');
    el.style.setProperty('--glass-shade-round-color', roundColor);
}

export function GlassRefractionFilters() {
    const [urls, setUrls] = useState<Record<string, string>>({});
    // Per-piece exact `scale` from `buildDisplacementMapDataUrl` (zero clipping, full 8-bit
    // precision); the Test Panel scale event can still override it with a flat value.
    const [derivedScales, setDerivedScales] = useState<Record<string, number>>({});
    // Per-piece max glass path length (cm); times the dispersion-per-cm constant gives max blur.
    const [maxPathLensCm, setMaxPathLensCm] = useState<Record<string, number>>({});
    const [version, setVersion] = useState(0);
    // Ref, not state: `rebuild` is created once and must read the current count.
    const versionRef = useRef(0);
    const [debugLines, setDebugLines] = useState<DebugLine[]>([]);
    const scaleRefs = useRef<Record<string, SVGFEDisplacementMapElement | null>>({});
    const blurRefs = useRef<Record<string, SVGFEGaussianBlurElement | null>>({});

    useEffect(() => {
        const rebuild = () => {
            versionRef.current += 1;
            // Shifts the assumed eye target left; `centerX` feeds every formula identically.
            const VIEWPOINT_OFFSET_X_FRACTION = -0.15;
            const centerX = ASSUMED_VIEWPORT_WIDTH / 2 + VIEWPOINT_OFFSET_X_FRACTION * ASSUMED_VIEWPORT_WIDTH;
            const centerY = ASSUMED_VIEWPORT_HEIGHT / 2;
            const wallFraction = getWallFraction();
            const chromeHeightCm = getChromeHeightCm();
            const eyeDistanceCm = getEyeDistanceCm();
            const refractiveIndexN = getRefractiveIndex();
            const chaosFlatTop = getChaosFlatTop();
            const chaosRounded = getChaosRounded();
            const chaosWall = getChaosWall();
            const nextUrls: Record<string, string> = {};
            const nextScales: Record<string, number> = {};
            const nextMaxPathLens: Record<string, number> = {};
            const nextLines: DebugLine[] = [];
            // Wall/round boundary px (`wallPx`/`falloffPx`) are computed once from the HEADER piece
            // and shared by all three; per-pixel refraction below is still per piece.
            const wallHeightCmShared = wallFraction * chromeHeightCm;
            const roundHeightCmShared = chromeHeightCm - wallHeightCmShared;
            const headerRectForProfile = document.querySelector<HTMLElement>('.glass-chrome-header')?.getBoundingClientRect();
            const sharedEdgeOffsetCm = headerRectForProfile
                ? ((headerRectForProfile.top + headerRectForProfile.height - centerY) / PX_PER_CM) * 1 // canvasEdge 'bottom' -> edgeSign +1
                : 0;
            const sharedProfile = buildEdgeProfile(wallHeightCmShared, roundHeightCmShared, eyeDistanceCm, sharedEdgeOffsetCm);
            for (const { selector, id, canvasEdge } of CHROME_PIECES) {
                const el = document.querySelector<HTMLElement>(selector);
                if (!el) continue;
                const rect = el.getBoundingClientRect();
                if (rect.width <= 0 || rect.height <= 0) continue;
                // Room to shift AWAY from canvas before the window edge; caps the physics itself
                // (see `maxAwayShiftPx` in glassDisplacementMap.ts), e.g. toolbar flush at x=0.
                const outwardIsVertical = canvasEdge === 'top' || canvasEdge === 'bottom';
                const roomTop = rect.top, roomBottom = window.innerHeight - rect.bottom;
                const roomLeft = rect.left, roomRight = window.innerWidth - rect.right;
                const maxAwayShiftPx = outwardIsVertical
                    ? (canvasEdge === 'bottom' ? roomTop : roomBottom)
                    : (canvasEdge === 'right' ? roomLeft : roomRight);
                const firstPass = buildDisplacementMapDataUrl(
                    rect.left, rect.top, rect.width, rect.height, centerX, centerY,
                    canvasEdge, 96, chromeHeightCm, wallFraction, eyeDistanceCm,
                    refractiveIndexN, undefined, chaosFlatTop, chaosRounded, chaosWall,
                    undefined, undefined, undefined, undefined, maxAwayShiftPx,
                );
                // Map is built TWICE: first at the original rect to learn `scale` (sizes the bleed),
                // then at the BLED rect, because feImage stretches the map to the filtered
                // element's whole box and a mismatched grid corrupts every sample.
                // Bleed = max shift + 3*stdDeviation (Gaussian kernel reach, mirrors
                // `applyDispersion`): sampling past painted content reads transparent (grey/white).
                const maxBlurStdDev = getDispersionPerCm() * firstPass.maxPathLenCm;
                const bleedPx = Math.ceil(firstPass.scale / 2 + 3 * maxBlurStdDev);
                // Bleed BOTH outward-axis sides: the wall's large shift points AWAY from the canvas,
                // the flat-top's small shift toward it; unbled samples read as white stripes. Each
                // side is clamped to real room before the window edge (bleeding past it paints a
                // strip, and the backdrop has no content there), hence `maxAwayShiftPx` caps the
                // physics for pieces with little room. The along-edge sides are miter seams handled
                // by clip-path; never bleed them.
                const bleedTop = outwardIsVertical ? Math.max(0, Math.min(bleedPx, roomTop)) : 0;
                const bleedBottom = outwardIsVertical ? Math.max(0, Math.min(bleedPx, roomBottom)) : 0;
                const bleedLeft = outwardIsVertical ? 0 : Math.max(0, Math.min(bleedPx, roomLeft));
                const bleedRight = outwardIsVertical ? 0 : Math.max(0, Math.min(bleedPx, roomRight));
                el.style.setProperty('--glass-chrome-bleed-top', `${bleedTop}px`);
                el.style.setProperty('--glass-chrome-bleed-right', `${bleedRight}px`);
                el.style.setProperty('--glass-chrome-bleed-bottom', `${bleedBottom}px`);
                el.style.setProperty('--glass-chrome-bleed-left', `${bleedLeft}px`);
                // The trailing `trueRect*` args pass the ORIGINAL rect so the true-edge reference
                // stays correct (the enlarged rect would misclassify wall/round pixels as flat-top).
                const built = (bleedTop || bleedRight || bleedBottom || bleedLeft)
                    ? buildDisplacementMapDataUrl(
                        rect.left - bleedLeft, rect.top - bleedTop, rect.width + bleedLeft + bleedRight, rect.height + bleedTop + bleedBottom,
                        centerX, centerY, canvasEdge, 96, chromeHeightCm, wallFraction, eyeDistanceCm,
                        refractiveIndexN, undefined, chaosFlatTop, chaosRounded, chaosWall,
                        rect.left, rect.top, rect.width, rect.height, maxAwayShiftPx,
                    )
                    : firstPass;
                nextUrls[id] = built.url;
                nextScales[id] = built.scale;
                nextMaxPathLens[id] = built.maxPathLenCm;

                const vertical = canvasEdge === 'top' || canvasEdge === 'bottom';
                const profile = sharedProfile;
                // `posFor` matches `computeSurfaceGeometry`'s `dist` sign on every canvasEdge.
                // The wall starts at the true edge (0); `wallPx` = wall end / rounded start;
                // `falloffPx` = rounded end / flat-top start.
                const dTrueEdge = 0;           // orange -- the true canvas edge, wall's own start
                const dWallEnd = profile.wallPx;     // deeppink -- wall ends / rounded band starts
                const dRoundedEnd = profile.falloffPx; // teal -- rounded band ends / flat-top starts
                const posFor = (distFromCanvasEdge: number): number => {
                    if (canvasEdge === 'bottom') return rect.top + rect.height - distFromCanvasEdge;
                    if (canvasEdge === 'top') return rect.top + distFromCanvasEdge;
                    if (canvasEdge === 'right') return rect.left + rect.width - distFromCanvasEdge;
                    return rect.left + distFromCanvasEdge; // 'left'
                };
                // Shading is a decorative overlay (`.glass-chrome::after`), not a second distortion pass.
                setShadingVars(el, canvasEdge, vertical, rect, dWallEnd, dRoundedEnd);
            }
            setUrls(nextUrls);
            setDerivedScales(nextScales);
            setMaxPathLensCm(nextMaxPathLens);
            setDebugLines(nextLines);
            setVersion(versionRef.current);
            for (const { selector, id } of CHROME_PIECES) {
                const el = document.querySelector<HTMLElement>(selector);
                if (el && nextUrls[id]) el.style.setProperty('--glass-chrome-refraction', `url(#${id})`);
            }
        };
        rebuild();
        window.addEventListener('resize', rebuild);
        window.addEventListener(GLASS_EDGE_FALLOFF_EVENT, rebuild);
        // The bleed depends on dispersion, and `applyDispersion` below only updates stdDeviation.
        window.addEventListener(GLASS_DISPERSION_EVENT, rebuild);
        return () => {
            window.removeEventListener('resize', rebuild);
            window.removeEventListener(GLASS_EDGE_FALLOFF_EVENT, rebuild);
            window.removeEventListener(GLASS_DISPERSION_EVENT, rebuild);
        };
    }, []);

    // Manual scale override: must run only on the event, not after every rebuild, or it would
    // overwrite the derived per-piece scale.
    useEffect(() => {
        const applyScale = () => {
            const s = getRefractionScale();
            Object.values(scaleRefs.current).forEach((el) => el?.setAttribute('scale', String(s)));
        };
        window.addEventListener(GLASS_REFRACTION_SCALE_EVENT, applyScale);
        return () => window.removeEventListener(GLASS_REFRACTION_SCALE_EVENT, applyScale);
    }, []);

    // The map's blue channel already holds normalized path length, so only `stdDeviation` changes.
    useEffect(() => {
        const applyDispersion = () => {
            const perCm = getDispersionPerCm();
            for (const { id } of CHROME_PIECES) {
                const maxBlur = perCm * (maxPathLensCm[id] ?? 0);
                blurRefs.current[id]?.setAttribute('stdDeviation', String(maxBlur));
            }
        };
        applyDispersion();
        window.addEventListener(GLASS_DISPERSION_EVENT, applyDispersion);
        return () => window.removeEventListener(GLASS_DISPERSION_EVENT, applyDispersion);
    }, [maxPathLensCm]);

    return (
        <>
            <svg style={{ position: 'fixed', width: 0, height: 0 }} aria-hidden="true">
                <defs>
                    {CHROME_PIECES.map(({ id }) => {
                        const url = urls[id];
                        if (!url) return null;
                        return (
                            <filter key={`${id}-${version}`} id={id} x="-10%" y="-10%" width="120%" height="120%" colorInterpolationFilters="sRGB">
                                {/* eslint-disable-next-line react/no-unknown-property */}
                                <feImage href={url} x="0" y="0" width="100%" height="100%" result={`${id}-map`} />
                                
                                <feComponentTransfer in="SourceGraphic" result="SourceGraphic-boosted">
                                    <feFuncR type="table" tableValues="0.22 0.38 0.53 0.76 1.0"/>
                                    <feFuncG type="table" tableValues="0.22 0.38 0.53 0.76 1.0"/>
                                    <feFuncB type="table" tableValues="0.22 0.38 0.53 0.76 1.0"/>
                                </feComponentTransfer>
                                <feDisplacementMap
                                    ref={(node) => { scaleRefs.current[id] = node; }}
                                    in="SourceGraphic" in2={`${id}-map`}
                                    scale={derivedScales[id] ?? getRefractionScale()}
                                    xChannelSelector="R" yChannelSelector="G"
                                    result={`${id}-displaced`}
                                />
                                <feColorMatrix
                                    in={`${id}-map`} type="matrix"
                                    values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0"
                                    result={`${id}-path-mask`}
                                />
                                <feGaussianBlur
                                    ref={(node) => { blurRefs.current[id] = node; }}
                                    in={`${id}-displaced`} stdDeviation={getDispersionPerCm() * (maxPathLensCm[id] ?? 0)}
                                    result={`${id}-blurred`}
                                />
                                <feComposite in={`${id}-blurred`} in2={`${id}-path-mask`} operator="in" result={`${id}-blurred-masked`} />
                                <feComposite in={`${id}-displaced`} in2={`${id}-path-mask`} operator="out" result={`${id}-sharp-masked`} />
                                <feMerge>
                                    <feMergeNode in={`${id}-sharp-masked`} />
                                    <feMergeNode in={`${id}-blurred-masked`} />
                                </feMerge>
                            </filter>
                        );
                    })}
                </defs>
            </svg>
            {debugLines.map((l, i) => (
                <div key={i} style={{
                    position: 'fixed', left: l.left, top: l.top, width: l.width, height: l.height,
                    background: l.color, zIndex: 100000, pointerEvents: 'none',
                }} />
            ))}
        </>
    );
}

export default GlassRefractionFilters;

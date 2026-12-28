import { useEffect, useRef, useState } from 'react';
import { buildDisplacementMapDataUrl, buildEdgeProfile, PX_PER_CM, type CanvasEdge } from './glassDisplacementMap';
import { getRefractionScale, GLASS_REFRACTION_SCALE_EVENT, getWallFraction, getChromeHeightCm, getEyeDistanceCm, getRefractiveIndex, getChaosFlatTop, getChaosRounded, getChaosWall, GLASS_EDGE_FALLOFF_EVENT, getDispersionPerCm, GLASS_DISPERSION_EVENT } from './glassZoom';

/** ROADMAP (direct catch: "we still need to open the test panel to get the lines to update...
 *  we dont know the true screen size anyway, so why be so precise about it -- just take my
 *  current screen ratio as the normal ratio, dont rely on observing the window size, just assume
 *  it"): dropped the whole "measure the live canvas via `getLiveDrawingSvg`, wait for it to mount/
 *  lay out via a `ResizeObserver`+poll" mechanism -- that machinery existed only to correct for the
 *  navbar/toolbar eating into the window asymmetrically, but chasing that precisely both added
 *  real complexity (the exact bug just fixed: geometry only updated once the Test Panel happened
 *  to fire an unrelated event) and doesn't matter anyway, since the real browser window size
 *  varies per user/session regardless of how precisely any ONE size is measured. A fixed assumed
 *  viewport, synchronously available with zero mount-timing dependency, is simpler and just as
 *  valid a baseline. */
const ASSUMED_VIEWPORT_WIDTH = 1280;
const ASSUMED_VIEWPORT_HEIGHT = 585;

/** ROADMAP ("a system that lets me know exactly if the change has landed" + "if we keep that
 *  arrow in the DOM then we can compare that arrow with the arrow created by the displacement
 *  maps... they must all have the same source of truth for the arrow direction"): bump this by 1
 *  on EVERY future edit to this file or `glassDisplacementMap.ts`. Two independent indicators
 *  both read it, via the ONE shared `GLASS_DEBUG_DIRECTIONS` table (never reorder that without
 *  updating both consumers):
 *   1. A plain DOM arrow (below) -- always correct, since it's an ordinary React render with no
 *      filter pipeline that could go stale.
 *   2. A small patch baked INTO the displacement map's own pixel data (`buildDisplacementMapDataUrl`'s
 *      `debugVersion` param), pushed hard in the same direction -- this one IS gated on the real
 *      SVG filter pipeline actually repainting.
 *  If they ever disagree, that's proof the map/filter didn't repaint -- comparing them is more
 *  reliable than judging the subtle lens effect by eye. (An earlier version tried to composite a
 *  literal green color for #2 via an added `feColorMatrix`/`feMerge` stage -- reverted after it
 *  coincided with a report of the whole page going blank; not worth the risk to debug blind.) */
const GLASS_DEBUG_CODE_VERSION = 8;

/** Real per-pixel glass refraction for the chrome frame's flat surface + rounded edge + wall (see
 *  `glassDisplacementMap.ts` for the full per-pixel math). Mounted ONCE (P_Shapes.tsx, alongside
 *  `GlassBackdropSync`).
 *
 *  ROADMAP (direct ask: "ensure that header, footer and toolbar all follow the exact same logic
 *  except for which of their edges is rounded"): every piece goes through the IDENTICAL
 *  `buildDisplacementMapDataUrl` call below with the IDENTICAL `edgeFalloffFraction`/`wallFraction`
 *  -- `canvasEdge` (from `CHROME_PIECES`) is the only thing that varies per piece, since it's the
 *  only thing that's actually geometrically different between them (which single side is the
 *  real canvas-facing glass edge).
 *
 *  Each chrome piece gets its OWN `<filter>` (own per-pixel map, cropped to that piece's own
 *  on-screen rect -- see `glassDisplacementMap.ts`'s doc comment for why a single shared image
 *  can't just be stretched to fit each box) and writes `--glass-chrome-refraction:
 *  url(#glass-refraction-<piece>)` directly onto that real element, which `glass.css`'s
 *  `.glass-chrome::before` filter chain reads with a `none` fallback.
 *
 *  BUG FIX ("the map sometimes just would not update"): Chromium doesn't reliably repaint a
 *  `<feImage>` when only its `href` attribute changes to a new data URI -- the filter can stay
 *  stale until something else forces a style recalc. Rather than fight that, each rebuild now
 *  bumps a `version` counter used in the `<filter>` element's own React `key` -- a changed `key`
 *  makes React unmount and recreate the actual DOM node (not just update its attribute), which
 *  Chromium is guaranteed to (re)paint fresh, same as any other newly-inserted element.
 *
 *  Rebuilt on WINDOW RESIZE and on an edge-falloff change -- NEVER on canvas pan/zoom, which only
 *  changes `--glass-backdrop`'s CONTENT, not the geometric relationship between viewer and screen
 *  the map encodes. The `scale` attribute (how STRONG the effect reads) is updated separately and
 *  far more cheaply via `GLASS_REFRACTION_SCALE_EVENT` -- no map rebuild needed for that. */

const CHROME_PIECES: readonly { selector: string; id: string; canvasEdge: CanvasEdge }[] = [
    { selector: '.glass-chrome-toolbar', id: 'glass-refraction-toolbar', canvasEdge: 'right' },
    { selector: '.glass-chrome-header', id: 'glass-refraction-header', canvasEdge: 'bottom' },
    { selector: '.glass-chrome-footer', id: 'glass-refraction-footer', canvasEdge: 'top' },
];

/** One boundary line, fully precomputed inside `rebuild()` (real screen px, a plain color string)
 *  -- the render function below does nothing but map this straight to a `<div>` style, no derived
 *  math or switch statements at render time, so there's nothing left to get out of sync with
 *  what `rebuild()` actually measured. */
interface DebugLine { vertical: boolean; left: number; top: number; width: number; height: number; color: string }

/** ROADMAP ("decide on where the light sources shall be positioned... some fixed positions... in
 *  3D space" + "our light does not exactly shine from a 45 degree angle but maybe a 40 degrees"):
 *  ONE fixed key light for the frame's static bevel shading -- upper-left azimuth, `LIGHT_ELEVATION_DEG`
 *  above the screen plane. Deliberately a SEPARATE concept from the mouse-follow specular glint
 *  (`--mouse-x`/`--mouse-y`, `GlassBackdropSync.tsx`) and from the refraction eye/glass model
 *  (`glassDisplacementMap.ts`) -- this light only shades the frame's own flat surfaces, it has
 *  nothing to do with how a ray bends through the glass. */
// ROADMAP (direct follow-up: "the footers wall receive too little shading. make the shading as if
// the light are located a bit higher in z direction... this way the rounded edge shade would be
// reduced a bit and the walls across the 3 pieces are a bit more similarly shaded"): raising the
// elevation shrinks the light's horizontal (XY) component -- the part that makes different wall
// orientations disagree so much (a wall facing toward vs. away from the azimuth) -- while growing
// its Z component (what lights the flat top). Concretely: footer's wall (the one lit brightest at
// 40deg, since it faces up toward the light) had its dot product SHRINK toward the shading
// function's own middle (more visible shading, not less, per that function's own "extremes read as
// nearly transparent" mapping), every wall's dot product moves closer to the others (more similar
// shading across toolbar/header/footer), and the flat top's own dot product grows toward 1 (closer
// to "fully lit" = closer to the low-shading end = a visibly lighter rounded-edge band).
const LIGHT_ELEVATION_DEG = 60;
const LIGHT_AZIMUTH_XY = -1 / Math.SQRT2; // upper-left: equal, negative X and Y components
const LIGHT_L = (() => {
    const elevRad = (LIGHT_ELEVATION_DEG * Math.PI) / 180;
    return { x: Math.cos(elevRad) * LIGHT_AZIMUTH_XY, y: Math.cos(elevRad) * LIGHT_AZIMUTH_XY, z: Math.sin(elevRad) };
})();

/** Each wall is a FLAT plane with a fixed outward normal (no curvature -- that's the rounded
 *  band's job) -- 'right'/'bottom'/'top' cover the 3 real `CHROME_PIECES`; 'left' included for
 *  completeness even though nothing uses it today. */
function wallNormalXY(canvasEdge: CanvasEdge): { x: number; y: number } {
    if (canvasEdge === 'right') return { x: 1, y: 0 };
    if (canvasEdge === 'left') return { x: -1, y: 0 };
    if (canvasEdge === 'bottom') return { x: 0, y: 1 };
    return { x: 0, y: -1 }; // 'top'
}

/** Signed dot product -> a CSS overlay color. REVISED (direct feedback: "we currently apply grey
 *  onto it but its not transparent enough... instead maybe the better way is to work with near
 *  black and not vary the degree of darkness but rather the opacity"): the old version blended
 *  toward WHITE for a lit surface, which is itself an opaque wash sitting on top of the backdrop --
 *  exactly what was making the flat-top/wall shading read as "always a solid tint, can't see
 *  through it" regardless of how faint the color itself was. Single hue now (near-black), ONLY
 *  alpha varies: a lit surface fades toward alpha 0 (genuinely transparent -- the backdrop shows
 *  through almost completely), a shadowed surface fades toward a real but still bounded dark
 *  alpha. No white contribution anywhere in this mapping. */
function lightOverlayColor(dot: number): string {
    const c = Math.max(-0.7, Math.min(0.7, dot));
    const t = (c + 0.7) / 1.4; // 0 = deepest shadow, 1 = most directly lit
    const MAX_SHADOW_ALPHA = 0.35;
    const alpha = MAX_SHADOW_ALPHA * (1 - t);
    // ROADMAP (direct follow-up: "you can let that hue still slightly differ depending on which
    // edge we talk about relative to the light source. but stay close to black"): a lit surface
    // leans a hair WARM (it's catching the key light directly), a shadowed one a hair COOL (only
    // ambient/sky-bounce blue reaches it -- same warm-key/cool-fill convention already used
    // elsewhere in this file) -- both stay within a couple RGB units of true black, this is a
    // hint of tint, not a real color.
    const r = Math.round(8 + t * 6);
    const g = Math.round(9 + t * 3);
    const b = Math.round(12 - t * 4);
    return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

/** Writes the 5 shading custom properties this piece's real DOM element needs -- read by
 *  `.glass-chrome::after`'s ONE shared gradient layer in glass.css (see that rule's own doc
 *  comment). `wallEndPx`/`roundEndPx` come straight from the SAME `buildEdgeProfile` result the
 *  debug lines above already use -- one source of truth for where these boundaries actually are,
 *  same discipline as the rest of this file. */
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
    // CORRECTED (direct catch: "the rounded edge is still allowed a gradual shift in toolbar/
    // header -- but only by lowering the opacity of the dark hue until it's completely faded,
    // meeting the flat top which has no color on it at all... apart from maybe the footer"): the
    // flat top itself never carries any shading overlay -- it's genuinely transparent on every
    // piece, not a separate `lightOverlayColor(flatDot)` tint. The rounded band fades the WALL's
    // own dark hue down to fully transparent by the time it reaches the flat top (same hue
    // throughout, only alpha changes) -- it never shifts toward a brighter/different color.
    // Footer is the one exception: its own wall is already more directly lit than the flat top by
    // this light model (see `wallNormalXY`), so its rounded band keeps trending to that lit color
    // instead of fading to nothing.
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
    // ROADMAP (direct ask: "can we derive what is the maximum displacement we need given our
    // viewpoint and chrome frame properties... then we can use this to set our scale"):
    // `buildDisplacementMapDataUrl` now returns, alongside the map itself, the EXACT `scale` that
    // reconstructs this piece's own true max physical shift with zero clipping and full 8-bit
    // precision (see that function's own doc comment) -- replaces the old approach of normalizing
    // by an arbitrary, unrelated `maxDist` heuristic and hoping a hand-tuned `scale` happened to
    // roughly match. Each piece gets its OWN derived scale (their geometry genuinely differs), set
    // as the `<feDisplacementMap>`'s initial `scale` attribute below. The existing manual
    // `GLASS_REFRACTION_SCALE_EVENT`/Test Panel override (see the second effect below) is left
    // untouched -- it still overwrites with a flat value if a developer explicitly invokes it, same
    // as before this change; only the value used at BUILD time changed.
    const [derivedScales, setDerivedScales] = useState<Record<string, number>>({});
    // ROADMAP (dispersion: "how best make the blur correspond correctly to how much glass a ray
    // travels through"): each piece's own real max glass path length (cm), from
    // `buildDisplacementMapDataUrl`'s `maxPathLenCm` -- multiplied live by the Test Panel's
    // dispersion-per-cm constant to get this piece's own max blur radius (the blue-channel mask
    // interpolates between 0 and this at every pixel, see the `<filter>` JSX below).
    const [maxPathLensCm, setMaxPathLensCm] = useState<Record<string, number>>({});
    const [version, setVersion] = useState(0);
    // Plain counter, not state -- `rebuild` is created once (empty effect deps) and must read the
    // CURRENT count synchronously on every call, not whatever `version` state was at mount time.
    const versionRef = useRef(0);
    const [debugLines, setDebugLines] = useState<DebugLine[]>([]);
    const scaleRefs = useRef<Record<string, SVGFEDisplacementMapElement | null>>({});
    const blurRefs = useRef<Record<string, SVGFEGaussianBlurElement | null>>({});

    useEffect(() => {
        const rebuild = () => {
            versionRef.current += 1;
            // Fixed assumed viewport (see the module-level doc comment above) -- no live
            // measurement, no mount-timing dependency.
            // ROADMAP (direct ask: "if this formula is correct then please move our viewpoint 15%
            // to the left" -- a real experiment now that the geometry is verified consistent):
            // shifts the assumed eye TARGET (the "straight ahead" point every offset/along-edge
            // calculation is measured from) left by 15% of the assumed viewport width -- a
            // genuinely off-center viewpoint, not a relabeling. `centerX` feeds every formula in
            // this file/`glassDisplacementMap.ts` identically, so this one change is enough to
            // move the whole system's assumed eye position.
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
            // ROADMAP (direct ask: "instead I want you to just re-use the same dimensions you
            // calculate for the header for toolbar and footer as well" -- the wall/rounded-edge
            // boundary PX values, `wallPx`/`falloffPx`, used below for the debug lines and the
            // shading gradient split): these only ever depended on `wallHeightCm`/`roundHeightCm`/
            // `eyeDistanceCm` (already shared globals, identical for every piece) and each piece's
            // own `edgeOffsetCm` -- the ONE genuinely per-piece input, derived from that piece's
            // own screen position relative to window center. Computing `edgeOffsetCm` from the
            // HEADER piece specifically, once, and reusing its resulting profile for all three
            // means `wallPx`/`falloffPx` are now the exact same two numbers everywhere -- no
            // per-piece recomputation left. The real per-PIXEL refraction physics
            // (`buildDisplacementMapDataUrl`, called per piece below) is untouched -- this only
            // unifies the boundary markers/shading split, which is what was actually asked for.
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
                const built = buildDisplacementMapDataUrl(
                    rect.left, rect.top, rect.width, rect.height, centerX, centerY,
                    canvasEdge, 96, chromeHeightCm, wallFraction, eyeDistanceCm,
                    refractiveIndexN, undefined, chaosFlatTop, chaosRounded, chaosWall,
                );
                nextUrls[id] = built.url;
                nextScales[id] = built.scale;
                nextMaxPathLens[id] = built.maxPathLenCm;
                // ROADMAP: an earlier version of this bled ONLY the `canvasEdge` side (right for
                // toolbar), reasoning that's the piece's one "real" edge needing filter-sampling
                // margin -- WRONG (direct catch: "i still have that white stripe to the left of
                // the toolbar" after that change moved the problem, didn't fix it). The wall/round
                // profile is built so displacement fades to ZERO right at `canvasEdge` itself
                // (`buildEdgeProfile`: z->0 at dist=0, "glass thins to nothing at its true edge")
                // -- the FULL, non-attenuated flat-top shift lives on the OPPOSITE side (away from
                // canvas, e.g. toolbar's left/window-edge side), which is exactly the side that had
                // zero bleed. Rather than re-guess which single side carries the true max (the
                // per-zone magnitude distribution isn't fully characterized), bleed all 4 sides
                // again -- but sized to this piece's own real derived need (`built.scale / 2`, see
                // `glassDisplacementMap.ts`), not a flat shared guess. Correctness over the
                // (apparently wrong) single-side optimization.
                const bleedPx = `${Math.ceil(built.scale / 2) + 2}px`;
                el.style.setProperty('--glass-chrome-bleed-top', bleedPx);
                el.style.setProperty('--glass-chrome-bleed-right', bleedPx);
                el.style.setProperty('--glass-chrome-bleed-bottom', bleedPx);
                el.style.setProperty('--glass-chrome-bleed-left', bleedPx);

                // ROADMAP (direct ask: "visually mark where the rounding of the edge starts and
                // ends and where the wall starts and ends", colors per direct ask) -- 3 boundary
                // lines per piece, in the SAME px space `rect` already gives us. `wallPx`/
                // `falloffPx` now come from `sharedProfile` (computed ONCE above, from the header
                // piece) instead of a fresh per-piece `buildEdgeProfile` call -- see that variable's
                // own doc comment for why: reused verbatim per direct ask, not recomputed here.
                const vertical = canvasEdge === 'top' || canvasEdge === 'bottom';
                const profile = sharedProfile;
                // VERIFIED (direct ask: "ensure the positions of the [helper] lines are actually
                // correct"): all 3 distances (0, wallPx, falloffPx) come straight from the SAME
                // `buildEdgeProfile` call the real effect uses, and `posFor`'s direction math below
                // matches `computeSurfaceGeometry`'s own `dist` formula sign-for-sign on every
                // `canvasEdge` -- positions confirmed correct. Only the naming here was backwards
                // (fixed): the wall physically STARTS at the true edge itself (dist 0), not at
                // `wallPx` (where it ENDS and the rounded band begins) -- `wallPx` marks
                // wall-end/rounded-start, `falloffPx` marks rounded-end/flat-top-start.
                const dTrueEdge = 0;           // orange -- the true canvas edge, wall's own start
                const dWallEnd = profile.wallPx;     // deeppink -- wall ends / rounded band starts
                const dRoundedEnd = profile.falloffPx; // teal -- rounded band ends / flat-top starts
                const posFor = (distFromCanvasEdge: number): number => {
                    if (canvasEdge === 'bottom') return rect.top + rect.height - distFromCanvasEdge;
                    if (canvasEdge === 'top') return rect.top + distFromCanvasEdge;
                    if (canvasEdge === 'right') return rect.left + rect.width - distFromCanvasEdge;
                    return rect.left + distFromCanvasEdge; // 'left'
                };
                // Marker LENGTH (direct ask: "make the lines reach half way through the screen") --
                // capped against half the WINDOW's own dimension along the marker's long axis (not
                // the piece's own rect), so every piece's markers read the same regardless of how
                // long/short that piece's own rect happens to be. ROOT CAUSE of the earlier
                // "toolbar lines are filled rectangles" report (direct catch): `.glass-chrome-
                // toolbar`'s own left/right padding is baked into its `getBoundingClientRect()`
                // width, so 3 markers spanning that full (padding-included) width, right next to
                // each other in an already-narrow strip, visually merged into one solid block --
                // not a rendering bug in this file. THICKNESS: 0.5px (direct ask).
                // const MARKER_LENGTH_CAP = vertical ? window.innerWidth / 2 : window.innerHeight / 2;
                // const MARKER_THICKNESS = 0.5;
                // const makeLine = (dist: number, color: string): DebugLine => {
                //     const pos = posFor(dist);
                //     return vertical
                //         ? { vertical: true, left: rect.left, top: pos, width: Math.min(rect.width, MARKER_LENGTH_CAP), height: MARKER_THICKNESS, color }
                //         : { vertical: false, left: pos, top: rect.top, width: MARKER_THICKNESS, height: Math.min(rect.height, MARKER_LENGTH_CAP), color };
                // };
                // nextLines.push(makeLine(dRoundedEnd, 'teal'));
                // nextLines.push(makeLine(dWallEnd, 'deeppink'));
                // nextLines.push(makeLine(dTrueEdge, 'orange'));

                // ROADMAP ("make sure all these three components reuse the same logic... maybe
                // walls depending on the orientation get slightly different shadings" + "our light
                // does not exactly shine from a 45 degree angle but maybe a 40 degrees"): ONE
                // shared computation for all 3 pieces (only `canvasEdge`'s fixed wall-normal
                // differs, exactly like the rest of this file) -- writes 5 custom properties onto
                // THIS piece's own real DOM element (same mechanism as the bleed vars just above),
                // which `.glass-chrome::after`'s ONE shared gradient layer in glass.css reads. No
                // per-edge CSS rule duplication -- the shared rule + per-element var values IS the
                // "clean, unified pipeline" fix.
                //
                // Distortion (the SVG displacement map above) stays exactly ONE continuous map per
                // piece, per direct instruction -- this shading layer is a separate, purely
                // decorative overlay on top of it, not a second distortion pass.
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
        // No canvas measurement/ResizeObserver/poll needed any more (see the module-level doc
        // comment on `ASSUMED_VIEWPORT_WIDTH`/`ASSUMED_VIEWPORT_HEIGHT`) -- `rebuild()` only needs
        // to re-run on an actual window resize or a real physical-parameter change, both already
        // covered below.
        rebuild();
        window.addEventListener('resize', rebuild);
        window.addEventListener(GLASS_EDGE_FALLOFF_EVENT, rebuild);
        return () => {
            window.removeEventListener('resize', rebuild);
            window.removeEventListener(GLASS_EDGE_FALLOFF_EVENT, rebuild);
        };
    }, []);

    // BUG FIX (found while restoring the derived scale after the `scale={60}` diagnostic):
    // this used to call `applyScale()` UNCONDITIONALLY every time `urls` changed (i.e. every
    // single rebuild), immediately overwriting whatever the JSX below just set (the real derived
    // per-piece scale) with the flat manual `getRefractionScale()` value (default 6) via a direct
    // `setAttribute` -- meaning the derived-scale feature was likely NEVER actually reaching the
    // real rendered filter, on every rebuild, regardless of what the JSX itself specified. This
    // effect's actual job is a CHEAP manual override when the Test Panel's own scale slider
    // fires -- it should only run in response to that real event, not automatically re-assert
    // itself after every rebuild.
    useEffect(() => {
        const applyScale = () => {
            const s = getRefractionScale();
            Object.values(scaleRefs.current).forEach((el) => el?.setAttribute('scale', String(s)));
        };
        window.addEventListener(GLASS_REFRACTION_SCALE_EVENT, applyScale);
        return () => window.removeEventListener(GLASS_REFRACTION_SCALE_EVENT, applyScale);
    }, []);

    // ROADMAP (dispersion slider): same cheap "live attribute, no map rebuild" tier as the scale
    // effect above -- the map's blue channel already carries each pixel's normalized path length
    // (0..1 of THIS piece's own max), so only the blur's own `stdDeviation` (this piece's own max
    // path length * the tunable per-cm constant) needs to change when the slider moves.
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
                                
                                {/* 
                                  DIE GRADATIONSKURVE (NEU): 
                                  Wir modifizieren die Quell-Grafik ("SourceGraphic") direkt zu Beginn.
                                  Schwarze und dunkle Töne erhalten einen steilen Boost nach oben, 
                                  während mittlere bis helle Töne stabil bleiben und reines Weiß völlig unberührt bleibt.
                                  Das Ergebnis speichern wir im Zwischenergebnis `SourceGraphic-boosted`.
                                */}
                                <feComponentTransfer in="SourceGraphic" result="SourceGraphic-boosted">
                                    <feFuncR type="table" tableValues="0.22 0.38 0.53 0.76 1.0"/>
                                    <feFuncG type="table" tableValues="0.22 0.38 0.53 0.76 1.0"/>
                                    <feFuncB type="table" tableValues="0.22 0.38 0.53 0.76 1.0"/>
                                </feComponentTransfer>

                                <feDisplacementMap
                                    ref={(node) => { scaleRefs.current[id] = node; }}
                                    /* HIER ANGEPASST: Greift nun auf das aufgehellte Bild ("SourceGraphic-boosted") statt auf das originale SourceGraphic zu */
                                    in="SourceGraphic-boosted" in2={`${id}-map`}
                                    scale={derivedScales[id] ?? getRefractionScale()}
                                    xChannelSelector="R" yChannelSelector="G"
                                    result={`${id}-displaced`}
                                />
                                {/* ROADMAP (dispersion... */}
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

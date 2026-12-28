/** "Liquid Glass" per-element zoom -- shared by `GlassBackdropSync.tsx` (chrome frame) and
 *  `FloatingPanel.tsx` (each panel updates ITSELF, see that file's own doc comment for why this
 *  moved out of a global `querySelectorAll` loop: "why the hell are you working with query
 *  selector when i drag a popup window... it should be a draggable react component" -- a panel
 *  already owns a ref to its own DOM node and its own drag rAF loop; there was never a reason for
 *  a separate global effect to go looking for it via the DOM instead of just being told directly). */

export interface GlassScreenRect { left: number; top: number; width: number; height: number; }

/** ROADMAP (direct ask: "floating panels should not be able to overlap the footer nor header" +
 *  later "floating panels shall no longer be allowed to overlap the toolbar"): the one place every
 *  panel-bounds check (drag, resize, `ensurePanelInView`, restored-bounds clamp) reads the header/
 *  footer/toolbar's own REAL current screen extent from -- a live DOM query, same "no cached ref,
 *  just ask the DOM" discipline `GlassRefractionFilters.tsx` already uses for its own chrome-piece
 *  lookups, so it stays correct across a window resize or the chrome height slider without any of
 *  those call sites needing to know why. Falls back to the full viewport (no restriction) when a
 *  piece isn't found/mounted yet -- callers never need a null check of their own. `left` only
 *  guards the toolbar's own right edge -- there's no equivalent right-side chrome piece to clamp
 *  against, so callers that only care about vertical bounds can keep destructuring `{top, bottom}`
 *  and ignore it. */
export function getChromeVerticalBounds(): { top: number; bottom: number; left: number } {
    // The frame of the page being shown: the 2D editor's glass frame, or the 3D editor's blur frame (`chrome3d.css`). Both pages stay mounted, the hidden one's
    // elements measure as nothing, so the first one that is really laid out is taken.
    const visible = (selector: string) => [...document.querySelectorAll(selector)].find(el => el.getBoundingClientRect().height > 0) ?? null;
    const header = visible('.glass-chrome-header, .chrome3d-header');
    const footer = visible('.glass-chrome-footer, .chrome3d-footer');
    const toolbar = visible('.glass-chrome-toolbar, .chrome3d-toolbar');
    const top = header ? header.getBoundingClientRect().bottom : 0;
    const bottom = footer ? footer.getBoundingClientRect().top : (typeof window !== 'undefined' ? window.innerHeight : Infinity);
    const left = toolbar ? toolbar.getBoundingClientRect().right : 0;
    return { top, bottom, left };
}

/** Dispatched on `window` by `GlassBackdropSync` whenever the shared backdrop's screen position
 *  actually changes (canvas pan/zoom) -- NOT every animation frame. Anything that wants to keep
 *  its own zoom in sync with the shared backdrop (without polling) listens for this once. */
export const GLASS_BACKDROP_EVENT = 'glass-backdrop-screen-update';

const zoomLastWritten = new WeakMap<HTMLElement, { x: number; y: number; w: number; h: number }>();

/** Physically-motivated "how much should this surface magnify" derivation (ROADMAP discussion:
 *  "given the average distance to the screen and screen size plus the glass width, can this
 *  enable us to calculate the correct glass morphism?"). NOT a rigorous Snell's-law/thin-lens
 *  derivation -- `n` and the blur amount stay deliberately tunable (agreed: real refractive
 *  index and frost/scattering intensity aren't things screen geometry alone can tell you) -- this
 *  is a simple, honestly-approximate heuristic that ties the zoom amount to the SAME physical
 *  inputs (eye distance, glass height, refractive index) rather than being a bare arbitrary
 *  number: thicker glass, a higher assumed refractive index, or sitting closer to the screen all
 *  increase the apparent magnification, each in the direction real optics would suggest, scaled
 *  by a single tunable sensitivity constant. `screenDiagonalCm` isn't used by this formula yet
 *  (it matters for the FACETED CORNER geometry -- see `glassStripeMath.ts`'s obliqueness angle --
 *  not for this flat-surface zoom), kept as a parameter for that future wiring. */
export function computeDerivedZoom(
    glassHeightCm: number,
    eyeDistanceCm: number,
    refractiveIndex: number,
    sensitivity = 4,
): number {
    if (eyeDistanceCm <= 0) return 1;
    const extra = (refractiveIndex - 1) * (glassHeightCm / eyeDistanceCm) * sensitivity;
    return 1 + Math.max(0, extra);
}

/** Reads a `--glass-*-zoom` custom property from the DOM -- a real (if cheap) style read, so
 *  callers should use this only ONCE (e.g. on mount) and prefer `getChromeZoom`/`getPanelZoom`
 *  (below) for anything read repeatedly. */
export function readZoomFactor(varName: string): number {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue(varName)) || 1;
}

/** BUG FIX (reported live: "the physical model params dont have any visual effect yet"): the
 *  zoom factor used to be read via `readZoomFactor` exactly ONCE per consumer (a deliberate perf
 *  fix -- re-reading via `getComputedStyle` every frame was the earlier lag bug) -- but that also
 *  meant NOTHING ever picked up a later change from the Test Panel's live sliders, since nothing
 *  was listening for it. Fix: a single shared in-memory value per tier, read by consumers via a
 *  plain variable access (cheap, no DOM/style read at all, safe in a hot loop) and updated by
 *  whoever changes the zoom (the Test Panel's sliders) via the setter, which ALSO still writes
 *  the real CSS custom property (so `.floating-panel`/`.glass-chrome`'s own base zoom -- before
 *  any per-element `--glass-zoom-*` override -- stays correct too). Initialized once from
 *  whatever `glass.css` shipped with. */
let chromeZoomValue = typeof document !== 'undefined' ? readZoomFactor('--glass-chrome-zoom') : 1;
let panelZoomValue = typeof document !== 'undefined' ? readZoomFactor('--glass-panel-zoom') : 1;

export function getChromeZoom(): number { return chromeZoomValue; }
export function getPanelZoom(): number { return panelZoomValue; }

/** BUG FIX (reported live: "panel glass height has currently no effect"): `updateElementZoom`
 *  only ever runs from two triggers -- the shared backdrop actually moving, or an active panel
 *  drag. Neither happens just because a Test Panel slider changed the ZOOM FACTOR itself while
 *  everything sits still -- the new factor was stored, but nothing re-applied it to already-open,
 *  stationary surfaces. Fixed by dispatching this event from the setters below so every consumer
 *  (chrome via `GlassBackdropSync`, each panel via `FloatingPanel`) re-runs `updateElementZoom`
 *  immediately using its own ALREADY-CACHED last-known backdrop rect -- no new geometry needed,
 *  this only changes the zoom factor, not the position it's applied around. */
export const GLASS_ZOOM_CHANGED_EVENT = 'glass-zoom-factor-changed';

export function setChromeZoom(v: number) {
    chromeZoomValue = v;
    document.documentElement.style.setProperty('--glass-chrome-zoom', String(v));
    window.dispatchEvent(new Event(GLASS_ZOOM_CHANGED_EVENT));
}
export function setPanelZoom(v: number) {
    panelZoomValue = v;
    document.documentElement.style.setProperty('--glass-panel-zoom', String(v));
    window.dispatchEvent(new Event(GLASS_ZOOM_CHANGED_EVENT));
}

/** The `feDisplacementMap scale` attribute (see `glassDisplacementMap.ts`) -- deliberately NOT a
 *  CSS custom property, since SVG filter-primitive attributes aren't CSS properties at all
 *  (`var()` can't reach them). Consumers listen for this event to update their own
 *  `<feDisplacementMap>` ref's `scale` attribute directly, cheaply, without regenerating the map. */
export const GLASS_REFRACTION_SCALE_EVENT = 'glass-refraction-scale-update';
// REVERTED AGAIN: disabling the debug patch did NOT fix the white-to-grey regression -- this
// value itself (not just the patch) breaks the backdrop at 200. Back to the known-safe 6 until
// the real cause is found; do not raise this again without confirming live first.
let refractionScaleValue = 6;
export function getRefractionScale(): number { return refractionScaleValue; }
export function setRefractionScale(v: number) {
    refractionScaleValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_REFRACTION_SCALE_EVENT, { detail: v }));
}

/** ROADMAP ("say 20% of the total height are part of the rounded edge"): unlike the refraction
 *  SCALE above, this changes the displacement MAP's own pixel data (see
 *  `glassDisplacementMap.ts`'s `edgeFalloffFraction`), not just a cheap filter-primitive
 *  attribute -- so a change here needs a real map rebuild, not just a live attribute write.
 *  `GlassRefractionFilters.tsx` listens for this event and re-runs its own `rebuild()`. */
export const GLASS_EDGE_FALLOFF_EVENT = 'glass-edge-falloff-update';
let edgeFalloffFractionValue = 0.5;
export function getEdgeFalloffFraction(): number { return edgeFalloffFractionValue; }
export function setEdgeFalloffFraction(v: number) {
    edgeFalloffFractionValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

/** ROADMAP ("an additional slider for the ratio of the height where rounding ends and wall
 *  begins" + direct correction: "the first 50% of panel height... is the wall. then we add the
 *  rounded edge to it"): what fraction of the PHYSICAL panel height (`chromeHeightCmValue` below)
 *  is the flat WALL closest to the true edge -- the rest (physically, ABOVE the wall, stacked
 *  toward the viewer) is the quarter-circle rounded bevel. NOT a screen-space px fraction (that
 *  was the earlier, wrong model -- a purely vertical wall has zero footprint in a naive top-down
 *  projection; its real screen footprint comes from parallax, computed in
 *  `glassDisplacementMap.ts`'s `buildEdgeProfile`, not from splitting a px budget directly). Same
 *  needs-a-real-map-rebuild reasoning as the physical params below, so it reuses the SAME
 *  `GLASS_EDGE_FALLOFF_EVENT` rather than adding a second, near-identical event. */
// BUG FIX (reported live: "the proper locations of wall, rounded edge and flat top only get
// traced correctly once i open the test panel"): this default (0.5) silently disagreed with
// `TestPanelContent.tsx`'s own slider, which initialized its LOCAL state to 0.9 (the actually-
// intended value) and only pushed that into this shared value via a mount-time `useEffect` --
// meaning `GlassRefractionFilters.tsx`'s very first build, on `P_Shapes.tsx`'s own mount (well
// before the Settings panel has ever been opened), used this stale 0.5 default instead. Two
// duplicated "defaults" for the same physical input, reconciled only once that OTHER component
// happened to mount -- fixed at the root by making 0.9 the real default here (the single source
// of truth) and having the slider read its OWN initial value from `getWallFraction()` instead of
// a second hardcoded literal, so the two can't drift apart again.
let wallFractionValue = 0.9;
export function getWallFraction(): number { return wallFractionValue; }
export function setWallFraction(v: number) {
    wallFractionValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

/** ROADMAP (direct ask: "the buttons still feel quite different to the rest of the glass... make
 *  the button's wall fraction adjustable individually"): buttons (`glassButtonMap.ts`) used to
 *  share this exact `wallFractionValue`/`getWallFraction()` with the chrome frame -- same 90/10
 *  split applied to a MUCH shorter total height (`getButtonLiftHeightCm` below, 0.35cm vs chrome's
 *  2cm), which is plausibly why they read as visually distinct from the frame despite "the same
 *  physical shape." A separate global so the two can be tuned independently instead of yanking one
 *  slider moving both. Reuses `GLASS_EDGE_FALLOFF_EVENT` -- `GlassButtonRefraction.tsx` already
 *  listens for it (same rebuild-on-physical-param-change tier as the chrome frame). */
let buttonWallFractionValue = 0.9;
export function getButtonWallFraction(): number { return buttonWallFractionValue; }
export function setButtonWallFraction(v: number) {
    buttonWallFractionValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

/** Companion to `buttonWallFractionValue` above -- the button's own total glass thickness/
 *  elevation above the socket when raised (not pressed), previously a hardcoded
 *  `BUTTON_LIFT_HEIGHT_CM` constant in `GlassKey.tsx`. Shared across every button (they're all the
 *  same physical key cap), same "one shared global, not per-instance" precedent as
 *  `buttonWallFractionValue`. */
let buttonLiftHeightCmValue = 0.35;
export function getButtonLiftHeightCm(): number { return buttonLiftHeightCmValue; }
export function setButtonLiftHeightCm(v: number) {
    buttonLiftHeightCmValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

/** ROADMAP (direct ask: "use the full function including all parameters (including the exact
 *  height - coming from the slider)... think of it like a fixed header: then we stack the wall,
 *  then over the wall the round edge"): the physical inputs to the exact parallax projection in
 *  `glassDisplacementMap.ts`'s `buildEdgeProfile` -- real cm values, not screen-space
 *  approximations. `chromeHeightCm` mirrors the Test Panel's own "Chrome glass height" slider
 *  (kept as a SEPARATE global here, same reasoning as `getRefractionScale`'s split from the local
 *  Test Panel state: this file only needs the number, not the whole panel). NOTE: a per-edge eye
 *  "lateral offset" used to live here too, as a manually-tuned constant -- direct correction
 *  ("it should all be fully derived from the 3d logic... dont shortcut anything") removed it
 *  entirely; `glassDisplacementMap.ts` now derives that value straight from each piece's own real
 *  screen geometry relative to this same window-centered eye model, so there's nothing left to
 *  tune here. */
let chromeHeightCmValue = 2;
export function getChromeHeightCm(): number { return chromeHeightCmValue; }
export function setChromeHeightCm(v: number) {
    chromeHeightCmValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

let eyeDistanceCmValue = 80;
export function getEyeDistanceCm(): number { return eyeDistanceCmValue; }
export function setEyeDistanceCm(v: number) {
    eyeDistanceCmValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

/** ROADMAP (direct ask: "a formula that tells us for each pixel what the angle of its surface
 *  is... combine that angle and location... to create the correct displacement" + "through how
 *  much glass the light travels"): the real Snell's-law refraction in `glassDisplacementMap.ts`'s
 *  per-pixel loop needs the SAME refractive index the Test Panel's "Physical model" section
 *  already exposes as local state -- mirrored here exactly like `chromeHeightCm`/`eyeDistanceCm`
 *  above, so the map-building code (which has no access to that component's local state) can read
 *  the current value. */
let refractiveIndexValue = 1.5;
export function getRefractiveIndex(): number { return refractiveIndexValue; }
export function setRefractiveIndex(v: number) {
    refractiveIndexValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

/** ROADMAP (direct ask: "a toggle for each flat top, rounded edge and wall to activate chaos in
 *  each of those regions... i really doubt that you can control it"): per-zone diagnostic chaos
 *  toggles, each independently controllable from the Test Panel (replaces the earlier hardcoded
 *  `CHAOS_ROUNDED_ZONE_TEST` dev constant in `GlassRefractionFilters.tsx`, which only proved the
 *  rounded band and required a code edit to change). Each needs a real map rebuild (this changes
 *  which pixels get random noise instead of the lens value), so all three reuse
 *  `GLASS_EDGE_FALLOFF_EVENT` like the other physical params above. */
let chaosFlatTopValue = false;
export function getChaosFlatTop(): boolean { return chaosFlatTopValue; }
export function setChaosFlatTop(v: boolean) {
    chaosFlatTopValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

let chaosRoundedValue = false;
export function getChaosRounded(): boolean { return chaosRoundedValue; }
export function setChaosRounded(v: boolean) {
    chaosRoundedValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

let chaosWallValue = false;
export function getChaosWall(): boolean { return chaosWallValue; }
export function setChaosWall(v: boolean) {
    chaosWallValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_EDGE_FALLOFF_EVENT, { detail: v }));
}

/** ROADMAP (direct ask: "how much dispersion happens per cm of glass traveled through"): the
 *  displacement map's blue channel already encodes each pixel's real physical path length through
 *  the glass (`glassDisplacementMap.ts`'s `pathLenCm`, the SAME `t` the refraction math already
 *  derives -- not a new quantity, just newly exposed) alongside the exact max path length the map
 *  reached. This constant converts that per-pixel path length into a blur radius (px of Gaussian
 *  blur per cm of glass traveled) -- purely a live SVG filter attribute update
 *  (`GlassRefractionFilters.tsx`'s blur stdDeviation), same cheap "no map rebuild" tier as
 *  `GLASS_REFRACTION_SCALE_EVENT`, since the map's own blue-channel data doesn't change when this
 *  changes, only how strongly it's read. */
export const GLASS_DISPERSION_EVENT = 'glass-dispersion-update';
let dispersionPerCmValue = 0.7;
export function getDispersionPerCm(): number { return dispersionPerCmValue; }
export function setDispersionPerCm(v: number) {
    dispersionPerCmValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_DISPERSION_EVENT, { detail: v }));
}

/** ROADMAP (direct ask: "expose the button light dispersion... in settings"): buttons
 *  (`GlassButtonRefraction.tsx`) used to silently share this exact `dispersionPerCmValue`/
 *  `GLASS_DISPERSION_EVENT` with the chrome frame -- same "one shared control moving two
 *  independent surfaces" issue `buttonWallFractionValue`/`buttonLiftHeightCmValue` above already
 *  fixed for wall fraction/lift height, now fixed here too. Own event so a button-dispersion change
 *  doesn't also re-trigger the frame's (cheap, but still a separate concern) blur update. */
export const GLASS_BUTTON_DISPERSION_EVENT = 'glass-button-dispersion-update';
let buttonDispersionPerCmValue = 0.7;
export function getButtonDispersionPerCm(): number { return buttonDispersionPerCmValue; }
export function setButtonDispersionPerCm(v: number) {
    buttonDispersionPerCmValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_BUTTON_DISPERSION_EVENT, { detail: v }));
}

/** ROADMAP (busy-background icon legibility, dev tuning aid): dev-only toggle for
 *  `GlassButtonBackgroundAnalysis.tsx`'s two per-button debug dots (color-proximity-risk and
 *  noisiness) -- off by default, since 30 buttons x 2 dots is real visual clutter nobody wants
 *  permanently. Same plain-global + event-dispatch idiom as every other live-tunable glass value
 *  in this file, so a Test Panel checkbox can flip it without a remount. */
export const GLASS_BUTTON_DEBUG_DOTS_EVENT = 'glass-button-debug-dots-toggle';
let glassButtonDebugDotsValue = false;
export function getGlassButtonDebugDots(): boolean { return glassButtonDebugDotsValue; }
export function setGlassButtonDebugDots(v: boolean) {
    glassButtonDebugDotsValue = v;
    window.dispatchEvent(new CustomEvent(GLASS_BUTTON_DEBUG_DOTS_EVENT, { detail: v }));
}

/** Scales the SHARED backdrop rect around `el`'s own on-screen center by `zoom`, writing the
 *  result as `--glass-zoom-pos-x/-y/-size-w/-h` directly on `el` (inherits into its own
 *  `::before`) -- the standard "scale around an arbitrary pivot" formula. No-ops (no
 *  `getBoundingClientRect` call at all) when `zoom` is 1 or `base` isn't known yet. Internally
 *  EPS-gated against the last value actually written, same discipline as the shared backdrop
 *  vars elsewhere in this glass system -- safe to call every frame from a drag loop.
 *
 *  BUG FIX (direct catch: "when i drag a floating panel the background image is stuttering"):
 *  `knownRect`, optional -- when the caller already knows the element's just-written on-screen
 *  box (FloatingPanel.tsx's drag loop computes its new `x/y/width/height` locally right before
 *  calling this), pass it here instead of letting this function call `getBoundingClientRect()`
 *  itself. Without this, every drag frame did: write `left/top/width/height` inline styles, then
 *  IMMEDIATELY read `getBoundingClientRect()` on that same element in the same synchronous
 *  block -- a textbook forced-reflow (the browser can't defer/batch the layout recalculation
 *  across a write-then-read pair like that, so it pays a full synchronous layout on every single
 *  rAF tick of the drag, on top of whatever `background-attachment: fixed` itself already costs
 *  to repaint). The two other call sites (mount, and the `GLASS_BACKDROP_EVENT` listener) don't
 *  have a freshly-written geometry lying around, so they still omit this and take the DOM read. */
export function updateElementZoom(el: HTMLElement | null, zoom: number, base: GlassScreenRect | null, knownRect?: GlassScreenRect) {
    if (!el || !base || zoom === 1) return;
    const rect = knownRect ?? el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const x = cx - (cx - base.left) * zoom;
    const y = cy - (cy - base.top) * zoom;
    const w = base.width * zoom;
    const h = base.height * zoom;
    const EPS = 0.5;
    const last = zoomLastWritten.get(el);
    if (last && Math.abs(last.x - x) < EPS && Math.abs(last.y - y) < EPS
        && Math.abs(last.w - w) < EPS && Math.abs(last.h - h) < EPS) {
        return;
    }
    el.style.setProperty('--glass-zoom-pos-x', `${x}px`);
    el.style.setProperty('--glass-zoom-pos-y', `${y}px`);
    el.style.setProperty('--glass-zoom-size-w', `${w}px`);
    el.style.setProperty('--glass-zoom-size-h', `${h}px`);
    zoomLastWritten.set(el, { x, y, w, h });
}

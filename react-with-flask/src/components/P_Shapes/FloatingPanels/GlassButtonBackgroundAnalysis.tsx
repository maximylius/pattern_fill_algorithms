import { useEffect } from 'react';
import { getRegisteredGlassButtons } from './GlassButtonRefraction';
import { GLASS_BUTTON_DEBUG_DOTS_EVENT, getGlassButtonDebugDots } from './glassZoom';

/** ROADMAP (busy-background icon legibility -- discussed at length before implementing, see
 *  conversation): 30-ish glass buttons each sit over live canvas content via the SAME shared
 *  `--glass-backdrop` raster every other glass surface reads (see `GlassBackdropSync.tsx`) -- a
 *  background too close in brightness to the icon's own grey can make the icon unreadable. This
 *  mounts once, reuses `GlassButtonRefraction.tsx`'s own button registry (no second registration
 *  path), and for each button does a two-tier, mostly-sparse pixel read of its own on-screen patch
 *  of the shared backdrop to decide whether to swap the icon's own color for contrast.
 *
 *  SIMPLIFIED (direct catch: "i think we can drop the noise threshold detection all together no?
 *  since we only care about average color distance no?"): correct -- this used to ALSO track a
 *  separate "noisiness" statistic (a cheap sparse max-min reject, then an escalated top/bottom-K
 *  brightness delta) meant to drive a background blur morph and a shadow-width widening. BOTH of
 *  those reactive effects were removed from `glass.css` earlier this session (the background blur
 *  for a hard Chromium limitation -- a `filter` list containing a `url()` reference never animates
 *  -- and later for a pan-lag regression from a follow-up layer; the shadow-width widening per
 *  direct instruction, "make the shadow and highlights also invariant"), leaving `--glass-btn-noise`
 *  and `.glass-btn-noisy` referenced by nothing in CSS at all any more (confirmed by grep). The
 *  whole noisiness analysis was therefore dead computation -- removed. Only the color-proximity
 *  concern (mean distance from `ICON_GREY_Y`) remains, driving the discrete icon color swap.
 *
 *  Scheduled via `requestIdleCallback` (explicitly LOWER priority than anything else this app does
 *  -- a late update is fine, a dropped frame elsewhere is not), on a periodic backstop only (see
 *  `BACKSTOP_MS`'s own doc comment for why NOT a reactive per-move trigger). Every button remembers
 *  its own last-applied visual state and only touches the DOM when a fresh computation actually
 *  changes something -- never resets to a default mid-computation, so there is no flicker between
 *  recomputes. */

// --- Sampling ---------------------------------------------------------------------------------
// 4x4 = 16 samples, deliberately spread (not adjacent pixels) across the button's own footprint --
// cheap enough to run on every button every pass, used only for a cheap reject/escalate decision.
const SPARSE_GRID = 4;
// Roughly how many samples the escalated (Tier 2) pass takes -- "every Nth pixel" via a computed
// stride, not a fixed pixel count, so it scales sensibly with however big a button actually is.
const DENSE_TARGET_SAMPLES = 64;

// Rec.709-ish luma weights, exactly as specified.
const LUMA_R = 0.21, LUMA_G = 0.72, LUMA_B = 0.07;

// `--glass-icon-grey` (glass.css) is `rgba(20, 20, 25, 0.7)` -- the icon's own NOMINAL color before
// it alpha-blends with whatever sits beneath it (which is exactly the thing we're trying to reason
// about, so using the nominal pre-blend value is the practical choice, not a fully faithful model).
const ICON_GREY_Y = LUMA_R * 20 + LUMA_G * 20 + LUMA_B * 25;
/** "Is the background too close in brightness to the icon's own grey to stay legible?" Uses MEAN
 *  absolute distance from `ICON_GREY_Y` (not min-distance -- discussed and rejected as too
 *  sensitive to exactly which pixels get sampled) over the escalated sample. `THRESHOLD_COLOR_RISK`
 *  doubles as both the trigger point AND the statistic's own natural ceiling (closeness = threshold
 *  - avgDistance, maxes out at `avgDistance = 0`) -- once far enough away, more distance makes no
 *  further difference, by construction of the clamp, not by a separate "beyond this it's fine"
 *  rule. */
const THRESHOLD_COLOR_RISK = 60;
// BUG FIX (direct ask: "lets improve the color closeness detection... currently it only considers
// luminance - but it should consider the color aswell: if the color is pure red for example can
// still be the same luminance and thus trigger the color risk mode. that should not be the case.
// only if colors are genuinely hard to tell apart"): correct -- `ICON_GREY_Y` is a NEUTRAL grey, so
// "close in luma" alone doesn't mean "hard to tell apart" -- a saturated color (pure red, green,
// blue, ...) at the exact same luma as the icon is still trivially distinguishable BY HUE, just
// not by brightness. Gated on CHROMA (max(r,g,b) - min(r,g,b), 0 for a true grey, large for a
// saturated color) of the sampled background itself: risk only triggers when the background is
// ALSO close to neutral/grey-ish, not just luma-matched. The existing, separately-tuned luma
// threshold above is untouched -- this is an additional required condition, not a replacement.
const CHROMA_RISK_GATE = 40;

function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }

interface EvalResult {
    triggeredColorRisk: boolean; colorRiskDial: number;
    /** ROADMAP (direct ask: "the icon stroke should turn pure black when the color is too close to
     *  the grey but slightly brighter... when it's darker than grey it should go to rgba(30,30,35,1)"):
     *  whether the sampled background's own average brightness sits ABOVE (brighter) or below
     *  (darker) the icon-grey reference -- only meaningful while `triggeredColorRisk` is true, but
     *  always computed alongside it since it comes from the exact same dense sample pass. */
    colorRiskBrighter: boolean;
}

function colorRiskDial(avgDistance: number): number {
    const closeness = Math.max(0, THRESHOLD_COLOR_RISK - avgDistance);
    return clamp01(closeness / THRESHOLD_COLOR_RISK);
}

// --- Shared backdrop image (one decode, reused across every button every pass) ------------------
let cachedBackdropUrl: string | null = null;
let cachedBackdropImg: HTMLImageElement | null = null;
function getBackdropImage(): HTMLImageElement | null {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--glass-backdrop').trim();
    const match = raw.match(/url\((.*)\)/);
    const url = match ? match[1].replace(/^["']|["']$/g, '') : '';
    if (!url) return null;
    if (url !== cachedBackdropUrl) {
        cachedBackdropUrl = url;
        const img = new Image();
        img.src = url;
        cachedBackdropImg = img;
    }
    return cachedBackdropImg;
}

/** Resolves the SAME `--glass-zoom-*` (per-element, e.g. inside a panel) falling back to the
 *  shared `--glass-backdrop-*` chain the real CSS uses (`glass.css`'s `.glass-button-socket::before`)
 *  -- read directly via `getComputedStyle` rather than trying to parse the pseudo-element's own
 *  (multi-layer, comma-separated) computed `background-position`/`background-size` strings. */
function readVarPx(el: HTMLElement, primary: string, fallback: string): number {
    let v = getComputedStyle(el).getPropertyValue(primary).trim();
    if (!v) v = getComputedStyle(document.documentElement).getPropertyValue(fallback).trim();
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : NaN;
}

function evaluateButton(
    ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement, backdropImg: HTMLImageElement | null,
    socket: HTMLElement, cap: HTMLElement,
): EvalResult | null {
    const rect = cap.getBoundingClientRect();
    const w = Math.ceil(rect.width), h = Math.ceil(rect.height);
    if (w <= 0 || h <= 0) return null;

    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    if (backdropImg && backdropImg.complete && backdropImg.naturalWidth > 0) {
        const posX = readVarPx(socket, '--glass-zoom-pos-x', '--glass-backdrop-pos-x');
        const posY = readVarPx(socket, '--glass-zoom-pos-y', '--glass-backdrop-pos-y');
        const sizeW = readVarPx(socket, '--glass-zoom-size-w', '--glass-backdrop-size-w') || window.innerWidth;
        const sizeH = readVarPx(socket, '--glass-zoom-size-h', '--glass-backdrop-size-h') || window.innerHeight;
        if (Number.isFinite(posX) && Number.isFinite(posY)) {
            ctx.drawImage(
                backdropImg, 0, 0, backdropImg.naturalWidth, backdropImg.naturalHeight,
                posX - rect.left, posY - rect.top, sizeW, sizeH,
            );
        }
    }

    let data: Uint8ClampedArray;
    try {
        data = ctx.getImageData(0, 0, w, h).data;
    } catch {
        return null; // Defensive only -- the backdrop is always a same-origin data: URL, should never taint.
    }
    const lumaAt = (x: number, y: number): number => {
        const idx = (y * w + x) * 4;
        return LUMA_R * data[idx] + LUMA_G * data[idx + 1] + LUMA_B * data[idx + 2];
    };
    // See `CHROMA_RISK_GATE`'s own doc comment: max-min per pixel, 0 for a true grey, large for a
    // saturated color -- only computed in the Tier 2 dense pass, since it's only ever used to gate
    // an actual trigger decision, never the Tier 1 "clearly safe" reject.
    const chromaAt = (x: number, y: number): number => {
        const idx = (y * w + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        return Math.max(r, g, b) - Math.min(r, g, b);
    };

    // Tier 1: sparse, cheap reject.
    const sparseYs: number[] = [];
    for (let gy = 0; gy < SPARSE_GRID; gy++) {
        for (let gx = 0; gx < SPARSE_GRID; gx++) {
            const x = Math.min(w - 1, Math.max(0, Math.round(((gx + 0.5) / SPARSE_GRID) * w)));
            const y = Math.min(h - 1, Math.max(0, Math.round(((gy + 0.5) / SPARSE_GRID) * h)));
            sparseYs.push(lumaAt(x, y));
        }
    }
    let sparseSum = 0;
    for (const y of sparseYs) sparseSum += y;
    const sparseAvg = sparseSum / sparseYs.length;
    const colorRiskClearlySafe = Math.abs(sparseAvg - ICON_GREY_Y) >= THRESHOLD_COLOR_RISK;

    if (colorRiskClearlySafe) {
        return { triggeredColorRisk: false, colorRiskDial: 0, colorRiskBrighter: sparseAvg >= ICON_GREY_Y };
    }

    // Tier 2: escalated, strided -- only reached when Tier 1 couldn't already clear it.
    const denseYs: number[] = [];
    const denseChromas: number[] = [];
    const perAxis = Math.max(2, Math.round(Math.sqrt(DENSE_TARGET_SAMPLES)));
    const strideX = Math.max(1, Math.floor(w / perAxis));
    const strideY = Math.max(1, Math.floor(h / perAxis));
    for (let y = Math.floor(strideY / 2); y < h; y += strideY) {
        for (let x = Math.floor(strideX / 2); x < w; x += strideX) {
            denseYs.push(lumaAt(x, y));
            denseChromas.push(chromaAt(x, y));
        }
    }
    let distSum = 0, signedSum = 0;
    for (const y of denseYs) { distSum += Math.abs(y - ICON_GREY_Y); signedSum += (y - ICON_GREY_Y); }
    const dial = colorRiskDial(distSum / denseYs.length);
    const avgSignedDist = signedSum / denseYs.length;
    let chromaSum = 0;
    for (const c of denseChromas) chromaSum += c;
    const avgChroma = chromaSum / denseChromas.length;
    // See `CHROMA_RISK_GATE`'s own doc comment: a saturated background (pure red, etc.) at a
    // luma-matching `dial > 0` still shouldn't trigger -- it's distinguishable by hue even though
    // it isn't by brightness. Gates the FINAL trigger, but not the dial itself (still reported
    // continuously for the debug dot / any future finer-grained use), so a background that's
    // luma-close but too saturated to actually be a legibility problem reads as "not triggered"
    // rather than silently reporting a nonzero risk with no visible effect.
    const colorRiskGenuinelyClose = avgChroma <= CHROMA_RISK_GATE;
    // ROADMAP (direct ask: "nudge the function towards choosing [brighter] a tiny bit sooner --
    // even when its a bit less dark it should choose to use the brighter instead of darker icon
    // fill color"): the unbiased crossover (`avgSignedDist >= 0`) picks brighter/darker exactly at
    // "background is on average as bright as icon-grey." Shifting the comparison by a small POSITIVE
    // bias means a background that's SLIGHTLY darker than icon-grey (within `BRIGHTER_BIAS` luma
    // units) still resolves to brighter, not just backgrounds at or above icon-grey itself.
    const BRIGHTER_BIAS = 40;
    return {
        triggeredColorRisk: dial > 0 && colorRiskGenuinelyClose,
        colorRiskDial: dial,
        colorRiskBrighter: avgSignedDist >= BRIGHTER_BIAS,
    };
}

// --- Applying results (change-gated, no flicker) -------------------------------------------------
interface AppliedState { colorRisk: boolean; colorRiskVal: number; colorRiskBrighter: boolean }
const lastApplied = new Map<string, AppliedState>();

// --- Dev-only debug dots ---------------------------------------------------------------------------
interface DotRefs { socket: HTMLElement; dial: HTMLDivElement; direction: HTMLDivElement }
const dotRefs = new Map<string, DotRefs>();

function dialColor(dial: number): string {
    if (dial <= 0) return '#2ecc40';
    const t = clamp01(dial);
    const r = Math.round(255 + (230 - 255) * t);
    const g = Math.round(220 + (30 - 220) * t);
    const b = Math.round(0 + (30 - 0) * t);
    return `rgb(${r}, ${g}, ${b})`;
}
// ROADMAP (direct ask: "can you make the second debug circle indicate whether we have color risk
// brighter or darker?"): shows the ACTUAL resulting icon color for each case -- pure black for the
// brighter case (background brighter than icon-grey -> icon swaps to `--glass-icon-grey-darker`),
// light grey for the darker case (background darker -> icon swaps to `--glass-icon-grey-brighter`,
// see `glass.css`) -- so the dot is directly readable as "this is what the icon looks like right
// now," not an abstract code. Neutral grey when not triggered at all.
function directionColor(triggered: boolean, brighter: boolean): string {
    if (!triggered) return '#888';
    return brighter ? 'rgb(0, 0, 0)' : 'rgb(200, 200, 205)';
}
function removeDots(id: string): void {
    const refs = dotRefs.get(id);
    if (!refs) return;
    refs.dial.remove();
    refs.direction.remove();
    dotRefs.delete(id);
}
function ensureDots(id: string, socket: HTMLElement): DotRefs {
    let refs = dotRefs.get(id);
    if (refs && refs.socket !== socket) { removeDots(id); refs = undefined; } // stale (remounted) socket
    if (!refs) {
        const makeDot = (rightPx: number): HTMLDivElement => {
            const d = document.createElement('div');
            const s = d.style;
            s.position = 'absolute'; s.bottom = '2px'; s.right = `${rightPx}px`;
            s.width = '7px'; s.height = '7px'; s.borderRadius = '50%';
            s.pointerEvents = 'none'; s.zIndex = '5';
            s.border = '1px solid rgba(255, 255, 255, 0.9)';
            s.boxShadow = '0 0 1.5px 0.5px rgba(0, 0, 0, 0.8)';
            return d;
        };
        const dial = makeDot(11), direction = makeDot(2);
        socket.appendChild(dial);
        socket.appendChild(direction);
        refs = { socket, dial, direction };
        dotRefs.set(id, refs);
    }
    return refs;
}
function updateDebugDots(id: string, socket: HTMLElement, result: EvalResult): void {
    if (!getGlassButtonDebugDots()) { removeDots(id); return; }
    const refs = ensureDots(id, socket);
    refs.dial.style.background = dialColor(result.colorRiskDial);
    refs.direction.style.background = directionColor(result.triggeredColorRisk, result.colorRiskBrighter);
}

function applyResult(id: string, socket: HTMLElement, cap: HTMLElement, result: EvalResult): void {
    const prev = lastApplied.get(id);
    const changed = !prev || prev.colorRisk !== result.triggeredColorRisk || prev.colorRiskVal !== result.colorRiskDial
        || prev.colorRiskBrighter !== result.colorRiskBrighter;
    if (changed) {
        cap.classList.toggle('glass-btn-color-risk', result.triggeredColorRisk);
        // ROADMAP (direct ask: "the icon stroke should turn pure black when the color is too close
        // to the grey but slightly brighter... when it's darker than grey it should go to
        // rgba(30,30,35,1)"): a discrete swap, not part of the continuous dial -- only meaningful
        // while `glass-btn-color-risk` is actually applied (see `glass.css`).
        cap.classList.toggle('glass-btn-color-risk-brighter', result.triggeredColorRisk && result.colorRiskBrighter);
        cap.classList.toggle('glass-btn-color-risk-darker', result.triggeredColorRisk && !result.colorRiskBrighter);
        cap.style.setProperty('--glass-btn-color-risk', String(result.colorRiskDial));
        lastApplied.set(id, {
            colorRisk: result.triggeredColorRisk, colorRiskVal: result.colorRiskDial, colorRiskBrighter: result.colorRiskBrighter,
        });
    }
    // Debug dot reflects the live dial every pass regardless of `changed`, since the debug-dots
    // toggle itself can flip between passes with no button state change at all.
    updateDebugDots(id, socket, result);
}

// --- Idle-priority scheduling (Safari has no requestIdleCallback) -------------------------------
interface IdleDeadline { timeRemaining: () => number; didTimeout: boolean }
type IdleWindow = Window & { requestIdleCallback?: (cb: (d: IdleDeadline) => void, opts?: { timeout: number }) => number; cancelIdleCallback?: (h: number) => void };
function requestIdle(cb: (d: IdleDeadline) => void): number {
    const w = window as IdleWindow;
    if (w.requestIdleCallback) return w.requestIdleCallback(cb, { timeout: 2000 });
    return window.setTimeout(() => cb({ timeRemaining: () => 0, didTimeout: true }), 200);
}
function cancelIdle(handle: number): void {
    const w = window as IdleWindow;
    if (w.cancelIdleCallback) w.cancelIdleCallback(handle);
    else window.clearTimeout(handle);
}

// BUG FIX (caught live while verifying this: a color-fill change that left the backdrop's own
// screen POSITION unmoved -- e.g. no pan/zoom, just a shape's fill color changing -- never
// re-triggered analysis at all, so buttons kept showing stale, pre-change results indefinitely).
// `GLASS_BACKDROP_EVENT` (`GlassBackdropSync.tsx`) only fires when the backdrop's PROJECTED SCREEN
// RECT actually moves, not when its pixel CONTENT changes while sitting still -- a real gap for
// this specific consumer, since a content-only change is exactly the common case (drawing/coloring
// shapes without panning/zooming). Fixed with a backstop timer, same philosophy
// `GlassBackdropSync.tsx`'s own `FINE_BACKSTOP_MS`/`COARSE_BACKSTOP_MS` already use for the
// identical class of problem: the real trigger (the event) fires immediately when it can, and this
// backstop guarantees eventual correctness the rest of the time, deliberately spaced out and
// idle-scheduled so it stays true to "lower priority than anything else."
//
// BUG FIX (reported live: "it feels like the buttons are now a bit laggy... when panning their
// contents update later than the chrome frame"): this used to ALSO re-trigger a full pass on every
// `GLASS_BACKDROP_EVENT` -- which fires on every single ANIMATION FRAME the backdrop actually
// moves, i.e. continuously throughout an active pan/zoom, not occasionally. `getImageData` forces a
// GPU->CPU sync per call; doing that for ~30 buttons every frame during a pan is real, visible work
// competing with the pan's own rendering. Direct instruction: "only every now and then it should be
// checked" -- the reactive move trigger is gone entirely; this backstop (plus the debug-dots toggle
// and the initial mount) is now the ONLY trigger. A button's distinct-mode look can lag up to
// `BACKSTOP_MS` behind a real background change instead of updating instantly -- an explicitly
// accepted trade (this is a cosmetic legibility aid, not something that needs to react in real
// time) for never competing with pan/zoom performance.
const BACKSTOP_MS = 3000;

export function GlassButtonBackgroundAnalysis() {
    useEffect(() => {
        let cancelled = false;
        let idleHandle = 0;
        let backstopHandle = 0;
        let passPending = false;
        let recomputeQueued = false;
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });

        const runChunk = (deadline: IdleDeadline) => {
            if (cancelled || !ctx) { passPending = false; return; }
            const backdropImg = getBackdropImage();
            const entries = Array.from(getRegisteredGlassButtons().entries());
            const currentIds = new Set(entries.map(([id]) => id));
            for (const id of Array.from(lastApplied.keys())) if (!currentIds.has(id)) lastApplied.delete(id);
            for (const id of Array.from(dotRefs.keys())) if (!currentIds.has(id)) removeDots(id);

            let processed = 0;
            for (const [id, { el: cap }] of entries) {
                const socket = cap.parentElement as HTMLElement | null;
                if (socket) {
                    const result = evaluateButton(ctx, canvas, backdropImg, socket, cap);
                    if (result) applyResult(id, socket, cap, result);
                }
                processed++;
                if (!deadline.didTimeout && deadline.timeRemaining() <= 0 && processed < entries.length) {
                    idleHandle = requestIdle(runChunk); // Yield -- lower priority than anything else, a late finish is fine.
                    return;
                }
            }
            passPending = false;
            if (recomputeQueued) { recomputeQueued = false; schedulePass(); }
            scheduleBackstop();
        };

        const schedulePass = () => {
            if (passPending) { recomputeQueued = true; return; }
            passPending = true;
            idleHandle = requestIdle(runChunk);
        };
        const scheduleBackstop = () => {
            window.clearTimeout(backstopHandle);
            backstopHandle = window.setTimeout(() => { if (!cancelled) schedulePass(); }, BACKSTOP_MS);
        };

        const onDebugToggle = () => schedulePass();
        window.addEventListener(GLASS_BUTTON_DEBUG_DOTS_EVENT, onDebugToggle);
        schedulePass(); // Initial pass once buttons have had a chance to register/mount.

        return () => {
            cancelled = true;
            cancelIdle(idleHandle);
            window.clearTimeout(backstopHandle);
            window.removeEventListener(GLASS_BUTTON_DEBUG_DOTS_EVENT, onDebugToggle);
        };
    }, []);
    return null;
}

export default GlassButtonBackgroundAnalysis;

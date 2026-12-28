import React, { useEffect, useRef, useState } from 'react';
import { buildButtonDisplacementMapDataUrl } from './glassButtonMap';
import { buildDropDisplacementMapDataUrl } from './glassDropMap';
import { PX_PER_CM } from './glassDisplacementMap';
import { getButtonWallFraction, getButtonLiftHeightCm, getChromeHeightCm, getEyeDistanceCm, getRefractiveIndex, getButtonDispersionPerCm, GLASS_EDGE_FALLOFF_EVENT, GLASS_BUTTON_DISPERSION_EVENT } from './glassZoom';

/** ROADMAP ("let's implement the buttons in the chrome glass... every button uniformly"): the
 *  button analogue of `GlassRefractionFilters.tsx` -- ONE shared component, mounted once, that
 *  builds every registered glass button's own pair of displacement maps (raised/pressed) and
 *  rebuilds them on resize/physical-param changes, same discipline as the chrome frame. Unlike
 *  the frame's fixed 3-piece `CHROME_PIECES` array, buttons come and go as panels/tools open and
 *  close, so this uses a live registry instead of a fixed list -- any mounted `GlassButton`
 *  registers itself via `registerGlassButton`/unregisters on unmount. */

// BUG FIX (direct catch: "the buttons that are pressed down don't disperse the light rays yet"):
// traced numerically -- dispersion IS computed and wired identically for both states, but the
// pressed state's own glass thickness is only `PRESSED_FRACTION` (15%, see `glassButtonMap.ts`) of
// the raised one, so its `maxPathLenCm` -- and therefore `dispersionPerCm * maxPathLenCm` -- comes
// out sub-pixel (~0.04px at the default 0.7 px/cm) even though the math is correct: real glass
// this thin genuinely disperses barely at all. Correct physics, but invisible, which reads as "not
// implemented" from the user's side -- floored so any nonzero glass thickness still produces a
// perceptible blur, without inflating the (still correctly smaller) raised-vs-pressed relationship
// beyond this floor.
const MIN_VISIBLE_DISPERSION_PX = 0.2;

/** `shape: 'drop'` = a flat water-drop lens (floating-panel bubble, `glassDropMap.ts`) instead of a key cap. */
interface ButtonEntry { el: HTMLElement; cornerRadiusPx: number; shape?: 'drop' }

const registry = new Map<string, ButtonEntry>();
let notifyRebuild: (() => void) | null = null;
let notifyDropRebuild: (() => void) | null = null;

/** Rebuilds only the drop-lens (bubble) maps: their eye offset depends on where each bubble sits, so
 *  a bubble calls this when it settles in a new place. Cheap, unlike a full rebuild of every key. */
export function requestDropRefractionRebuild(): void {
    notifyDropRebuild?.();
}

/** ROADMAP (busy-background icon legibility): shared read-only access to the same button registry
 *  every map rebuild already uses -- `GlassButtonBackgroundAnalysis.tsx` needs the identical set of
 *  live button elements (no separate registration bookkeeping, no second `registerGlassButton`
 *  call site to keep in sync with this one). */
export function getRegisteredGlassButtons(): ReadonlyMap<string, ButtonEntry> {
    return registry;
}

// BUG FIX / ROADMAP (direct ask: "make the button's wall fraction adjustable individually"):
// `liftHeightCm` used to be captured once per button at registration time (a plain constant
// passed in from `GlassKey.tsx`) -- fine while it really was a hardcoded constant, but now that
// it's a live-adjustable global (`getButtonLiftHeightCm`, `glassZoom.ts`) every button needs to
// read the CURRENT value on every rebuild, not whatever was true when it happened to mount. Same
// reasoning as `getWallFraction()` already being read fresh below, not cached.
export function registerGlassButton(id: string, el: HTMLElement, cornerRadiusPx: number, shape?: 'drop'): void {
    registry.set(id, { el, cornerRadiusPx, shape });
    notifyRebuild?.();
}
export function unregisterGlassButton(id: string): void {
    registry.delete(id);
}

export function GlassButtonRefraction() {
    const [urls, setUrls] = useState<Record<string, { up: string; down: string }>>({});
    const [scales, setScales] = useState<Record<string, { up: number; down: number }>>({});
    // ROADMAP ("i think the buttons are now missing the dispersion per cm glass?" -- correct, this
    // was never actually wired for buttons, only the frame): each button's own real max glass path
    // length (cm) per state, same role as `GlassRefractionFilters.tsx`'s `maxPathLensCm`.
    const [maxPathLensCm, setMaxPathLensCm] = useState<Record<string, { up: number; down: number }>>({});
    const [version, setVersion] = useState(0);
    const [dropVersions, setDropVersions] = useState<Record<string, number>>({});
    const blurRefs = useRef<Record<string, SVGFEGaussianBlurElement | null>>({});

    useEffect(() => {
        let raf = 0;
        const rebuild = (dropsOnly = false) => {
            const wallFraction = getButtonWallFraction();
            const liftHeightCm = getButtonLiftHeightCm();
            const eyeDistanceCm = getEyeDistanceCm();
            const refractiveIndexN = getRefractiveIndex();
            // BUG FIX (direct catch: "the buttons are supposed to be thicker than the glass:
            // their thickness is the glass height + their height when pressed"): a button sits ON
            // TOP of the chrome glass pane -- its real total thickness is the chrome's own base
            // glass height PLUS the cap's own rise, not the cap's rise alone (see
            // `buildButtonDisplacementMapDataUrl`'s own doc comment for the full explanation).
            // Deliberately NOT a real two-surface ray trace (enter the cap, exit it, continue
            // through the chrome glass behind it) -- that's true physically but not worth the
            // complexity here; a single combined effective thickness is a good enough
            // approximation for how visually thick the glass reads.
            const baseGlassHeightCm = getChromeHeightCm();
            const nextUrls: Record<string, { up: string; down: string }> = {};
            const nextScales: Record<string, { up: number; down: number }> = {};
            const nextMaxPathLens: Record<string, { up: number; down: number }> = {};
            for (const [id, { el, cornerRadiusPx, shape }] of registry) {
                const rect = el.getBoundingClientRect();
                if (rect.width <= 0 || rect.height <= 0) continue;
                if (dropsOnly && shape !== 'drop') continue;
                if (shape === 'drop') {
                    // One map serves both filter states: a drop has no pressed variant. The eye sits above the
                    // window centre, so the drop's own offset from it tilts the rays reaching it.
                    const eyeOffsetXcm = (rect.left + rect.width / 2 - window.innerWidth / 2) / PX_PER_CM;
                    const eyeOffsetYcm = (rect.top + rect.height / 2 - window.innerHeight / 2) / PX_PER_CM;
                    const drop = buildDropDisplacementMapDataUrl(Math.min(rect.width, rect.height), eyeDistanceCm, refractiveIndexN, eyeOffsetXcm, eyeOffsetYcm);
                    nextUrls[id] = { up: drop.url, down: drop.url };
                    nextScales[id] = { up: drop.scale, down: drop.scale };
                    nextMaxPathLens[id] = { up: drop.maxPathLenCm, down: drop.maxPathLenCm };
                    continue;
                }
                const up = buildButtonDisplacementMapDataUrl(rect.width, rect.height, cornerRadiusPx, liftHeightCm, wallFraction, eyeDistanceCm, refractiveIndexN, false, undefined, baseGlassHeightCm);
                const down = buildButtonDisplacementMapDataUrl(rect.width, rect.height, cornerRadiusPx, liftHeightCm, wallFraction, eyeDistanceCm, refractiveIndexN, true, undefined, baseGlassHeightCm);
                nextUrls[id] = { up: up.url, down: down.url };
                nextScales[id] = { up: up.scale, down: down.scale };
                nextMaxPathLens[id] = { up: up.maxPathLenCm, down: down.maxPathLenCm };
            }
            if (dropsOnly) {
                setUrls((prev) => ({ ...prev, ...nextUrls }));
                setScales((prev) => ({ ...prev, ...nextScales }));
                setMaxPathLensCm((prev) => ({ ...prev, ...nextMaxPathLens }));
                setDropVersions((prev) => { const next = { ...prev }; for (const id of Object.keys(nextUrls)) next[id] = (next[id] ?? 0) + 1; return next; });
                return;
            }
            setUrls(nextUrls);
            setScales(nextScales);
            setMaxPathLensCm(nextMaxPathLens);
            setVersion((v) => v + 1);
        };
        // Debounced-via-rAF so registering several buttons in the same tick (e.g. a whole toolbar
        // mounting at once) triggers one rebuild, not one per button.
        const scheduleRebuild = () => {
            cancelAnimationFrame(raf);
            raf = requestAnimationFrame(() => rebuild());
        };
        let dropRaf = 0;
        notifyDropRebuild = () => {
            cancelAnimationFrame(dropRaf);
            dropRaf = requestAnimationFrame(() => rebuild(true));
        };
        notifyRebuild = scheduleRebuild;
        scheduleRebuild();
        window.addEventListener('resize', scheduleRebuild);
        window.addEventListener(GLASS_EDGE_FALLOFF_EVENT, scheduleRebuild);
        return () => {
            notifyRebuild = null;
            notifyDropRebuild = null;
            cancelAnimationFrame(dropRaf);
            cancelAnimationFrame(raf);
            window.removeEventListener('resize', scheduleRebuild);
            window.removeEventListener(GLASS_EDGE_FALLOFF_EVENT, scheduleRebuild);
        };
    }, []);

    // Same cheap "live attribute, no map rebuild" tier as `GlassRefractionFilters.tsx`'s own
    // dispersion effect -- only the blur `stdDeviation`s need to change when the slider moves.
    useEffect(() => {
        const applyDispersion = () => {
            const perCm = getButtonDispersionPerCm();
            const stdDev = (lenCm: number) => lenCm > 0 ? Math.max(MIN_VISIBLE_DISPERSION_PX, perCm * lenCm) : 0;
            for (const [id, lens] of Object.entries(maxPathLensCm)) {
                blurRefs.current[`${id}-up`]?.setAttribute('stdDeviation', String(stdDev(lens.up)));
                blurRefs.current[`${id}-down`]?.setAttribute('stdDeviation', String(stdDev(lens.down)));
            }
        };
        applyDispersion();
        window.addEventListener(GLASS_BUTTON_DISPERSION_EVENT, applyDispersion);
        return () => window.removeEventListener(GLASS_BUTTON_DISPERSION_EVENT, applyDispersion);
    }, [maxPathLensCm]);

    return (
        <svg style={{ position: 'fixed', width: 0, height: 0 }} aria-hidden="true">
            <defs>
                {Object.entries(urls).map(([id, { up, down }]) => (
                    <React.Fragment key={`${id}-${version}-${dropVersions[id] ?? 0}`}>
                        {(['up', 'down'] as const).map((state) => (
                            <filter key={state} id={`glass-btn-refraction-${id}-${state}`} x="-20%" y="-20%" width="140%" height="140%" colorInterpolationFilters="sRGB">
                                {/* eslint-disable-next-line react/no-unknown-property */}
                                <feImage href={state === 'up' ? up : down} x="0" y="0" width="100%" height="100%" result={`${id}-${state}-map`} />
                                {/* BUG FIX (reported live: "<feDisplacementMap> attribute scale:
                                    Expected number, 'NaN'"): `?? 0` only replaces null/undefined --
                                    it does NOT catch a genuine NaN VALUE, which is exactly what a
                                    degenerate button rect (e.g. a still-mid-layout-transition size,
                                    or corner radius exceeding half the button's own width/height)
                                    can produce out of `buildButtonDisplacementMapDataUrl`'s own
                                    geometry solve. `Number.isFinite` catches NaN AND Infinity. */}
                                <feDisplacementMap in="SourceGraphic" in2={`${id}-${state}-map`} scale={Number.isFinite(scales[id]?.[state]) ? scales[id]![state] : 0} xChannelSelector="R" yChannelSelector="G" result={`${id}-${state}-displaced`} />
                                {/* ROADMAP (dispersion, mirrored from `GlassRefractionFilters.tsx`): blend
                                    between the sharp displaced result and a uniform max-radius blur,
                                    weighted per pixel by the map's own blue channel (real glass path
                                    length). */}
                                <feColorMatrix
                                    in={`${id}-${state}-map`} type="matrix"
                                    values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0"
                                    result={`${id}-${state}-path-mask`}
                                />
                                <feGaussianBlur
                                    ref={(node) => { blurRefs.current[`${id}-${state}`] = node; }}
                                    in={`${id}-${state}-displaced`}
                                    stdDeviation={
                                        (maxPathLensCm[id]?.[state] ?? 0) > 0
                                            ? Math.max(MIN_VISIBLE_DISPERSION_PX, getButtonDispersionPerCm() * (maxPathLensCm[id]?.[state] ?? 0))
                                            : 0
                                    }
                                    result={`${id}-${state}-blurred`}
                                />
                                <feComposite in={`${id}-${state}-blurred`} in2={`${id}-${state}-path-mask`} operator="in" result={`${id}-${state}-blurred-masked`} />
                                <feComposite in={`${id}-${state}-displaced`} in2={`${id}-${state}-path-mask`} operator="out" result={`${id}-${state}-sharp-masked`} />
                                <feMerge>
                                    <feMergeNode in={`${id}-${state}-sharp-masked`} />
                                    <feMergeNode in={`${id}-${state}-blurred-masked`} />
                                </feMerge>
                            </filter>
                        ))}
                    </React.Fragment>
                ))}
            </defs>
        </svg>
    );
}

export default GlassButtonRefraction;

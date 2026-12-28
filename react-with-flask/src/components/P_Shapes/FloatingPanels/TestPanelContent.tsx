import React, { useEffect, useRef, useState } from 'react';
import {
    computeDerivedZoom, setPanelZoom,
    setWallFraction, getWallFraction,
    setButtonWallFraction, getButtonWallFraction, setButtonLiftHeightCm, getButtonLiftHeightCm,
    setChromeHeightCm, getChromeHeightCm, setEyeDistanceCm, getEyeDistanceCm,
    setRefractiveIndex, getRefractiveIndex,
    setChaosFlatTop, getChaosFlatTop, setChaosRounded, getChaosRounded, setChaosWall, getChaosWall,
    setDispersionPerCm, getDispersionPerCm,
    setButtonDispersionPerCm, getButtonDispersionPerCm,
    setGlassButtonDebugDots, getGlassButtonDebugDots,
} from './glassZoom';

/** THROWAWAY proof-of-concept content for the floating-panel primitive (ROADMAP: window-manager
 *  overhaul, Phase 1) -- not product content. Exists only to verify open/close/drag/resize/
 *  minimize/maximize/z-order/persistence end-to-end before any real panel (Layers, Shapes List,
 *  Smart Shape, ...) migrates onto `FloatingPanel`. Safe to delete once a real panel proves the
 *  primitive in production use; see P_Shapes.tsx's dev-only "🪟 Test Panel" button (temporary
 *  trigger, left in place per the task's own instructions) for how a future dev finds this.
 *
 *  ROADMAP ("if you could use the test panel to add sliders for our customizable css fields"):
 *  this panel doubles as the live glass-tuning control surface -- every slider below reads its
 *  starting value straight off the real computed `--glass-*` custom property and writes back to
 *  `documentElement` on change, exactly like editing `glass.css`'s `:root` block by hand except
 *  live and without a file save. The "Physical model" section additionally derives
 *  `--glass-panel-zoom`/`--glass-chrome-zoom` from eye distance + glass height + refractive index
 *  (see `glassZoom.ts`'s `computeDerivedZoom` for the honest "this is a heuristic, not real
 *  optics" caveat) instead of those two being bare arbitrary numbers. */

function readVar(name: string, fallback: number): number {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : fallback;
}
function writeVar(name: string, value: number, unit = '') {
    document.documentElement.style.setProperty(name, `${value}${unit}`);
}

interface SliderRowProps {
    label: string;
    varName: string;
    unit?: string;
    min: number; max: number; step: number;
    fallback: number;
    onAfterChange?: (v: number) => void;
}

function GlassVarSlider({ label, varName, unit = '', min, max, step, fallback, onAfterChange }: SliderRowProps) {
    const [value, setValue] = useState(() => readVar(varName, fallback));
    return (
        <div style={{ marginBottom: '8px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                <span>{label}</span>
                <span style={{ fontFamily: 'monospace' }}>{value}{unit}</span>
            </div>
            <input
                type="range" min={min} max={max} step={step} value={value}
                style={{ width: '100%' }}
                onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    setValue(v);
                    writeVar(varName, v, unit);
                    onAfterChange?.(v);
                }}
            />
        </div>
    );
}

// ROADMAP ("the test panel shall also get a slider for color tint intensity and color pickers"):
// the intensity sliders already exist (per-surface `--glass-*-bg-opacity`, see "Frostiness"
// below) -- this is the paired color control for `--glass-tint-rgb` (glass.css), a shared "R, G,
// B" triplet composed with each surface's own independent opacity var, not a full `rgba(...)`
// string a generic slider could ever touch safely (see this file's own earlier comment on why
// border/highlight colors were left out of `GlassVarSlider`'s scope).
function rgbCsvToHex(csv: string, fallback: string): string {
    const parts = csv.split(',').map(s => parseInt(s.trim(), 10));
    if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return fallback;
    return '#' + parts.map(n => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0')).join('');
}
function hexToRgbCsv(hex: string): string {
    const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    if (!m) return '255, 255, 255';
    return [m[1], m[2], m[3]].map(h => parseInt(h, 16)).join(', ');
}

function GlassColorPicker({ label, varName, fallback }: { label: string; varName: string; fallback: string }) {
    const [hex, setHex] = useState(() => {
        const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
        return rgbCsvToHex(raw, fallback);
    });
    return (
        <div style={{ marginBottom: '8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>{label}</span>
            <input
                type="color" value={hex}
                style={{ width: '2.2rem', height: '1.4rem', padding: 0, border: '1px solid #ccc', borderRadius: '3px' }}
                onChange={(e) => {
                    const v = e.target.value;
                    setHex(v);
                    document.documentElement.style.setProperty(varName, hexToRgbCsv(v));
                }}
            />
        </div>
    );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
    return (
        <div style={{ fontSize: '0.68rem', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'rgba(0,0,0,0.4)', marginTop: '14px', marginBottom: '6px', borderTop: '1px solid #ddd', paddingTop: '10px' }}>
            {children}
        </div>
    );
}

export const TestPanelContent: React.FC<{ label?: string }> = ({ label }) => {
    const [count, setCount] = useState(0);

    // Physical model inputs -- NOT direct CSS vars (they only exist to DERIVE the two zoom vars
    // below), so plain React state rather than the read/write-CSS-var pattern the rest of this
    // panel uses.
    // BUG FIX (reported live: "the proper locations of wall, rounded edge and flat top only get
    // traced correctly once i open the test panel" -- root cause, see `glassZoom.ts`'s own doc
    // comment on `wallFractionValue`): these used to be a SECOND, independently-hardcoded set of
    // "defaults" duplicating `glassZoom.ts`'s own module-level values, reconciled only once this
    // component happened to mount (the effect below) -- meaning `GlassRefractionFilters.tsx`'s
    // FIRST real build, on `P_Shapes.tsx`'s own mount, used whichever default disagreed. Now
    // reads its initial value from the SAME shared getters `GlassRefractionFilters.tsx` itself
    // reads, so there is only ever one real default per value, wherever it's first read from.
    const [eyeDistance, setEyeDistance] = useState(() => getEyeDistanceCm());
    const [screenDiagonal, setScreenDiagonal] = useState(50);
    const [refractiveIndex, setRefractiveIndex] = useState(() => getRefractiveIndex());
    const [chromeHeight, setChromeHeight] = useState(() => getChromeHeightCm());
    const [panelHeight, setPanelHeight] = useState(1);
    const didInitZoom = useRef(false);

    // Wall/rounded-edge physical inputs (ROADMAP: "use the full function including all
    // parameters (including the exact height - coming from the slider)" + "it should all be fully
    // derived from the 3d logic... dont shortcut anything") -- `eyeDistance` and `chromeHeight`
    // above already drive the flat-surface zoom; they ALSO now feed `GlassRefractionFilters.tsx`'s
    // exact parallax profile via the matching `setEyeDistanceCm`/`setChromeHeightCm` globals below
    // (one physical model, not two divergent copies of "eye distance"). The per-edge eye offset
    // that used to be a separate slider here is now fully DERIVED from real screen geometry
    // (`glassDisplacementMap.ts`'s `computeSurfaceGeometry`), so only `wallFraction` remains as a
    // genuine free input (the actual physical wall/rounded-bevel split, not a viewing-geometry
    // approximation). Reads its initial value from `getWallFraction()` (see the doc comment on
    // `eyeDistance`/`refractiveIndex`/`chromeHeight` above -- same fix, same reasoning) instead of
    // a separately hardcoded literal that could silently drift from `glassZoom.ts`'s own default.
    const [wallFraction, setWallFractionState] = useState(() => getWallFraction());
    const [buttonWallFraction, setButtonWallFractionState] = useState(() => getButtonWallFraction());
    const [buttonLiftHeightCm, setButtonLiftHeightCmState] = useState(() => getButtonLiftHeightCm());
    const [chaosFlatTop, setChaosFlatTopState] = useState(false);
    const [chaosRounded, setChaosRoundedState] = useState(false);
    const [chaosWall, setChaosWallState] = useState(false);
    const [glassButtonDebugDots, setGlassButtonDebugDotsState] = useState(() => getGlassButtonDebugDots());
    const [dispersionPerCm, setDispersionPerCmState] = useState(() => getDispersionPerCm());
    const [buttonDispersionPerCm, setButtonDispersionPerCmState] = useState(() => getButtonDispersionPerCm());

    useEffect(() => {
        // Apply once on mount too, so the derived zoom reflects these defaults immediately
        // rather than whatever static value glass.css shipped with.
        if (didInitZoom.current) return;
        didInitZoom.current = true;
        // CONFIRMED SAFE (isolated the real cause of the white-to-grey regression to the
        // `feDisplacementMap` scale bump, not this -- see `GlassBackdropSync.tsx`'s doc comment):
        // chrome no longer uses `setChromeZoom` -- its distortion comes 100% from
        // `GlassRefractionFilters.tsx`'s real per-pixel model now. Panels aren't on that model yet,
        // so `setPanelZoom` still does real work.
        setPanelZoom(computeDerivedZoom(panelHeight, eyeDistance, refractiveIndex));
        // BUG FIX (reported live: "once i open the settings panel our glass behavior changes
        // drastically... we lose all our distortion effect"): this used to ALSO call
        // `setRefractionScale(computeDisplacementScale(...))` here -- a flat, non-wall-aware
        // heuristic scale that `GlassRefractionFilters.tsx`'s own `GLASS_REFRACTION_SCALE_EVENT`
        // handler (see its own doc comment) directly overwrites every chrome piece's real per-pixel
        // derived `scale` attribute with, unconditionally, the instant it fires -- which this
        // effect did on EVERY mount of this panel, not just from a real manual-override slider (no
        // such slider exists any more; nothing else reads `getRefractionScale()` except that one
        // override handler). Simply opening Settings was clobbering the correct exact per-piece
        // scale with this generic approximation, permanently, until the next full map rebuild
        // overwrote it back (the JSX below re-supplies `derivedScales[id]` every rebuild) -- which
        // never happened again until some OTHER slider triggered one. Chrome needs no manual scale
        // override at all any more; removed here entirely.
        // NOTE: `chromeHeight`/`eyeDistance`/`wallFraction`/`refractiveIndex` no longer need
        // syncing back into `glassZoom.ts` here -- they're initialized FROM it above now, so
        // they're already equal (this used to matter when this component hardcoded its own
        // separate defaults; see this file's own doc comment on why that was the actual bug).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const recomputeZoom = (overrides: Partial<{ eyeDistance: number; refractiveIndex: number; chromeHeight: number; panelHeight: number }> = {}) => {
        const D = overrides.eyeDistance ?? eyeDistance;
        const n = overrides.refractiveIndex ?? refractiveIndex;
        const hC = overrides.chromeHeight ?? chromeHeight;
        const hP = overrides.panelHeight ?? panelHeight;
        setPanelZoom(computeDerivedZoom(hP, D, n));
        // Keep the wall/rounded-edge profile's OWN copies of eye distance/chrome height in sync --
        // same physical numbers, different consumer (a real map rebuild, not just a cheap `scale`
        // attribute), so this dispatches `GLASS_EDGE_FALLOFF_EVENT` via the setters themselves.
        if (overrides.eyeDistance !== undefined) setEyeDistanceCm(D);
        if (overrides.chromeHeight !== undefined) setChromeHeightCm(hC);
        if (overrides.refractiveIndex !== undefined) setRefractiveIndex(n);
    };

    return (
        // BUG FIX (direct catch: "make the font color black of the content of the settings
        // panel"): root cause -- `index.css`'s `:root` still carries Vite's original dark-theme
        // boilerplate (`color: rgba(255,255,255,0.87)`), left over from before this app's own
        // light glass UI existed. Nothing in this panel set its own text color, so it inherited
        // that near-white value straight from `:root` -- barely legible on the light glass
        // background. Set explicitly here rather than touching the shared `:root` rule, which
        // other, differently-styled parts of the app may still be relying on.
        <div style={{ fontSize: '0.85rem', minWidth: '220px', color: '#000' }}>
            <p style={{ marginBottom: '6px' }}>{label ?? 'Floating panel test harness'}</p>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setCount((c) => c + 1)}>
                Clicked {count} times
            </button>

            <SectionLabel>Physical model → derived zoom</SectionLabel>
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Eye distance</span><span style={{ fontFamily: 'monospace' }}>{eyeDistance} cm</span>
                </div>
                <input type="range" min={30} max={150} step={1} value={eyeDistance} style={{ width: '100%' }}
                    onChange={(e) => { const v = parseFloat(e.target.value); setEyeDistance(v); recomputeZoom({ eyeDistance: v }); }} />
            </div>
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Screen diagonal (corner geometry, not yet wired to zoom)</span><span style={{ fontFamily: 'monospace' }}>{screenDiagonal} cm</span>
                </div>
                <input type="range" min={20} max={100} step={1} value={screenDiagonal} style={{ width: '100%' }}
                    onChange={(e) => setScreenDiagonal(parseFloat(e.target.value))} />
            </div>
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Refractive index (tunable, not derived)</span><span style={{ fontFamily: 'monospace' }}>{refractiveIndex.toFixed(2)}</span>
                </div>
                <input type="range" min={1} max={4} step={0.05} value={refractiveIndex} style={{ width: '100%' }}
                    onChange={(e) => { const v = parseFloat(e.target.value); setRefractiveIndex(v); recomputeZoom({ refractiveIndex: v }); }} />
            </div>
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Chrome glass height</span><span style={{ fontFamily: 'monospace' }}>{chromeHeight.toFixed(2)} cm</span>
                </div>
                <input type="range" min={0.2} max={4} step={0.1} value={chromeHeight} style={{ width: '100%' }}
                    onChange={(e) => { const v = parseFloat(e.target.value); setChromeHeight(v); recomputeZoom({ chromeHeight: v }); }} />
            </div>
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Panel glass height</span><span style={{ fontFamily: 'monospace' }}>{panelHeight.toFixed(2)} cm</span>
                </div>
                <input type="range" min={0.2} max={4} step={0.1} value={panelHeight} style={{ width: '100%' }}
                    onChange={(e) => { const v = parseFloat(e.target.value); setPanelHeight(v); recomputeZoom({ panelHeight: v }); }} />
            </div>

            <SectionLabel>Wall / rounded edge (exact parallax profile)</SectionLabel>
            {/* Eye lateral/vertical offset is no longer a slider here (direct correction: "it
                should all be fully derived from the 3d logic... dont shortcut anything") --
                `glassDisplacementMap.ts` now derives it per piece straight from real screen
                geometry (each piece's own true-edge position relative to the same window-centered
                eye the flat-top lens already uses), so there's nothing left to tune independently. */}
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Wall fraction (of chrome glass height)</span><span style={{ fontFamily: 'monospace' }}>{(wallFraction * 100).toFixed(0)}%</span>
                </div>
                <input type="range" min={0} max={1} step={0.01} value={wallFraction} style={{ width: '100%' }}
                    onChange={(e) => { const v = parseFloat(e.target.value); setWallFractionState(v); setWallFraction(v); }} />
            </div>

            <SectionLabel>Glass buttons (independent from chrome frame)</SectionLabel>
            {/* ROADMAP (direct ask: "the buttons still feel quite different to the rest of the
                glass... make the button's wall fraction adjustable individually"): buttons used to
                silently share the chrome frame's OWN `wallFraction`/a hardcoded lift height -- now
                each has its own global (`glassZoom.ts`'s `getButtonWallFraction`/
                `getButtonLiftHeightCm`), same "read initial value from the shared getter, write
                back through the shared setter" pattern as the chrome sliders above. */}
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Button lift height</span><span style={{ fontFamily: 'monospace' }}>{buttonLiftHeightCm.toFixed(2)} cm</span>
                </div>
                <input type="range" min={0.05} max={2} step={0.01} value={buttonLiftHeightCm} style={{ width: '100%' }}
                    onChange={(e) => { const v = parseFloat(e.target.value); setButtonLiftHeightCmState(v); setButtonLiftHeightCm(v); }} />
            </div>
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Button wall fraction (of button height)</span><span style={{ fontFamily: 'monospace' }}>{(buttonWallFraction * 100).toFixed(0)}%</span>
                </div>
                <input type="range" min={0.4} max={1} step={0.01} value={buttonWallFraction} style={{ width: '100%' }}
                    onChange={(e) => { const v = parseFloat(e.target.value); setButtonWallFractionState(v); setButtonWallFraction(v); }} />
            </div>
            {/* ROADMAP (direct ask: "a toggle for each flat top, rounded edge and wall to
                activate chaos in each of those regions... i really doubt that you can control
                it") -- each independently replaces that zone's pixels with random noise, so any
                one can be proven in isolation (e.g. only Wall on should show chaos confined to a
                thin band right at the true edge and nowhere else). */}
            <div style={{ display: 'flex', gap: '12px', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)', marginBottom: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <input type="checkbox" checked={chaosFlatTop}
                        onChange={(e) => { setChaosFlatTopState(e.target.checked); setChaosFlatTop(e.target.checked); }} />
                    Chaos: flat top
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <input type="checkbox" checked={chaosRounded}
                        onChange={(e) => { setChaosRoundedState(e.target.checked); setChaosRounded(e.target.checked); }} />
                    Chaos: rounded
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <input type="checkbox" checked={chaosWall}
                        onChange={(e) => { setChaosWallState(e.target.checked); setChaosWall(e.target.checked); }} />
                    Chaos: wall
                </label>
            </div>
            {/* ROADMAP (busy-background icon legibility): dev-only visualization for
                `GlassButtonBackgroundAnalysis.tsx`'s two per-button statistics -- a dot each for
                color-proximity-risk and noisiness, green below threshold, yellow-to-red as the
                dial approaches its own ceiling. Off by default (30 buttons x 2 dots is real visual
                clutter nobody wants permanently on). */}
            <div style={{ marginBottom: '8px' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <input type="checkbox" checked={glassButtonDebugDots}
                        onChange={(e) => { setGlassButtonDebugDotsState(e.target.checked); setGlassButtonDebugDots(e.target.checked); }} />
                    Debug: glass button background dots
                </label>
            </div>
            {/* ROADMAP (direct ask: "one adjustable constant... how much dispersion happen per
                cm (mm) of glass traveled through") -- max blur radius (px) at this piece's own
                deepest ray = this * that piece's own real max path length (cm), scaled linearly
                for every shallower pixel via the map's blue channel. See `glassZoom.ts`'s
                `GLASS_DISPERSION_EVENT` for why this is a cheap live attribute, not a map rebuild. */}
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Dispersion (blur px per cm glass)</span><span style={{ fontFamily: 'monospace' }}>{dispersionPerCm.toFixed(1)}</span>
                </div>
                <input type="range" min={0} max={1.5} step={0.01} value={dispersionPerCm} style={{ width: '100%' }}
                    onChange={(e) => { const v = parseFloat(e.target.value); setDispersionPerCmState(v); setDispersionPerCm(v); }} />
            </div>
            {/* ROADMAP (direct ask: "expose the button light dispersion... in settings"): buttons
                used to silently share the chrome frame's own dispersion slider above -- now its
                own global (`glassZoom.ts`'s `getButtonDispersionPerCm`/`setButtonDispersionPerCm`),
                same "separate control, same pattern as the chrome slider" precedent as the button
                wall-fraction/lift-height sliders below. */}
            <div style={{ marginBottom: '8px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>
                    <span>Button dispersion (blur px per cm glass)</span><span style={{ fontFamily: 'monospace' }}>{buttonDispersionPerCm.toFixed(1)}</span>
                </div>
                <input type="range" min={0} max={1.5} step={0.01} value={buttonDispersionPerCm} style={{ width: '100%' }}
                    onChange={(e) => { const v = parseFloat(e.target.value); setButtonDispersionPerCmState(v); setButtonDispersionPerCm(v); }} />
            </div>

            <SectionLabel>Frostiness (bg opacity)</SectionLabel>
            <GlassVarSlider label="Panel" varName="--glass-panel-bg-opacity" min={0} max={1} step={0.02} fallback={0.3} />
            <GlassVarSlider label="Chrome" varName="--glass-chrome-bg-opacity" min={0} max={1} step={0.02} fallback={0.04} />
            {/* ROADMAP (direct ask: "expose... frostiness in settings" for buttons): `--glass-btn-
                bg-opacity` already existed and now actually does real work (see `.glass-button-
                socket`'s own tint fix) -- this is its first real UI control. */}
            <GlassVarSlider label="Button" varName="--glass-btn-bg-opacity" min={0} max={1} step={0.02} fallback={0.3} />
            <GlassVarSlider label="Titlebar top" varName="--glass-titlebar-bg-opacity-top" min={0} max={1} step={0.02} fallback={0.55} />
            <GlassVarSlider label="Titlebar bottom" varName="--glass-titlebar-bg-opacity-bottom" min={0} max={1} step={0.02} fallback={0.25} />
            <GlassVarSlider label="Body" varName="--glass-body-bg-opacity" min={0} max={1} step={0.02} fallback={0.12} />

            <SectionLabel>Color tint</SectionLabel>
            <GlassColorPicker label="Tint color (panel/chrome/titlebar/body)" varName="--glass-tint-rgb" fallback="#ffffff" />

            <SectionLabel>Blur</SectionLabel>
            <GlassVarSlider label="Panel" varName="--glass-panel-blur" unit="px" min={0} max={20} step={0.1} fallback={2} />
            <GlassVarSlider label="Chrome" varName="--glass-chrome-blur" unit="px" min={0} max={10} step={0.1} fallback={0} />
            <GlassVarSlider label="Titlebar" varName="--glass-titlebar-blur" unit="px" min={0} max={20} step={0.1} fallback={5} />
            <GlassVarSlider label="Button" varName="--glass-btn-blur" unit="px" min={0} max={30} step={0.1} fallback={7} />

            <SectionLabel>Saturate</SectionLabel>
            <GlassVarSlider label="Panel" varName="--glass-saturate" unit="%" min={0} max={300} step={5} fallback={130} />
            <GlassVarSlider label="Chrome" varName="--glass-chrome-saturate" unit="%" min={0} max={300} step={5} fallback={170} />
            <GlassVarSlider label="Titlebar" varName="--glass-titlebar-saturate" unit="%" min={0} max={300} step={5} fallback={170} />
            <GlassVarSlider label="Button" varName="--glass-btn-saturate" unit="%" min={0} max={300} step={5} fallback={220} />

            <SectionLabel>Shape</SectionLabel>
            <GlassVarSlider label="Panel radius" varName="--glass-panel-radius" unit="px" min={0} max={40} step={1} fallback={16} />
            <GlassVarSlider label="Chrome corner miter" varName="--glass-chrome-miter" unit="px" min={2} max={40} step={1} fallback={20} />
            {/* `--glass-panel-border-color`/`--glass-chrome-border-color` are `rgba(...)` strings,
                not plain numbers -- the generic slider (parseFloat + append unit) can't touch
                those safely, so they're left to `glass.css` for now rather than shipping a
                broken control here. */}
        </div>
    );
};

export default TestPanelContent;

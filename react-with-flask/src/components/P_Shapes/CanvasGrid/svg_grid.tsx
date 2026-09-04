import React from 'react';
import { createPortal } from 'react-dom';
import { memo } from 'react';
import { COLORMAPS } from '../utils/colormaps';
import { ZOOM_MIN, ZOOM_MAX } from '../ZoomTools/zoomBounds';

interface SvgGridProps {
  svgRef: SVGSVGElement;
  showGrid: boolean;
  /** Discrete index into GRID_LEVELS (from currentGridLevelIndex(zoom)), computed in P_Shapes.tsx.
   *  Unlike a raw `zoom` prop, this only changes at threshold crossings (one of GRID_LEVEL_COUNT
   *  steps across the app's whole 0.01-1000+ zoom range) -- rare enough that re-rendering the tiny
   *  2-level pattern-def subtree on that change is negligible, nothing like the every-wheel-tick
   *  regression a raw `zoom` prop caused earlier. */
  currentLevelIndex: number;
  /** BUG FIX ("after zoom 10x no grid visible anymore" -- actually any zoom once panned far
   *  enough from world origin that a now-much-smaller `svg_units` no longer reaches the current
   *  view): the background rect/axis lines used to always be centered at world (0,0) with a FIXED
   *  giant size (1,050,000) that comfortably covered any realistic pan distance -- but that fixed
   *  size was also the root cause of the separate high-zoom precision/"wobbly dots" bug (see
   *  `svg_units`'s own comment), so it's now proportional to the current level's own spacing
   *  instead. A proportionally-small rect fixed at world (0,0) stops reaching the view once
   *  panned more than ~15 tile-widths away, at ANY zoom. `panAnchor` lets the rect/axis lines
   *  recenter on roughly where the user is actually looking instead. Default {x:0,y:0} for the
   *  (rare) caller that doesn't pass it. Quantize this to a coarse grid before passing it down
   *  (see P_Shapes.tsx's call site) -- passing the raw, continuously-changing viewBoxCenter here
   *  would re-render this whole memoized component every pan frame, the exact regression the
   *  `currentLevelIndex` prop (see its own comment above) was built to avoid for zoom. The
   *  pattern's own dot positions are unaffected regardless of this value -- `patternUnits`
   *  tiling is anchored at world (0,0) independent of where the filled rect sits, so moving the
   *  rect around never shifts dot phase/alignment. */
  panAnchor?: { x: number; y: number };
  /** Index into GRID_COLOR_SCHEMES (grays/reds/blues/greens) -- P_Shapes.tsx computes this from
   *  the "Reload Grid" footer button's click counter modulo the scheme count, so each reload
   *  visibly cycles the grid's color, both as a requested feature and as a quick visual
   *  confirmation that a reload actually happened. */
  colorScheme?: number;
  size?: number;
  showLatticeElement?: boolean;
  latticeElementType?: string;
  latticeElementParams?: Record<string, unknown>;
  polygonsToSvgPaths?: (polygons: number[][][][]) => string[];
  generateLatticeElementPath?: (
    type: string,
    bounds: { minX: number; maxX: number; minY: number; maxY: number },
    params: Record<string, unknown>,
  ) => string;
  showImageBackground?: boolean;
}

// REVERTED the continuous calc(--zoom) approach tried here: it has a real, reproducible browser
// rendering bug (verified live via cropped screenshots and pixel probes, isolated from the
// unrelated Lattice-preview red herring by checking on the Props tab) where the pattern tile
// geometry visibly does NOT stay constant across the full zoom range -- dots got denser instead
// of staying put at low zoom, for reasons that didn't resolve with either a `px`-vs-unitless fix
// or a longer settle delay. Root cause not fully pinned down under this pass's time budget.
// Back to the discrete-level design: a table of possible `<pattern>` defs, at most 2 mounted at
// once (current + a coarser "major" overlay, painted in front).
// BUG FIX ("why do I have 213 <line> elements? I thought we removed axis-ticks"): the first cut
// of this design mounted ALL GRID_LEVEL_COUNT levels' pattern defs unconditionally (2 patterns x
// 4 corner dots x 26 levels = 208 <line>s, plus axis/hatch lines) and used a `data-grid-level`
// attribute + a 52-rule generated `display:none` CSS matrix to pick which 2 were actually
// visible -- correct on-screen, but no better than axis-ticks on DOM bloat, just differently
// bloated. Since only 2 levels are EVER visible, there's no reason to mount the other 24's worth
// of unused defs at all: `currentLevelIndex` (an integer prop, not a raw `zoom` prop -- see the
// SvgGridProps doc comment for why that distinction matters for perf) now filters GRID_LEVELS
// down to just [currentLevelIndex-1, currentLevelIndex] BEFORE rendering, so only the 2 relevant
// levels' patterns (12 lines total, not 208) ever exist in the DOM -- no CSS visibility toggling
// needed at all, since nothing else is ever mounted to hide.
// "Infinite zoom" is still approximated the same way a texture clipmap would: the table only
// needs enough entries to span the range this app's ZoomInput.tsx actually allows (plus generous
// margin), generated via a single integer spacing ratio (GRID_LEVEL_RATIO) so a coarser level's
// dots are ALWAYS an exact subset of the finer level's own dots (shared origin, integer multiple)
// -- see GRID_LEVELS below.
// BUG FIX ("is ratio 3 the best choice? is there a standard here?"): switched from 3 to 2 --
// ratio 2 is the actual graphics-standard choice for this class of problem (mipmap/texture-LOD
// pyramids universally halve resolution per level), whereas 3 was only ever a rounding artifact
// of the ORIGINAL (pre-integer-ratio) table's own ~3.16x derivation, not a principled choice.
// A 1-2-5 "nice number" decimal sequence (the actual standard for LABELED ruler/axis ticks) was
// considered and rejected: it alternates x2 and x2.5 steps, and x2.5 is not an integer multiple,
// so it would break the "coarser grid's points are always an exact subset of the finer grid's
// points" invariant on half its transitions -- that invariant only matters for labeled rulers
// (which we don't have) anyway, so there's nothing to gain from it here.
// FOLLOW-UP ("not happy with every 2nd point being part of the higher-level grid -- try every
// 5th"): switched 2 -> 5 per direct request -- purely a visual-density preference (a wider gap
// between "this is a major point" cues), no correctness concern either way since the exact-subset
// invariant above holds for ANY integer ratio, not just 2.
export const GRID_LEVEL_RATIO = 5;
type GridLevel = { cls: string; w: number; maxZoom: number };
// Anchor: at the anchor level's own reference zoom (geometric mean of its zoom range), spacing
// should be `viewBoxWidth/10 = 1000/refZoom` world units, for a ~10x10 (~100) dot count on
// screen -- see the "roughly the same number of points on screen" derivation this was tuned
// against. `refZoom = maxZoom / sqrt(ratio)`; solving w = 1000/refZoom for refZoom=1 (so w=1000
// at the anchor) gives `maxZoomAnchor = sqrt(ratio)`, kept as a formula (not a hand-picked
// literal like the old ratio-3 table's 1.732) so it stays correct if GRID_LEVEL_RATIO changes
// again later.
const GRID_LEVEL_MAXZOOM_ANCHOR = Math.sqrt(GRID_LEVEL_RATIO);
// Each level now covers a much bigger zoom range (5x instead of 2x), so far fewer levels are
// needed to cover the same total span this app's ZoomInput.tsx (0.01-1000) needs, plus a
// generous margin -- 10/20 comfortably covers roughly 1e-7 to 1e6, still ~2 orders of magnitude
// of margin past the app's own bound on each side.
const GRID_LEVEL_ANCHOR_INDEX = 10;
const GRID_LEVEL_COUNT = 20;
const GRID_LEVELS: GridLevel[] = Array.from({ length: GRID_LEVEL_COUNT }, (_, i) => {
  const offset = i - GRID_LEVEL_ANCHOR_INDEX;
  return {
    cls: `L${i}`,
    w: 1000 * Math.pow(GRID_LEVEL_RATIO, -offset),
    maxZoom: i === GRID_LEVEL_COUNT - 1 ? Infinity : GRID_LEVEL_MAXZOOM_ANCHOR * Math.pow(GRID_LEVEL_RATIO, offset),
  };
});
/** Index of the level whose range the given zoom falls into -- linear scan, not worth a fancier
 *  lookup for 26 entries. Exported so P_Shapes.tsx can compute the `currentLevelIndex` prop. */
export function currentGridLevelIndex(zoom: number): number {
  for (let i = 0; i < GRID_LEVELS.length; i++) if (zoom <= GRID_LEVELS[i].maxZoom) return i;
  return GRID_LEVELS.length - 1;
}
/** This level's own zoom range -- exported for CanvasGridOverlay.tsx's worst-case dot-count sizing
 *  (needs the widest viewBox this level will ever have to cover, i.e. at the level's own minimum
 *  zoom). */
export function gridLevelZoomRange(index: number): { min: number; max: number } {
  const level = GRID_LEVELS[index];
  const min = index === 0 ? 0 : GRID_LEVELS[index - 1].maxZoom;
  return { min, max: level.maxZoom };
}
/** This level's own tile spacing -- exported so P_Shapes.tsx can quantize the `panAnchor` prop
 *  (see the BUG FIX comment on `panAnchor` in SvgGridProps) to a granularity proportional to the
 *  current zoom level without needing the whole GRID_LEVELS table shape exposed. */
export function gridLevelWidth(index: number): number {
  return GRID_LEVELS[index].w;
}
// FEATURE ("Reload Grid" footer button cycles the grid's color scheme using the reload counter as
// an index -- grays (default) -> reds -> blues -> greens -> back to grays): each entry is [fine,
// major] as "r, g, b" strings, same format/roles as the original single gray pair below. Doubles
// as a quick visual confirmation that a reload actually happened, not just a cosmetic feature.
const GRID_COLOR_SCHEMES: [string, string][] = [
  ['204, 204, 204', '136, 136, 136'], // grays (original/default)
  ['244, 130, 130', '178, 34, 34'],   // reds
  ['130, 170, 244', '30, 80, 180'],   // blues
  ['140, 220, 140', '40, 130, 40'],   // greens
];

function SvgGrid({
  svgRef,
  showGrid,
  currentLevelIndex,
  panAnchor = { x: 0, y: 0 },
  colorScheme = 0,
  size = 50,
  showLatticeElement = false,
  latticeElementType = '',
  latticeElementParams = {},
  polygonsToSvgPaths,
  generateLatticeElementPath,
  showImageBackground = true,
}: SvgGridProps) {
  const [FINE_STROKE_RGB, MAJOR_STROKE_RGB] = GRID_COLOR_SCHEMES[((colorScheme % GRID_COLOR_SCHEMES.length) + GRID_COLOR_SCHEMES.length) % GRID_COLOR_SCHEMES.length];
  const [imageBg, setImageBg] = React.useState<{ src: string; width: number; height: number } | null>(null);

  React.useEffect(() => {
    if (!showImageBackground) { setImageBg(null); return; }
    const raw = localStorage.getItem('imageProcessingBackground');
    if (!raw) return;
    try { setImageBg(JSON.parse(raw)); } catch { /* ignore */ }
  }, [showImageBackground]);

  if (!showGrid && !showImageBackground) return null;

    // Exactly 2 pattern/rect PAIRS ever mount: the current level (fine role) and its one coarser
    // neighbor (major-overlay role) -- see the "BUG FIX (213 <line> elements)" comment above for
    // why this replaced mounting all GRID_LEVEL_COUNT levels' worth of both roles unconditionally.
    // `Math.max(0, ...)` guards the coarsest level (index 0), which has no coarser neighbor --
    // it just reuses itself for the major role in that edge case.
    const fineLevel = GRID_LEVELS[currentLevelIndex];
    const majorLevel = GRID_LEVELS[Math.max(0, currentLevelIndex - 1)];

    // TRIED AND REVERTED ("wobbly/blocky rendering after a wide zoom sweep + reposition"): keying
    // the <rect>s by level (see the BUG FIX comment on them below) didn't fix it, ruling out DOM-
    // node identity as the mechanism. Also tried giving every level its own epoch counter (bumped
    // only on a genuine re-entry after leaving the active {fine, major} set, not on every
    // currentLevelIndex change, to preserve the deliberate same-key role-swap smoothing noted
    // below) and suffixing the pattern id/rect fill with it, so no `id` string was ever reused for
    // the life of the session -- also did NOT fix it, ruling out id-string-keyed caching too.
    // Neither DOM identity nor id-string identity is the mechanism; the bug survives both, which
    // points to something in how the renderer synchronizes the LIVE `--zoom` custom property value
    // against a repaint triggered by an unrelated element's geometry change (the rect), not
    // anything under this file's control. See CHANGELOG for the full elimination trail.

    // REPLACED ("the transition from circle to square is hard to tell... it should always be a
    // circle, but behind the circle there shall be a thin plus"): the circle<->square crossfade
    // (roundnessExpr) is gone -- dots are always round now. Zoom depth is instead conveyed by a
    // plus sign drawn behind each dot whose dash length grows with zoom.
    // CORRECTION ("length 0 for the min zoom level, 1/4 the distance to the closest dot for the
    // FINEST zoom level"): this is a GLOBAL ramp across the app's entire zoom range (like
    // roundnessExpr used to be), NOT tied to the current level's own narrow [min,max] range the
    // way the dot's own size/color fades are -- an earlier pass wrongly reused the per-level
    // `fraction`/`sizeRampExpr`. `--min-zoom-level`/`--max-zoom-level` (set by ZoomInput.tsx from
    // the shared `zoomBounds.ts` constants -- the actual single source of truth now, imported
    // here too only for the var() fallback literals) mark the two ends; linear-in-log-zoom space
    // between, same technique the old roundnessExpr used.
    const globalRampExpr = `clamp(0, (log(var(--zoom, 1)) - log(var(--min-zoom-level, ${ZOOM_MIN}))) / (log(var(--max-zoom-level, ${ZOOM_MAX})) - log(var(--min-zoom-level, ${ZOOM_MIN}))), 1)`;
    // Same "delay then catch up" shape requested earlier (display none for a while, then grow
    // faster than a plain linear ramp to still reach 1 exactly at the finest zoom level) -- a
    // single `pow()` on this already-safely-clamped-to-[0,1] ramp gives exactly that (stays near 0
    // for the first portion, then rises steeply), with no new negative-log()-derived value.
    // FOLLOW-UP ("instead of length 0 at the most aggregated level, 1/64 of the spacing to the
    // next point"): the plus's arm length is `w/4 * plusLenFactorExpr` (see plusMaxArmLen below),
    // so a factor of 0 gave literal zero length at the coarsest level -- now floored at 1/16 (since
    // (w/4) * (1/16) = w/64) instead of 0, rising to 1 (full w/4) at the finest level exactly as
    // before. Plain linear interpolation between the two constants -- no clamp()/min()/max()
    // involved, so no new negative-log()-derived-value risk to worry about.
    const plusLenFactorExpr = `(0.0625 + 0.9375 * pow(${globalRampExpr}, 6))`;

    // The grid background/coordinate axes are generated across the full +/-svg_units/2 range for
    // each VISIBLE level, regardless of what's actually panned into view.
    // BUG FIX ("wobbly"/misplaced dots past 1000x zoom, fine and major levels drifting out of
    // exact alignment with each other): `svg_units` used to be a single FIXED constant (1,050,000)
    // regardless of zoom. At high zoom the viewBox shrinks to a tiny fraction of a world unit
    // (e.g. ~0.1 at zoom 90000) while this rect/the axis lines still spanned +/-525,000 -- asking
    // the renderer to represent a sub-pixel delta against a coordinate whose magnitude is ~1e6x
    // larger, which is well past float32's ~7 significant decimal digits of precision (this browser's
    // SVG rasterizer). That precision loss is exactly what reads as "wobbly"/jittering dots, and
    // -- since the fine and major levels are two SEPARATE <rect>s independently tiling the same
    // huge extent -- each one's rounding error was free to drift differently, breaking their
    // otherwise-exact grid alignment. Never triggered before this session raised the max zoom past
    // ~1000-10000, where the ratio stayed small enough to stay within float precision.
    // FIXED by tying `svg_units` to the CURRENT level's own tile spacing (`fineLevel.w`) instead of
    // a universal constant -- the GRID_LEVEL table already keeps tile spacing proportional to the
    // viewBox size at every zoom (that's the whole point of the level system, see the `baseDotSize`
    // comment above), so `fineLevel.w * 30` keeps the background/axis extent proportional too: huge
    // when zoomed out (still comfortably covers the old 0.01-zoom requirement -- verified the ratio
    // this preserves, ~8-9x margin over the viewBox itself, same as it always was by construction)
    // and correspondingly tiny when zoomed in, so absolute coordinate magnitude never dwarfs the
    // current viewBox scale the way the old fixed constant did.
    // REGRESSION FOUND AND FIXED ("wobbly starting at 25x, visibly pixel-like markers starting at
    // 50x" -- a real precision regression, much earlier than the ~1000x+ this fix originally
    // targeted): briefly shared ONE `svg_units` (sized off `majorLevel.w`, the coarser/larger of
    // the two levels) for BOTH rects, to give the major rect enough margin -- but that inflated the
    // rect/tile-size ratio for the FINE level specifically by a full GRID_LEVEL_RATIO (5x), since
    // majorLevel.w is always 5x fineLevel.w, directly worsening the exact precision problem this
    // whole mechanism exists to fix, for the level that matters most (the one with the smallest,
    // most precision-sensitive features). Fixed by sizing each rect off its OWN level's width
    // instead of a shared value -- the fine rect only needs fine-level margin, the major rect only
    // needs major-level margin, and neither inflates the other's precision ratio.
    const fineSvgUnits = fineLevel.w * 30;
    const majorSvgUnits = majorLevel.w * 30;
    // Axis lines/panAnchor coverage baseline track the viewport scale, which correlates with the
    // FINE level's own spacing (see the vbSize/w ratio note above) -- use the smaller, more
    // precision-friendly value here too rather than majorSvgUnits.
    const svg_units = fineSvgUnits;

    return createPortal(
    <>
        <defs id="grid-defs">
            {/* ROADMAP 45: "cmap is stored but not yet rendered" -- one shared <linearGradient>
                per colormap (not per shape), gradientUnits defaults to objectBoundingBox so each
                shape using `fill: url(#cmap-<name>)` gets the gradient mapped across its OWN
                bounding box for free, no per-shape gradient instances needed. See
                utils/colormaps.ts for the actual stop colors (shared with the picker dropdown). */}
            {COLORMAPS.map(({ name, stops }) => (
                <linearGradient key={name} id={`cmap-${name}`} x1="0" y1="0" x2="1" y2="1">
                    {stops.map((color, i) => (
                        <stop key={i} offset={`${(i / (stops.length - 1)) * 100}%`} stopColor={color} />
                    ))}
                </linearGradient>
            ))}
            {showGrid && [
                { level: fineLevel, role: 'fine' as const },
                // Skip the major entry entirely at the edge case (currentLevelIndex === 0, no
                // coarser neighbor exists) -- fineLevel === majorLevel there, and rendering both
                // would mean two elements sharing one React key.
                ...(majorLevel !== fineLevel ? [{ level: majorLevel, role: 'major' as const }] : []),
            ].map(({ level, role }) => {
                // GRID_LEVELS.w is calibrated against size=200 (P_Shapes.tsx's own call site) --
                // scaling by size/200 keeps `size` usable as a proportional tuning knob without
                // needing to re-derive the whole table for a different caller value.
                const w = level.w * (size / 200);
                // Dot size (stroke-width of the zero-length corner lines) is a fixed FRACTION of
                // this level's own tile spacing `w` -- a plain SVG world-unit value, not a
                // constant screen-pixel one. This is what actually fixes "the closer you zoom in
                // the larger the circles become relative to their neighbor" for good: since both
                // the dot size and the spacing scale by the exact same `w`, their ratio is
                // perfectly constant at EVERY zoom, not just at each level's own reference point
                // (a fixed screen-px dot, by contrast, stays the same size while on-screen
                // spacing keeps growing as you zoom in WITHIN one level's range, so the ratio
                // still drifted between level transitions under that approach).
                const baseDotSize = w * (role === 'fine' ? 0.03 : 0.045);
                // SMOOTH ENTRANCE/EXIT ("points appear too soon" / "circles should shrink before
                // disappearing"): both driven by one continuous "how far zoom has progressed
                // through the CURRENT fine level's own [min, max] range" fraction, 0 at the
                // range's start to 1 at its end -- computed via CSS `log()`/`clamp()` against
                // `var(--zoom)` (sanity-checked live beforehand: nesting log()+clamp() inside
                // calc() does evaluate correctly here, as long as no unit suffix gets split
                // mid-expression -- these values are all unitless SVG user units already, so
                // there's no unit to place wrong). The fine role fades IN over the first 60% of
                // that range (previously instant at 0%, reading as "way too many tiny dots"
                // popping in all at once; widened from an initial 30% per direct request once the
                // effect was confirmed looking right); the major role -- which is the one about to
                // be DROPPED entirely once fineLevel's threshold is crossed and the index
                // increments -- shrinks OUT over the last 60% (widened from 10% then 40% --
                // see the fraction/0.6 comment below), so its eventual unmount is already
                // invisible rather than a hard cut. Guarded to a flat 1 (no fade) when
                // fineLevel.maxZoom is Infinity (the last table entry never gets replaced, so
                // there's nothing to fade toward).
                const fineMaxZoom = fineLevel.maxZoom;
                let sizeFactorExpr = '1';
                let colorFactorExpr = '1';
                if (isFinite(fineMaxZoom)) {
                    const logLevelMin = Math.log(fineMaxZoom / GRID_LEVEL_RATIO);
                    const logRatio = Math.log(GRID_LEVEL_RATIO);
                    const fraction = `((log(var(--zoom, 1)) - ${logLevelMin}) / ${logRatio})`;
                    // Already-safe-clamped [0,1] ramp, reused below for the pow() -- see the BUG
                    // FIX comment just below for why never subtracting before clamp() matters.
                    const sizeRampExpr = `clamp(0, ${fraction} / 0.6, 1)`;
                    sizeFactorExpr = role === 'fine'
                        // BUG FIX ("the smaller level appears 30% too early, then it should grow
                        // more aggressively") + a real, separate BROWSER BUG found while
                        // implementing it: `clamp()`/`min()`/`max()` (all three) silently fail to
                        // resolve (computed value comes back invalid/"0%") whenever their
                        // argument is a NEGATIVE number derived from `log()` -- verified live via
                        // a bisection down to the exact failing constant, confirmed the SAME
                        // failure exists in the already-shipped clamp(0, fraction/0.6, 1) formula
                        // whenever IT is evaluated out of its own level's range (never triggered
                        // in production today, since a level's `fraction` is only ever evaluated
                        // for zoom values actually inside that level's own range, where it stays
                        // naturally within [0,1] -- but subtracting an extra 0.3 threshold BEFORE
                        // clamping, as a first attempt at this fix did, guarantees a genuinely
                        // negative intermediate for a full third of every normal in-range zoom
                        // sweep, which is exactly what surfaced this). Fixed by never subtracting
                        // anything that could go negative in the first place: `pow()` on the
                        // ALREADY-clamped (proven safe, always in [0,1]) growth fraction instead --
                        // cubing a small fraction keeps it small for longer (delayed-looking
                        // onset) before rising steeply near 1 (aggressive finish), with no new
                        // negative value anywhere. Verified live across a realistic in-range zoom
                        // sweep: 0.00015 -> 0.17 -> 2.28 -> 6(capped), the intended curve shape.
                        // FOLLOW-UP ("still appears while too many/too tiny dots are around --
                        // make it appear later"): raised the exponent 3 -> 5, keeping the fraction
                        // smaller for longer before the same steep finish (higher powers of an
                        // already-small [0,1] value shrink faster, so this delays perceived onset
                        // further without changing where it reaches full size).
                        ? `pow(${sizeRampExpr}, 5)`
                        // Widened 0.1 -> 0.4 -> 0.6 -> 0.8 -> 1 per repeated direct request ("start
                        // earlier" / "even earlier" / "a bit longer still"): now starts at
                        // fraction 0, spanning the level's ENTIRE range (matches color's own span
                        // below) -- see the transition-duration-vs-zoom-span miscommunication note
                        // in the CHANGELOG for why this lives here and not in index.css's --zoom
                        // transition duration (kept at 0.15s).
                        : `clamp(0, (1 - ${fraction}) / 1, 1)`;
                    // Color gets its OWN span, independently tunable from size's -- see the
                    // "GRADUAL COLOR" comment below. "Extend 20% further down" widened these past
                    // size's own 0.6/0.8 to 0.8/1 (major's span now covers the level's ENTIRE
                    // range, starting right from fraction 0).
                    // FOLLOW-UP ("fade only to 50% of the way toward bright, then wait until the
                    // lower-level grid has almost caught up and disappear"): the major role's
                    // floor changed from 0 (fully mixed to the fine color) to 0.5 -- it now only
                    // ever fades HALFWAY toward the fine color, then holds there for the rest of
                    // the shrink window. The actual "disappear" is left entirely to the existing,
                    // UNRELATED size-shrink (`sizeFactorExpr` above, still floors at 0) -- once
                    // color plateaus at the 50% blend, size alone carries the dot down to nothing
                    // over the remainder of the range, rather than color also racing to fully
                    // match the fine shade right as it vanishes.
                    // BUG FIX ("when zooming in the broader level disappears but the finer level
                    // is still at its bright version and then starts to darken -- I want that
                    // darkening to start a bit earlier"): the fine role's color used to just ramp
                    // up (0->1 mix toward its own bright shade) and then HOLD at full brightness
                    // for the rest of the range -- it never anticipated becoming the next major
                    // (dark) role before the actual discrete role-swap. Now a "rise, hold briefly,
                    // then fall back toward the dark/major shade" shape instead: `min()` of a
                    // rise-ramp and a fall-ramp, EXACTLY the same two already-proven-safe clamp()
                    // patterns used elsewhere (fine's OWN size growth for the rise; major's OWN
                    // shrink for the fall) -- both individually clamped to [0,1] BEFORE the outer
                    // min(), so the min() itself never sees a raw negative log()-derived value
                    // (the exact thing that broke clamp()/min()/max() elsewhere this session).
                    // Rises to full brightness by fraction 0.3 (matches size's own aggressive
                    // growth), then starts darkening at fraction 0.4 (a short plateau, "start
                    // earlier" than a bare hold-till-the-end) back down to fully dark by the
                    // range's end -- anticipating the role swap instead of holding bright right up
                    // to it.
                    colorFactorExpr = role === 'fine'
                        ? `min(clamp(0, ${fraction} / 0.3, 1), clamp(0, (1 - ${fraction}) / 0.6, 1))`
                        : `clamp(0.5, (1 - ${fraction}) / 1, 1)`;
                }
                const dotSize = `calc(${baseDotSize} * ${sizeFactorExpr})`;
                // GRADUAL COLOR ("color shifts discretely, from bright to dark grey -- instead a
                // gradual shift shall start where the discrete jump used to happen"): the
                // 0.25s CSS `transition: stroke` (index.css) DOES fire correctly (verified live,
                // sampled frame-by-frame across a real role-swap threshold) -- the "discrete" look
                // was that it only ever STARTS animating right at the exact threshold instant, so
                // the whole visible change is compressed into a short, abrupt-feeling window.
                // Fixed via `color-mix()` with a `calc()`-computed percentage (sanity-checked live
                // beforehand, same as the log()/clamp() checks earlier), driven by a fraction that
                // shares the SAME `fraction` base as size but has its OWN, independently-tunable
                // span ("the color transition shall extend 20% further down" -- i.e. wider/starts
                // earlier than size's own span, not tied 1:1 to it). Each role's dot is mixed
                // between its OWN color and the OTHER role's color, weighted by this fraction -- so
                // a freshly-appearing fine dot starts colored like the major dot it's replacing and
                // lightens as it grows in, and a shrinking major dot lightens toward the fine color
                // as it shrinks out, instead of holding a constant color right up until an instant
                // flip/disappearance.
                const ownColor = role === 'fine' ? FINE_STROKE_RGB : MAJOR_STROKE_RGB;
                const otherColor = role === 'fine' ? MAJOR_STROKE_RGB : FINE_STROKE_RGB;
                const dotStroke = `color-mix(in srgb, rgb(${ownColor}) calc(${colorFactorExpr} * 100%), rgb(${otherColor}) calc((1 - ${colorFactorExpr}) * 100%))`;
                // BUG FIX (verified live): a <rect>'s width/height/rx via calc(log()/clamp()/var())
                // simply does not resolve here -- getBBox() came back empty, i.e. invisible --
                // even though the EXACT SAME calc()/log()/clamp() combination against the exact
                // same `--zoom` custom property DOES resolve correctly for `stroke-width` and
                // `opacity` (verified independently). This is the same class of bug that killed
                // the earlier continuous-scaling pattern-tile-width attempt this session: SVG
                // GEOMETRY/sizing attributes (width, height, x, y, rx, ry, pattern tile
                // width/height) don't reliably support calc()+custom-properties in this browser,
                // while PAINT/presentation properties (stroke-width, opacity, stroke, fill) do.
                // So the dot itself is one zero-length, round-capped line per corner point,
                // stroke-width `dotSize` -- no more crossfaded square (see the REPLACED comment
                // above fineLevel/majorLevel).
                // PLUS SIGN behind the circle ("so you can tell how far you've zoomed in at a
                // glance"): two more lines per corner, horizontal/vertical, SAME color/stroke as
                // the circle ("the color shall always be the same between the circle and the
                // plus") so it doesn't read as a separate element, just a shape extension. Dash
                // width is 1/4 of the circle's RADIUS (dotSize/2), i.e. dotSize/8 -- "the dashes
                // shall be 1 quarter as wide as the circle radius", same proportion regardless of
                // role since it's derived directly from that role's own dotSize. Each arm's
                // length grows from 0 up to 1/4 of the distance to the neighboring dot (`w`, this
                // level's own tile spacing) -- "increase from 0 ... to 1/4 of the distance towards
                // that other point", maximum reached at the finest level (`plusLenFactorExpr`
                // reaches 1 exactly where `sizeFactorExpr` does).
                // BUG FIX (verified live): tried animating this the same way as the dot's own
                // size -- x1/x2 as `calc(x +/- w/4 * factor)` -- but a <line>'s endpoints are SVG
                // GEOMETRY attributes, same category as the <rect> width/height/rx bug above; the
                // bbox measured dead-constant across a zoom sweep, meaning it silently never
                // resolved at all.
                // SECOND APPROACH, TRIED AND REVERTED ("a column of dots/part of the x axis
                // sometimes not shown, reappearing after panning a bit"): suspected the `transform:
                // scaleX()`/`scaleY()` approach below was pushing the plus lines onto their own GPU
                // compositing layer, desyncing them from the plain (non-transformed) axis-line/rect
                // elements painted alongside them, so tried `stroke-dasharray` instead (confirmed
                // via isolated bisection that it also resolves calc()/log()/clamp()/pow()/var()
                // correctly, same proof standard as stroke-width). REVERTED once live DOM inspection
                // (getComputedStyle on the actual vanishing axis line, mid-glitch) proved the
                // vanishing-axis bug is unrelated to `transform` entirely -- the DOM/computed style
                // were 100% correct even while the screenshot showed it missing, meaning it's a
                // genuine browser paint/compositing bug independent of which property drives the
                // plus, so switching away from `transform` bought nothing for that bug. Worse, the
                // dasharray version introduced a NEW, real regression ("wobbly starting at 25x,
                // visibly pixel-like markers starting at 50x") -- rendering a very short dash
                // segment (as small as 1/64 of dot spacing) via path-dashing is far more prone to
                // chunky/aliased rendering at scale than a smooth CSS transform is. Back to
                // `transform: scaleX()`/`scaleY()` with an explicit `transformOrigin` pinned to each
                // corner's own point (SVG's CSS transform-origin otherwise defaults to the pattern's
                // local (0,0), not the element's own center, unlike HTML -- see the git history for
                // the original misplaced-arm bug this caused before that fix).
                const plusDashWidth = `calc(${dotSize} / 8)`;
                const plusMaxArmLen = w / 4;
                const plusScaleXExpr = `scaleX(calc(${plusLenFactorExpr}))`;
                const plusScaleYExpr = `scaleY(calc(${plusLenFactorExpr}))`;
                // Same physical <pattern> id for a level regardless of role -- if this level's
                // role flips between fine/major on the next zoom-threshold crossing (the common
                // "interior" case, see the comment above fineLevel/majorLevel), React sees the
                // SAME key and just updates this <g>'s className/dot-size in place rather than
                // unmount/remounting it, so index.css's `transition` smoothly animates the role
                // change instead of popping.
                return (
                    <pattern key={level.cls} id={`js-grid-${level.cls}`} width={w} height={w} patternUnits="userSpaceOnUse">
                        <g className={role === 'fine' ? 'grid' : 'grid-major'}>
                            {/* Four corner dots — each tile contributes one quadrant per corner,
                                so adjacent tiles combine into a full dot at every grid
                                intersection. A thin plus (behind) plus a round-capped
                                zero-length line (the circle, on top) at each corner. */}
                            {([[0, 0], [w, 0], [0, w], [w, w]] as [number, number][]).map(([x, y], i) => (
                                <React.Fragment key={i}>
                                    {/* Static full-length arm geometry (one line spanning both
                                        directions per axis), visually scaled by `transform` --
                                        transformOrigin pinned explicitly to this corner's own
                                        (x,y) since SVG's default is the pattern's local (0,0), not
                                        the element's own center. */}
                                    <line className="grid-dot-plus" x1={x - plusMaxArmLen} y1={y} x2={x + plusMaxArmLen} y2={y} strokeWidth={plusDashWidth} stroke={dotStroke} strokeLinecap="butt" style={{ transform: plusScaleXExpr, transformOrigin: `${x}px ${y}px` }} />
                                    <line className="grid-dot-plus" x1={x} y1={y - plusMaxArmLen} x2={x} y2={y + plusMaxArmLen} strokeWidth={plusDashWidth} stroke={dotStroke} strokeLinecap="butt" style={{ transform: plusScaleYExpr, transformOrigin: `${x}px ${y}px` }} />
                                    <line className="grid-dot-round" x1={x} y1={y} x2={x} y2={y} strokeWidth={dotSize} stroke={dotStroke} />
                                </React.Fragment>
                            ))}
                        </g>
                    </pattern>
                );
            })}
            <pattern
                id="hatch-pattern"
                width="calc(10px + 100px / var(--zoom, 1))"
                height="calc(10px + 100px / var(--zoom, 1))"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
                >
                <line
                    x1="0" y1="0" x2="0" y2="calc(10px + 100px / var(--zoom, 1))"
                    className='hatch-style'
                    stroke="rgb(var(--layer-color-lattice, var(--default-lattice-color)))"
                    strokeWidth="calc(10px + 100px / var(--zoom, 1))"
                />
                </pattern>
            {/* Same hatch look as the lattice-selected pattern above, mirrored to the opposite
                diagonal (rotate(-45) instead of rotate(45)) so a hovered shape reads as distinctly
                "hovered" rather than being confusable with a selected lattice, while still sharing
                the same visual language. */}
            <pattern
                id="hatch-pattern-hover"
                width="calc(10px + 100px / var(--zoom, 1))"
                height="calc(10px + 100px / var(--zoom, 1))"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(-45)"
                >
                <line
                    x1="0" y1="0" x2="0" y2="calc(10px + 100px / var(--zoom, 1))"
                    className='hatch-style'
                    stroke="rgb(var(--default-hover-hatch-color))"
                    strokeWidth="calc(10px + 100px / var(--zoom, 1))"
                />
                </pattern>
            {/* ROADMAP #41 dependency visualization -- a third hatch direction (rotate(90), a
                straight vertical, distinct from the existing 45°/-45° pair) marking a shape that
                depends on the currently-hovered channel (ChannelsPanel row hover). Same
                pink/magenta (#be185d) as the "Chnl" pill elsewhere, so the color itself already
                reads as "channel-related" before you even notice the hatch direction. */}
            <pattern
                id="hatch-pattern-channel-dep"
                width="calc(10px + 100px / var(--zoom, 1))"
                height="calc(10px + 100px / var(--zoom, 1))"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(90)"
                >
                <line
                    x1="0" y1="0" x2="0" y2="calc(10px + 100px / var(--zoom, 1))"
                    className='hatch-style'
                    stroke="#be185d"
                    strokeWidth="calc(10px + 100px / var(--zoom, 1))"
                />
                </pattern>
        </defs>

        <g id="background-elements">
            {/* Image background from Image Processing page */}
            {showImageBackground && imageBg && (
                <image
                    href={imageBg.src}
                    x={-imageBg.width / 2}
                    y={-imageBg.height / 2}
                    width={imageBg.width}
                    height={imageBg.height}
                    opacity={0.5}
                    style={{ imageRendering: 'pixelated' } as React.CSSProperties}
                />
            )}

            {/* Exactly 2 rects, ALWAYS rendered when there IS a distinct coarser neighbor: the
                fine (current-level) one and the major (coarser-neighbor-overlay) one, both
                referencing the single per-level pattern generated above. The major rect renders
                SECOND in document order so it always paints in front of the fine one -- "larger
                grid rendered in front of smaller grid" -- with no CSS visibility toggling needed,
                since nothing unused is ever mounted to hide. */}
            {/* BUG FIX ("wobbly/blocky rendering after a wide zoom sweep, once the view is
                repositioned"): these two rects used to have NO `key`, so React treated each as
                ONE persistent DOM node for the whole session, mutating its `fill` (on every
                level transition -- ~19 times across a full zoom sweep) and `x`/`y` (on every
                panAnchor reposition) in place -- unlike the <pattern> elements above, which DO
                have `key={level.cls}` and so already get a genuinely fresh DOM node whenever a
                level is revisited. Repeatedly mutating an EXISTING pattern-filled rect's
                attributes, after its referenced pattern content has been driven through a wide
                --zoom range, is exactly the confirmed trigger for a stale/incorrect repaint
                (isolated via direct experiment: pure --zoom churn with the rect's position frozen
                was never a problem; only reposition of an already-heavily-exercised rect broke).
                Keying each rect by the level it displays makes it behave like the pattern it
                references -- a fresh DOM node on every level transition -- instead of one
                long-lived node accumulating potentially-stale render state across mutations. */}
            {showGrid && (
                <rect
                    key={fineLevel.cls}
                    x={panAnchor.x - fineSvgUnits/2} y={panAnchor.y - fineSvgUnits/2} width={fineSvgUnits} height={fineSvgUnits}
                    fill={`url(#js-grid-${fineLevel.cls})`}
                />
            )}
            {showGrid && majorLevel !== fineLevel && (
                <rect
                    key={majorLevel.cls}
                    x={panAnchor.x - majorSvgUnits/2} y={panAnchor.y - majorSvgUnits/2} width={majorSvgUnits} height={majorSvgUnits}
                    fill={`url(#js-grid-${majorLevel.cls})`}
                />
            )}

            {/* Axes through origin — in front of grid, behind polygons. The axis lines stay
                pinned to the TRUE world x=0/y=0 lines (only their drawn EXTENT follows
                panAnchor, same reasoning as the background rects above -- see panAnchor's own
                comment in SvgGridProps). */}
            {true && showGrid && (
            <g id="coordinate-axis">
                <line x1={panAnchor.x - svg_units/2} y1="0" x2={panAnchor.x + svg_units/2} y2="0" className="bg-coord-axis" />
                <line x1="0" y1={panAnchor.y - svg_units/2} x2="0" y2={panAnchor.y + svg_units/2} className="bg-coord-axis" />
            </g>
            )}

            {/* Lattice element overlay */}
            {showLatticeElement && polygonsToSvgPaths && generateLatticeElementPath && (() => {
                // If we have fetched polygons, render them individually so we can mark the centered one
                if (latticeElementParams.polygons && Array.isArray(latticeElementParams.polygons)) {
                    const paths = polygonsToSvgPaths(latticeElementParams.polygons as number[][][][]);
                    const centeredIndex = (latticeElementParams.centered_index as number | undefined) ?? 0;
                    // One <path> per cell here used to mean hundreds of DOM elements for a large
                    // lattice preview (e.g. a default 20x20 grid = 400 paths) just to give the
                    // center cell its own highlighted style. Only the center cell actually needs
                    // to be its own element for that -- every other cell shares identical styling,
                    // so they're merged into a single multi-subpath <path> (fill-rule evenodd,
                    // same technique used for every other multi-part shape in this app), cutting
                    // this down to at most 2 DOM elements regardless of lattice size.
                    const backgroundD = paths.filter((_, idx) => idx !== centeredIndex).join(' ');
                    const centerD = paths[centeredIndex];
                    return (
                        <g key="background-lattice" className="background-lattice">
                            {backgroundD && <path className="lattice-element" d={backgroundD} />}
                            {centerD && <path className="lattice-element lattice-center" d={centerD} />}
                        </g>
                    );
                }

                // Fallback: render single path (legacy)
                const bounds = { minX: -svg_units / 2, maxX: svg_units / 2, minY: -svg_units / 2, maxY: svg_units / 2 };
                const pathData = generateLatticeElementPath(latticeElementType, bounds, latticeElementParams);
                return (
                    <g key="background-lattice" className="background-lattice">
                        <path className="lattice-element" d={pathData} />
                    </g>
                );
            })()}
        </g>
    </>,
    svgRef
    );
}

export default memo(SvgGrid);

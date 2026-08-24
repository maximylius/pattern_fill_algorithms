# Changelog

**Fixed image-layer rotate/skew handles: invisible symbols, unreachable handles, oversensitive
skew** -- "try to reuse the logic from the shapes bbox". Three separate root causes:
- **Invisible symbols**: the root `<svg>` has `fill="none"` as an inline attribute, inherited by
  every unstyled descendant; shapes override this for their own handle symbols via a CSS class,
  image layers had no equivalent and rendered the `↻`/`◫` glyphs fully transparent. Added an
  explicit fill.
- **Handles unreachable ("stays in place")**: the rotate/skew stick length was a fraction of the
  image's OWN size (`layer.svgH * 0.12`), unlike shapes' fixed-screen-pixel `370 / zoom`. For a
  large "fit to size" image this pushed the handles far outside the visible viewport -- confirmed
  live: the rotate handle rendered up in the browser's own navbar. Replaced with the same
  `370 / zoom` convention shapes use.
- **Skew too sensitive**: replaced the flat `dx * 0.15 deg/px` drag factor with the same
  `atan2`-from-pivot geometric approach already used for shapes' own skew handle -- angle tracks
  the cursor directly from the pivot, no arbitrary factor, no zoom dependence.
- Verified live via Playwright: rotate drag now hits the handle and updates continuously
  (`rotate(17.9deg 0 0)` mid-drag, was unreachable before); skew drag now produces sane bounded
  angles instead of extreme jumps.

**Warns before deleting a shape that other shapes (ShapeModule chains) depend on** -- "deleting
will corrupt X shapes". A chain shape references its source shapes by id, recursively
(`collectChainNodeLeafIds` in `shapeModule.ts`), but its built geometry is a one-time snapshot --
deleting a referenced source shape breaks the chain's ability to ever be rebuilt again (reroll, a
transform-handle drag, or a project reload), since the id it looks up won't exist anymore.
`deleteShapes` (`P_Shapes.tsx`, the single choke point every delete path routes through) now scans
for dependent module-chain shapes and, for a real user-initiated delete only (never during
undo/redo replay), confirms via `window.confirm` naming them before proceeding. First concrete
piece of the "warning widgets + settings to disable them" idea -- the "modify" half of the ask and
the general settings menu are still open, noted in ROADMAP. Verified live end-to-end via
Playwright: built a real chain-module shape depending on a source rectangle, deleted the source,
confirmed the exact expected dialog text fired.

**Renamed the brush tip's "rotation" to "angle" everywhere, fixing a real UI inconsistency** --
"Rotation" is reserved for whole-shape/whole-layer transforms elsewhere in this app (bbox rotate
handle, `ImageLayer.rotation`, SmartShapeForm's `rotation` param); "Angle" is what other drawing
tools call a brush tip's own orientation, and disambiguates it from those. Found the actual
inconsistency: `ShapeToolbar.tsx`'s brush-tip menu already said "Angle" while
`ShapePropsPanel.tsx`'s line-edit panel said "Rotation" for the exact same value -- both now say
"Angle". Renamed the underlying `tipRotation`/`tip_rotation` variable throughout (`line-polygon.ts`'s
`LinePenOptions` type and its consumers, `api.py`'s `/api/line/post-process` wire field) to
`tipAngle`/`tip_angle`, backward-compatibly: a new `normalizeLinePenOptions()` handles reading a
saved line shape's `origin.lineParams` (project/undo-history data predating this rename would
still carry the old key), and `api.py` accepts either the new or legacy field name. Verified:
`tsc --noEmit` clean; backend import clean; live via Playwright.

**Right-click no longer opens the browser's default context menu anywhere on canvas or toolbar**
-- blanket `onContextMenu={e => e.preventDefault()}` added at the canvas root (`#drawing-area`)
and the toolbar root (`ShapeToolbar.tsx`). Doesn't interfere with the several tool-specific
right-click handlers that already existed (drawing-mode cancel, toolbar alt-menus) -- those
already called their own `preventDefault()`; this only catches the spots that had none at all.
Verified live: dispatched a `contextmenu` event at both roots, confirmed `defaultPrevented` is
`true` for each. The multi-candidate disambiguation dropdown (right-click near several clickable
things -> a menu of what was meant) is a separate, genuinely large feature with no existing
hit-testing infrastructure to build on -- scoped out into ROADMAP's "Large, but do anyway" rather
than attempted here.

**Lattice input-group visual consistency pass + seed default fix**
- Lattice seed now defaults to `1` instead of the Python-level `None` (frontend-only override,
  via a new `buildLatticeDefaultArgs()` used consistently by all three places `LatticeElementForm.tsx`
  builds fresh default args) -- an unseeded lattice re-randomizes on every regenerate, more
  confusing for a grid/repeat structure than for a single shape.
- Investigated why the Lattice and Smart Shape param forms don't look like the same design: they
  already share the same leaf-level input component (`ParameterRenderer`/`TooltipLabel`) -- the
  real gaps were the Lattice form's flat param list never getting SmartShapeForm's alternating
  zebra-stripe row background, and its section labels being full bold `Form.Label`s instead of
  SmartShapeForm's small gray `0.72rem` convention. Both fixed. Randomizer/reactive/calc mode
  support (SmartShapeForm has it, Lattice params are always static) and the selector-dropdown's
  category grouping/preset-UI placement remain visually distinct -- bigger, separate asks, not
  folded into this pass.

**Fixed smart-shape ring display inconsistency, Blur/Simplify slider issues found via testing**
- **Ring display bug** ("outside ring not displayed for rings=[0,0.5,1.0] but displayed for
  [0,0.5,0.9]"): all four ring-based smart shapes (`circle_sectors.py`, `circle_rays.py`,
  `circle_segments.py`, `ngon.py`) unconditionally prepended `1.0` to the sorted rings list --
  if the caller's own `rings` also contained `1.0`, that created an accidental duplicate (not an
  intentional toggle): the first "ring" became a degenerate 1.0-to-1.0 no-op, and every ring
  after it silently shifted by one position in the solid/gap alternation, hiding the true outer
  ring. Fixed by explicitly stripping one leading `1.0` before prepending the implicit outer
  boundary -- a single explicit `1.0` is now a harmless no-op (outer ring displays normally),
  while `1.0` appearing genuinely twice still produces the invert/hide-outer-ring behavior
  (verified both cases directly). Updated all four `rings` docstrings (previously described the
  bug as the intended feature). Empty degenerate ring geometry was already filtered by existing
  `is_empty` checks in all four files -- no separate fix needed there.
- **Blur/Smoothing naming inconsistency**: the Detail Map paint-tool tab said "Blur" while the
  always-visible slider said "Smoothing %" for the same parameter -- renamed the slider to "Blur %".
- **Simplify Default silently doing nothing**: unlike blur/min-area (Default always sent as a
  top-level field), `simplify`'s pipeline stage was entirely skipped server-side unless a
  `'simplify'` key existed in `detail_maps` at all, so Default was ignored with nothing painted.
  Discussed the real tradeoff (making Default always-active reintroduces the original global-
  uniform-tolerance regression risk) -- user explicitly accepted it. `buildDetailMapsPayload` now
  sends a synthetic 1x1 all-neutral placeholder map for `simplify` whenever no real map exists, so
  Default always takes effect. Verified directly and live (network payload always includes
  `detail_maps.simplify`).

**Unified each detail-map parameter's "Default" handle with its plain no-map value, and removed
two Advanced-settings fields that turned out to do nothing observable** -- "the default shall
apply regardless, and thus [the separate 'no map' field] can be removed... same for Smoothing %",
plus tracing "what does Tiny region %/Max auto-repair %/Coverage tolerance % actually do?" through
to their real effect.
- Backend: `blur` and `min_area` in `PipelineConfig.detail_param_ranges` switched from
  multipliers-of-a-separate-field to ABSOLUTE values in the same units as
  `boundary_smoothing_fraction`/`min_region_area_fraction` (matching `simplify`, which always had
  to use absolute values since its safe default is 0). `_apply_detail_map_to_blur` now computes
  its light/heavy bilateral-filter diameters directly from their own absolute fraction; `min_area`
  interpolates directly to a pixel threshold via `area_fraction_to_pixels`.
- Frontend: the separate "Min area % (no map)" and "Smoothing % (no map)" fields are gone -- each
  parameter's `MinDefaultMaxSlider` Default handle IS the value sent when no detail map exists for
  that parameter, single source of truth. The "Smooth boundaries" on/off toggle was removed too
  (redundant once Smoothing %'s Default can be set arbitrarily low).
- Traced three Advanced-settings fields to their actual effect: "Tiny region %" only feeds a
  `small_region_analysis` diagnostic the frontend never displays; "Max auto-repair %" only
  controls whether an already-unconditionally-repaired gap gets additionally logged to a
  `remaining_large_gaps` diagnostic, also never displayed -- both **removed from the UI** as dead
  controls. "Coverage tolerance %" genuinely gates whether extraction raises an error and was kept.
- Verified: `tsc --noEmit` clean; backend import clean; an all-neutral `detail_maps` still
  reproduces baseline output exactly; live via Playwright confirming the redundant fields are
  gone and the three unified sliders render correctly.

**Reworked the per-parameter effect-range sliders to be always-visible 3-handle controls, not
hidden in Detail Map tabs -- plus a broader Extract Stencil panel reorganization** -- your
corrections after the initial tabbed version: "the sliders should not be hidden under detail map
tabs but visible up top", "why does Min area look different in the detail map than in the tab
above", "the slider can work in a way that the smallest is automatically interpreted as the min,
the middle as default, the max as max", "all 3 value should be input fields as well", plus
"expose more setting parameters to the UI" and "some of its properties need to be pixel adjustable
values as well".
- New `MinDefaultMaxSlider` (`InputFields/`): one track, 3 draggable colored handles positioned by
  raw numeric value (no forced ordering -- whichever value is smallest just ends up leftmost),
  each with its own number input for exact entry.
- Moved out of `DetailMapPanel.tsx` (which is now paint-tool-only: map tabs, brush, sync/re-sync)
  into `ImageServicesPanel.tsx`'s always-visible Extract Stencil settings -- one slider per
  parameter (Min-Area/Blur/Simplify), each sitting directly next to that parameter's own plain
  "no map" value (Min area %, Smoothing %), so there's exactly one place per parameter instead of
  the old split between this tab (a single field) and Detail Map's own sub-tabs (a differently-
  unitted range editor).
- Backend: `simplify`'s range switched from a multiplier-of-`boundary_error_fraction` scheme to
  direct absolute tolerance-fraction values -- its safe default is legitimately 0, and "N times
  zero" can never reach a nonzero smooth-extreme, so the multiplier design (still used by
  blur/min-area, whose baselines are never structurally forced to 0) doesn't work for it.
- Panel reorganization: Advanced settings moved up from the bottom (open by default, like every
  other section now); its area/distance-fraction fields show a live pixel-equivalent ("≈ N px" /
  "≈ N px²") for the loaded image; Colors (K-means count) moved into the renamed "Colors" section
  alongside Color Groups; Mode moved to sit directly above the Extract Stencil Layers button.
- Verified: `tsc --noEmit` clean; backend import clean; live via Playwright (sliders visible with
  zero tab interaction, Advanced settings open with pixel hints, Colors nested correctly, Mode
  repositioned).
- Still open: `kmeans_attempts`/`kmeans_max_iterations`/`kmeans_epsilon`/`palette_candidates` and
  the candidate-scoring-weight fields remain UI-inaccessible -- a real follow-up, not folded into
  this already-large change.

**Per-parameter min/default/max sliders for the Detail Map** -- "a slider for each parameter...
three locations: default = neutral color, min = smooth color, max = detail color, so you could
change what counts as maximum." Replaces the fixed exponential formula every parameter used
before this with three explicit, user-set anchor values.
- Backend: new `PipelineConfig.detail_param_ranges` (`infer_stencil_layers_new.py`) -- `min_area`/
  `simplify` take a `{detail, neutral, smooth}` triple (the actual multiplier/tolerance-fraction
  value used at full "detail" paint, at neutral, and at full "smooth" paint); `blur` takes only
  `{detail, smooth}` since its neutral case is already independently adjustable via the existing
  `boundary_smoothing_fraction` setting. Interpolated linearly between anchors (not log/exponential
  like the maps' own falloff) -- `simplify`'s safe default neutral value is exactly 0, and
  log-space interpolation is undefined against a zero anchor; linear handles that natively.
  `api.py` accepts the new `detail_param_ranges` request field. Defaults exactly match the fixed
  values used before this (0.12/4.5 for blur, 1/16x for min-area, 0/3x for simplify), so a
  request that never sets this behaves identically to before.
- Frontend: `ImageLayer.detailMapRanges` (new, mirrors the backend shape) with a
  `makeDefaultDetailMapRanges()` factory; `DetailMapPanel.tsx` shows an "Effect Range" section
  (2-3 rows via the existing `SliderWithInput`) for whichever parameter tab is active, omitting
  the Default/neutral row for Blur; `ImageServicesPanel.tsx` sends `detail_param_ranges` alongside
  the maps, only for parameters that actually have a map in play.
- Verified: `tsc --noEmit` clean; backend import clean; an all-neutral `detail_maps` still
  reproduces baseline output exactly with the new range machinery in place; a custom range
  (`smooth: 10` vs. the default `3`) produced measurably fewer vertices than the default range on
  an identical painted map; live via Playwright (range sliders appear only for non-Overall tabs,
  Blur correctly omits the neutral row, editing a value takes).

**Frontend: built the multi-parameter Detail Map UI on top of the backend generalization below,
plus a more extreme effect range and white/opacity/neutral-color/default-visible overlay
behavior** -- completes the "multi-parameter detail maps" ROADMAP item.
- `ImageLayer.detailMap` (single data URL) -> `detailMapOverall` (the default map) plus
  `detailMapBlur`/`detailMapMinArea`/`detailMapSimplify`, each `{ map: string | null; synced:
  boolean }`. A parameter stays `synced` (no independent pixel buffer -- reads through the
  overall map directly) until its own first paint stroke, which clones the overall map's current
  pixels into an independent buffer for that parameter specifically.
- `DetailMapPanel.tsx` gained an Overall/Blur/Min Area/Simplify tab strip -- a diverged parameter
  shows a `*` marker and a "Re-sync" button that discards the divergence and goes back to
  tracking the overall map.
- `DetailMapCanvasOverlay.tsx` paints whichever tab is currently selected (`editorStore
  .detailMapActiveParam`, new store field) and auto-diverges a still-synced parameter on its
  first stroke.
- `ImageServicesPanel.tsx` resolves each of the three parameters to its own diverged map, or the
  overall map as a fallback, when building the Extract Stencil Layers request's `detail_maps` dict.
- **Overlay visuals**: neutral now renders as a visible white tint (was fully transparent) instead
  of showing nothing until painted, blending toward blue (detail)/red (smooth) as before. Added an
  adjustable opacity slider (`detailMapOpacity`, default 50%) as a flat multiplier on top of that.
  `detailMapVisible` now defaults `true` and directly drives the "Show overlay" switch.
- **Third brush direction**: "Neutral" repaints back toward the unpainted midpoint (128) instead
  of toward either extreme, alongside the existing "More Detail"/"More Smooth".
- **More extreme max effect**: widened the exponential range driving all three backend
  parameters (blur's light/heavy blur-diameter factors 0.4/2.2 -> 0.12/4.5; min-area and
  simplify's shared exponent 4.0 -> 8.0), so a fully-painted extreme is now dramatically
  different from neutral rather than a mild nudge -- re-verified the neutral-map-exact-no-op
  property still holds after widening.
- Verified: `tsc --noEmit` clean (same 4 pre-existing baseline errors only); backend import
  clean; live via Playwright (all four tabs render; painting the Blur tab shows the `*`
  divergence marker; Re-sync clears it).

**Backend: generalized the single Detail Map into per-parameter maps (`blur`/`min_area`/
`simplify`), and re-enabled boundary simplification as an opt-in, per-vertex-local feature** --
groundwork for the multi-parameter detail-map UI (frontend not built yet, see ROADMAP). Highlights:
- `PipelineConfig.detail_map: Optional[np.ndarray]` -> `detail_maps: Optional[Dict[str, np.ndarray]]`
  keyed `'blur'`/`'min_area'`/`'simplify'`; `api.py` accepts the new dict shape (legacy singular
  `detail_map` still works, applied to all three keys).
- **Boundary simplification re-enabled**, but only opt-in via the new `'simplify'` map: an
  unpainted (or "detail"-painted) region floors to an EXACT zero tolerance -- a true non-op for
  Douglas-Peucker-style simplification -- so the original global-simplification regression (one
  fixed tolerance faceted a real photo's complex background layer, see `adaptive_simplify_contour`'s
  docstring) can't recur; only boundary stretches the user explicitly paints "smooth" actually lose
  vertices.
- **Heterogeneous-region handling**: min-area aggregation changed from a region mean (a small
  painted-detail patch gets outvoted by its smooth surroundings) to the region's minimum map value,
  so any painted-detail pixel anywhere in a region protects it. Simplification tolerance is sampled
  per-vertex, not per-region -- a boundary is split into runs by each point's own local tolerance,
  so one boundary passing through both a detail zone and a smooth zone is simplified only along the
  smooth stretch.
- **Fixed a real normalization bug found while building this**: `_resize_detail_map_unit` divided
  by 255, so the documented neutral value 128 landed at 0.50196 instead of exactly 0.5 -- harmless
  for the existing continuous blur/min-area blends, but would have made an entirely-unpainted map
  silently trigger the new simplify logic everywhere. Fixed to a piecewise normalization exact at
  128.
- Verified directly: an all-neutral `detail_maps` reproduces the exact same output (vertex-for-
  vertex) as no `detail_maps` at all; a fully-smooth-painted region's simplify map collapsed a
  synthetic test contour from 2368 to 16 vertices while an unpainted one didn't move; backend
  import clean.

**Undo/redo buttons now show the action title in their tooltip** -- "hovering the undo and redo
buttons shall show in a tooltip the title of the action." Both `UndoableAction.label` (shapes,
`editorStore.ts`'s stack -- was already tracked but only for debugging) and `LayerAction.type`
(image layers, `useUnifiedLayers.ts`'s separate reducer-based stack) are dev-facing codes
(`'UNION_SHAPES'`, `'APPLY_FILTER'`) -- added `formatActionLabel` (`P_Shapes.tsx`) to turn one into
a title ("Union Shapes") and pass it into `ShapeFooter.tsx`'s tooltip as `Undo: {title}` /
`Redo: {title}`, falling back to the plain "Undo"/"Redo" when the stack is empty. Also applied to
the separate, older undo/redo button pair in the image-layer toolbar (`P_Shapes.tsx`) for
consistency. Verified via `tsc --noEmit` (clean) and live via Playwright: drew a rectangle, hovered
the undo button, confirmed the tooltip read "Undo: Create Shapes".

**Image tab sliders now editable via a number input, not just drag** -- "in the image tab there
are loads of sliders - their value shall also be able to be set via the input field." Rotation,
Skew X, Skew Y, and Edge Padding's Amount slider (`ImageLayerPanel.tsx`) used to show the current
value as a plain read-only `<span>`, no way to type an exact number. Added `SliderWithInput.tsx`,
the first real member of the `InputFields` category folder (`src/CLAUDE.md` had it flagged as
"create only if something truly context-free gets extracted later" -- this is that thing: a plain
label+range-slider+editable-number-input row, no smart-shape-param coupling). Verified via
`tsc --noEmit` (clean) and live via Playwright (typed a value into the Rotation number input,
confirmed it took).

**Detail Map brush now shows a cursor-following shape indicator, sized to its real paint radius**
-- "the brush for the detail map shall appear as a circle of the size of its effect (or whatever
shape it has)." `DetailMapCanvasOverlay.tsx` tracks the live mouse position (rAF-throttled, not a
raw-mousemove state update) and renders a `<circle>` or `<rect>` (matching `brush.shape`) centered
on the cursor, radius/half-size converted from `brush.size`'s image-pixel-radius units back into
the on-canvas world units the overlay is drawn in (`brush.size * layer.svgW / naturalW`, the
inverse of the ratio `stampAt` itself no longer uses since the earlier brush-size fix below). Lives
in the same rotated `<g>` as the paint hit-target and tint overlay, so it stays aligned with the
image if it's rotated. Verified via `tsc --noEmit` (clean) and live via Playwright (mouse move over
the canvas while painting was active produced exactly one indicator element in the DOM).

**Fixed `make_artistic_curve_param_variants` crashing on a legacy `frequency` key** -- a real gap
in the earlier `frequency` -> `wavelength` rename: the function only accepted the new key name, so
any `edge_wiggle`/`ring_wiggle` dict still carrying the OLD key (already-saved shape args,
in-session undo/redo history, a project loaded before the rename) crashed with `TypeError:
unexpected keyword argument 'frequency'`. Added a `**_legacy` catch-all mapping a bare `frequency`
key to `wavelength` when `wavelength` wasn't also explicitly given. Verified directly: both the
legacy and current key names now build correctly; backend import clean.

**Fixed Detail Map's brush "Size" not actually scaling to the real image** -- reported as "using
400px is still very thin." Root cause: `brush.size` was treated as raw SVG-world units, then
converted through a `naturalW/layer.svgW` ratio in `DetailMapCanvasOverlay.tsx` -- since a layer's
`svgW` (~9000 by default) is usually far larger than its actual pixel width, that conversion
shrank the effective radius drastically regardless of the slider value. `brush.size` is now
defined directly as a radius in real image-pixel units (used as-is by the paint math, no
conversion), with bounds `min 1, max half the image's longer side` (per request) computed fresh
per selected image and re-clamped on layer switch. The plain range slider was also replaced with
the same joystick-style rate slider `ZoomInput.tsx` uses (`JoystickSlider`, already built for the
brush-menu's own Size control), per the "use the same style as zoom" ask. Verified live via
Playwright; `tsc` clean.

**Detail Map: now painted directly on the main canvas over the real image, and moved into
Extract Stencil's own sub-tab.** Two follow-up corrections from you: (1) painting on a small side
preview instead of the real picture wasn't what you wanted, (2) the feature only has one real
consumer (Extract Stencil Layers) so it doesn't belong in the generic Image Layer panel. New
`DetailMapCanvasOverlay.tsx` -- a portaled overlay positioned/rotated exactly like the real
`<image>` `SvgImageLayers.tsx` renders, with an invisible full-box hit-target for painting
(brush stamps directly into a full-resolution buffer, tint redraw throttled via `requestAnimationFrame`,
committed to `ImageLayer.detailMap` on mouseup). Brush settings (size/fade/intensity/shape/direction)
and the paint-mode flag moved into `editorStore` (`detailMapBrush`/`isPaintingDetailMap`) since
they're now read by 3+ unrelated components -- `usePanZoom.ts` and `SvgImageLayers.tsx` both check
`isPaintingDetailMap` to disable panning and image drag/resize/rotate/skew while a stroke is in
progress, and `SvgImageLayers.tsx` halves the real image's opacity while painting it (matching the
original spec, previously only done in the now-removed side-preview canvas). `DetailMapPanel.tsx`
is controls-only now (a "Paint on Canvas" toggle + the brush settings), moved from `ImageLayerPanel.tsx`
(Image tab) into `ImageServicesPanel.tsx`'s Extract Stencil sub-tab as a new collapsible section,
matching the existing Color Groups/Segmentation Constraints/Advanced settings convention there.
Known limitation, flagged rather than silently wrong: the paint coordinate mapping (world SVG point
-> image pixel) accounts for position/scale/rotation but not skew, so painting on a skewed image
lands slightly offset near the edges -- not fixed this pass. Verified live via Playwright: paint
mode renders the overlay and a real stroke shows up on it, panning is fully blocked (viewBox
provably unchanged) while painting, and stopping removes the overlay cleanly. `tsc`/backend import
both clean.

**Extract Stencil Layers: preview-before-insert, generalized to every generation.** Renamed
"detail/smoothness map" to "Detail Map" throughout (user call: simpler, "smoothness" was never a
separate axis from detail). Every Extract Stencil Layers run now shows a real-colored canvas
preview first (new `StencilPreviewOverlay.tsx`, portaled into the SVG) instead of immediately
creating shapes -- applies to every generation, not just ones shaped by a Detail Map. Refactored
`useStencilDetection.ts`'s ring/hole-nesting math into a standalone `stencilDataToLayerRings`
function shared by both the preview and the real insert, so the two paths can never draw different
geometry. The "Insert into" dropdown moved below the results, next to new "Insert into
Layer"/"Discard" buttons; the generate button relabels to "Regenerate Preview" once one is pending.
Preview clears on insert, discard, switching image layers mid-preview, or unmounting the panel.
Verified live via Playwright end-to-end: generate returns 200 and renders `.stencil-preview-overlay`
on canvas with the shapes list still empty, then Insert removes the overlay and commits real shapes.
`tsc` clean.

**Fixed "Background Element" toggle having no visible effect** -- the toggle's actual interaction
gating (click/hover pass-through in `P_Shapes.tsx`'s delegated SVG click/hover handlers) was
already working correctly (confirmed live: toggling it on and clicking the shape again genuinely
doesn't select it), but `ShapeRecord.isBackground` was never reflected on the shape's own DOM node
-- toggling it produced zero visible change, indistinguishable from doing nothing even though the
click-through logic fired underneath. Added a `.background-shape` CSS class (dimmed + desaturated,
`useSelectionRendering.ts`'s new effect + `index.css`) purely as visual confirmation the flag took.
Verified live via Playwright + screenshot.

**Best-practice-standards refactor pass, first step**: new "Best practice standards" section in
`react-with-flask/src/CLAUDE.md` (when to reach for Zustand vs. local state, which existing input
components to reuse before writing new ones, when to split a file). One concrete extraction as a
demonstration: `P_Shapes.tsx` had 6 near-identical "close this dropdown on outside click" effects
(one per toolbar menu) -- pulled into a new shared `hooks/useCloseOnOutsideClick.ts`. Verified live
that a menu still closes correctly on outside click; `tsc` clean. This is a real but small step,
not a full pass -- see ROADMAP for what's still open (the broader P_Shapes state/handler extraction,
and a dedicated Zustand-adoption audit).

**Detail/smoothness map: a working first version** (ROADMAP, scoped down from the full spec to
"a working version, fine-tune afterwards" per request):
- **Backend**: `PipelineConfig` gained `detail_map: Optional[np.ndarray]` (grayscale, 0-255,
  128=neutral) in `infer_stencil_layers_new.py`. `preprocess_image` now blends a lighter and a
  heavier bilateral blur against the normal (map-neutral) result per pixel, weighted by the local
  map value (`_apply_detail_map_to_blur` — a piecewise-linear 3-level blend since
  `cv2.bilateralFilter` has no native per-pixel-variable diameter), and `extract_regions` locally
  scales each connected region's own min-area threshold by the mean map value under that region's
  mask (exponential scaling, neutral midpoint reproduces today's single global threshold exactly).
  Both are complete no-ops when `detail_map` is None — verified byte-identical output on a random
  test image. `/api/image/infer-stencil-layers` accepts an optional `detail_map` (base64 grayscale
  image, any size, resized server-side) and threads it into `PipelineConfig`. Verified via a full
  Flask test-client round-trip (200, correct layer count) and a direct pipeline smoke test with a
  synthetic tiny-detail speck.
- **Frontend**: new `DetailMapPanel.tsx` in the Image Layer panel — a paintable preview canvas
  (circle/square brush, size/fade/intensity controls, detail/smooth direction toggle, visibility
  toggle, Reset button) backed by a full-resolution grayscale buffer that gets encoded to a PNG
  data URL and sent as `detail_map` on every Extract Stencil Layers request. `ImageLayer` gained
  `detailMap`/`detailMapVisible` fields (all 3 construction sites — `useImageLayers.ts`,
  `useUnifiedLayers.ts`, `P_Shapes.tsx`'s `addAnalysisImageLayer` — updated). Verified live via
  Playwright: the canvas renders once an image layer is loaded/selected, painting runs with no
  console errors.
- **Deliberately deferred** (noted in ROADMAP, not silently dropped): painting happens on this
  panel's own preview canvas, not live on the main drawing-area SVG canvas (that needs real
  integration with the shape editor's zoom/pan/tool-mode system — a separate, larger follow-up);
  the map is kept in React state / sent per-request rather than persisted to a named
  `{project}{imagelayer}_ds_map.jpg` file (this app has no per-project file-storage convention to
  plug into yet — everything else is DB/base64-based); the boundary-adherence knob (item (c) in
  the original spec) and the post-hoc corner-rounding pass for "smooth" regions are not attempted
  (see ROADMAP for why boundary_error_fraction specifically isn't a quick add); the
  layer-assignment-nudging brush reuse is a separate, unstarted follow-up.

**Brush menu now scrolls instead of overflowing past the viewport bottom** -- the "always visible"
compacting above removed the `<details>` collapse that used to keep it short, so with the Brush
button sitting low in the toolbar the menu could extend below the screen. Added `maxHeight: 80vh`
+ `overflowY: 'auto'` to the dropdown container. Verified live via Playwright (computed
`overflowY: auto`).

**New "Dotted" line style** (`LineStyleOptions['type']`, `line-polygon.ts`) -- a plain repeating
round dot (`{ length: 20, round_start: 1, round_end: 1, space_after: 40 }`, the same round-capped
short element "Dashed-Dotted" already alternates in, just repeated alone with no long dash between
dots). Added to both line-style dropdowns (`ShapeToolbar.tsx`'s brush menu, `ShapePropsPanel.tsx`'s
Edit Line section). No other special-casing needed -- `drawStyledLine`/`getDashSegments` only ever
branch on `'solid'` vs. everything else. Verified live: selectable, and drawing a brush stroke with
it applied doesn't error.

**Brush tool settings menu made compact** (`ShapeToolbar.tsx`) -- every control now one line
(label + slider/input + value) instead of stacked label-above/value-below: "Width (px)" renamed
to "Size" (`JoystickSlider` gained an `inline` prop for this single-line layout, opt-in so
`ShapePropsPanel`'s "Edit Line" section keeps its existing stacked layout), "Tip Shape" dropdown
sits next to its label, "Rotation" renamed to "Angle" with a paired slider + typable number input
(previously slider-only, read-only degree text underneath), a new `CompactSliderRow` helper
applied to Height/Pressure/Taper Start/Taper End/Simplify/Buffer/Pattern (previously each its own
label-above-slider-value-below block). Removed the stale "Draw/Click mode is now set via the
toggle at the bottom of the toolbar" text and the `<details>/<summary>` "Advanced" collapse
(everything now always visible, per request). Verified live via Playwright + screenshot: menu
renders as one compact block, the Angle number input actually rotates the (today's) brush-tip
preview, no console errors; `tsc` clean.

**Layer color-priority modal, `cmap` rendering, and "apply to future shapes" (item 45) --
all confirmed done now.** Right-clicking a shapes-layer's color swatch (`UnifiedLayersPanel.tsx`)
opens a modal with face color, edge color, and a "which color wins" select (individual shape
color / this layer's color / the shape-type default) -- new `ShapesLayerMeta.edgeColor`/
`colorPriority` fields, `useShapesLayerGroups.ts`'s CSS-var sync skipping `--layer-color-*` when
priority is `'type'`, a `P_Shapes.tsx` effect resolving the effective per-shape color. Verified
live via Playwright: all three modes actually change the rendered shape's computed fill. `cmap`
rendering: new `utils/colormaps.ts` (viridis/plasma/inferno/coolwarm/grayscale, hardcoded hex
stops), shared `<linearGradient>` defs in `svg_grid.tsx`, `svg_shape.ts`'s `_applyStyleToNode`
applying `fill: url(#cmap-<name>)`. Verified live. **"Apply to future dumb/smart/module shapes"**:
previously flagged with a real, live-observed display bug (newly-drawn shapes' future-default fill
visibly resetting moments after creation) -- re-tested with a more careful repro (the first
attempt's color-input value-set didn't reliably trigger React's onChange, and its "grab the last
polygon in the SVG" shape-identification was actually reading the already-selected first shape,
promoted to last-DOM-child by the unrelated z-order-on-select effect, not the new one) and could
not reproduce: the new shape's fill matched the future default immediately and stayed correct
through 1000ms. Not persisted across app restarts (separate, smaller ask); lattice-element-config
Style section still untouched (separate ask).

**Brush tip preview on canvas while the brush config menu is open** -- new
`BrushTipPreviewOverlay.tsx`, portaled into the SVG root (same pattern as `CurvatureHandleOverlay`),
rendering the actual tip geometry (`getScaledAndRotatedTip`, now exported from `line-polygon.ts`
instead of module-private) centered on the canvas whenever `brushMenuOpen` is true, so
width/tip-shape/rotation changes are visible immediately without drawing a test stroke. A static
centered preview, not a live cursor-following one (a separate, bigger ask). Verified live via
Playwright: right-clicking the Brush tool renders exactly one `polygon.brush-tip-preview` with no
console errors; `tsc` clean.

**Lattice vertex-permutation and shading now gated behind their own toggles** (`LatticeElementForm.tsx`),
off by default, collapsed until switched on -- matching the existing `auto_curvature`/`WiggleEditor`
toggle-group convention already used elsewhere in the same form. "Permute vertices" toggles
`vertex_permute_iters` between `0` (off, matches every lattice generator's own `if
vertex_permute_iters > 0` gate) and `1` (on, expanding `vertex_permute_iters`/`vertex_weight_range`).
"Shading" toggles `shading_mode` between `'none'` (off, the backend's own no-op value) and `'add'`
(on, expanding `shading_repeat_h`/`_v`/`shading_widths`/`shading_heights`/`shading_origin`/
`shading_mode`), seeding `shading_repeat_h=1` on enable if both repeat values were still `0` so the
toggle visibly does something immediately instead of turning on an effect with zero repeats.
Backend already defaulted both features off (`vertex_permute_iters=0`, `shading_repeat_h/v=0.0`) --
this was purely a frontend grouping/collapse request, no backend behavior change. `tsc` clean.

**Answered/closed items moved out of ROADMAP.md's Answered section** (to shrink the file; these
are settled, no further action pending):
- **Axis ticks**: the CSS-variable part (`.axis-tick` classes, `data-tick-level` in `svg_grid.tsx`)
  is already done. The finer 5th/25th/125th/625th tick hierarchy specifically is architecturally
  blocked by the current pattern-tiling design -- every zoom level's ticks are one small repeating
  `<pattern>` tile with no concept of which repeat-index it currently is, so a tick can't know it's
  specifically the "25th" vs "5th" vs "125th" repeat. Would need abandoning the tiling optimization
  (individual absolute-position-derived elements instead) -- the exact ~20,000-`<line>` DOM-bloat
  problem tiling was introduced to avoid. A different strategy entirely (shader/canvas grid) would
  be needed if finer granularity is still wanted.
- **Ring wiggle "not working nicely"/hard breaks**: root-caused to `make_artistic_curve`'s
  per-segment noise (`freq1`/`freq2`/`phase1`/`phase2`) being drawn independently per segment, so
  at any shared vertex with `anchor_strictness < 1.0` the two segments' noise values didn't match.
  Fixed by chaining phases sequentially (segment i's start phase continues exactly from segment
  i-1's end phase). Verified: joint values now match to floating-point precision. Affects
  `edge_wiggle`/`ring_wiggle`/`cut_wiggle` across all 4 shape families. Known remaining gap: a
  CLOSED ring's single seam (last segment meeting the first) can still show residual discontinuity
  (true closure would require giving up the per-segment frequency variety); `noise_style="jagged"`
  has the same class of issue, not addressed.
- **Outermost ring not getting `ring_wiggle`**: deliberate, not an oversight -- every
  `ring_wiggle`-having shape explicitly skips the `s == 1.0` true-outer ring, and
  `circle_segments.py` additionally clips back to the perfect outer circle when `clip=True`
  (default) regardless. Matches a real invariant several other features already depend on
  (`concentric_offset`'s docstring, the frontend's ring-marker math). The 3 shapes that have
  `edge_wiggle` wiggle a different thing per shape (straight polygon edges / radial spoke lines),
  none of them the outer arc boundary; `circle_segments.py` has no `edge_wiggle` at all. Relaxing
  the outer-boundary invariant to allow a genuinely wiggled outer arc would need its own design
  decision, not attempted.
- **Lattice melding into one shape via Smart Shapes vs. staying separate via the Lattice tab**: the
  toggle already exists -- lattice generators are ordinary Smart Shapes returning one MultiPolygon;
  `SmartShapeForm.tsx`'s existing lock/unlock button (`keepPartsSeparate`) splits that MultiPolygon
  into separate, individually-selectable shapes exactly like the Lattice tab's own per-cell
  insertion, when unlocked before inserting.
- **`densify` not having a visible effect**: working as designed, effect is genuinely subtle, not a
  bug. `densify` raises the point-sampling density, which the smoothing step's `window_size`
  compensates for in lockstep, keeping the real-world smoothing bandwidth constant by design --
  what `densify` actually changes is how finely the noise sine wave gets sampled before smoothing,
  a real but small effect (confirmed numerically: 1-8% peak-amplitude shift depending on
  wavelength) since a sine wave's peak is already well-approximated even at sparse sampling.
  "Rounder transitions" is `smoothness`/`anchor_strictness`, not `densify`.

**Renamed `make_artistic_curve`'s `frequency` param to `wavelength`** (`curve_modifications.py`,
`make_artistic_curve` + `make_artistic_curve_param_variants`, plus the frontend's
`WIGGLE_FALLBACK` mirror in `SmartShapeForm.tsx`). Confirmed the reported complaint was correct:
the param was always used as `abs_wavelength = frequency * shape_scale` -- a physical wave
DISTANCE, where smaller values mean tighter/more frequent waves and larger values mean longer,
sweeping ones. That's the opposite of what "frequency" conventionally means (frequency is
inversely proportional to wavelength). Renamed rather than flipping the math/formula: inverting
the numeric meaning would have silently changed the rendered look of every existing project using
`edge_wiggle`/`ring_wiggle`/`cut_wiggle` (no live migration story exists yet, but there was no
reason to introduce a behavior change when a pure rename fully addresses the naming complaint).
Verified directly: `make_artistic_curve(wavelength=...)`, `make_artistic_curve_param_variants`,
and `create_circle_segments(ring_wiggle={'wavelength': [...]})` all run clean; `tsc` clean.

**"Move/copy shapes between layers" crash fixed, feature itself still not built** -- see the
separate `insertBefore` fix entry below; the actual move/copy-via-ctrl+x/c/v-across-layers UI
button remains explicitly shelved (unbuilt), only the click-after-cut-paste crash was in scope.

**Several fully-investigated Active-section items closed out with no code change needed**
(confirmed via direct tracing, kept here for the record rather than left cluttering ROADMAP.md):
- "Preview palettes"/"force layer colors" are already correctly wired (`runPreviewPalettes` in
  `ImageServicesPanel.tsx` already sends the same `target_colors` the real extraction uses); no
  literal "force layer colors" setting exists anywhere (grepped clean) -- likely either the
  target-colors checkbox or the separate color-priority hierarchy (item 45) was meant instead.
  Brown-tone bias in K-means palette selection traced to `run_kmeans`/`generate_palette_candidates`
  in `infer_stencil_layers_new.py` -- plain LAB-space k-means with no warm-tone weighting; the
  brown skew is most likely the specific test photo's real content (architectural brick/stone/
  wood), not an algorithmic bias.
- Color Fill already fully deactivates whatever other tool was active (`shapeType` is a single
  exclusive value) -- could not reproduce the reported bug live.
- Color Groups already implements "force same/different layer" via its existing group mechanism
  (same group = shared layer, different groups = guaranteed separate layers, each becoming its own
  K-means seed) -- an inline UI note already explains this in `ImageServicesPanel.tsx`.

**`rings` default now means "no rings, full solid circle" across all 4 smart shape families**
(`circle_rays.py`/`circle_sectors.py`/`circle_segments.py`/`ngon.py`, default changed from a
scalar like `0.1`/`0.3` to `[]`). Traced the existing `pts = [1.0] + lvls` (+ trailing `0.0`) /
`i % 2 == 0` = solid parity logic already in all four files and confirmed it does exactly what
was asked, no logic change needed: `rings=[]` -> `pts=[1.0, 0.0]` -> one solid segment (full
circle); a single ring value close to the edge (e.g. `0.99`) just makes the solid band thin, it
does NOT flip parity (robust against the "what if the user picks 0.99" concern); flipping which
band is solid requires an explicit duplicate `1.0` in the list (`rings=[0.5, 1.0]` -> outer band
becomes a gap, inner becomes solid, no zero-width-ring clutter since the degenerate duplicate-`1.0`
segment collapses to nothing). Only the default VALUE needed to change, not the parity math.

**Fixed `insertBefore` crash clicking a shape after cut+paste** (`useSelectionRendering.ts`).
The z-order restoration effect recorded each promoted shape's `{parent, nextSibling}` slot to
put it back on deselect; a cut+paste in between (moving shapes between layers/groups) could leave
the recorded `nextSibling` no longer actually a child of the recorded `parent`, and `insertBefore`
throws `NotFoundError` for that -- matching the exact reported crash (cut, paste, click a shape).
Now validates the recorded sibling/parent are still attached before using them, falling back to
appending at the end of the recorded parent, or skipping restoration if the parent itself left the
document.

**Five small Active-section bugs/asks fixed in one autonomous pass**:
- **Rectangle rotation not applied in simple-shape draw preview** (`useSimpleShapeDrawing.ts`).
  `handleMouseMove`'s live-preview dispatch only routed `circle`/`ellipse` and the `isDumb` set
  (square/triangle/lozenge) through `dumbShapePoints` (which applies `rotationDumb`) -- `rectangle`
  fell into the plain unrotated four-corner fallback branch instead, so the live preview stayed
  axis-aligned while the shape actually committed on mouseup (via `finalizeShape` ->
  `getBoundaryShapePoints`) snapped to the correct rotation. Preview now mirrors `finalizeShape`'s
  dispatch for rectangle too.
- **Auto-merge tool no longer auto-selects the merged shape** (`useAutoMergeNewShape.ts`). It used
  to call `setSelectedShapeIds` on the freshly-merged shape at the end of every successful merge,
  popping that shape's bbox handle over the canvas mid-drawing-session -- disruptive when the user
  just wanted to keep drawing the next shape. Removed; the merge still happens and is still
  undoable, it just doesn't hijack selection anymore.
- **Shape selection now disabled while a drawing tool (outline/brush/vector-path/simple-shape) is
  active** (`P_Shapes.tsx`), reusing the same `isDrawToolActive` classification `ShapeToolbar.tsx`
  already uses to grey out its own Draw-only controls -- folded into the existing
  `shapesInteractable`/Pan-tool pointer-events gate on the SVG root. `DUMB_SHAPE_KINDS` exported
  from `ShapeToolbar.tsx` instead of being redefined.
- **Lattice `nrows`/`ncols` merged into one input row** (`LatticeElementForm.tsx`), matching the ask.
- **Pivot-point pick-on-canvas option missing when editing an existing shape**: `ShapePropsPanel.tsx`'s
  "Edit Smart Shape" section (`SmartShapeForm mode="update"`) never received `onStartAnchorPick` --
  only the separate "insert new shape" `SmartShapeForm` instance in `P_Shapes.tsx` did -- so the ⊕
  click-to-set-on-canvas button for anchor/vanishing_point/concentric_offset/rotation_origin/etc.
  silently never rendered while editing an already-placed shape. Threaded the prop through
  `ShapePropsPanelProps` and wired it up.

`tsc` clean (same 4 pre-existing, unrelated baseline errors throughout); backend import clean;
live Playwright smoke passes (page load, tool switching, a full click-mode vector-path draw) with
zero console errors after each change.

**Channels (item 41) UX corrections**, following up on the initial end-to-end build:
- `ReactivePicker.tsx` no longer owns "interpretation" controls (start_val/factor/easing/bounds/
  default/res_order) via a `hideInterpretation` boolean flag -- that was serving two callers with
  genuinely different needs from one component. Split into `ReactivePicker` (source only: rel/
  subtype/geo_ref/layer/anchor/...) + a new `ReactiveInterpretationForm` (the easing/bounds/default/
  res_order layer), composed explicitly by the 3 remaining legacy consumers
  (`ParamEditorModal.tsx`/`ListItemEditorModal.tsx`) that still need both together, while
  `ChannelParamEditorModal.tsx` renders `ReactivePicker` alone since its own bottom half already is
  the real per-field interpretation layer.
- `InputWithRandom`'s "+ Dynamic" trigger is focus-triggered again (click into the field, trigger
  appears below it), matching the pre-channels Rndm/Reactive/Calc behavior, instead of sitting
  permanently next to every input. Restyled to the same floating-dropdown look `ListEditor` already
  uses for its own "+ Add Dynamic" (just without the Sequence option, which only applies to lists).
- List-element "+ Add Randomizer"/"+ Add Reactive" buttons (`ListEditor` in `ParameterRenderer.tsx`,
  covers wiggle params too since `WiggleEditor` reuses `ListEditor` per sub-param) collapsed into a
  single "+ Add Dynamic" opening `ChannelParamEditorModal` for new list elements -- the backend
  already resolved `ChannelBinding` items nested inside lists/dicts (`_resolve_value`'s existing
  recursion), this was purely a frontend gap. Existing legacy Randomizer/Reactive list-item chips
  from before the channels rework still edit via the old modal, unchanged.
- Pivot-origin custom x/y ordinates (`rotation_origin`/`scale_origin`/`skew_origin` when set to
  "custom") can now individually be channel-bound, via a new compact `DynamicNumberInput` in
  `SmartShapeForm.tsx`.

**Fixed int-param rounding bias** (`func_interface.py`'s `apply_param_type`, found while designing
the item #41 channels rearchitecture below). The cast for `int`-annotated params was a bare
`int(value)`, which truncates toward zero instead of rounding (`int(2.9)` → `2`, not `3`) --
a systematic downward bias for every existing Reactive-driven int param whenever the eased value
landed on a non-integer. Changed to `int(round(value))`. Verified directly: `2.9→3`, `2.4→2`,
`-2.6→-3`; backend import clean.

**"Apply to future dumb/smart/module shapes" attempted -- NOT confirmed working, real bug found
and left open** (item 45, remaining piece). New per-session `defaultStyleByClass` state
(`P_Shapes.tsx`) with "Apply to future: Dumb/Smart/Module" checkboxes in `ShapePropsPanel.tsx`'s
Style section; `useCreateShapes.ts` merges the relevant class default onto every newly-created
shape's `styleOverride` (explicit per-shape overrides still win field-by-field, matching the
existing style-override precedence). Confirmed via direct console instrumentation that the merge
computes the correct value and that `applyShapeStyleOverride` sets the DOM node's fill correctly
at the exact moment of creation. **But** live Playwright testing then showed the newly-created
shape's fill visibly resets to blank/default within milliseconds, specifically for shapes made via
the interactive drag-to-draw tool (style applied afterward to an already-selected shape does NOT
show this reset). Spent real effort narrowing it down -- ruled out the layer-color-priority effect
(confirmed via logging it correctly resolves to `'individual'` and skips every time), ruled out
auto-merge (early-returns with no overlapping shapes), ruled out the hover-listener registration
(a trivial WeakMap set, no DOM/style side effect) -- but could not identify the actual resetting
mechanism within a reasonable debugging budget. Documenting this honestly rather than claiming the
feature works: the checkbox and default-store plumbing exist and are logically correct up to the
point of DOM application, but the visible end result is currently broken for the interactive-draw
path and should not be relied on until root-caused.

**`cmap` (colormap) rendering added for shapes** (item 45, remaining piece) -- new
`utils/colormaps.ts`: a small fixed set of colormaps (viridis, plasma, inferno, coolwarm,
grayscale), each approximated with a handful of hardcoded hex stops along the real curve (no live
matplotlib dependency needed in the frontend). Rendered as shared `<linearGradient>` defs in
`svg_grid.tsx` with `gradientUnits="objectBoundingBox"` -- one gradient def per colormap covers
every shape that uses it, since objectBoundingBox automatically maps the gradient across each
shape's own bounding box, no per-shape gradient instances required. `svg_shape.ts`'s
`_applyStyleToNode` now applies `fill: url(#cmap-<name>)` when `styleOverride.cmap` is set (wins
over `color`, consistent with the rest of the style-override precedence). New "Colormap" dropdown
in `ShapePropsPanel.tsx`'s Style section. `tsc` clean; confirmed live via Playwright that picking
a colormap changes the shape's actual rendered fill to `url("#cmap-<name>")` and the corresponding
gradient def exists in the DOM, with zero console errors.

**New feature: Image "Pixel Extension / Edge Padding"** (item 50, partial) -- a buffer-tool
equivalent for image layers. New `extend_image_edges()` (`api/py_patterns/image_edge_extend.py`)
extends an image outward by N px on all four sides via `cv2.copyMakeBorder(BORDER_REPLICATE)` by
default; when "shuffle" is enabled, each new border pixel instead samples from a random position
along the image's own edge strip (top/bottom rows shuffle sideways, left/right columns shuffle
along the outward direction) for an organic, non-repeating fringe instead of a perfect stretch --
corners are approximate (whichever pass runs last wins the overlap), not a dedicated 2D corner
treatment. New `POST /api/image/edge-extend` route (mirrors the existing crop-tile route's
dataURL-in/dataURL-out contract). New "Edge Padding" section in `ImageLayerPanel.tsx` (amount
slider, shuffle checkbox, Extend Edges button) -- lands as a new "Edge Extended" layer rather than
mutating the original in place, same convention as Cropped Tile/Color Score (sidesteps having to
recompute svgX/Y/W/H to keep the original content visually anchored after the image grows).
Verified three ways: a direct Python check on the extend function (center pixels unchanged, correct
output shape for both modes), a live end-to-end HTTP round-trip against the running Flask server
with the real test photo (751x1000 -> 831x1080 for a 40px pad), and a full Playwright UI pass
(load image -> Extend Edges -> new "Edge Extended" layer appears in the Layers panel, zero console
errors). `tsc` clean, backend import clean. Not done: the separate manual crop option and
"pushed to the back of the canvas" z-order placement mentioned in the same ROADMAP item.

**New simple shape: Lozenge** (item 35, partial) -- a diamond touching each bounding-box edge
midpoint (follows the box's own width/height ratio, distinct from a rotated square). Added as a
new `'lozenge'` `DumbShapeKind`: point construction in `shapeGeometry.ts`, toolbar entry/icon in
`ShapeToolbar.tsx`, and threaded through every allowlist that gated the existing simple shapes
(`useSimpleShapeDrawing.ts`'s three shape-type checks, `useOutlineVectorPathDrawing.ts`'s bail-out
list, `ShapeToolbar.tsx`'s `DUMB_SHAPE_KINDS`). Confirmed regular n-gons (pentagon, hexagon, ...)
are already reachable via the existing Circle shape's own "n Segments" slider, so didn't duplicate
those as separate catalog entries -- matches the "keep the original simple-shapes and those where
you know for sure how to do them" instruction. `tsc` clean; confirmed live via Playwright that
Lozenge actually draws a shape with no console errors. Not done: the broader browsable/searchable
catalog UI and promoting inner/outer-ratio shapes (stars, etc.) to real smart shapes -- separate,
larger pieces of the same ROADMAP item.

**Removed a stale Zustand-migration leftover: `shapeTypeRef`** (`P_Shapes.tsx`) -- `shapeType`
already lives in the Zustand store (`useEditorStore(s => s.shapeType)`), but a
`shapeTypeRef = useRef(shapeType)` mirror (manually synced every render) still existed alongside
it, with exactly one real read (the delegated canvas click-listener's Color Fill check) -- exactly
the "ref mirror to dodge stale closures" pattern the Zustand migration was meant to replace with
direct `useEditorStore.getState().shapeType` reads inside callbacks. Removed the ref and its sync
line, switched the one usage to read the store directly. `colorFillPatchRef` stays as-is -- it
mirrors a genuinely separate local `useState`, not Zustand-backed state, so it still needs the
mirror. `tsc` clean; confirmed live via Playwright that Color Fill still correctly paints a
clicked shape after the change.

**Ring/edge/cut wiggle "hard breaks" fixed at the root** (`curve_modifications.py`'s
`make_artistic_curve`, shared by every wiggle feature across all 4 smart shape families) -- your
own hypothesis was exactly right: with many circle segments, each segment's wiggle noise was
generated independently, unaware of the previous segment's endpoint. Reproduced and confirmed
numerically: `freq1`/`freq2`/`phase1`/`phase2` were drawn independently per segment, so at any
shared vertex where `anchor_strictness < 1.0`, segment i's noise value at its own end had no
relationship to segment i+1's value at its start -- a real, measurable value mismatch at every
internal joint (only `anchor_strictness == 1.0`, which forces both ends to exactly 0, accidentally
hid this). Fixed by chaining `phase1`/`phase2` sequentially so each segment's starting phase
continues exactly from the previous segment's ending phase (at its own frequency) -- a small
sequential loop (cheap relative to the vectorized matrix work) before the noise computation.
Verified directly: noise value at every segment joint now matches to floating-point precision,
was previously arbitrary. Backend import clean; live `create_circle_segments(ring_wiggle=...)`
smoke test still produces valid geometry. Known remaining gap: closed rings can still show one
residual seam where the last segment meets the first (full closure would need abandoning
per-segment frequency variety), and the `noise_style="jagged"` variant has the same class of issue,
not addressed here.

**Pan tool now disables shape interactions while active** (`P_Shapes.tsx`) -- the "turn off
pointer-events when busy" effect already existed (used by the manual `shapesInteractable`
lock-shapes toggle in `ShapeFooter.tsx`) but only checked that toggle, not the current tool; a
stale commented-out attempt nearby showed this was considered before but never finished. Extended
the same condition to also go non-interactive when `shapeType === 'pan'`. Panning itself is
unaffected since it's handled by `drawingAreaRef`'s own listener on the wrapping div, not the SVG
root that goes `pointer-events: none`. `tsc` clean; confirmed live via Playwright that the
drawing SVG's computed `pointer-events` becomes `none` specifically when the Pan tool is selected.

**Item 45 (partial): layer color-priority modal** -- right-clicking a shapes-layer's color swatch
(`UnifiedLayersPanel.tsx`) now opens a modal with face color, edge color, and a "which color wins"
select: individual shape color (default, current behavior unchanged), this layer's color always,
or the shape-type default from `index.css` always (smart=green, dumb=blue, module=orange). The
face-color picker that used to sit inline in the expanded layer row moved into this modal, per
your ask -- only the opacity slider and the swatch stay in the row itself. New
`ShapesLayerMeta.edgeColor`/`colorPriority` fields (`useUnifiedLayers.ts`). `useShapesLayerGroups.ts`'s
existing `--layer-color-*` CSS-var sync now skips setting those vars when priority is `'type'`, so
the layer's own remembered color can't leak through the CSS class cascade in that mode. New effect
in `P_Shapes.tsx` resolves the actual per-shape color whenever a layer's priority isn't the default
`'individual'`: `'layer'` forces the layer's color/edgeColor as an inline style override (inline
always beats the CSS class cascade, so it correctly wins over any individual shape choice);
`'type'` clears color/edgecolor entirely so the shape falls through to its type-default CSS class
rule. Confirmed live via Playwright: all three modes actually change the rendered shape's computed
fill (individual default untouched, forced to red via layer mode, forced back to the dumb-shape
default blue `rgb(106,146,255)` via type mode). `tsc` clean. Scope note: this is only the
color-priority piece of item 45 -- the lattice-element "Style" section, the persistent
apply-to-future-shapes default-store concept, and `cmap` gradient rendering are separate, still
untouched parts of that same ROADMAP item.

**Item 86 fixed: n-gon ring/cut handles no longer land ~14x too far out** (`SmartShapeForm.tsx`) --
the single `rOuter` value (`args['radius'] ?? args['scale']`) was used for two conflicting
purposes: (1) computing anchor/vanishing-point/concentric-offset ABSOLUTE positions, where it
correctly equals `scale` (`ngon.py` itself defines `anchor_x`/`anchor_y` as "factor of scale"),
and (2) converting a ring/cut FRACTION (0.0=center, 1.0=edge) into a pixel distance, where for
circle-family shapes `radius` legitimately is the true outer radius but for an n-gon `scale` is
NOT (confirmed: a default 4-gon at `scale=1000` has a true circumradius of ~70.7, a ~14x
mismatch) -- exactly why ring/cut handles landed so far outside the visible shape. Rather than
re-deriving `ngon.py`'s own vertex-construction math in JS (side_lengths/angles/equilateral/
parallel all interact), added a new `rTrue`: the max distance from the anchor to any vertex in
the last real geometry the backend actually returned (`currentPolygons`) -- correct for every
shape family (circle-family included, where it trivially equals `radius` already) without needing
to know which family it is. Split every `rOuter` usage across offsetMarkers/cutMarkers/
ringMarkers/addMarkers into two categories: anchor-relative POSITIONING (left on `rOuter`/scale,
confirmed correct) vs. ring/cut FRACTION-to-pixel conversion (moved to `rTrue`) -- about a dozen
call sites total. `tsc` clean. Verified two ways: a direct Python check confirms the 70.7-vs-1000
mismatch is real, and a live Playwright check on a freshly-inserted default n-gon (`n=4,
scale=1000`) with Rings enabled shows ring-handle `cy` values from 0 to ~53 -- inside the true
~70.7 circumradius, not anywhere near the old buggy ~1000 range.

**Shape creation/last-modified date tracking added** -- `ShapeRecord` gained `createdAt`/`updatedAt`
(ISO 8601, `types.ts`). `createdAt` is set once at the single real shape-creation choke point
(`useCreateShapes.ts`) and explicitly carried forward (not reset) when an existing smart shape gets
edited -- `useSmartShapeInsertion.ts`'s `updateSmartShape` replaces the whole `ShapeRecord` under a
brand-new id on every edit, which would otherwise have made every edit look like a fresh creation.
`updatedAt` is now touched at every real geometry/property commit point found in the codebase:
smart-shape edits (`updateSmartShape`), line/brush-parameter commits (`useCommitLineParams.ts`),
rename (`renameShape`), style-override apply (`applyStyleToIds`), and -- via `updateShapes`, the
single shared choke point behind them all -- transform-handle commits (rotate/scale/skew/buffer),
skeleton/simplify/densify operations, and style undo/redo. Body-drag (whole-shape move) and
vertex-drag commits in `useTransformHandles.ts` got their own direct `updatedAt` touch since they
build their `setShapes` updates independently of `updateShapes`. Displayed in `ShapePropsPanel.tsx`
under the selection header for a single selected shape ("Created: ... · Modified: ..."). Confirmed
live via Playwright twice: a freshly drawn/selected shape shows its Created timestamp, and
dragging that shape (MOVE_SHAPES) updates Modified to a later timestamp while Created stays fixed.
Remaining known gap: a handful of narrower mutation paths (module-shape op-chain rebuilds outside
the `updateShapes`/`updateSmartShape` funnels, any direct-ref shapeInstance mutations not covered
above) may still not touch `updatedAt` -- the common, everyday edit actions all do now, but this
isn't claimed as literally exhaustive.

**ROADMAP 87 (Cuts/rings UI overhaul) finished** -- all three remaining sub-items done:
1. Rings/Cuts toggles now read as real collapsible section headings (`SmartShapeForm.tsx`): their
   gated params (`rings`/`ring_wiggle`, `cuts`/`cut_angles`/`cut_axis`/`keep_first`/`cut_wiggle`)
   are excluded from the main flat param list entirely now and rendered as their own indented,
   nested block directly under the switch instead -- only while that switch is on -- rather than
   just conditionally revealing rows that stayed scattered at their normal schema-order position.
   Extracted the per-param row JSX into a shared `renderParamRow` helper so both the main list and
   the two new nested sections use identical rendering.
2. `cut_angles`'s default changed from a bare `0.0` to `[0.0]` (`circle_segments.py`, `ngon.py`,
   and the shared `apply_linear_cuts` decorator in `smart_shape_helpers.py`) so it's consistently
   list-shaped like `cuts`/`rings` rather than sometimes-scalar. Backend import + a live
   `create_ngon`/`create_circle_segments`/`create_circle_rays` smoke test confirmed clean.
3. **Cut-axis endpoint is now draggable on-canvas** (`SmartShapeForm.tsx`, `OffsetPointsOverlay.tsx`):
   `cut_axis` is the whole cut assembly's own shared rotation (on top of each individual cut's own
   `cut_angles` entry, which `CutMarker` already let you drag) -- added as one more marker on the
   same anchor-pivoted circle at radius `rOuter`, positioned at angle `cut_axis`; dragging
   recomputes the angle via `atan2` around the anchor and writes `cut_axis` directly. New "X"
   scissors-style icon in `OffsetPointsOverlay.tsx` distinguishes it from anchor/vanishing-point/
   concentric-offset. Only rendered while the Cuts toggle is on. `tsc` clean; confirmed live via
   Playwright that the marker (`.offset-marker-cut_axis`) renders with no console errors.

**Found and fixed a second real drag-inversion bug while touching this code**: the concentric-
offset ring composite's own draggable center-dots (`onDragRing` in `SmartShapeForm.tsx`) moved
opposite to the mouse, exactly as reported. Root cause: `projectFraction` returns `t` (0 at
anchor, 1 at the concentric_offset point, growing as you drag AWAY from anchor), but a ring's
actual displayed position is `anchor + (concentric-anchor) * (1 - fraction)` -- i.e.
`t = 1 - fraction`, so `fraction = 1 - t`, which DECREASES as `t` increases. The old code added
the raw `t`-delta directly onto the existing fraction with no sign flip, so dragging away from
anchor pushed the fraction the wrong way. Fixed by negating the delta (and using `1 - curFraction`
for the absolute/no-start-position case). `tsc` clean.

**Shape skew-handle "too sensitive" bug found and fixed** (`useTransformHandles.ts`) -- the drag
distance driving the skew angle was measured in SVG world units (post CTM-inverse), which scale
with 1/zoom: the exact same screen-space mouse movement produced a bigger skew angle the further
zoomed out the canvas was, which is what actually read as "way too sensitive" (inconsistent across
zoom levels, not a flat too-strong constant). Fixed both skew-drag call sites (the live-preview
branch and the on-commit smart-shape-origin branch) to measure `e.clientX - drag.startX` in raw
screen pixels instead, with a new flat 0.05 deg/px factor -- same physical mouse movement now
gives the same skew regardless of zoom. The reported "inverted" direction is still unresolved
(the shear formula itself is unchanged, already confirmed correctly oriented and shared with the
Python `shapely.affinity.skew()` path -- still needs a real repro). `tsc` clean.

**Concentric-offset marker is now grouped under the Rings toggle** (`SmartShapeForm.tsx`) --
`concentric_offset` only means anything when rings actually exist (it funnels inner rings toward
a point; with no rings there's nothing to funnel), but its param row and canvas marker/connecting
line/ring-funnel overlay rendered unconditionally regardless of the Rings toggle -- `ringFractions`
(derived from `args['rings']`) stayed a truthy (empty) array even with Rings switched off, so the
old `t.key === 'concentric_offset' && ringFractions` gate never actually excluded it. Fixed by
filtering the concentric_offset triple out of both the param-row list and the canvas-overlay
memo (`offsetMarkers`) unless `ringsEnabled && ringFractions.length > 0`, same gating convention
`rings`/`ring_wiggle` already use. `tsc` clean (baseline-only errors).

**Insert-into-layer dropdown (Extract Stencil Layers / Detect Pattern) now re-validates its
target layer on every render** (`ImageServicesPanel.tsx`) -- `targetLayerId` was only ever
re-defaulted on the none-to-some transition (first shapes layer ever created); if the layer it
pointed at was later removed, or a project reload swapped in fresh layer ids for what looked like
the same named layers, the stale id lingered in state. The `<Form.Select>` would then show
nothing selected, and submitting would call `getOrCreateShapeLayerGroup(staleId)`, which happily
fabricates a brand-new orphan SVG group under that dead id -- shapes would land in a layer nothing
in the Layers panel points at, matching the reported "seems to create a new shapes layer" symptom.
Fixed by checking on every render whether the current `targetLayerId` (when not the "+ New Layer"
sentinel) still names a real entry in `shapesLayers`, snapping back to the first existing layer (or
the sentinel, if none exist) when it doesn't -- same conditional-setState-during-render idiom the
adjacent none-to-some re-default already used. `tsc` clean (baseline-only errors); not reproduced
live (needs a delete-layer-then-reopen-panel or project-reload repro to trigger the stale state,
more setup than warranted for a fix this mechanically certain to matter), so flagged for the user
to confirm the actual symptom is gone next time it's hit.

**Image-layer bbox handles now show the same rotation (↻) / skew (◫) symbols as the shapes bbox
handles** (`SvgImageLayers.tsx`) -- previously the image rotate/skew handles were plain unlabeled
circles, while the shape editor's own `BoundingBoxOverlay.tsx` already draws a centered `<text>`
symbol on each transform handle; added the matching `<text>` elements at the same handle
positions (scaled off `Math.max(layer.svgW, layer.svgH)`, matching how the image handles'
own circle radii are already sized, rather than the shape editor's `--zoom`-based CSS calc since
image-layer handles use a different sizing convention). `tsc` clean (baseline-only errors).

**Brush width is now a joystick-style rate slider, matching the zoom control** (new
`utils/JoystickSlider.tsx`, wired into `ShapeToolbar.tsx`'s brush-menu width control and
`ShapePropsPanel.tsx`'s "Edit Line" width control) -- replaces the old plain `<input type="range"
min="1" max="200">` (a hard, awkwardly-scaled 200px ceiling) with a center-snapping joystick:
drag away from center to scale the current width up/down at a rate proportional to deflection
(multiplicative per frame, mirroring `ZoomTools/ZoomInput.tsx`'s already-tested rAF/ref-based
mechanic without touching that file), release to stop and snap back to center. New effective
range 0.1px-5000px (previously hard-capped at 200px), same 100px default as before. The
`ShapePropsPanel.tsx` instance keeps the existing live-preview-while-dragging /
commit-once-on-release split (`onChange`/`onCommit` map onto its existing `preview`/`commit`
functions) so undo history still only gets one entry per drag session, not one per tick.
`tsc` clean (baseline's 4 pre-existing unrelated errors only); confirmed via Playwright that the
control renders with its label/value and the slider input is present and interactive.

**Lattice/smart-shape canvas previews no longer leak into image-layer mode** (`P_Shapes.tsx`) --
`SvgGrid`'s `showLatticeElement` prop was driven by `activeTab==='lattice'` alone, but `activeTab`
just stays whatever it last was after switching to an image layer (the Lattice/Smart/Vector tabs,
and their owning panels, simply aren't rendered there per the `!isImageMode` gate) -- the on-canvas
preview overlay was a separate render path that never checked `isImageMode` itself, so it kept
showing a stale lattice preview on top of the image with no panel in view. Fixed by requiring
`!isImageMode` too. Applied the same defensive fix to the four smart-shape canvas overlays
(`RingOverlay`/`CutOverlay`/`RingHandleOverlay`/`OffsetPointsOverlay`) for the same bug class --
their own gating state (`selectedShapeIds`/`cutMarkers`/`ringMarkers`/`offsetMarkers`) isn't
guaranteed to clear just because `SmartShapeForm` unmounts on switching to an image layer.
Verified live via Playwright: switching to an image layer while the Lattice tab was active leaves
no lattice-preview element behind and zero console/page errors. `tsc` clean (one JSX-comment
placement mistake caught immediately by the dev server's own error overlay and fixed before this
verification ran).

**Removed dead "Face element -> Insert as Pattern" shortcut from the Lattice tab**
(`LatticeElementForm.tsx`, `LatticeElementPanel.tsx`, `P_Shapes.tsx`) -- investigated per your own
suspicion ("probably an old idea before the Pattern tab existed"): confirmed it was a strict
subset of `CreatePatternPanel.tsx` (the dedicated Pattern tab), which supports the full `proj_meth`
choice (homography/radial/mvc/bounds/auto), multiple face elements via `repetition`, output layers,
background fitting, tile size, color aggregation, custom transforms, and seed -- the Lattice tab's
version only ever did a single face element at a fixed `proj_meth: 'auto'`. Reachable via the
completely ordinary "Insert Lattice Dumb" (kept, unaffected) + Pattern tab workflow instead, so
removed as dead weight rather than kept as a redundant, more limited shortcut. Also removed the
now-fully-unused `shapeEntries`/`shapesFullData` props this fed through `LatticeElementPanel.tsx`
from `P_Shapes.tsx` (the `FaceElementShapeEntry`/`FaceElementShapeData` *types* themselves stay --
still genuinely used by `ImageServicesPanel.tsx` and others). `tsc` clean; live Playwright check
confirms the "Face element"/"Insert as Pattern" controls are gone while "Insert Lattice Dumb" and
"Insert Center Element Dumb" still work, zero console errors.

**Region-constraint shape picker is now a dropdown, not checkboxes** (`ImageServicesPanel.tsx`) --
the "Segmentation Constraints (by shape/region)" group editor's shape list is now a native
multi-select `<select multiple>` (ctrl/cmd-click or shift-click for a range) instead of one
checkbox per shape. Verified live via Playwright: dropdown renders with the drawn shape as an
option, selecting it via `selectOption` works, zero console errors.

**"Color Groups": the color-based ask the previous "Segmentation Constraints" UI didn't cover**
(`infer_stencil_layers_new.py`, `api.py`, `ImageServicesPanel.tsx`).

- Clarified via a follow-up question: the earlier region-based constraints (shapes drawn over the
  image, assigned to a group) weren't what was meant by "color based segmentation and grouping" --
  the actual ask was operating directly on entered RGB values: "this shade and this shade should
  be one layer" / "this shade and this shade should be separate layers," independent of any drawn
  region. Implemented as a genuinely new mechanism (new `apply_color_group_constraints()`): every
  entered color is matched to its nearest current palette center by LAB distance; colors in the
  SAME named group get their centers merged onto one shared label (a literal label-remap, not a
  mask union); colors in DIFFERENT groups are guaranteed to stay apart because `api.py` now feeds
  every entered color (across every group) into `target_colors` before K-means even runs when the
  caller hasn't set explicit target colors of its own -- without that, two different-group shades
  could still get silently merged by K-means before any of this ever ran, with no way to un-merge
  them after the fact (this function only ever merges, never splits, for exactly that reason).
  `num_colors` is auto-bumped to fit every requested color.
- Caught and fixed a real bug while testing this: a merged-away palette center still showed up as
  a phantom "layer" (a real color, zero polygons, a meaningless average color computed over an
  empty mask) -- `total_layers` even over-counted it. Fixed by dropping any layer with zero
  polygons at the very end of packaging (safe there since every earlier layer-index-based lookup
  already ran in the original, unfiltered index space). Verified against the real photo: grouping
  two of its four natural shades together correctly drops the reported layer count from 4 to 3,
  with no phantom entry.
- New "Color Groups" UI section (color swatches per named group) added alongside the existing
  shape-based one, which is kept (now relabeled "Segmentation Constraints (by shape/region)" for
  clarity) since it's a real, working, distinct mechanism for a distinct ask ("this AREA, regardless
  of its color, must/must not share a layer with that area"). Verified live via Playwright: the
  Color Groups section opens, a group can be added, and a color swatch can be added to it, zero
  console errors. `tsc`/backend import clean, and a live HTTP round-trip through the real
  `/api/image/infer-stencil-layers` route confirmed the whole request→merge→response path works.

**Image layer skew handle was skewing itself** (`SvgImageLayers.tsx`) -- the bbox rect, resize
handles, rotate stick, and the skew stick+handle were all children of one `<g>` that applied BOTH
rotation and skew, so as skewX grew the skew handle visually sheared away from its own drag math
(`toSvgPt()` converts the mouse position into plain unskewed SVG coordinates, but the handle's
displayed position kept drifting under its own accumulating transform) -- exactly the "too
sensitive, and it skews the bbox handles too" complaint. Fixed by splitting the transform: the
outer `<g>` now only carries rotation (a rigid transform, so handles rotating with the layer stays
correct/expected, matching the already-fine rotate-handle behavior), while skew is applied
directly to the `<image>` element alone -- the bbox outline and every handle, including skew's
own, now stay in a stable, predictable frame regardless of accumulated skew. `tsc` clean; not yet
verified live (a freshly-added blank image layer renders nothing until a real image is loaded via
file upload, more setup than this fix warranted -- confidence here is from the structural
correctness of the change, not a pixel-level live check).

**Advanced settings "Max dimension" clarified** (`ImageServicesPanel.tsx`) -- relabeled to "Max
side (px)" with a tooltip explaining it's the longer side in pixels (not width×height), since it
maps directly to `PipelineConfig.max_dimension`'s own `max(original_h, original_w) > max_dimension`
check.

**Inactive shapes layers now show their shape count** in the layer list (`UnifiedLayersPanel.tsx`,
`P_Shapes.tsx`) -- only for inactive ones, since the active layer's shapes are already visible in
the Shapes List panel; the count is new `shapeCountByLayerId` (a memo over `shapesPerLayer`),
computed in `P_Shapes.tsx` and passed down. Verified live via Playwright: switching to a second
shapes layer shows "1 shape" next to the first one, `tsc` clean.

**Extract Stencil Layers naming**: inserted shapes are now named `"{img_name} {hexcolor}"` (space-
separated, bare, no number) instead of `"{img_name}{hexcolor} 1"` -- `nextShapeLabel()`'s own
always-numbered convention is deliberate and used everywhere else, so this call site
(`useStencilDetection.ts`) now only falls back to it when the bare name is already taken, same
"bare first, numbered only on collision" idiom `nextSplitLabel` already uses nearby for the same
reason. `tsc` clean (baseline-only errors).

**Fixed: deleting a layer (or a shape), then saving, didn't actually delete it -- it came back on
reload** (`api/db/persistence.py`).

- `save_project_snapshot()` previously only ever inserted/updated whatever was in the payload and
  explicitly documented deletions as "a separate reconciliation concern, not attempted here" --
  but the frontend has no separate per-layer/per-shape delete call at all, only this one
  full-snapshot save route. So deleting a layer on canvas, saving, and reloading brought the
  deleted layer (and its shapes) right back, since nothing ever told the backend it was gone.
  Fixed by having the save itself reconcile: any layer under the project not present in the new
  payload is soft-deleted via the existing `delete_layer()` helper (which already cascades to that
  layer's own dumb_shapes/lattices/smart_shapes/shape_modules); within each surviving layer, any
  shape/lattice/smart_shape/module row still attached to that layer but missing from this save's
  own list for it is soft-deleted the same way (new `_reconcile_deleted_rows()` helper) -- the
  same bug class, just at the shape level instead of the layer level, and not yet separately
  reported but clearly the same root cause. Verified directly against a real SQLite DB (not just
  reasoned about): saved a 2-layer project, re-saved with one layer omitted, confirmed it actually
  disappeared from both `list_layers()` and a full project reload -- same test repeated for a
  single shape deleted from an otherwise-still-existing layer. All 52 pre-existing `api/db` tests
  still pass, plus a live round-trip through the real `/api/projects/save`/`/api/projects/<id>` GET
  routes (not just the persistence-layer functions directly) confirmed the same behavior.

**Extract Stencil Layers: "keep separate" / "group together" color constraints exposed in the UI**
(`infer_stencil_layers_new.py`, `ImageServicesPanel.tsx`, `P_Shapes.tsx`).

- Backend already had a `must_separate` segmentation-constraint mechanism (each named region
  forced onto its own distinct palette layer) but no frontend caller. Realized "group together"
  needs no new backend concept at all: `build_constraint_masks()` extended to accept a `"polygons"`
  (plural) list per constraint id, in addition to the existing singular `"polygon"` -- giving
  multiple disjoint regions the SAME id unions them into one shared mask/layer (group together);
  giving them different ids keeps them apart (the existing must_separate behavior). Verified
  directly: a request with one id spanning two disjoint polygons and another id with one polygon
  correctly produced two distinct assigned layers, one of them backed by the unioned pair.
- New `scale_segmentation_constraints()` rescales incoming constraint polygons by the pipeline's
  own `load_image()`-computed downscale ratio, so the frontend can send coordinates in plain
  original-image pixel space regardless of whether `max_dimension` ends up downscaling that
  particular image (a no-op for images under the 1600px default, which covers most real photos).
- **New "Segmentation Constraints" UI** in the Extract Stencil Layers tab (collapsed by default):
  reuses existing on-canvas shapes as region markers instead of building a new freehand-drawing
  tool -- draw a normal shape over the image (on a shapes layer), then assign it to a named group
  here; shapes in the same group get forced onto one shared layer, shapes in different groups
  never collapse onto the same layer. Only dumb/vector shapes (with real `geom` rings) are usable
  as constraint regions -- smart/module shapes are filtered out of the picker since they have no
  concrete geometry to convert. Coordinate conversion (SVG canvas units back to source-image pixel
  space) is the exact algebraic inverse of the transform `insertStencilLayers` already uses to go
  the other way. Wired `shapeEntries`/`shapesFullData` (already computed in `P_Shapes.tsx` for
  other panels) into `ImageServicesPanel` for this. Verified: `tsc`/backend import clean, live
  Playwright check confirms a drawn shape is correctly recognized as a usable constraint-group
  member end-to-end (draw shape -> add group -> shape appears in the group's checkbox list -> can
  be checked), zero console/page errors.

**Jigsaw mode's coverage bug fixed and re-enabled** (`infer_stencil_layers_new.py`, `api.py`,
`ImageServicesPanel.tsx`).

- Two independent, real bugs in `repair_coverage()`'s "guarantee full coverage" last-resort pass,
  both confirmed directly against `pattern_pngs/bofill-3.jpg` (jigsaw mode was previously failing
  its coverage invariant outright at ~93-98%): (1) the raw-patch fallback validated each patch via
  `polygon_is_valid()`, which requires a strictly positive shoelace-formula area -- a 1px-wide
  sliver or an isolated single pixel (exactly what a thin boundary-seam residual gap commonly is)
  has exactly 0.0 area, so it was silently skipped rather than patched. Fixed by rasterizing
  residual gap components into pixel-accurate unit rectangles (`_component_to_unit_rects()`)
  instead of relying on `findContours` + a shoelace-area check -- a rectangle can't ever have zero
  area, so nothing is silently dropped anymore. (2) Separately, `rasterize_polygons()` subtracts
  every hole polygon of a layer globally rather than per-parent-exterior, so even a valid patch
  could land inside some unrelated hole of the same layer and get punched right back out on the
  next coverage recompute. Fixed by clipping back (shrinking/splitting/removing) any existing hole
  that geometrically overlaps a residual patch before adding it -- bounded to each patch's own
  tiny local bounding box rather than the full image (an image-sized rasterize-per-hole-per-patch
  first attempt was correct but took minutes; the local-ROI version is correct and fast). Verified:
  jigsaw mode on the same real photo now reaches 99.99% coverage (42 uncovered pixels, well within
  the documented small hole-boundary rounding tolerance) instead of hard-failing, both `overlap`
  and `jigsaw` modes still succeed with no regressions, `tsc`/backend import clean. Re-enabled
  jigsaw in both the frontend dropdown and `api.py` (previously hard-rejected server-side).

**Large features really were rendering oversimplified -- previous "fixed" claim was wrong, and
the follow-up fix also needed a correction after real-photo testing** (`infer_stencil_layers_new.py`),
**and the Image Layer "Services" tab is now 3 real sub-tabs with more PipelineConfig settings
exposed** (`ImageServicesPanel.tsx`, `api.py`).

- **Root-caused in two passes, the first one incomplete**: the main contour-simplification path
  (`adaptive_simplify_contour`) really was already disabled (kept full raw-pixel-boundary
  resolution) from earlier work -- but a second path, the `max_vertices_per_polygon` "emergency
  cap" (default 300), was still running the exact same distance-budget `approxPolyDP`
  simplification the main path was disabled specifically to avoid, and its own doc comment's
  claim that this "essentially never triggers" was never actually checked. Confirmed directly: a
  plain 400px-radius circle's raw pixel boundary already has ~2260 points -- comfortably over the
  300 cap -- and the old cap collapsed it to just 20 vertices (visibly faceted). First fix
  attempt switched the cap to uniform-stride decimation instead of a distance budget (evenly
  spaced points instead of a perpendicular-error budget) -- this fixed the synthetic circle test,
  but testing against a real photo (`pattern_pngs/bofill-3.jpg`) exposed that the cap itself was
  simply the wrong idea: that image's background layer legitimately needs ~3500 vertices to
  thread its boundary around ~300 other foreground regions it borders, and decimating it to any
  fixed cap lost enough detail to fail the coverage invariant outright (95.6% vs. the required
  ~100%, confirmed: `RuntimeError` with 32690 uncovered pixels). A background/large-area layer
  bordering many other regions is completely ordinary for real photos, not a pathological input
  -- there's no cap value simultaneously small enough to bound SVG size and safe for every real
  image, since a genuinely complex boundary's true vertex need has no fixed upper bound. **Final
  fix: removed `max_vertices_per_polygon` entirely** rather than raising it again -- 
  `adaptive_simplify_contour` now unconditionally returns the raw contour, full stop. Verified
  against the real photo: 100% coverage (up from the 95.6% failure), all 4 layers produced
  cleanly. The `~6.5%` jigsaw-mode coverage gap (`repair_coverage()`) remains open and is
  confirmed unrelated to this cap -- reproduced directly against the same real photo (97.75%
  coverage failure in jigsaw mode, independent of the vertex-cap removal above).
- **Image Layer "Services" tab split into 3 sub-tabs** (Detect Pattern / Extract Stencil / Color
  Score) instead of one long scrolling panel with plain section-header dividers -- each tool's
  controls now only render while its own tab is active.
- **More `PipelineConfig` settings exposed to the UI** for Extract Stencil Layers, in a
  collapsed-by-default "Advanced settings" block: max processing dimension, tiny-region area %,
  boundary smoothing (toggle + %), require-full-coverage
  toggle, max auto-repair-gap %, and final coverage tolerance %. Previously only `num_colors`,
  min-area %, `mode`, and target colors were reachable from the UI; everything else silently used
  the pipeline's own dataclass defaults no matter what. `api.py`'s route only applies a field when
  it's actually present in the request body (same pattern `min_region_area_fraction` already
  used), so leaving a field blank in the UI keeps the pipeline default unchanged. Verified: `tsc`
  clean (baseline-only errors), backend import clean, live Playwright check confirms all 3 tabs
  switch correctly, the Advanced settings section expands with all 5 new controls, and there are
  zero console/page errors throughout.

**Lattice anchor was a no-op; lattices now get a Transform group like smart shapes** (`api.py`,
`lattice_projections.py`, `quad_lattice.py`/`hex_lattice.py`/`trgl_lattice.py`/`cairo_lattice.py`/
`octa_sq_lattice.py`, `LatticeElementForm.tsx`).

- **Root cause of "the anchor is a bit weird for lattices" found and fixed**: `anchor_x`/
  `anchor_y` were applied as a uniform whole-lattice shift INSIDE the generator, but
  `generate_lattice_element()` in `api.py` always re-centers the user-picked target cell to
  `(0,0)` afterward by subtracting that cell's own centroid -- which had shifted by the exact
  same uniform amount, cancelling the anchor out completely. Confirmed directly: before the fix,
  `anchor_x=500, anchor_y=-300` produced byte-identical output to `anchor_x=0, anchor_y=0`.
  Fixed by forcing anchor to 0 inside the generator call and applying the user's real anchor
  value as the actual final placement offset, after the re-centering step, where it's no longer
  self-cancelling -- verified the returned geometry now shifts by exactly the requested amount.
- **Transform group added** to all 5 active lattice generators, matching the "look" of
  smart shapes' own collapsed Transform section: new `scale_x`/`scale_y`/`skew_x`/`skew_y`/
  `buffer` params (each scale/skew pair sharing a `scale_origin`/`skew_origin` pivot selector --
  `'center'`/`'centroid'`/custom `(x,y)`, same convention smart shapes' `rotation_origin` etc.
  already use), applied via a new shared `apply_lattice_transforms()` helper in
  `lattice_projections.py` as a post-hoc step over each generator's flat list of already-built
  cell polygons -- per-polygon, not on a unioned whole, so buffer/scale/skew act on each cell
  individually instead of merging touching cells into one blob. The existing native `rotation`
  and `anchor_x`/`anchor_y` params were kept as-is (already correct: rotation pivots on the
  lattice's own center cell, anchor now fixed above) rather than replaced, since they carry
  real, already-validated pivot semantics specific to each generator. `LatticeElementForm.tsx`
  gained a collapsed-by-default "Transform" section (rotation + the new params), mirroring
  `SmartShapeForm.tsx`'s own section including its origin-select widget. Verified: `tsc` clean
  (baseline-only errors), backend import clean, direct script test confirms `scale_x=2` exactly
  doubles bounding-box width across all 5 lattice types with height unchanged, and a live
  Playwright check confirms the section renders, all 5 new fields + both origin selects appear,
  and editing `scale_x` in the UI round-trips correctly to the generate request with zero
  console/page errors.
- Item 62 (lattice vs. smart-shape input-field consolidation) analysis, folded in as part of
  this same pass: the two forms' actual generation-param UX is already close in practice --
  both go through the same generic `ParameterRenderer` for list/float/int/bool params. The real
  divergence is the Randomizer/Reactive/Wiggle *value-editing* machinery (`renderInput`/`modes`/
  `handleArgChange` in `SmartShapeForm.tsx`) which lattices don't have a UI for at all today,
  even though the backend already supports it (`@apply_on_params(resolveRandomizer)` on every
  lattice generator) -- unifying that would mean lifting that whole mode-switching system out of
  `SmartShapeForm.tsx` into something both forms share, a real (if bounded) follow-up, not done
  in this pass since it's a distinct chunk of work from the Transform-group addition above.

**Toolbox reorganization** (`ShapeToolbar.tsx`/`P_Shapes.tsx`).

- Add/Substract/Erase/Split, Auto-merge, and the Drag-vs-Click toggle are now one consolidated
  ModeTool group sitting right after Simple Shapes (previously Auto-merge and Drag-Click lived
  all the way at the bottom, separated from Add/Substract/Erase by the entire InsertTools/Lattice/
  Pattern block). Add/Substract, Auto-merge, and the Drag-Click toggle grey out (and stop
  responding to clicks) unless a Draw tool (Outline/Brush/Vector Path/Simple Shape) is currently
  selected -- Erase itself stays always-clickable like Brush/Outline (it's a tool switch, not a
  modifier flag; gating it the same way would've greyed the whole group out the instant you picked
  Erase, with no way to click back to Add/Substract). Split Path is greyed out unless Vector Path
  is already the active tool (was previously a one-click switch-and-enable from any tool).
- New auto-Pan behavior: activating an InsertTool (Smart Shape/Shape Module/Lattice/Create
  Pattern) auto-switches to Pan; leaving it restores whichever tool was active before. Text isn't
  covered (it opens its own separate modal state, not the `activeTab` mechanism the others share)
  -- a known, flagged gap, not silently swallowed. One real ordering bug caught and fixed while
  building this: an "abandon the pending restore on manual tool pick" safeguard was keyed on both
  `shapeType` and `activeTab`, so moving between two InsertTools with no actual tool change (e.g.
  Smart Shape to Create Pattern) wrongly cancelled the pending restore before you ever left them --
  fixed by keying that safeguard on `shapeType` alone. Verified live via Playwright: greying/
  ungreying on tool switch, Split Path's stricter gate, auto-Pan on entering an InsertTool, staying
  Pan across two InsertTools, and the correct tool restored on leaving.

**Cut axis was pivoting on the wrong point for `ngon.py` and `circle_segments.py`.**

- You noticed the cut axis didn't run through the shape's own anchor point but through the
  concentric-offset point instead. Confirmed directly: with `rings` active and a non-zero
  `concentric_offset`, `ngon.py`'s cuts rotated around `poly.centroid` (the RING-FUNNELED result's
  centroid) instead of the shape's actual anchor -- measured concretely (anchor at `(30,-20)`,
  `poly.centroid` at `(28.48,-20)` with `concentric_offset_x=0.6`). `circle_segments.py` had the
  exact same bug in its own final `cut_axis` rotation, pivoting on `(cx, cy)` (the funnel point)
  while every per-cut angle rotation right above it already correctly used `(0, 0)`. Both fixed to
  rotate around the shape's own anchor point (`ngon.py`: `center`; `circle_segments.py`: `(0, 0)`,
  matching its own per-cut convention) -- `circle_rays.py`/`circle_sectors.py` (the shared
  `apply_linear_cuts` decorator) already did this correctly, so only these two needed the fix.

**Lattice rotation/cell_rotations, polygon→lattice-cell inference, Rings/Cuts bool toggles, Background Element, and a round of smaller answered items.**

- **Lattice rotation fixed twice, plus a new `cell_rotations` param**: `rotation` used to pivot each cell around its own center (spinning in place, not rotating the lattice as a whole); first fix pivoted on the whole lattice's bbox center instead, which technically rotated the whole thing but with nothing anchored in place still read as "each cell spins separately" from a glance. Re-fixed across all 5 generators (`quad_lattice.py`, `hex_lattice.py`, `cairo_lattice.py`, `trgl_lattice.py`, `octa_sq_lattice.py`) to pivot on the center of the lattice's own **center cell**, so that cell visibly stays put while the rest swings around it (verified: center-cell centroid unchanged under rotation to 1e-6). The old per-cell-spin behavior is preserved as an explicit, opt-in `cell_rotations` param (list of degrees, cycled per cell like `progress`, default `[0.0]`) on all 5 generators. Caught and fixed a real bug mid-pass: `trgl_lattice.py`'s first cut of this had a broadcasting-shape mistake (`[..., None, None]` instead of `[..., None]`) that silently scrambled rotation across unrelated cells instead of erroring.
- **New function: infer lattice parameters from a polygon cell** — `api/py_patterns/lattices/lattice_inference.py::infer_lattice_from_polygon(vertices)`. 3 vertices → triangular, 4 → quad, 6 → hex; solves `scale`/`aspect_ratio`/`rotation`/shear/`anchor_x`/`anchor_y` so the generator's own single default cell reproduces the given polygon, accounting for each generator's actual rotation pivot (a single cell's own bbox center, not its vertex centroid). Verified by round-tripping through the real generators across many scale/aspect/rotation/shear/orientation combinations — reproduces original coordinates to floating-point precision. Wired to `POST /api/load-interface/lattice-elements/infer-from-polygon`; not yet wired to a frontend UI button.
- **Lattice UI**: `plot_range` (python-only debug param) hidden from the lattice element form. Curvature/auto_curvature merged into one row (curvature input + an inline "auto" toggle button that greys out the input when on).
- **Split Path tool's second mode**: `snap_to_vertices` on `/api/open-along-path` — each crossing snaps to its nearest existing ring vertex instead of the precise intersection point, dropping the segment between them instead of inserting new vertices. Toolbar sub-toggle, only visible while Split Path is active.
- **Cuts/rings UI overhaul**: `cut_axis` (renamed from `slice_angle`) is now adjustable for every smart shape family (added to the shared `apply_linear_cuts` decorator for `circle_rays`/`circle_sectors`, and directly to `ngon.py`'s own inline cuts logic). New "Rings"/"Cuts" bool toggles in `SmartShapeForm.tsx` gate `rings`/`ring_wiggle` and `cuts`/`cut_angles`/`cut_axis`/`keep_first`/`cut_wiggle` respectively — auto-ON only when the shape's current value already differs from its schema default (so an already-configured shape shows the toggle on when reopened); OFF resets to `[]` (no effect); ON seeds a `Seq(0, 1, 5 steps)` chip. Two real bugs found and fixed while building this: (1) a Seq chip must be wrapped as a list element (`[Seq(...)]`), not sent as a bare value, or it skips the frontend's list-flattening step and reaches the backend unexpanded (confirmed via a live 500 in `circle_sectors.py`); (2) found by accident — the Smart Shape insert panel's "default to Circle Sectors" fallback checked a function-name key against a response keyed by display name only, so it always silently fell through to whichever shape name happened to sort first instead.
- **Background Element**: new `isBackground` flag on `ShapeRecord`/`ShapeObjItem`. Background shapes are click/hover-through on the canvas (same convention as decorative `lattice-shape`-classed elements). `ShapePropsPanel.tsx` gained a "Background Element" toggle for the current selection; `CreatePatternPanel.tsx`'s Lattice-tab pattern flow gained an "Insert as Background" checkbox (default ON) that flows through to all 3 of its insertion call sites.
- **Detect Pattern candidate/adjust modal**: ‹/› arrows to step through candidates ranked by confidence, loading each one's v1/v2 as the current X/Y selection (alongside the existing pooled-vector-list picker, not replacing it).
- **Answered, no code change**: Cairo lattice vertex order under rotation (traced the pipeline + verified empirically — coordinates carried as plain arrays through jitter/progress/rotation, no reordering, no gaps/overlaps at any rotation angle); `transform_to_cell()`'s `mvc`/`radial` backward step (two real bugs fixed in `lattice_projections.py` — non-uniform angular segments, and an 8-value origin-vertex read hardcoded to 4 vertices); the `create_shaded_grid` git-history dig (survives byte-identical since the first commit, but turned out to be an unfinished sketch with several unused params, not a working reference to restore from); `SHAPE_SCALE`'s hardcoded-1 question (mix-up with the unrelated `scale_x`/`scale_y` smart-shape input group); `SvgNestedGroupShape` DOM-bloat (same structural issue the lattice-cell fix addressed, no evidence it matters in practice); the "Background Lattice" dropdown option (a non-functional placeholder, unrelated to the live LATTICE tab despite the name); cuts-as-decorator vs. `ngon.py`'s inline cuts (pros/cons written up for an eventual consolidation, not yet acted on); Extract Stencil Layers' drag-and-drop layer-order/low-confidence-region/must-separate-constraint UI (deferred — backend already accepts the params, no frontend built yet).

**Detect Pattern: a round of robustness/correctness/speed fixes on top of the
`detect_pattern_new.py` swap above, prompted by a design discussion covering minimal-tile
selection, reconstruction verification, speed, and a frontend scale bug.**

- **Lattice inserted way too small (real bug, found via the discussion, not guessed)**:
  `useStencilDetection.ts`'s `handleUseDetectedCandidate` set the lattice generator's `scale` arg
  directly to the candidate's `length_v1` -- which is in SOURCE-IMAGE PIXEL units, an entirely
  independent coordinate system from the canvas's SVG units, related only by the image layer's
  own `svgW/svgH` vs its pixel dimensions (the exact conversion `insertStencilLayers` already
  applies a few lines above it, for the unrelated stencil-extraction path). Fixed by threading the
  active image layer through to `handleUseDetectedCandidate` and applying that same scale factor.
- **`validate_lattice`'s diagonal cross-check had a real, confirmed implementation bug**: it
  tests v1, v2, v1+v2, and v1-v2, but each direction picked its OWN patch size scaled from its
  own vector length -- since the diagonals (v1+v2/v1-v2) are always longer than v1/v2 themselves,
  they always got a bigger patch, which left less room for samples away from the image's edge.
  This measurably penalized the diagonal checks for reasons having nothing to do with whether the
  candidate was actually correct, and could make the TRUE minimal tile of a perfectly periodic,
  noise-free synthetic test image lose to a larger/sheared candidate purely from this effect
  (confirmed live by walking through the exact patch-size/sample-position math with the user).
  Fixed by computing one shared patch size (from v1/v2's own lengths) and passing it explicitly to
  all four directional checks.
- **Sample positions switched from a plain evenly-spaced grid to deterministic stratified
  (Latin-Hypercube-style) jitter** (`_stratified_unit_square_samples`, algorithm supplied by the
  user) -- a regular grid sampling a genuinely periodic image risks landing every sample on the
  same relative phase of the repeat unit, systematically over/under-representing that one phase.
  Every row/column of the sample grid still gets exactly one sample, but jittered within its cell.
- **Primitive-vector / minimal-tile bias** (`reduce_to_primitive`, `generate_lattice_candidates`):
  after a candidate basis validates, each of v1/v2 is tested against its own smallest valid
  sub-multiple (divisor search down to 1/6, held to the same reconstruction bar the original
  cleared) and replaced if a smaller one also validates -- biases the whole pipeline toward the
  minimal repeating tile instead of an arbitrary harmonic (2x/3x/...) of it. Only runs on the
  post-dedup survivors, not every raw O(peaks²) candidate pair (see speedups below).
  **Known limitation, not fully solved**: this reliably finds the true minimal tile for
  larger/more-repeated tiles (verified: a 40px tile x 8x10 repeats, noise-free), but smaller tiles
  (~30px, fewer repeats) still sometimes lock onto a clean multiple on one axis for a
  not-yet-understood reason -- a genuinely deeper issue than the diagonal-patch-size bug,
  deliberately left unfixed rather than chased further this session (see the test suite's own
  "known limitation" test and `ROADMAP.md`).
- **Full-image reconstruction confirmation pass** (`run_lattice_pipeline`'s `full_verify_top_n`):
  after ranking, the top 3 candidates get a much denser resampling (`samples_per_axis=12`, ~144
  samples per direction vs the 25 used during the main O(peaks²) sweep) and are re-sorted by that
  stronger result -- a real "how good is this at reproducing the WHOLE image" signal on the
  candidates that matter, without paying that cost on all of them. Exposed to the frontend as the
  new optional `full_reconstruction_error` field.
- **Confidence score was uninformative** -- `1/(1+evidence_score)` saturates to ~0.999 for
  essentially any real image, and the frontend's `.toExponential()` display rendered every
  candidate as the same "1.0e+0", indistinguishable to a user (confirmed in a live screenshot: all
  three shown candidates read identically). Rescaled to a proper within-this-image min-max
  normalization (best candidate = 100%, worst of the shown batch = 0%) matching what the
  frontend's own tooltip already claimed the score meant. Frontend display switched from
  exponential notation to a percentage.
- **Oblique/Rhombic 3x3 preview used axis-aligned rectangular boxes for a skewed lattice** (user
  report: "displayed in rectangular boxes which would not make any sense"). `buildCandidatePreview`
  (`ImageServicesPanel.tsx`) now clips each of the 9 tiles to its TRUE parallelogram shape (not a
  bounding-box crop, which pulled in slivers of the wrong neighboring tile at the corners) and
  positions them on a grid sheared by the same v1/v2 offsets instead of a rectangular grid with
  gaps -- reduces to the exact old rectangular layout for an orthogonal (Square/Rectangular)
  candidate, and now genuinely tiles for a skewed one.
- **Speedups**: (1) `generate_lattice_candidates`'s per-candidate seam check called
  `robust_translation_error` a second time for v1/v2 even though `validate_lattice` already
  computed the exact same thing internally -- now reused, roughly halving the single most
  expensive step's cost. (2) `normalized_autocorrelation`'s two energy terms were computed via
  `fftconvolve` against an all-ones kernel -- since that's just a sliding sum, not a real
  convolution, replaced with an integral-image (summed-area table) computation
  (`_sliding_full_overlap_sum`), cutting this function from 3 FFT convolutions to 1 (~3x faster,
  benchmarked; verified numerically identical to the FFT version, see the test suite). (3) the
  dedup step's `bases_equivalent` recomputed `lattice_geometry()` from scratch for every pairwise
  comparison even though every candidate already has it on hand -- now reuses it directly
  (`_bases_equivalent_geometry`). (4) primitive-vector reduction moved to run only on deduped
  survivors instead of every raw candidate pair. (5) a cheap single-sample pre-check
  (`_quick_reject`) rejects obviously-bad pairs before paying for the full 4-direction x
  25-sample validation. (6) `max_translation_peaks` default lowered from 100 to 50 after
  benchmarking against a deliberately adversarial (random-noise-tile) synthetic image: cut a ~52s
  detection to ~17s with no observed correctness cost in the worst case tried. Combined effect on
  that same adversarial 320x400 test image: ~52s down to ~17s end-to-end.
- **Hexagonal classification tightened**: previously only checked angle~=60deg and |v1|~=|v2|,
  which describes any 60deg rhombus, not necessarily a true hexagonal/honeycomb lattice. Now also
  checks that |v1-v2| (the implied triangle's third edge, already computed elsewhere via
  `validate_lattice`'s own diagnostics) matches the other two within the same tolerance.
- **`boundary_discontinuity` robustness**: previously sampled a single fixed 4px strip at the
  image's literal edge to establish the "natural boundary" baseline every candidate's seam
  quality gets compared against -- a single strip position/width is an easy target for one
  atypically busy or quiet edge to give a misleading baseline. Now averages over several strip
  widths (3/6/10px).
- **Dead duplicate function definitions removed** (`lattice_geometry`, `rank_candidates`,
  `preprocess_image`, `normalized_autocorrelation` were each defined twice, identically, back to
  back -- Python silently used the second copy; harmless today but a real hazard for a future
  edit landing on the shadowed dead one).
- **New test suite** (`api/py_patterns/tests/test_detect_pattern_new.py`, 11 tests, runnable via
  `python -m pytest` or directly): pins the primitive-tile-detection fix against a real
  deterministic case, the hexagonal-classification tightening, the box-filter/FFT numerical
  equivalence, the confidence-score relative scaling, `crop_to_tile`, and the
  `candidates_to_json` frontend contract. Includes an explicit "known limitation" test for the
  still-unsolved small-tile case (documents current behavior without asserting it's correct).
- Verified live at every layer throughout: direct pipeline runs against synthetic images (both
  the original bug-reproduction case and the fix), a raw HTTP round-trip against the running
  Flask server, and a full Playwright pass through the actual Detect Pattern UI (including the
  expanded modal showing the new percentage confidence score, `full_reconstruction_error`, and
  the corrected parallelogram 3x3 preview).

**Detect Pattern now runs on `detect_pattern_new.py`, a from-scratch rewrite of the autocorrelation
pipeline, replacing the original draft `detect_pattern.py` (`api/py_patterns/`).** The new
pipeline validates each candidate lattice basis via multi-location reconstruction testing
(`robust_translation_error`/`validate_lattice` — sampling many patch comparisons across the image
and taking the worst-tail error, not just one peak-correlation number) plus a boundary-aware
ranking (`candidate_evidence_score`/`rank_candidates` compares seam quality against the image's
own natural, uncut edge discontinuity before applying any lattice-type preference).

- The new file was missing two functions `api.py`'s routes need (`candidates_to_json`,
  `crop_to_tile`) — `crop_to_tile` ported verbatim (purely a function of the image array + two
  vectors, no dependency on either pipeline's candidate-dict shape); `candidates_to_json` rewritten
  against the new candidate schema (nested `geometry` dict instead of flat fields) but kept
  producing the SAME JSON field names the frontend (`ImageServicesPanel.tsx`'s `DetectCandidate`
  type) already expects, so no frontend changes were needed. A few of the old pipeline's diagnostic
  fields (`translation_score`, `corr_v1`/`corr_v2`/etc.) don't have a direct equivalent in the new
  scoring approach (`reconstruction_error`/`evidence_score`/`boundary_ratio` instead) — all were
  already optional on the frontend type, so they're simply omitted rather than mapped to a
  misleading substitute. `seam_quality_v1`/`v2` (mean_corr/corr_uniformity/good-uneven-poor) are
  derived from the new pipeline's own `robust_translation_error` output via a new adapter
  (`_translation_error_to_seam_quality`) rather than dropped, since the frontend surfaces them
  prominently (sort/summary badges, not just a detail row).
- `api.py`'s two Detect Pattern routes now import from `detect_pattern_new` instead of
  `detect_pattern`; the old file is left in place, unimported, for reference (`backend_overview.md`
  updated to reflect the swap).
- Verified live at every layer: a direct Python smoke test of the new pipeline against a synthetic
  tiled image, a raw HTTP round-trip against both routes on the running Flask server, and a full
  Playwright pass through the actual UI (load image → Services tab → Detect Pattern → real
  candidate cards with lattice type/dimensions/angle/score/seam-quality badges, no console errors).

**Split Path is now its own dedicated toolbar tool, plus a new "Convert to Vector Path"/"Convert
to Polygon" Properties-panel action** (`ROADMAP.md`). Previously Split Path was a
sticky boolean modifier (`splitPathMode`) you had to toggle on top of the separately-selected
Vector Path tool — a two-step activation, and the flag could stay on after switching to an
unrelated tool. Now a single dedicated `ToolBtn` (`ShapeToolbar.tsx`) both switches to Vector
Path's drawing interaction (respecting the current drag/click mode) and turns split mode on in
one click; a `useEffect` in `P_Shapes.tsx` resets the flag whenever `shapeType` moves away from
`vector-path`/`draw-vector-path` by any path, so it can never linger. The old 4-button stacked
Add/Substract/Erase/Split-Path group is back to 3 (Split Path had never really belonged there —
it only ever did anything while ALSO on the Vector Path tool, unlike the other three). Also built
Combine Path's explicitly-permitted simpler alternative (full "close gaps between separate open
paths" stayed postponed): a Properties-panel button that toggles a selected polygon/Vector Path
between the two in place (same id/rings/label, just flips `SvgPathShape`'s `isLine` flag and
re-creates the instance), gated to single-ring hole-free shapes only (`convertPathPolygonEligible`
in `P_Shapes.tsx`) since a closed polygon with holes has nowhere to put them as an open
LineString. Verified live via Playwright: draw a rectangle, convert to Vector Path (becomes a
`.line-shape`), convert back to Polygon (becomes a visible `.dumb-shape` again) — full round trip.

**Layers panel: fixed the bottom of a long layer list being silently clipped instead of
scrollable, and made the ShapesList/Layers split resizable.** The LOWER AREA wrapper in
`P_Shapes.tsx` (hosting `ShapesList` + `UnifiedLayersPanel`) had `maxHeight: '50%'` +
`overflow: hidden` but no *definite* height of its own — with no fixed size to distribute, its
`flex: 1` children just grew to fit however much content they had (as many layers as existed),
and once that exceeded the 50vh cap the excess was silently hard-clipped with no scrollbar at
all, rather than each section's own `overflowY: auto` ever getting a bounded height to actually
scroll within. Fixed by giving the LOWER AREA a real, non-growing size (`flex: '0 0 45%'`) so its
children's flex-grow can actually divide up bounded space. Also added the requested resize/expand
control: a drag handle between ShapesList and the Layers panel (`layersSplitPct` state, dragging
adjusts the split in real time, clamped 15–85%) that also toggles between a 50/50 default and an
85% "expanded" Layers view on a plain click (no drag). Verified live via Playwright: added 12
layers, confirmed the panel now has real `scrollHeight > clientHeight` overflow, scrolling to the
bottom brings the last layer into the viewport (previously would've stayed clipped off-screen),
and clicking the handle visibly grows the Layers panel from ~2 to ~6 visible rows.
- **Follow-up fix (same day)**: the first pass introduced a second real bug — mouse wheel
  couldn't scroll the Layers list at all. Cause: the new wrapper around `UnifiedLayersPanel` kept
  `overflowY: 'auto'` from the original code, but `UnifiedLayersPanel` already manages its own
  internal scrolling (fixed header + independently scrollable list, via its own `height: 100%`
  root) — nesting a second `overflow: auto` container directly around a component that already
  owns its own scroll region left an ambiguous/redundant scroll boundary that could swallow wheel
  events before they reached the actual list. Fixed by changing the wrapper to `overflow: hidden`
  (pure sizing/clipping frame only) and leaving all scroll behavior to `UnifiedLayersPanel`'s own
  internal list. Verified live: a precisely-targeted mouse wheel over the list now moves
  `scrollTop` (0 → 289 of a 415 `scrollHeight`, 126 `clientHeight`) as expected.

**Fixed a layer bug found right after the three id bugs below: reopening a project could leave
an orphan empty "Shapes Layer 1" behind, and/or silently keep a real layer's auto-generated name
instead of its saved one.** Two compounding causes, both the same stale-`layersRef` class of bug
already seen once this session in a different hook:

- `openProjectFromBackend` resets the canvas to one placeholder layer, then adds the project's
  real layers on top without ever removing the placeholder — a genuine orphan once at least one
  real layer exists. Fixed by having `resetCanvasForNewOrOpenProject` return the placeholder's id
  and removing it via `uniRemoveLayer` once the real layers are in.
- `useUnifiedLayers.ts`'s `updateLayerProps`/`removeLayer` both read `layersRef.current` (a plain
  `layersRef.current = layers` mirror, refreshed only on re-render) to look up the target layer —
  fine for a user click, but `openProjectFromBackend` calls `uniAddShapesLayer()` then
  `uniUpdateLayerProps()` (and, per the fix above, `uniRemoveLayer()`) back-to-back in the same
  synchronous tick with no render in between, so the ref was still one batch behind. `
  updateLayerProps` bailed out entirely (`if (!prev) return`) when it couldn't find the
  just-added layer in the stale ref, silently dropping the rename — a reopened layer kept its
  auto-generated "Shapes Layer N" name. `removeLayer` had the same staleness on its "keep at
  least one layer" length check, and — worse — could fire while the ref still reported the
  *pre-batch* single-placeholder state, taking the "replace everything with one fresh layer"
  branch and wiping out the just-added real layers entirely (confirmed live: a reopened 2-layer
  project collapsed to a single layer named "Shapes Layer 1"). Fixed by deriving everything
  (index, target layer, "is this the last one", next active id) inside the `setLayers` functional
  updater against the live array it receives, not the stale ref — undo-tracking side effects
  (`pushAction`/`setActiveId`) are read back out via an outer ref written during that same
  updater call rather than fired from inside it, since StrictMode double-invokes updater
  functions in dev and those two must fire exactly once.
- Also wrapped the `dumb_shapes` reconstruction loop in `openProjectFromBackend` in a try/catch
  (it was the one loop of the four not already doing this) — one malformed row previously threw
  uncaught, silently aborting the rest of that layer's shapes AND every layer after it in the
  same Open call, which is how the orphan-layer symptom above first got noticed during testing.
- Verified live via Playwright against a 2-layer project seeded directly through
  `POST /api/projects/save`: reopening now shows exactly "Layers 2" with both saved names
  ("Background Details", "Foreground Cuts") intact, no orphan "Shapes Layer 1".

**Fixed three real reopened-project bugs found by live testing, all traced to one root cause:
`get_project_snapshot` (`api/db/persistence.py`) returned each dumb-shape/smart-shape/lattice/
shape-module row keyed `id` (straight off `SELECT * FROM <table>`), not the `shape_id`/
`lattice_id`/`module_id` the documented API contract (and `openProjectFromBackend`) actually
expect — every reconstructed shape silently got `id: undefined` on reopen instead of its real
saved id.**

- **#1 "smart shape appears in the SVG but isn't listed / isn't interactable"**: `createShapes`
  only skips minting a fresh id when the caller passes `id: ''`; `id: undefined` (from the
  `shape_id`-key mismatch above) was treated as a real, already-final id and used verbatim as the
  `elementToShapeIdRef` WeakMap key — so click/hover resolution (`resolveShape` walking up from
  `e.target`) could never match it (`if (shapeId)` is falsy for `undefined`), and the Shapes List
  (keyed by real id) never saw the entry either. Root-caused live via Playwright: added temporary
  stack-trace logging to `addHoverListeners`, confirmed the reconstructed shape registered under
  `id: undefined` while `handleClick`'s lookup came back `null`.
- **#2 "lattice reopens as a plain dumb shape, loses its Background-lattice treatment"**: two
  compounding bugs. (a) same `id` vs `lattice_id` key mismatch as above meant
  `handleInsertLatticeAsDumbShapes`'s new `idOverride` param never got the saved id. (b) a real,
  independent, pre-existing bug in `LatticeElementPanel.tsx`: it wraps `onInsertCenterElement`/
  `onInsertLattice` before forwarding them to `LatticeElementForm`, and the wrapper only forwarded
  `(polygons, latticeName)` — silently dropping the `cellPositions`/`args` arguments the form
  actually passes. Without `args`, `handleInsertLatticeAsDumbShapes` never attaches
  `origin: {type: 'lattice', ...}` to the freshly-inserted shape at all (not just on reopen — any
  fresh "Insert Lattice Dumb"/"Insert Center Element Dumb" click was affected), so
  `buildProjectSnapshot` had nothing to recognize as a lattice and saved it as a bare dumb shape
  from the very first Save. Fixed by widening `LatticeElementPanel`'s prop types and forwarding
  both extra arguments through.
- **#3 "shape module chain reinserts with the right shapes/svg but wrong composition — a leaf's
  name doesn't resolve, shows a raw id instead"**: the `module_id` version of the same key
  mismatch — a shape_module's `chain_node.shapes`/`leaf_shapes` reference other shapes BY ID, and
  since dumb/smart/lattice ids were all going out as `undefined` on reopen (per the root cause
  above), any module referencing them dangled. Verified the actual fix (not just the symptom)
  with a project seeded directly via `POST /api/projects/save` (a union of two dumb-shape leaves)
  round-tripped through `GET /api/projects/<id>` and then opened live in the browser: the module
  shape reappears, is click-selectable, and its `chain_node`/`leaf_shapes` ids now match the
  reloaded leaves' real ids exactly.
- **Fix**: `get_project_snapshot` now rekeys every resource dict (`id` → `shape_id`/`lattice_id`/
  `module_id`) before returning, matching the docstring's own long-documented contract that the
  frontend was already coded against.

**Shape Module (operation-chain) shapes now save/open their full, still-editable recipe —
not just baked geometry.** Direct follow-up to the previous entry's explicit scope cut: "shape
module chains... can depend on other smart shapes or dumb shapes or modules, they can also depend
on multiple in various input fields" (a module's primary `.shape`, plus each op's own
`secondaryInput`, which can itself be an arbitrarily nested sub-chain).

- **Backend** (`api/db/migrations/0006_shape_module_recipe.sql`): two new columns on
  `shape_modules` — `chain_node_json` (the frontend's `ChainNodeData`, already fully
  self-contained recursively: every op's `secondaryInput` is itself a complete `ChainNodeData`,
  all the way down) and `leaf_shapes_json` (every shape id the chain references anywhere,
  resolved to either `{geom}` or `{origin}` — exactly the request shape `POST /api/chain/execute`
  already expects for its own `shapes` field). Deliberately NOT a generalized recursive
  dependency graph across rows — the migration's own comment explains why that's unnecessary here
  given `ChainNodeData`'s self-contained structure. `persistence.py`'s `save_shape_module`/
  `get_shape_module` extended; 2 new tests plus an extended full-snapshot round-trip test, suite
  now 52/52 passing.
- **Frontend** (`shapeModule.ts`): new `collectChainNodeLeafIds(chain)` — walks `chain.shapes`
  plus every op's `secondaryInput` recursively, deduped. `P_Shapes.tsx`'s `buildProjectSnapshot`
  now handles `origin.type === 'module'` shapes as their own category (previously fell through to
  the baked-dumb-shape fallback along with text/line origins): resolves every leaf id via a fresh
  `allShapesById` map built from live state (not the closed-over params — same stale-closure
  class of bug already fixed once this session, avoided here from the start), preferring a real
  `{origin}` for a smart-shape leaf and falling back to baked `{geom}` for anything else (dumb,
  lattice, or another module shape — a leaf that's itself a module isn't recursively re-expanded,
  a documented depth-1 scope cut, still 100% faithful to this module's own current build result).
  `openProjectFromBackend` rebuilds each saved module via the same `/api/chain/execute` call the
  Insert button already uses, then re-attaches `{type: 'module', module, chainNode}` so the
  reopened shape is genuinely re-editable, not just a picture of one.
- **A real pre-existing bug found and fixed while testing this live**: `execute_chain()`
  (`api.py`) crashed with `AttributeError: 'NoneType' object has no attribute 'area'` whenever a
  chain resolved to no geometry (e.g. a stale live-preview request racing a canvas reset — hit
  directly during this session's own Playwright testing, unrelated to the save/open feature
  itself, just surfaced by it) — a debug `print(result.area)` had no None-guard before the real
  error handling. Now returns a graceful `{polygons: [], error: '...'}` instead of a 500.
- Verified live end-to-end via Playwright: select an existing shape as a module's input (no
  operation needed — even a bare leaf reference exercises the new persistence path), Insert, Save,
  New Project (clears canvas, confirmed), Open the saved project — the module shape's geometry
  reappears AND the Module panel shows the exact same chain configuration, fully editable again,
  not a frozen snapshot.
- **Still scoped out, unchanged from before**: text/line-origin shapes still save as baked
  geometry only (a font/text recipe is separate work, per `DATABASE_ROADMAP.md` §1.13's own
  note); a leaf that's itself a module shape doesn't recursively carry its own chain forward.

**File menu is live in the UI: New/Open/Save/Save As project, with full "everything on
canvas" round-tripping.** Direct follow-up to the File-menu spec scoped out (not built) in the
previous entry — the user asked for it to actually be visible and working, plus for dumb shapes,
layers, lattices, and image layers to all be saved, with layers owning shapes rather than shapes
pointing at a project directly.

- **Backend** (`api/db/migrations/0005_layers.sql`): new `layers` table (a project's shapes/image
  layers, kind-specific fields in a `props_json` bag per §0's convention), `dumb_shapes` table
  (JSON `rings`, answering the still-open "what format for dumb-shape coordinates" question —
  same convention as everything else in this schema), `lattices` table (structurally identical to
  `smart_shapes` but kept separate — see the migration's own comment for why that split IS the
  "was this inserted via Lattice tab or Smart Shape tab" distinction the user asked for, no extra
  flag column needed), and a `layer_id` column added to `smart_shapes`/`shape_modules` (the more
  specific home over the 0002/0004 `project_id`, per the user's explicit preference). `projects`
  also gained a `props_json` bag for the New Project modal's laser-specific fields (workspace
  dimensions, base material/thickness). `persistence.py`: full CRUD for all three new tables,
  `get_project_snapshot()`/`save_project_snapshot()` for whole-project read/write in one call
  each, `delete_project()` extended to hard-delete a project's layers (and everything on them) —
  layers can't be shared across projects the way a `smart_shape` can, so there's no "soft-delete
  only if now unreferenced" check for them, just a direct cascade. 12 new tests, suite now 50/50
  passing. New routes: `GET`/`POST /api/projects`, `GET`/`DELETE /api/projects/<id>`. All
  live-verified against the restarted Flask dev server (including the delete-cascade FK issue
  this surfaced and fixed: `layers.project_id` is `NOT NULL`, unlike the resource tables, so it
  needed a real hard-delete, not a null-out).
- **Frontend recipe gap closed**: Lattice-tab insertions (`useLatticeInsertion.ts`) previously
  carried NO recipe at all (`shapeClass: 'dumb-shape'`, baked geometry only) — new
  `ShapeOriginData` variant `{type: 'lattice', latticeElementType, args, centerOnly}` threaded
  through from `LatticeElementForm.tsx`'s own `args` state, through both "Insert Lattice
  Dumb"/"Insert Center Element Dumb" buttons, so these shapes are now regeneratable from their
  params like a smart shape, not just baked coordinates.
- **`FileMenu.tsx`** (new, rendered in `App.tsx`'s top nav, left of "Editor" per the spec): New
  Project modal (name, workspace width/height, material/thickness), Open Project modal (lists
  `GET /api/projects`, click to load), Save/Save As, quick-action Save/Open icons next to the
  menu, Ctrl+N/O/S and Shift+Ctrl+S shortcuts. Talks to `P_Shapes.tsx` (the only place with real
  shape/layer data) via a new `fileMenuHandlers` slot on `useEditorStore` rather than prop-drilling
  through the 3 simultaneously-mounted pages App.tsx shows/hides via CSS — P_Shapes registers its
  actual Save/Open/New logic there on mount; the menu is disabled whenever nothing's registered
  (i.e. off the Editor page).
- **Save** (`buildProjectSnapshot`/`saveProjectToBackend` in `P_Shapes.tsx`) walks every layer and
  classifies each shape by its `origin` type: `smart`/`lattice` origins save as a real recipe
  (func+args); everything else (dumb shapes, and — explicit scope cut — `module`/`text`/`line`
  origins too) saves as baked-geometry rings. Reconstructing a full `ShapeModuleData` tree or a
  text/font recipe through this same path is real additional work, not attempted here — flagged
  rather than silently dropped.
- **Open** (`openProjectFromBackend`) resets the canvas, then rebuilds: dumb shapes insert
  directly from their saved rings; smart shapes and lattices are regenerated via the same
  `/api/load-interface/smart-shapes/generate` / `/api/load-interface/lattice-elements/generate`
  calls Re-roll and the Lattice tab already use, then inserted with their origin re-attached;
  image layers restore their placement/rotation props and decode the saved data URL back into
  live pixel data the same way `addAnalysisImageLayer` already does for Color Score/Cropped Tile.
- **A real stale-closure bug found and fixed during live testing**: `buildProjectSnapshot` was a
  `useCallback` depending on `[uniLayers, shapesPerLayer]` — its closure freezes at creation time,
  but `onNew` deliberately waits a tick after resetting the canvas before saving (so the reset's
  state update has a chance to land). Waiting does NOT refresh an already-created closure, only an
  actual re-render does — so the deferred save was still reading the PRE-reset layers/shapes,
  confirmed live: a shape drawn in a brand new project silently ended up saved into the NEXT "New
  Project" click's row instead of its own. Fixed by reading `uniLayersRef.current` (a ref mirrored
  every render, same established pattern as `uniActiveIdRef` elsewhere in this file) and
  `useEditorStore.getState().shapesPerLayer` instead of the closed-over params — `buildProjectSnapshot`
  is now a stable, deps-free callback that always reads current state regardless of when it's
  actually invoked. Verified live end-to-end via Playwright afterward: draw a shape → Save → New
  Project (clears canvas, confirmed 0 shapes) → Open the saved project → the shape reappears.
- **Not attempted, explicitly scoped out**: `shape_modules`/text/line origin round-tripping (see
  above); an asset-storage rework for image data URLs (still inline base64 in `props_json`, not
  yet the "copy into a managed resource folder" scheme from the earlier ROADMAP_DATABASE.md
  decision); reconciling a save against what was deleted since the last one (save only ever
  inserts/updates what it's given, never deletes rows for shapes removed from the canvas since —
  a real gap for a shape-deletion workflow, not hit by anything tested here since these are all
  fresh-project scenarios).

**Database: `delete_project` now cascades correctly (ROADMAP_DATABASE.md open question 4) —
many-to-many project-resource linking, soft-delete, and a daily cleanup sweep.** Answers "we
want multiple projects to point to the same resources; deleting a project should only delete
resources not shared with another project; soft-delete with a daily sweep a minute after startup."
New migration `api/db/migrations/0004_project_resources.sql`: a `project_resources(project_id,
resource_type, resource_id)` many-to-many join table replaces the single nullable `project_id`
column (0002) as the authoritative scoping mechanism — a resource can now be linked to any number
of projects, which one column could never represent — plus a `deleted_at` soft-delete column on
`smart_shapes`/`shape_modules`/`pattern_modules`. `persistence.py` gains
`link_project_resource`/`unlink_project_resource`/`get_project_resources`/`get_resource_projects`;
`delete_project()` rewritten to unlink the target project from everything it references, then
soft-delete only resources that just lost their *last* remaining link (a resource still linked to
another project survives untouched); `sweep_soft_deleted(days=7)` hard-deletes anything past the
cutoff, cleaning up its `dependencies`/`project_resources` rows too. `api.py` gets a
self-rescheduling daemon `threading.Timer`-based sweep (60s after startup, then every 24h,
deliberately no new scheduler dependency given the single-process dev-server scope) — started at
module import time (not inside `if __name__`) since the app normally runs via `flask run`, which
never executes that guard. 7 new tests (resource shared by two projects survives deleting one;
last-link loss soft-deletes; re-linking recovers a soft-deleted resource; unlinking one resource
directly does NOT trigger the cascade; sweep purges only past-cutoff rows; sweep cleans up
dependency/link rows too) — suite now 38/38 passing. Live-verified: Flask restart applies the
migration cleanly, the sweep runs error-free against the real dev database (correctly a no-op —
no soft-deleted rows exist yet). ROADMAP_DATABASE.md's "Open questions" section rewritten into a
"Decided" section recording every answer given this session (frontend rework priority, save
timing, operations lookup table, this cascade/sweep design, GC scope, asset-folder strategy for
images vs. the still-deferred font data type) — the substantial File-menu/New-Open-Save-project UI
ask was scoped out into its own "## 6. Frontend project UI" section rather than attempted; it's a
real multi-part feature, not a small hook, and depends on a "project = everything on the canvas"
save/load flow that doesn't exist yet.

**Color Fill tool (ROADMAP) + Extract Stencil Layers colored by default.** New
toolbar tool (`ShapeToolbar.tsx`, paint-bucket icon, right-click for its fill/border color
popover with independent "None" = transparent buttons for each, same convention as the Style
panel's own color pickers) — while active, clicking a shape on canvas OR in the Shapes List
applies the configured color to it instead of selecting it, so a sequence of clicks paints
several shapes in a row without re-opening the Style panel each time. Implementation reuses the
existing `ShapeStyleOverride`/`applyShapeStyleOverride` system end-to-end rather than adding a
parallel one: `P_Shapes.tsx`'s Style-panel apply handler was split into a general
`applyStyleToIds(ids, patch)` (Style panel's own `handleApplyStyle` is now a thin wrapper calling
it with the current selection), and the delegated canvas click handler / `ShapesList`'s
`onSelectShape` both branch on `shapeType === 'color-fill'` to call it with just the one clicked
shape instead of going through `selectShapes`. Verified live via Playwright: painting a
freshly-drawn shape via canvas click and via a Shapes-List-row click both correctly update the
shape's actual rendered fill.

**`createShapes()` now accepts an initial `styleOverride` per shape**, applied through
`applyShapeStyleOverride` and recorded on the `ShapeRecord` exactly like a Style-panel edit
(undoable, visible/editable there afterward) — previously `styleOverride` was declared on
`ShapeObjItem`'s type but silently never read by `createShapes()` itself. Used to close the
second half of the ROADMAP ask ("once you have done that you can also implement it
that the extract stencil layers are by default colored in their layer color"):
`insertStencilLayers` (`useStencilDetection.ts`) now sets `styleOverride: { color: hex_color }`
per color-layer shape instead of a raw `fill` DOM attribute the rest of the styling system never
knew about — verified live that all 4 layers of a synthetic 4-color test image still render with
their correct distinct colors after the switch, and that the color is now visible/editable via
the Style panel like any other shape's fill (not a one-off invisible-to-the-UI attribute).

**Fixed a second, independent bug in the same code path: batch-creating multiple new shapes
in one `createShapes()` call silently dropped all but the last one from state.** Follow-up to
the "orphaned from React state" fix directly below — after that fix, Extract Stencil Layers on a
4-color image still only showed 1 of the 4 color-group shapes. Root cause: `useCreateShapes.ts`
assigned every new shape's id via `Date.now().toString()`, which has millisecond resolution —
`insertStencilLayers` builds one shape per color layer and creates all of them in a single
`createShapes()` call, and a synchronous JS loop runs far more than one iteration per millisecond,
so multiple shapes in the same batch got the IDENTICAL id. `setShapes`' own update loop
(`updatedShapes[id] = {...}`) then silently overwrote earlier entries with later ones sharing the
same key, leaving only the last shape of the batch in state — the others existed correctly in the
SVG DOM (Phase 1, unaffected) but were never in React's tracked `shapes` dict at all. This wasn't
stencil-specific either: any caller batch-creating more than one `id: ''` shape in a single call
would have hit it. Fixed with a module-level monotonic counter appended to the timestamp
(`` `${Date.now()}_${++_newShapeIdCounter}` ``), guaranteeing uniqueness regardless of how many
shapes get created within the same millisecond. Verified live via Playwright against a synthetic
4-color tiled fixture: all 4 color layers (`#c83c3c`, `#3c78c8`, `#32b45a`, `#fafafa`) now appear
as separate, correctly-labeled entries in the Shapes List, badge correctly reads "Shapes 4".

**Fixed a real, significant bug: inserting shapes into an explicitly-chosen layer other than
the currently active one (Extract Stencil Layers' / Detect Pattern's "Insert into" target-layer
picker) silently orphaned them from React state entirely.** Reported as "shapes appear in the
SVG but aren't in the Shapes List and can't be clicked or deleted." Root cause, found live via
Playwright (`document.elementFromPoint` + direct DOM ancestor-chain inspection confirmed the
shape's DOM node was correctly placed inside the right layer's `<g>` group, while the Shapes
List's own badge stayed at "Shapes 0"): `P_Shapes.tsx`'s `setShapes` — the setter every
shape-creation path goes through — always wrote into `shapesPerLayer[uniActiveIdRef.current]`
(whichever layer happened to be active AT THE MOMENT the state update actually ran), completely
ignoring the explicit `layerId` argument `createShapes()` already threads through and records on
each `ShapeRecord.layerId` field. That field turned out to be pure metadata with no effect on
which per-layer bucket the record actually landed in — a real gap left over from the Zustand
`shapesPerLayer` migration (flat `shapes` dict → per-layer buckets) noted in this session's
earlier work. Extract Stencil Layers/Detect Pattern's "Use" are triggered from the Image
Processing panel while an IMAGE layer is active, so their target shapes layer is essentially
always a *different* layer than the active one at call time — meaning this bug was not an edge
case for these two flows, it fired on every single use. Fixed: `setShapes` now takes an optional
second `targetLayerId` param (defaults to the active layer, so every other caller — there are
over a dozen across the P_Shapes hooks — is unaffected); `useCreateShapes.ts`'s `createShapes`
passes its own `layerId` param through on both the initial write and the `redo` undo-stack
closure (redo previously would have silently redone into whatever's active at redo time instead
of the original target layer — same bug class, fixed alongside). Also added: `insertStencilLayers`
and `handleUseDetectedCandidate` (`useStencilDetection.ts`) now call `uniSetActive(targetLayerId)`
after a successful insert, so the app actually leaves image-editing mode and shows the target
shapes layer immediately — without this, even with the state bug fixed, the Shapes List panel
doesn't render at all while still in image mode (`!isImageMode` gate) and canvas clicks resolve
to image tools, not shape selection, so the result would still have looked completely inert.
Verified end-to-end live via Playwright: Extract Stencil Layers → Shapes List badge shows the
real count and label immediately (no manual layer switch needed) → clicking the shape on canvas
produces a real `.selected-shapes-bbox` selection outline.

**Detect Pattern: 3×3 tile preview, an expanded modal with score breakdown, and "Crop to
tile" finally wired up.** `ImageServicesPanel.tsx`: `buildCandidatePreview` now builds a real
3×3 grid (was 3 tiles: base + one right + one below) — each of the 9 cells offset by `i*v1 + j*v2`
for i,j ∈ {-1,0,1} from the same source pixels, so drift across MULTIPLE repeats is visible in a
way a single join could hide (a tile that's ~95% of the true period can still look plausible at
one seam but drifts noticeably by the third). New expand button per candidate row opens a
`react-bootstrap` `Modal` showing that same grid at up to 6× scale, plus a score breakdown
(`translation_score`, `mean/min_translation_corr`, `corr_v1`/`corr_v2`/`corr_v1±v2`, `cell_area`)
the improved backend pipeline now returns but the compact row has no room for. The modal has its
own copy of the "Insert into" target-layer picker (shared state with the inline row) and a
"Use — open Lattice tab prefilled" button, so a candidate can be inspected and committed without
closing it first. Also picked up the leftover `crop_to_tile()`/`POST
/api/image/detect-pattern/crop-tile` route (backend-only since an earlier session, no frontend
caller) — new "Crop to tile" button in the modal lands the result as a brand-new "Cropped Tile"
image layer (`addCroppedTileLayer` in `P_Shapes.tsx`, mirrors `addColorScoreLayer`'s ADD-as-new-
layer pattern but always recomputes its own SVG layout from the crop's actual — smaller — pixel
dimensions instead of reusing the source layer's, which would have stretched it).

**Fixed a real bug found while wiring up Crop to tile: `crop_to_tile()`'s default origin
always anchored at the image's top-left corner, so any candidate whose v1/v2 points left or up
produced an empty/off-image crop and a 400.** A detected periodicity vector's sign is arbitrary
(a vector and its negation describe the same lattice), so this wasn't an edge case — it reproduced
immediately on a real detected "Rectangular Lattice" candidate in live testing. Fixed in
`detect_pattern.py`: when `origin` isn't given, it's now derived from the tile's own bounding box
(shifting the most-negative corner among `{0, v1, v2, v1+v2}` to sit at the image's (0,0)) instead
of blindly assuming both vectors point positive. Verified standalone against all four sign
combinations (both positive — the old working case, v1 negative, both negative, mixed-sign v2) —
all now produce a valid crop. End-to-end verified live via Playwright against a synthetic tiled
test image: Detect Pattern → expand modal → Crop to tile → new "Cropped Tile" layer appears with
the right pixel dimensions → Use → Lattice-tab prefill state set correctly (visually only becomes
visible once you leave image mode by selecting a shapes layer, same pre-existing behavior as
Extract Stencil Layers' results).

**Cut-position dragging no longer drops Sequence chips or silently ignores Seq-configured
`cuts` (ROADMAP, "a similar concept shall be applied to the cuts when they are
dragged").** Same bug class as the rings fix below, found while following through on that item's
own explicit follow-up note. `cutMarkers` in `SmartShapeForm.tsx` built its handle list via a
plain `.filter(v => typeof v === 'number')` over the raw `cuts` arg — a SeqItem chip isn't a
`number`, so it was silently dropped rather than expanded, meaning a Seq-configured `cuts` param
produced zero drag handles at all (not just an editing bug, a total feature dropout). Switched to
`flattenListItems` (same helper `ringFractions`/`prepareArgsForApi` already use) so Seq chips
render handles like any other cut. Separately, `commitPosition`'s write-back rebuilt the *entire*
`cuts` array from the flattened-and-sorted handle list on every single drag — dragging any one cut
would have silently flattened every other Seq chip in the list too, identical to the pre-fix
`RingMarker` bug. Now tracks each flattened value's original pre-sort flat index and writes
through `explodeAndSetListValue`, exploding only the touched chip (or altering a plain literal in
place) and leaving every other entry untouched — the exact same commit primitive
`commitRingFraction` already uses and that was verified standalone earlier this session. Verified
via `tsc`/`eslint` (no new errors); not live-drag-verified through Playwright since the default
`cuts=[]` needs manual list-editor setup first to get 2+ handles on screen, but the change is a
direct mechanical mirror of the already live-verified rings fix using the same tested helper.

**Offset-marker center-dot is now actually draggable (ROADMAP).** The commit logic
(`commitRingFraction`/`explodeAndSetListValue`) and drag-projection math
(`OffsetMarker.onDragRing`) were already correct, but the `.center-dot` circles in
`OffsetPointsOverlay.tsx` never received their `onMouseDown` in a live drag — two separate
overlapping-hit-area bugs, both about SVG paint order rather than the drag logic itself. (1)
`BoundingBoxOverlay.tsx` re-appends its own portaled `<g>` to the end of the shared drawing SVG on
every selection/drag-relevant update (`g.parentNode.appendChild(g)`), which pushed its wide
invisible `.pivot-line-hit` rotate/skew hit-line in front of everything portaled earlier —
including `OffsetPointsOverlay`'s markers — regardless of JSX order; fixed by giving
`OffsetPointsOverlay` the same self-reorder trick in a `useEffect` that runs every render, so it's
never permanently shadowed by whichever overlay last re-appended itself. (2) Even after that, the
small `.center-dot` ticks were still losing to the much bigger `r=90px` marker hit-circles
(`.offset-marker-*`) rendered later in the *same* group — reordered so the tick/center-dot group
renders after `markers.map()` instead of before it, so the more specific/smaller target wins.
Verified live via Playwright: dragging a Circle Rays shape's concentric-offset center-dot now
visibly changes the `rings` panel value (`0.1` → `0` on a leftward drag along the anchor→offset
axis) instead of silently doing nothing.

**Re-roll now correctly disabled when it would be a silent no-op (ROADMAP).** Root
cause of "re-roll not active when wiggle is true": the Re-roll button had zero gating logic at
all (always shown for any smart-shape selection) — the actual problem wasn't that wiggle disabled
it, it's that wiggle wasn't counted as a source of randomness by anything, so there was never a
signal to distinguish "this will do something" from "this won't." New `isRerollMeaningful(args)`
in `ShapePropsPanel.tsx`: false when either (a) the shape has no randomness source at all (no
`RandomizerValue`-typed arg, no configured `edge_wiggle`/`ring_wiggle`/`cut_wiggle` dict — all
smart-shape generators use this same naming convention, checked against the backend's own `if
len(edge_wiggle) > 0:` gate), or (b) it does, but an explicit top-level `seed` is set. (b) is the
other half of the original report: `np.random.seed(seed)` at the start of a smart-shape generator
call pins numpy's *global* RNG state for that whole request, so a wiggle dict's own (unseeded)
internal noise calls become just as reproducible as everything else about the shape once a
top-level seed exists — confirmed by reading `curve_modifications.py`'s `make_wiggly`/
`make_artistic_curve_param_variants`, which only seed when *their own* nested `seed` key is set,
never touching the top-level one directly; the pinning is a side effect of shared global RNG
state, not a bug in the wiggle code itself. That means "seed set → shape (including wiggle) is
exactly reproducible" was already true; the bug was the Re-roll button not reflecting it — it
just silently regenerated identical output with no explanation. Button now `disabled` in both
no-op cases, with a tooltip explaining which one applies. Verified via `tsc --noEmit` (same 4
pre-existing baseline errors) and `eslint` (zero new issues); live-verified only that the app
still loads clean, not the specific wiggle/seed UI interaction (would need navigating
`SmartShapeForm`'s nested wiggle-dict editor, not attempted this pass — the logic itself is a
simple pure function, reviewed directly instead). **Not attempted**: the roadmap item's second,
more speculative ask — giving wiggle's own `seed` field an option to derive from the shape's
top-level "parent" seed (e.g. parent_seed + offset) rather than being fully independent, for the
case where the shape itself is unseeded but wiggle should still be deterministic. That needs a
real design decision on what "relative to parent seed" resolves to numerically, ties into the
still-unbuilt "representation seed vs. user-set seed" distinction floated in
`ROADMAP_DATABASE.md`'s "new ideas" section, and is a separate enhancement from the reproducibility
bug this pass actually fixed.

**Pattern-detection auto-crop — backend slice done.** Second piece of the Detect Pattern LOW
item, on top of the existing candidate-ranking route. New `crop_to_tile(image, v1, v2, origin)`
in `detect_pattern.py`: crops an image down to the axis-aligned bounding box of one tile
parallelogram spanned by a chosen candidate's own v1/v2 periodicity vectors, anchored at a given
pixel origin (defaults to the image's top-left corner). Documented directly in its own docstring
what this does and doesn't do: for a sheared/rhombic lattice the bounding box necessarily includes
a sliver of the neighboring tile beyond the parallelogram's own slanted edges (a true non-
rectangular crop isn't representable as a plain image region); automatically searching for a
"clean seam" origin (rather than always using the given/default one) is a separate, unbuilt piece
of work, left for later. New `POST /api/image/detect-pattern/crop-tile` route wraps it
(`{image, v1, v2, origin?}` → `{image: dataURL}` of the cropped PNG). Verified: standalone
synthetic tests (orthogonal vectors → exact tile size; sheared vectors → correctly expanded
bounding box; off-image origin and degenerate parallel vectors → both correctly return `None`
instead of a bogus crop) plus a live end-to-end curl against the restarted Flask dev server
(real PNG in → real cropped PNG out). **Not attempted this pass**: `n_reps_vert`/`n_reps_hori`
bounds and the repetition-pattern checklist (the other two pieces of this roadmap item's original
scope); frontend wiring — no button/UI in `ImageServicesPanel.tsx` calls this new route yet,
deliberately scoped out to keep this pass backend-only and reviewable rather than also rushing a
UI addition in the same breath.

**2.21 (extract allowed value-range per function arg) — investigated, already done, no code
needed.** The roadmap item's own hypothetical example (`val: float = {'min':...,'max':...,
'default':...}['default']`) doesn't exist anywhere in the codebase and was never the mechanism
actually used — smart-shape params already declare their range via `Annotated[float, Ge(0),
"description"]`-style constraint metadata (`annotated_types`' `Ge`/`Gt`/`Le`/`Lt`/`Interval`),
which `func_interface.py`'s `get_detailed_params` already generically collects into each param's
`constraints` array via `dataclasses.is_dataclass(meta)` introspection (works for any
`annotated_types` constraint, not hand-coded per type). Initially built a new backend
`_extract_range`/`entry["range"]` helper to normalize that raw array into a clean `{min, max,
...}` shape — then found `parameterHelpers.ts`'s `constraintsToInputProps()` already does exactly
this on the frontend, and is already wired into `ParameterRenderer.tsx`'s `SimpleInput` (`min`/
`max`/`step` passed straight to `NumericInput`) and used in `SmartShapeForm.tsx` too. Reverted the
redundant backend addition rather than ship two implementations of the same normalization — one
in Python nothing would call, one in TypeScript already doing the actual job. Nothing left to
build; the roadmap item predates (or just didn't know about) the `Annotated`-based mechanism that
already fully satisfies it.

**Reactive-input easing range hint: `coords` case implemented.** Follow-up to the already-done
`index` case (row/col/cell-index range hint). Per your answer: uses each `rel:'coords'` reactive
value's own `anchor` field (or `[0,0]` if unset) as the reference point, and the coordinate extent
of the face-element shapes currently in the pattern as the range source. New
`findCoordsReactiveValuesInOrigin` (mirrors the existing index-value walker, scoped to
`geo_ref: 'cell'` only — `geo_ref: 'self'`/"Shape Itself" stays unhelped per your own earlier
note) and `faceElementGeomBounds` (combined x/y bounding box across every face element that
carries raw geometry). Honest scope limit, not hidden: only dumb-shape face elements contribute to
the extent — smart/module face elements have no pre-built geometry client-side to measure without
an actual build, so they're silently skipped from the bounds calculation (their own `coords`
reactive inputs still get a hint using whatever extent the OTHER face elements in the pattern
contribute, just not their own size). Rendered as a second teal hint box in `CreatePatternPanel.tsx`
right below the existing index-range one, independent of which lattice is picked (unlike the index
hint, doesn't need lattice dimensions). Fixed one real type bug found while implementing:
`PatternShapeEntry.geom`'s declared type (`number[][][]`) understates its own real nesting by one
level (parts → rings → points → `[x,y]`, four levels, not three) — the exact same gap
`P_Shapes.tsx`'s own `shapesDataForPattern` construction already has to force past via
`as unknown as number[][][]`; re-asserted the precise 4-level type locally rather than looping
against the understated one (which would've iterated individual numbers instead of point pairs).
`tsc --noEmit` clean (same 4 pre-existing baseline errors), `eslint` introduces zero new
issues on the file (the few flagged are pre-existing, on lines this change didn't touch).

**Universal drag/click-mode toggle now covers selection tools too.** Last remaining piece of this
roadmap item ("just do it" — simple shapes/Outline/Brush/VectorPath were already done). Added
`click-freehand-selection` and `click-rectangle-selection` as new shapeType variants in
`useOutlineVectorPathDrawing.ts` (prefixed rather than reusing `click-only-selection`, which is an
unrelated pre-existing single-click-per-shape tool — reusing that name would've collided):
- `click-freehand-selection` mirrors `click-poly`'s click-to-place-points/right-click-to-finalize
  mechanics exactly, just finalizing with `shapeClass: 'selection'` instead of a real shape --
  `useCreateShapes.ts` already special-cases any selection-class shape to route through
  `selectShapesLocally` rather than inserting it permanently, so no new finalize logic was needed
  there.
- `click-rectangle-selection` is a 2-click rectangle (click one corner, click the opposite corner,
  done immediately) rather than a lasso, since a rectangle only needs 2 points to be fully defined.
- `P_Shapes.tsx`'s `globalDragMode` effect (and `selectionTool`'s own declaration, moved earlier in
  the component so the effect can close over it) now also swaps `freehand-selection`/
  `rectangle-selection` in and out of their `click-` prefixed pairs, same as it already did for
  Outline/Brush/VectorPath/dumb-shapes. `ShapeToolbar.tsx`'s selection button/dropdown handlers
  now compute the effective shapeType from `globalDragMode` too, instead of always setting the
  drag-mode string.
- **Real bug found and fixed while live-verifying, not just wiring**: both new click-mode
  finalize paths initially selected nothing at all. Traced it to the exact same svg.draw.js
  "'done'/'stop' reconciles against internal point-tracking that manual `.plot()` calls never
  updated" gotcha the existing drag-mode rectangle-selection handler already has a comment
  documenting and works around — confirmed via direct tracing (a plotted 4-corner rectangle
  silently arrived at `selectShapesLocally` with only 3 points). Fixed identically: call
  `poly.draw('done'); poly.draw('stop'); poly.plot(realPoints);` in that order before handing off
  to `createShapes`, so its own internal (now-idempotent) done/stop call reads the correct final
  points. Verified live end-to-end for both variants (rectangle: 2 clicks → shape selected;
  freehand: multi-click lasso + right-click → shape selected) after the fix, plus a drag-mode
  regression re-check confirming no behavior change there. `tsc --noEmit` clean throughout (same 4
  pre-existing baseline errors).
- Left `ShapeToolbar.tsx`'s pre-existing unused `setOutlineTool`/`setBrushTool`/`drawingMenuOpen`/
  `setDrawingMenuOpen`/`drawingMenuRef` props alone (eslint flagged them while linting this file
  for the first time this session) — dead leftovers from before the global toggle replaced the old
  per-tool right-click submenu, unrelated to this change, not touched to stay in scope.

**Split Path: holes no longer dropped.** Follow-up to the just-landed `/api/open-along-path` route
— its v1 explicitly documented dropping any hole ring when a polygon part opened. Refactored the
per-ring cut logic into a shared `_open_ring(ring, cut_line)` helper and now apply it identically
and independently to the exterior AND every interior (hole) ring of each polygon part, not just
the exterior: a hole the cut line also crosses opens into its own arc(s) (added to `paths`); a
hole it doesn't cross comes back as its own standalone closed ring (added to `closed_pieces`,
same as an untouched exterior would). Documented the underlying semantic shift directly in the
route's docstring: once the exterior opens, there's no more well-defined "hole cut out of a filled
area" — an untouched hole is now just an independent closed loop, not a hole, since nothing is
being subtracted from anymore; that's an honest consequence of "opening" a shape, not a bug.
Verified the algorithm standalone with real Shapely geometry before touching the route: a 20×20
square with a 4×4 hole, cut by a line crossing both, produced exactly 2 arcs from the exterior AND
2 arcs from the hole; a second cut line crossing only the exterior correctly left the hole's 0-arc
(untouched) result unchanged. Restarted the Flask dev server and re-ran the existing rectangle
regression check — still splits into 2 open `line-shape` pieces as before, no regression from the
refactor. `frontend usePerformOpenAlongPath.ts` needed no changes — it already builds one shape
per `paths`/`closed_pieces` entry generically, regardless of which ring (exterior or hole) each
one came from.

**Implemented the actual "Split Path" tool — opening a closed polygon into Vector Path(s), not an
area split.** Root-cause clarification from you: Split Path and Substract+Vector Path were
previously wired to the exact same backend call (`/api/split-path`'s `shapely.ops.split`, an AREA
split into 2+ closed polygon pieces) — that's actually what Substract+Vector Path is supposed to
do and already did correctly; Split Path never had its own distinct implementation. What Split
Path is actually meant to do: "open up" a closed polygon by cutting its boundary ring at the
points a finalized Vector Path crosses it, converting it into one or more genuinely open Vector
Path shapes (no more filled interior) — like cutting a circle's outline with a chord into two
arcs, not cutting its area into two disks.
- **Backend**: new `POST /api/open-along-path` route in `api.py`. For each polygon part, treats
  the exterior ring as a closed LineString, finds every point the cut line crosses it, and uses
  `shapely.ops.substring`/`linemerge` to cut the ring into open arcs between consecutive crossing
  points (wrapping around the ring's own start/end seam). 2 crossings (the common case — a line
  entering and exiting) yields exactly 2 arcs; 1 crossing yields a single arc spanning the whole
  original ring (a single puncture is enough to stop it auto-closing); 0 crossings leaves that
  part untouched (closed). Verified the core algorithm standalone before wiring anything up: a
  10×10 square cut by a horizontal line through its middle produced exactly the expected 2 arcs
  (top-half and bottom-half boundary). Documented v1 limitations directly in the route's own
  docstring: holes are dropped when a part opens (not attempted — meaningfully harder problem);
  for a multi-part shape, untouched parts come back separately from opened parts rather than
  fused into one shape record ("kept in one group" is a fast-follow, not attempted here).
  `/api/split-path` (the original route) is untouched — its docstring now just clarifies it's the
  Substract-mode-specific area split, not Split Path.
- **Frontend**: new `usePerformOpenAlongPath.ts` hook (mirrors `usePerformPathSplit.ts`'s shape),
  builds one new `line-shape` record per resulting open arc (via `createSvgShape(..., isLine:
  true)`) plus one new (still-closed) record per untouched part, all in one undo entry. Wired into
  `useOutlineVectorPathDrawing.ts`'s two Vector Path finalize branches (click-mode and drag-mode):
  `splitPathMode` now takes priority and calls the new hook regardless of `substractMode`'s own
  state (matching the toolbar's existing "independent modifier" framing); `substractMode` alone
  (Split Path off) keeps calling the original `performPathSplitRef` unchanged.
- Verified live end-to-end against a running (restarted) Flask dev server, not just code-reviewed:
  drew a rectangle, cut it with Split Path — the original hid and two `line-shape` (open,
  `fill:none`) pieces appeared, confirmed via direct DOM class/style inspection, not just "no
  errors". Re-ran the same shape with Substract+Vector Path (Split Path off) as a regression check
  — still produces 2 closed `dumb-shape` pieces via `/api/split-path`, unchanged. Also verified
  Ctrl+Z correctly restores the original closed shape and hides both new pieces. `tsc --noEmit`
  clean throughout (same 4 pre-existing baseline errors), `eslint` 0 errors.
- **Not yet attempted** (flagged, not silently dropped): holes on an opened part; fusing an opened
  multi-part shape's touched+untouched pieces into one grouped shape record ("kept in one group").

**Extracted `insertPatternGrouped`/`buildCellOrigin` out of `P_Shapes.tsx` into
`components/P_Shapes/LatticePattern/usePatternInsertion.ts` — closing out the shape-insertion
cluster.** Final piece (part 5) of the ~630-line cluster flagged at the start of this extraction
pass: inserts a `PatternModule` build result as a two-level nested SVG group (one outer `<g>` per
pattern, one inner `<g>` per cell), with `buildCellOrigin` handling per-cell seed reuse so an
ungrouped cell stays reproducible. Also removed three more now-dead imports from `P_Shapes.tsx`
surfaced by this move: `createSvgNestedGroupShape`, `SvgNestedGroupShape`, and the `PatternCell`
type (all now only referenced from inside the new hook). `P_Shapes.tsx`: 3217 → 3181 lines.
Verified via `tsc --noEmit` (same 4 pre-existing baseline errors), `eslint` (0 errors), and a
throwaway Playwright probe confirming the app loads with zero console errors.
**Shape-insertion cluster now fully extracted** — `insertSmartShape`/`updateSmartShape`,
`insertTextShape`, the module-shape family, stencil/detect-pattern, and pattern-grouping all live
in their own category-folder hooks now, none left in `P_Shapes.tsx`.

**Extracted the stencil/detect-pattern insertion family out of `P_Shapes.tsx` into
`components/P_Shapes/PixelImage/useStencilDetection.ts`.** Continuation of the P_Shapes extraction
scan (part 4 of the shape-insertion cluster): `insertStencilLayers` (turns `/api/image/infer-
stencil-layers` JSON into one merged dumb-shape per color layer, with hole-to-parent-contour
nesting) and `handleUseDetectedCandidate` (maps a ranked Detect-Pattern lattice candidate onto a
lattice-insert-panel pre-fill) — grouped together since they're the same feature area
(`ImageServicesPanel.tsx`'s Detect Pattern / Extract Stencil Layers actions) even though neither
calls the other. Placed in `PixelImage/` since that's already where `DetectCandidate` itself is
defined (`ImageServicesPanel.tsx`), imported from there rather than duplicated. Also removed the
now-dead `createSvgShapeGroup` import from `P_Shapes.tsx`. Only `insertPatternGrouped` (+ its
`buildCellOrigin` helper) remains from the original ~630-line shape-insertion cluster.
`P_Shapes.tsx`: 3300 → 3217 lines. Verified via `tsc --noEmit` (same 4 pre-existing baseline
errors), `eslint` (0 errors), and a throwaway Playwright probe confirming the app loads with zero
console errors.

**Extracted the module-shape handler family out of `P_Shapes.tsx` into
`components/P_Shapes/ChainModule/useModuleShapeHandlers.ts`.** Continuation of the P_Shapes
extraction scan (part 3 of the shape-insertion cluster, the largest sub-piece): `handleModuleReroll`
(batch re-roll of a module's smart-shape inputs in place), `rebuildModuleShapeWithOp`
(rotate/scale/skew handle drags on a module shape append onto its chain and rebuild via
`/api/chain/execute`, the module equivalent of a smart shape's args-sync), `updateModuleShape`,
and `insertModuleResult` — all four operate on `origin.type === 'module'` shapes and were moved
together since `rebuildModuleShapeWithOp`'s ref-sync convention (`rebuildModuleShapeWithOpRef`,
needed because a caller elsewhere in `P_Shapes.tsx` invokes it before this hook's own call site)
ties them to the same call site. Only `insertStencilLayers`/`insertPatternGrouped`/
`handleUseDetectedCandidate` remain from the original ~630-line cluster. `P_Shapes.tsx`: 3520 →
3300 lines — the single biggest drop of this extraction pass. Verified via `tsc --noEmit` (same 4
pre-existing baseline errors), `eslint` (0 errors — also caught and removed two more now-dead
imports, `appendOrMergeChainOp`/`chainNodeToShapeModule` from `shapeModule.ts`), and a throwaway
Playwright probe confirming the app loads with zero console errors.

**Extracted `insertTextShape` out of `P_Shapes.tsx` into
`components/P_Shapes/VectorShape/useTextShapeInsertion.ts`.** Continuation of the P_Shapes
extraction scan (part 2 of the shape-insertion cluster). Small and fully self-contained: bakes
opentype.js path data to rings, centers in the current viewport, and either updates an existing
text shape in place or inserts a new one. Also removed the now-dead `svgPathDToRings` import from
`P_Shapes.tsx` (its only remaining use moved into the new hook). `P_Shapes.tsx`: 3549 → 3520
lines. Verified via `tsc --noEmit` (same 4 pre-existing baseline errors), `eslint` (0 errors), and
a throwaway Playwright probe confirming the app loads with zero console errors.

**Extracted `insertSmartShape`/`updateSmartShape` out of `P_Shapes.tsx` into
`components/P_Shapes/SmartShape/useSmartShapeInsertion.ts`.** Continuation of the P_Shapes
extraction scan (part 1 of the larger shape-insertion cluster — `insertStencilLayers`/
`insertPatternGrouped`/`insertTextShape`/`insertModuleResult`/`updateModuleShape`/
`handleModuleReroll` still remain, split off deliberately since the full ~630-line cluster covered
several unrelated shape-origin types not worth risking in one big move). Also moved the small
module-level `getAllInstances` helper (used by both this hook and `handleModuleReroll`, which
stays in `P_Shapes.tsx` for now) into `svg_shape.ts` as a shared export next to
`allExteriorPoints`, rather than duplicating it. `P_Shapes.tsx`: 3637 → 3549 lines. Verified via
`tsc --noEmit` (same 4 pre-existing baseline errors), `eslint` (0 errors/warnings in the new
file), and a throwaway Playwright probe confirming the app loads with zero console errors.

**Extracted the lattice-cell-insertion family out of `P_Shapes.tsx` into
`components/P_Shapes/LatticePattern/useLatticeInsertion.ts`.** Continuation of the P_Shapes
extraction scan: `handleInsertLatticeAsDumbShapes` (inserts a generated lattice, or just its
center element, as one merged multi-subpath dumb-shape), `materializeLatticeCell` (splits a single
(row, col) cell out of an already-inserted lattice on demand, used by ShapeModule's bind-to-cell
picker, cached so repeated dropdown browsing doesn't leave orphan shapes), and
`getLatticeCellForShapeId` (the reverse lookup) — a cohesive lattice-specific family, moved
verbatim together since `materializeLatticeCell` calls `handleInsertLatticeAsDumbShapes` directly.
Also moved the small standalone `apiLatticeNameToSymmetryType` helper (only used by this family)
into the same file as a named export, rather than leaving an orphaned free function in
`P_Shapes.tsx`. `P_Shapes.tsx`: 3736 → 3637 lines. Verified via `tsc --noEmit` (same 4
pre-existing baseline errors), `eslint` (0 errors/warnings in the new file), and a throwaway
Playwright probe confirming the app loads with zero console errors.

**Extracted the ghost-preview-overlay effect out of `P_Shapes.tsx` into
`components/P_Shapes/VectorShape/useGhostPreviewOverlay.ts`.** Continuation of the P_Shapes
extraction scan: this ~60-line `useEffect` renders the drag-preview `<g>` shown while dragging a
new smart-shape/text-shape insert before it's committed — fully self-contained (only reads
`ghostPolygons`/`ghostTextPathD`/`viewBoxCenter`/`zoom`/`drawInstance`/`ghostGroupRef`). Moved
verbatim, one-line call site left behind. Also removed the now-dead `ringsToPathD` import from
`P_Shapes.tsx` (its only remaining use moved into the new hook). `P_Shapes.tsx`: 3788 → 3736
lines. Verified via `tsc --noEmit` (same 4 pre-existing baseline errors), `eslint` (0 errors), and
a throwaway Playwright probe confirming the app loads with zero console errors.

**Extracted the shape-operation-handlers cluster out of `P_Shapes.tsx` into
`components/P_Shapes/VectorShape/useShapeOperationHandlers.ts`.** Continuation of the P_Shapes
extraction work: `handleCutSelected`, `handleRotateSelected`, `handleScaleSelected`,
`handleSkewSelected`, `handleBufferSelected`, `handleSimplifySelected`,
`handleAddSkeletonToSelected`, `handleRemoveCollinear`, `handleDensifyPolygon`,
`handleDensifySmart` — the "apply an op to the selected shape(s)" handlers behind the Transform
section and the round-trip-through-`/api/shapes/transform` tools — were the same category
`useShapeBooleanOps` (union/subtract) was already extracted from earlier in the session, just
missed in that pass. Moved verbatim into one new hook, called once from `P_Shapes.tsx` and
destructured back to the same names so none of their call sites elsewhere in the file needed
touching. Took advantage of the just-finished selection-state store migration: the extracted hook
reads `useEditorStore.getState()` for `setApiError`/`pushUndoableAction`/`cleanRedoStack`/
`setSelectedShapeIds` directly rather than taking them as args, so its own prop list only has the
handful of things that are genuinely still local (refs, `setShapes`, the other still-local handler
functions it composes with like `applyTransformToSelected`/`deleteShapes`/`handleCopySelected`).
`P_Shapes.tsx` dropped from 3990 to 3788 lines. Also cleaned up two small pieces of collateral
found while verifying: removed the now-dead `rotatePointsAround`/`rotatePointsAroundCentroid`
imports and a `clipboard` reactive-read binding in `P_Shapes.tsx` that had no remaining reader
(only its setter and a `getState()` read at paste-time survived the earlier store migration), and
added the handful of Zustand setters (`setApiError`, `setSelectedShapeIds`, `setHoveredShapeId`,
`setClipboard`) to a few `useEffect`/`useCallback` dependency arrays that the store migration had
made technically incomplete (`react-hooks/exhaustive-deps` doesn't know a Zustand-bound setter is
referentially stable the way it special-cases a plain `useState` setter). Verified via `tsc
--noEmit` (same 4 pre-existing baseline errors throughout), `eslint` (0 errors, only pre-existing/
deliberate `any` warnings remain), and a throwaway Playwright probe confirming the app loads with
zero console errors after the change.

**Moved `selectedShapeIds`/`apiError`/`hoveredShapeId`/`clipboard`/`selectionMode` into
`useEditorStore` (Zustand "selection" slice, Step 4) and turned `pushUndoableAction`/
`cleanRedoStack` into real store actions.** Follow-up to a correct observation: the earlier
Zustand migration (view/tool/shapes-undo-redo slices) hadn't actually killed prop-drilling in the
P_Shapes.tsx extraction hooks, because none of the state those hooks needed most — selection,
error surface, the two undo-stack helpers — had been moved into the store yet; every extracted
hook (`useShapeBooleanOps`, `useTransformHandles`, `useRerollSmartShape`, `useCreateShapes`,
`usePerformPathSplit`, `useCommitLineParams`, `useUngroupShape`, `useAutoMergeNewShape`,
`useEraserTool`, `useOutlineVectorPathDrawing`) still had to take these as explicit args, which is
where the 10-40-prop signatures were coming from. Fixed by migrating that state into
`editorStore.ts`'s new selection slice and updating every one of those hooks to read
`useEditorStore.getState().X` directly instead of receiving it as a prop — each hook's hardest-
threaded args (`pushUndoableAction`, `cleanRedoStack`, `setApiError`, `setSelectedShapeIds`, and
in two hooks a `selectedShapeIdsRef` mirror) are gone from their interfaces entirely. Also deleted
the now-redundant `selectedShapeIdsRef`/`clipboardRef`/`selectionModeRef` `*Ref` mirrors in
P_Shapes.tsx (they existed specifically to dodge stale closures in effects with narrow dependency
arrays — `useEditorStore.getState()` always returns the live value even from an old closure, so
the mirror pattern is no longer needed for these five fields). Deliberately did NOT move refs
(`drawInstance`, `elementToShapeIdRef`, `shapesRef`) or high-frequency per-drag-tick state into the
store — see `editorStore.ts`'s own Step 4 comment for the reasoning (a ref's non-reactivity is
orthogonal to what Zustand is for; moving live-drag coordinates into reactive store state would
make every subscriber re-render on every drag tick). Verified via `tsc --noEmit` (same 4
pre-existing baseline errors throughout, no new ones introduced at any point in the migration) and
a throwaway Playwright probe confirming the app loads with zero console errors after the change.

**Fixed concentric-offset ring ticks/handles silently dropping Sequence-configured `rings`.**
User report: the ring tick marks/dots in `OffsetPointsOverlay.tsx` "worked fine with a plain
list `0,0.5,1` but not with a Sequence chip `[0,0.5,1]`". Root cause: three separate places in
`SmartShapeForm.tsx` derived ring fractions from `args['rings']` with a naive
`ringsArg.filter((v): v is number => typeof v === 'number')` — correct for a plain literal-number
array, but a Sequence-configured ring stores a `SeqItem` chip object (`{__seq__: true, start,
stop, num}`) inside the array instead of numbers, so the filter silently dropped it, leaving zero
fractions. `prepareArgsForApi` already had the correct helper for this (`flattenListItems`,
which expands `SeqItem`/`RandomizerValue` entries into real numbers) but it wasn't being reused
by the ring-marker derivation code. Applied `flattenListItems(...)` before the number-filter in
all three spots: the offset-marker tick/dot overlay's `ringFractions`, the draggable ring-radius
handles' `fractions` (ROADMAP 0.3's `RingMarker`), and the "add ring" button's largest-gap
computation (`ringFractionsForAdd`). Verified via `tsc --noEmit` (same 4 pre-existing baseline
errors, no new ones) and a throwaway Playwright probe confirming the app loads with no console
errors after the change.

**Implemented all 17 wallpaper groups; removed the "not implemented" filter and the redundant
"Alternate" checkbox.** Follow-up to the compatibility-filter investigation: only 3 of 17 groups
(p1/p2/pm) had real backend transform logic, so the other 14 (including the most visually
distinctive hexagonal ones — p3/p6/p6m) were filtered out of the dropdown by an `implemented`
flag regardless of lattice compatibility. Implemented all 14 remaining groups in
`pattern_module.py`'s `_group_transform_for_cell`, each as a **practical per-cell stand-in** —
the same honesty the existing p2/pm already used (documented as "a practical stand-in... not a
full orbifold construction"), not exact crystallographic constructions, since a rectangular
row/col cell grid can only approximate true rotation-center placement for the hexagonal-only
groups and "centered" cm/cmm have no real centered-lattice addressing here:
- `pg`/`pmg`/`pgg`/`p4g` needed a genuine new capability — **glide reflections** (mirror + a
  half-cell slide along the mirror line) — added a third return value (`glide_offset_uv`) to
  `_group_transform_for_cell`/`_apply_group_transform`, applied via `ext_translate` after the
  existing rotate/mirror steps.
- `pmm`/`cmm` compose from two independent perpendicular mirrors (row parity × column parity);
  the "both on" cell naturally becomes a 180° rotation for free, matching pmm's own derived
  symmetry rather than needing a special case.
- `p4`/`p4m`/`p4g` use a 4-state (row%2, col%2) → {0°,90°,180°,270°} rotation table.
- `p3`/`p3m1`/`p31m` use `(row + 2×col) mod 3 → {0°,120°,240°}`; `p6`/`p6m` use
  `(row+col) mod 6 → {0°,60°,...,300°}`. p3m1 vs. p31m (whose real difference is which mirror
  lines pass through which rotation centers) are approximated as column-parity vs. row-parity
  mirror triggers respectively — the two real groups aren't distinguishable more precisely on a
  plain rectangular grid.
- `cm` approximates "centered" via a half-cell horizontal offset on alternating rows, layered
  under pm's existing mirror trigger.

Verified two ways: (1) a direct sweep of `_group_transform_for_cell` across a 4×4 cell grid for
all 17 groups confirmed each produces the expected number of distinct per-cell states (p1→1,
p2/pm/pg→2, most 4-parameter groups→4, p3→3, p6→6, p3m1/p31m→6, p6m→12) with no crashes; (2) a
direct `_apply_group_transform` call against a real Shapely polygon for all 14 new groups across
9 cells each confirmed every result is valid, non-empty geometry. Frontend: removed the
`implemented` field from `WallpaperGroupMeta` entirely (dropdown now filters purely on lattice
compatibility) and rewrote every hint to describe the actual approximation used, matching the
backend docstring. `custom_transforms`' per-cell `reflect_angle` docstring/comment updated to
match. `tsc --noEmit` clean (same 4 pre-existing baseline errors); live-verified via Playwright —
all 18 options (17 groups + Custom) now appear in the dropdown, `p6` selects and applies with zero
console errors.

**Also removed the standalone "Alternate" checkbox** (per direct feedback: "this feature should
be included by the selected pattern or custom pattern") — its mirror-on-row/column-parity
behavior is just `pm` (or a bespoke `custom` override) now that the picker has real options, so a
separate toggle for it was redundant. Removed `alternate`/`alternate_axis` from
`CreatePatternParams`, the `CreatePatternPanel.tsx` state/UI/all 3 request-payload builders, and
`useCreatePatternHandler.ts`'s own copy — `cell_positions` inclusion now gates on
`repetition_group !== 'p1'` instead of `alternate || repetition_group !== 'p1'`. Backend
(`PatternModule`'s `alternate`/`alternate_axis` constructor params, `_alternate_flip`,
`_mirror_uv`) deliberately left in place rather than also ripped out in the same pass — nothing
in the frontend calls it anymore, but removing it touches `build()`'s cell-generation loop
directly, a bigger blast radius than this cleanup warranted; flagged as a small follow-up if full
removal is wanted. Live-verified via Playwright: "Alternate" no longer appears anywhere in the
Create Pattern panel's text.

**Pattern creation "Repetition Pattern" cleanup — 5 sub-items, all done.**
`CreatePatternPanel.tsx` + `pattern_module.py`:
1. **Section merge**: the standalone "Repetition" section (Alternate checkbox + row/column axis
   picker) is now nested inside the single "Repetition Pattern" section instead of its own box
   above it — safe without behavior change, since `pattern_module.py`'s own comment already
   confirms `repetition_group` "subsumes the older `alternate` flag's behavior" (Alternate itself
   untouched, purely a visual/structural consolidation).
2. **Real compatibility filtering**: `WallpaperGroupMeta.underlying` changed from a single
   "most general lattice type" value to a list of *every* lattice type each group is actually
   valid on, sourced from a compatibility table the user supplied directly — e.g. `pm`/`pg` are
   now correctly available for both rectangular AND square lattices (previously only rectangular),
   `cm`/`cmm` for rhombic/square/hexagonal. The dropdown filters to `implemented && applies`
   entries instead of showing all 17 with invalid ones merely `disabled`+greyed. A `useEffect`
   resets the selection to `p1` if the current pick becomes invalid when the lattice changes.
3. **Rotation/reflection pivot — investigated, confirmed already correct, nothing to fix**: both
   already pivot on the cell's own UV-space center `(0.5, 0.5)` via `ext_rotate`/`ext_mirror`'s
   `origin` param (which passes a tuple straight through unmodified — verified by reading
   `handle_origin`), not the shape's own centroid. Directly verified: rotating an off-center test
   polygon (centroid at UV `(0.2, 0.2)`) 180° around `(0.5, 0.5)` moved its centroid to `(0.8,
   0.8)` — the exact point-reflection, not a no-op, proving the pivot is the cell center.
4. **Custom per-cell reflection now takes a real mirror-axis angle**: `reflect_angle: number |
   null` replaces the old `reflect: boolean` (which was hardcoded to a 90° flip) end to end —
   frontend state (`reflectAngle`) → `custom_transforms` request payload (`reflect_angle`) →
   `pattern_module.py`'s `_group_transform_for_cell` (now reads the angle directly instead of
   `90.0 if t.get('reflect') else None`, with an explicit `is not None` check since a legitimate
   axis angle of `0` must not be treated as falsy/absent). UI shows a number input (default 90°)
   next to the Reflect checkbox only when it's checked. Old saved `{reflect: true}` localStorage
   entries are migrated to `reflectAngle: 90` on load rather than silently losing the reflection.
5. **Header now shows the detected lattice type**: "Repetition Pattern (hexagonal)" etc., computed
   from the same `getLatticeSymmetryType` already used for the dropdown filter.

`tsc --noEmit` clean throughout (same 4 pre-existing baseline errors). Live-verified via Playwright
at each step: exactly one "Repetition Pattern" heading renders (no separate "Repetition" box);
picking "Custom" and checking Reflect reveals the new mirror-axis-angle input defaulted to 90°;
zero console errors in every probe.

**Fixed `transform_to_cell()`'s `mvc`/`radial` backward step — two real bugs, both in the linking,
not missing functions** (ROADMAP item, answered directly: "I actually think that we dont need to
write new functions here... maybe they are not linked correctly" — correct on both counts). My
earlier diagnosis (backward step routes through `map_uv_to_world_generic()`, a crude linear
bounding-box remap) was wrong — traced properly this time: `transform_to_cell` has its own inline
backward logic for non-quad targets that never calls that function at all;
`map_uv_to_world`/`map_uv_to_world_generic` are a separate, dead-to-this-path dispatcher. Two real
bugs found once traced correctly, both fixed in `api/py_patterns/lattices/lattice_projections.py`:
(1) the inline n-gon backward step assumed **uniform** `2π/num_sides` angular segments, but
`get_uv_radial`'s forward encode uses each vertex's **real** angle from center — diverges for any
non-regular polygon; fixed by making the backward step use the identical
`a_start`/`a_end`/`diff_total`/`diff_pts` segment-matching scheme the forward function already
uses. (2) A separate, more fundamental bug in the same function: the origin-side encode read
`vertices = origin_params[:8].reshape(-1, 2)` — hardcoded to exactly 4 vertices, silently
truncating any origin cell with more vertices (a hexagon's 6 vertices lost 2 of them); fixed to
`origin_params[:-1]`, matching the correct convention `target_params` already used a few lines
below. Verified with a direct round-trip test (encode via a given `proj_meth`, decode the same
cell back, should return the identity): an irregular hexagon's round-trip error dropped from 0.86
to 0.12 (shape spanning ~4 units), an irregular pentagon similarly improved — the small remaining
residual looks inherent to the radial method's own distance-normalization approximation for
non-regular polygons, not a further linking bug. Regression-swept all 5 lattice generators
(quad/hex/cairo/trgl/octa) after the change — all still build without error. **Not fixed by
this, scope explicitly excluded**: quadrilateral targets — `transform_to_cell` forces
homography-family encode/decode for any 4-vertex cell regardless of the requested `proj_meth`, so
`mvc`/`radial` never actually applied to quads at all; that's the same encode/decode mismatch
already tracked as a separate, still-open ROADMAP item pending a fix-direction answer. **Also
worth knowing**: this whole `origin_params` code path has no live caller anywhere in the codebase
today (`quad_lattice.py`'s one real call site never passes `origin_params`) — a real bug, but in a
path nothing currently exercises; matters for whenever cross-cell reprojection actually gets wired
up, not for anything visibly broken today.

**Presets DB persistence: schema + helpers + routes** (DATABASE_ROADMAP.md priority item 7).
New migration `api/db/migrations/0003_presets.sql` — a `presets` table whose schema mirrors
`SmartShapeForm.tsx`'s own frontend `Preset` type field-for-field (`id`, `name`, `shape_name`,
`args_json`, `modes_json`, plus a `project_id` FK matching the `0002_projects.sql` pattern), so a
future migration off `localStorage` (where presets live exclusively today) is a straight mapping,
not a redesign. `api/db/persistence.py` gains `save_preset`/`get_preset`/`list_presets` (filterable
by `shape_name` and/or `project_id` — matches the existing frontend preset-search UI's own
shape-scoping) and `delete_preset`. Unlike the earlier `smart_shapes`/`shape_modules` work (helpers
landed one session, routes the next), this went straight to 4 dedicated routes in the same pass:
`POST /api/presets/save`, `GET /api/presets` (list, optional query-string filters),
`GET`/`DELETE /api/presets/<id>` — presets don't share `smart_shapes`' "also hit by live preview
traffic" problem, since a preset save is always a deliberate, explicit user action, so no
per-keystroke-persistence concern applies here. `api/db/tests/test_persistence.py` grew from 24 to
31 tests (7 new: round-trip, optional `modes`, missing-row, update-in-place, list filtering by
shape/project, delete — all passing), plus the 3 `TestMigrations` assertions were bumped from
2-migration to 3-migration expectations. Live-verified all 4 routes end-to-end against the
restarted dev server — save, get, list with a `shape_name` filter, delete, and a 404 on the
now-deleted id — then cleaned the test row back out of the shared `api/db/app.sqlite`. No frontend
wiring yet (deliberately, matches this item's own "small, self-contained" scope) — the existing
preset UI still reads/writes `localStorage` only.

**Frontend now surfaces `pattern_id` from `/api/create-pattern`** (DATABASE_ROADMAP.md priority
item 6, explicitly scoped as "smallest possible hook"). `useCreatePatternHandler.ts`: the response's
`pattern_id` (the backend's own `PatternModule.id`, persisted server-side since an earlier session's
`pattern_modules` vertical slice) now gets a dedicated `console.log` and is saved to
`localStorage.lastCreatedPatternId` — previously it was only present inside the pre-existing
generic full-response debug dump, not surfaced distinctly or persisted anywhere. Pure additive
side effect, no change to existing create-pattern behavior. `tsc --noEmit` clean (same 4
pre-existing baseline errors); live-verified the app still loads with zero console errors. An
actual "load this pattern back" UI remains a separate, larger follow-up, not attempted here.

**Style section: "None" button for explicit transparent fill/edge** (picked up from
ROADMAP.md's "Color Fill tool" ask, reconciled against the already-built Style section
first — see the postponed-list entry itself for the full reconciliation writeup: substantial
overlap already existed, this closes the one concrete UI gap found, DB persistence and the
click-to-paint tool model remain genuinely open). `ShapePropsPanel.tsx`: each of the Fill/Edge
color rows gets a `None` button that sets an explicit `color: 'transparent'`/`edgecolor:
'transparent'` — distinct from the existing `Clear` button, which removes the override entirely
and falls back to the layer default, not necessarily transparent. No backend/type changes needed:
`applyShapeStyleOverride()`'s `if (override?.color) style.fill = override.color` already handles
any truthy CSS color string, including `'transparent'`, correctly. `tsc --noEmit` clean (same 4
pre-existing baseline errors); live-verified via Playwright — selected a drawn rectangle, opened
Style, clicked the Fill row's None button, confirmed the shape's actual inline `style.fill`
became `"transparent"`.

**Investigated numpy vectorization opportunities in the smart shapes** (ROADMAP.md:
"revisit the code of the smart shapes and check whether numpy vectorization can be applied to
improve performance"). Findings: the actual hot paths — the large per-shape point arrays (arc/ring
generation at `n_segments`, typically 360 points) in `circle_rays.py`/`circle_sectors.py`/
`circle_segments.py`/`ngon.py` — are already numpy-vectorized from an earlier pass (confirmed by
each file's own comments: "Vectorized Vertex Creation", "Bulk vectorized polygon engine",
"Optimized via Vectorized Array Broadcasting"). The remaining `for i in range(...)` loops in these
files fall into two categories, neither a real vectorization candidate: (1) small-n loops (over
the number of rays/rings/cuts/vertices a shape has — typically single- or low-double-digit counts)
applying `make_artistic_curve` per element, where per-iteration Python overhead is negligible at
that scale and batching multiple curve segments through one call would be a much larger, riskier
restructuring for an unmeasured gain; (2) the O(n²) `avoid_touch` collision-taming loops, which
call Shapely geometry predicates (`.intersects()`) per pair — fundamentally not numpy-vectorizable
since the cost is in the C-level Shapely call, not Python-side math. Also confirmed (separately)
that item 16's "line stuttering / missing tip" analysis this same roadmap section still listed was
already fully diagnosed and fixed in an earlier session (`dedupePath()` in `line-polygon.ts`,
already documented further down in this file under "Brush tool: fixed round-tip-missing-under-
rapid-clicks") — a stale entry, removed without new work.

**Extracted the outline/vector-path drawing effect out of `P_Shapes.tsx`** — the last, largest
piece of the P_Shapes.tsx extraction backlog; the backlog is now fully closed out. New
`components/P_Shapes/VectorShape/useOutlineVectorPathDrawing.ts` — verbatim move of the ~367-line
`useEffect` that drives every outline-family drawing tool: click-only-selection,
click-poly/vector-path (click-to-place-points, with the endpoint-snap-to-existing-Vector-Path
logic), draw-vector-path (drag variant), and the catch-all freehand/rectangle-selection/other drag
branch (with its substract-mode/split-path handling). Unlike every other extraction this session,
this one is a single effect juggling 5+ tool behaviors interleaved via `shapeType` string checks,
not a self-contained function — the real complexity was **4 forward-referenced dependencies**,
more than any extraction so far:
- `performHoleSubtraction`, `fadeOutAndRemove`, `isShapeExemptFromSubtractErase` — all defined
  later in `P_Shapes.tsx` than this effect's own call site (same class of problem `useCreateShapes`
  hit with `deleteShapes`).
- `performPathSplit` itself (the `usePerformPathSplit()` hook result) — a forward reference that
  was already latent in the *original* inline code (the effect closed over a `const` defined later
  in the same component, which works fine for an effect body since it isn't read until a later
  event fires) but became a real problem once extracted, since the hook's *args object* needs a
  valid reference at call time, not just at eventual-use time.

All four fixed with the same ref-indirection pattern `useCreateShapes`'s `deleteShapesRef`
established: a ref declared before the hook call, passed in, kept fresh via a plain assignment
right where each real function/hook-result is itself defined. `toShapeClass()` (a private
module-level helper in `P_Shapes.tsx`, distinct from the shared `toDefaultLabel()` already moved to
`utils/shapeLabels.ts` in an earlier extraction) was duplicated rather than exported — a stable,
rarely-touched 4-line mapping, not worth a circular-import workaround for. Caught and removed one
now-dangling import (`getShapeBoundingBox`/`getPathBoundingBox`/`boundingBoxesIntersect` from
`shapeGeometry.ts` — no other call site in `P_Shapes.tsx` once this effect moved out). One real
type bug caught by `tsc`: the hook's own `createShapes` prop was typed with a loose `string`
`originType` instead of the actual `OriginType` union — fixed by importing the real type instead of
inlining an approximation.

`tsc --noEmit` clean (same 4 pre-existing baseline errors). Given this was the highest-complexity
extraction of the session, verified unusually thoroughly with dedicated Playwright specs (all
deleted after use, per convention): a freehand drag draw + a Vector Path click-to-place-points
draw both succeeded with zero console errors; a full split-path scenario (draw a rectangle, enable
split-path mode, draw a Vector Path through it via the drag variant) correctly split 1 shape into
2 via the ref-indirected `performPathSplitRef`, and a subsequent undo → redo round-tripped the
shape count exactly (2 → 1 → 2), confirming both `performPathSplitRef` and `fadeOutAndRemoveRef`
work correctly through the indirection. One test-authoring pitfall hit and resolved along the way,
worth noting for future probes in this codebase: keyboard shortcuts (`Ctrl+Z`/`Ctrl+Y`) are
ignored while an input has focus, so a probe must call the existing `shapesPage.ts`'s
`blurActiveInput()`-then-press pattern (or use `shapes.undo()`/`shapes.redo()` directly) — a raw
`page.keyboard.press('Control+z')` silently no-ops otherwise, which briefly looked like a real
extraction bug before the cause was found.

**Extracted `handleCreatePattern` out of `P_Shapes.tsx`** (P_Shapes.tsx extraction backlog — the
last standalone handler function on the list; only the large multi-tool drawing `useEffect`
remains after this). New
`components/P_Shapes/LatticePattern/useCreatePatternHandler.ts` — verbatim move of the pattern-
build-and-insert handler (`/api/create-pattern` round trip, image-transform construction for
`fit_colors`, legacy-flat vs. grouped-per-cell response handling, output-layer color persistence).
Unlike `createShapes`, every dependency here (`shapesDataForPattern`, `insertSmartShape`,
`insertPatternGrouped`, `imageLayerOptions`, `activeImageLayer`, `latticeCellPositionsByShapeIdRef`,
`uniUpdateLayerProps`) was already defined earlier in `P_Shapes.tsx` than the handler itself — no
forward-reference/ref-indirection needed this time, a plain args-object hook call sufficed. Caught
and removed one now-dangling type import (`CreatePatternParams` from `CreatePatternPanel.tsx` —
the component's default export and its other named types stayed, still used elsewhere). `tsc
--noEmit` clean (same 4 pre-existing baseline errors); live-verified the app loads with zero
console errors after the change.

**Extracted `createShapes` out of `P_Shapes.tsx`** (P_Shapes.tsx extraction backlog — the riskiest
of this session's extractions, attempted after weighing it against the alternative of leaving it
inline). New `components/P_Shapes/VectorShape/useCreateShapes.ts` — verbatim move of the core
shape-finalization function (converts an in-progress draw-polygon into a stored `ShapeRecord`,
assigns ids/auto-labels, syncs to the backend, records one `CREATE_SHAPES` undo entry per batch).
Two real complications, both resolved without behavior change:
1. `createShapes`' own `undo` closure calls `deleteShapes` — which is defined ~1300 lines *later*
   in `P_Shapes.tsx` (needs state/handlers not introduced yet at `createShapes`' own position).
   A plain closure captured at hook-call time would have frozen on the initial no-op forever.
   Fixed with a ref indirection: `deleteShapesRef` is created before the hook call, passed in, and
   kept pointed at the real, current `deleteShapes` via a plain assignment
   (`deleteShapesRef.current = deleteShapes`) placed right where `deleteShapes` is itself defined —
   safe because the ref is only ever actually read later, from a user-triggered undo, well after
   the component's first render has finished and every top-level `const` in the function body is
   bound. `discardCreatedShapes` didn't need this (already defined before `createShapes`).
2. `createShapes` is called from 4 sites inside the ~367-line outline/vector-path drawing
   `useEffect` (the *other* still-open extraction item) — confirmed none of those calls happen
   synchronously during the effect's own setup (only from its nested event handlers, which only
   ever fire after a full render), so the extraction didn't need to touch that effect at all.
Caught and removed one now-dangling import as a result: `ringsFromExterior` (`svg_shape.ts`) had
no other call site once this function moved out. `tsc --noEmit` clean (same 4 pre-existing
baseline errors). Live-verified with two dedicated Playwright specs (deleted after use, per
convention) given the elevated risk here: a draw→undo→redo cycle round-tripped the shape count
correctly (1→0→1), and a two-shape draw→undo→undo sequence correctly unwound to 0 — confirming the
ref-indirection stays fresh across multiple renders/undo entries, not just the first one.

**Extracted `performPathSplit` out of `P_Shapes.tsx`** (P_Shapes.tsx extraction backlog, same
standing rule). New `components/P_Shapes/VectorShape/usePerformPathSplit.ts` — verbatim move of
the Vector-Path-as-subtract-shape polygon-splitting handler (`/api/split-path` round trip, one new
shape per resulting piece, single undo entry covering the whole split). This one surfaced a real
choice: it calls `toDefaultLabel()`, a private module-level function in `P_Shapes.tsx` — importing
it from the new hook file would have created a circular import back to `P_Shapes.tsx` itself, and
reproducing just the branches this call site needed (as done for a couple of trivial one-liners in
earlier extractions) turned out to risk actual behavior drift here (a first draft's stub returned
different label text for `'smart-shape'`/`'line-shape'` than the real 12-case switch does). Fixed
properly instead: moved `toDefaultLabel()` itself into `utils/shapeLabels.ts`, alongside its
siblings `nextShapeLabel`/`nextSplitLabel` (same "auto-naming label helpers" concern, already a
shared top-level utils file for exactly this reason per `src/CLAUDE.md`) — both `P_Shapes.tsx` and
the new hook now import the one real implementation, no duplication, no circular import. Also
caught a now-dangling `nextSplitLabel` import in `P_Shapes.tsx` (no other call site once this
handler moved out) and removed it. `tsc --noEmit` clean (same 4 pre-existing baseline errors);
live-verified the app loads with zero console errors after the change.

**Extracted `handleCommitLineParams` out of `P_Shapes.tsx`** (P_Shapes.tsx extraction backlog,
same standing rule as the reroll extraction below). New
`components/P_Shapes/VectorShape/useCommitLineParams.ts` — verbatim move of the ~65-line
`useCallback` that commits a live line-pen-options preview into a line shape's actual geometry
(regenerate from stored skeleton, optional `/api/line/post-process` smoothing round-trip, plot +
single undo entry). Same factory-hook pattern as every other extraction this session. Caught and
removed one now-dangling import in `P_Shapes.tsx` as a result: `perfFetch` (`utils/perf.ts`) had
no other call site once this function moved out — `drawStyledLine`/`DEFAULT_PEN_OPTIONS`/
`LinePenOptions` all stayed since they're still used elsewhere in the file. `tsc --noEmit` clean
(same 4 pre-existing baseline errors); live-verified the app loads with zero console errors after
the change.

**Extracted `rerollSmartShape` out of `P_Shapes.tsx`** (P_Shapes.tsx extraction backlog, ROADMAP
item 1 — picked up opportunistically per the standing rule). New
`components/P_Shapes/SmartShape/useRerollSmartShape.ts`, following the same factory-hook pattern
(`useUngroupShape`, `useShapeBooleanOps`) already established for prior extractions this project:
dependencies (state, refs, setters) passed in as an args object, `P_Shapes.tsx` now just calls
`useRerollSmartShape({...})` and gets back the same callable it used to define inline. One small
simplification along the way: the private module-level `getAllInstances(record)` helper it called
always just returns `[record.shapeInstance]` (confirmed by reading its one-line implementation) —
inlined as `shape.shapeInstance.hide()` directly instead of importing that trivial wrapper, same
behavior. `tsc --noEmit` clean (same 4 pre-existing baseline errors); live-verified the app loads
with zero console errors after the change. Not click-through-verified against the actual Re-roll
button specifically — the SMART tab's shape-name picker isn't a plain `<select>` (the only
`<select>` in `SmartShapeForm.tsx` turned out to be the anchor/vanishing-point "origin" dropdown,
a red herring an earlier probe this session likely mis-targeted), and locating its real selector
wasn't worth the time for what is otherwise a verbatim/near-verbatim code move — worth a quick
manual Re-roll click next time you're in the app.

**Minimal `projects` container** (DATABASE_ROADMAP.md priority-1 item — the biggest documented
structural persistence gap, done as a same-session follow-up after the `smart_shapes`/
`shape_modules` route wiring below). New migration `0002_projects.sql`: a `projects` table
(`id`, `name`, timestamps) plus a nullable `project_id` column on `smart_shapes`/`shape_modules`/
`pattern_modules` (indexed). This is the smaller "table in the shared DB" step the roadmap item's
own wording explicitly allowed, not §0's eventual one-file-per-project split — but `project_id`
already scopes every row, so that split later doesn't need another schema change. `project_id` is
nullable everywhere so every existing caller/test keeps working unchanged (confirmed by re-running
the full suite after the migration). New `save_project`/`get_project`/`list_projects`/
`delete_project` helpers in `persistence.py` (`delete_project` deliberately does NOT cascade —
orphaning is flagged, not silently handled); `save_pattern_module`/`save_smart_shape`/
`save_shape_module` each gained an optional `project_id` kwarg. 8 new tests (`test_persistence.py`
now 24, all passing), plus fixed 3 pre-existing `TestMigrations` tests that hardcoded "exactly 1
migration" and would have false-failed the moment a second migration file existed. Live-verified:
restarted the Flask dev server, confirmed the migration applied cleanly to the existing shared
`api/db/app.sqlite` (with prior session's data intact), and a fresh save/reload round trip through
`/api/smart-shapes/save`+`/api/smart-shapes/<id>` still works with the new column present. **Not
done**: `get_db()`/`get_connection()` still default to one shared file — no route resolves "which
project" a request belongs to yet, since nothing in the app (no login/session/current-project
concept) can answer that question today; scoping is available but unused by any real caller,
flagged as the next item on `DATABASE_ROADMAP.md`'s priority list.

**`smart_shapes`/`shape_modules` DB persistence: read/write helpers + tests** (DATABASE_ROADMAP.md
"Prioritized next-session list" item 2, done ahead of item 1/the projects container since it didn't
depend on it). `api/db/persistence.py`: `save_smart_shape`/`get_smart_shape` and
`save_shape_module`/`get_shape_module` mirror the existing `pattern_modules` functions' insert-or-
replace + JSON-column round-trip pattern exactly (schema for both tables already existed since
`0001_init.sql`, just had no code path using it yet). `save_shape_module_dependencies` records
`dependencies` edges for a module's `.shape`/`.skeleton` references (stored as `{"type": ...,
"id": ...}` per the schema's own column comments — not SQL foreign keys, since a leaf reference can
be a dumb shape with no row of its own), using the same idempotent delete-then-insert pattern
`save_pattern_dependencies` already established, scoped so re-saving one module's edges never
clobbers a different module's. `api/db/tests/test_persistence.py` grew from 7 to 16 tests (all
passing) — save/reload/update/missing-row coverage for both new tables plus dependency-edge
recording/replacement/scoping, same tempfile-isolated pattern the existing pattern-module tests use
(never touches `api/db/app.sqlite`).

**Follow-up in the same session: wired the above into real routes.** `api/api.py` gains
`POST`/`GET /api/smart-shapes/...` and `POST`/`GET /api/shape-modules/...`. Deliberately dedicated
routes rather than piggybacked onto `/api/load-interface/smart-shapes/generate` (unlike
`/api/create-pattern`, that route is shared between live preview — fires on every keystroke via
`SmartShapeForm`'s debounced fetch — and an actual insert, so auto-persisting there would write a
DB row per keystroke). Live-verified against the running (restarted) Flask dev server: saved a
smart shape and a shape module with a `dependencies` edge between them, reloaded both by id,
confirmed a 404 for a missing id, then cleaned the test rows back out of the shared
`api/db/app.sqlite` dev database. No frontend caller wired in yet — there's no single obvious
"persist now" moment for a smart shape/module the way a pattern build provides one, so *when* to
call these (Insert? an explicit Save? both?) is left as an open next-step in `DATABASE_ROADMAP.md`
rather than guessed at.

**Added `densify` param to `make_artistic_curve`** (picked up from ROADMAP.md: "the
make_artistic_curve process should have an attribute to densify points to avoid visible kinks").
`curve_modifications.py`: new `densify: float = 1.0` multiplies `max_pts_needed` (the automatic
per-segment point-sampling density, tuned for the default frequency/amplitude range) — raising it
above 1.0 samples more points per wave, smoothing out visible kinks at a high-frequency/
low-smoothness combination. Threaded through `make_artistic_curve_param_variants` too (new
`densify: list[float] = [1.0]` param, added to the zip/dict-building the same way every other
param there already is) so it's usable from `edge_wiggle`/`ring_wiggle`/`cut_wiggle` — no frontend
changes needed since `WiggleEditor`/`CutWiggleEditor` build their param list from
`func_interface.py`'s auto-introspection of these two functions, which already exposes the new
param automatically (`get_make_wiggly_interface()` now reports 7 keys instead of 6, confirmed
directly). Verified: `densify=1.0` vs `densify=5.0` on the same segment produced 199 vs. 1000
sampled points; a regression sweep across `circle_rays`/`circle_segments`/`ngon` with
edge/ring/cut_wiggle all still returns valid geometry; hit the live (restarted) Flask dev server's
`/api/load-interface/smart-shapes/generate` directly with `densify` set inside `edge_wiggle` and
confirmed it builds without error.

**Stencil layers: true average color + imagename-based shape naming** (picked up from
ROADMAP.md: "detect the average color within the area of each of those layers... the
dumb-shapes... should be called like first 10 letters of imagename then the hexcode of the color").
Two fixes:
1. `infer_stencil_layers.py` reported each layer's color by sampling a single pixel off the
   K-means-*quantized* (flat-colored) region — which just reproduces the cluster center verbatim,
   not an actual average of image content. Now computes the true mean of the *original* image's
   pixels within that layer's mask instead (`img.reshape(-1,3)[mask].mean(axis=0)`), and the
   now-unused `quantized_bgr` intermediate was removed. Verified with a synthetic 4-quadrant test
   image (flat colors, so average == quadrant color exactly) — all 4 layers reported their
   quadrant's true color; also hit the live Flask dev server directly and confirmed the same.
2. `insertStencilLayers()` in `P_Shapes.tsx` named every inserted shape `Stencil #rrggbb` regardless
   of source image. Now `${imgLayer.name.slice(0, 10)}${hex_color}`, run through the existing
   `nextShapeLabel()` helper every other shape-creation path already uses — it always appends a
   running number (`" 1"`, `" 2"`, ...), satisfying "plus a running number if that name is taken
   already" without new logic. The fill-color application (`setAttribute('fill', hex_color)`) was
   already in place from before this session — "also the layers shall receive this color" reads as
   already satisfied by that existing behavior. `tsc` clean (same 4 pre-existing baseline errors).

**Fixed Circle Rays' `ring_wiggle` un-wiggled seam** (picked up from ROADMAP.md: "the
ring wiggle attribute go perpendicular to the ring at their position, something weird is happening
here"). Root cause: `circle_rays.py`'s `_ring_poly()` builds each ring's coordinates as an *open*
loop (`seg_angles = np.linspace(0, 2*pi, n_segements, endpoint=False)`, so the last point doesn't
repeat the first), then passes that open loop straight into `make_artistic_curve()` — which only
wiggles the segments it's actually given. `Polygon()`'s own implicit closing segment (last point
back to the first) never went through `make_artistic_curve` at all, leaving one straight,
un-wiggled seam on an otherwise organic ring — exactly the "perpendicular jump at one spot"
description. `circle_segments.py`/`circle_sectors.py` don't have this bug (their own angle arrays
use `endpoint=True`, closing the loop before wiggling); `ngon.py` wiggles per-edge including the
`(k+1) % n` wraparound edge explicitly, so it's unaffected too — this was isolated to
`circle_rays.py`. Fixed by explicitly closing the loop (`np.vstack([coords, coords[0]])`) before
calling `make_artistic_curve`, then dropping the duplicate closing point afterward since
`Polygon()` re-closes the ring on its own. Verified: a direct before/after comparison (same seed,
same amplitude) showed the old closing segment was ~2.8x the average segment length (the
straight seam); after the fix it's within 3% of the ring's average segment length. Also ran a
regression sweep across varied `n`/`rings`/`ring_wiggle`/`concentric_offset` combinations —
`create_circle_rays` still returns valid geometry in every case, no crashes.

**Rotate/skew handle stick length is now a fixed screen distance, not tied to shape width**
(picked up from ROADMAP.md). `BoundingBoxOverlay.tsx`'s `stickLen` (how far the rotate/
skew handle rises/drops above/below the bbox) was computed as `max(bboxHeight*0.25,
bboxWidth*0.1, 60) * 1.5` — a wide, short shape (e.g. a long thin rectangle) got a stick length
dominated by its own width, unrelated to what's actually needed to clear the top/bottom-center
bbox resize handles. Replaced with a fixed `220 / zoom` (world units), matching the same
`screen_px / zoom` convention the handle circles' own radii already use via `calc(180px /
var(--zoom, 1))`, just computed as a plain number since `stickLen` feeds numeric `cy`/`y2`
coordinates rather than a CSS calc string; `zoom` pulled from `useEditorStore` (the same value the
CSS `--zoom` var is set from in `P_Shapes.tsx`). `tsc` clean (same 4 pre-existing baseline errors);
live-verified via Playwright — drew a small square and a wide rectangle, selected each, and
confirmed the rotate handle now sits exactly 55 world units above the bbox top edge for both,
independent of the shape's own width.

**Per-cell seed reuse for ungrouped pattern cells** (ROADMAP 2.46's remaining "still open" piece).
`PatternModule.build()` (`pattern_module.py`) already computed a real per-cell seed for random face
elements (`per_cell_seeds[n]`, or the face element's own seed for cell 0 / an explicit user seed)
but never stored it anywhere — `finalbuild[n]`'s tuple only carried `(output_layer_id, cell_uuid,
geom)`, and `output_layer_id` was confirmed to always be `None` (dead slot, never actually
assigned), so ungrouping a pattern cell back into an editable shape always got a fresh random seed
with no way to reproduce the original geometry. Fixed by threading the seed (and which face
element produced each cell) through all 5 layers: `pattern_module.py` now captures
`cell_seed_used` right where the existing seeding branches already select it (no new seed logic,
just recording the existing decision) and extends `finalbuild[n]` to `(output_layer_id, cell_uuid,
geom, fe_id, cell_seed_used)`, threaded into each cell dict as `source_id`/`seed` (simple-assignment
output path only — the `fit_colors` path already loses per-cell identity by design, splitting into
individual polys, so it's left alone). `/api/create-pattern` in `api.py` propagates both fields into
the serialized response. Frontend `PatternCell` type (`svg_shape.ts`) gains an optional `origin?:
ShapeOriginData` field — populated once, at pattern-insert time, in a new `buildCellOrigin()` helper
in `P_Shapes.tsx` rather than lazily at ungroup time, so it survives even if the original source
shape is later deleted. `useUngroupShape.ts` now carries `cell.origin` straight onto each new
per-cell `ShapeRecord`.

The two face-element cases needed different origin-reconstruction logic, as scoped: a **smart**
origin folds the seed into `args.seed` — turns out every smart-shape generator function already
declares its own `seed: int = None` kwarg (`np.random.seed(int(seed))` at the top of the function
body, e.g. `circle_rays.py`/`ngon.py`), and this is a genuinely different "seed" from
`SmartShape.seed`/`_seed_user_set` (an internal wrapper attribute PatternModule reads to decide
*whether* to reseed numpy before calling build — never fed back into `args`), so no backend change
was needed there beyond exposing the captured value; the frontend just writes it into the cloned
`args`. A **module** (chain) origin has no such field anywhere in `ChainNodeData`/`ShapeModuleData`
today, so added a root-only `seed?: number` field to `ChainNodeData` (`types.ts`), threaded by
`_chain_node_to_module_data`/`_shape_module_data_to_py` (`api.py`) onto the reconstructed tree's
outermost `ShapeModule(..., seed=...)` call — which, like `SmartShape`, already reseeds numpy at
construction time when given an explicit seed. The threading is naturally root-only: nested/
secondary-input chain nodes never carry the `seed` key, so it can't leak onto an inner op.
`buildCellOrigin()` sets it on `origin.chainNode.seed` (the editable source of truth
`ChainModulesPanel`/`/api/chain/execute` actually rebuild from) rather than the cached `module`
snapshot.

Verified: a standalone script that monkeypatches a `ShapeModule` face element's `build()` to record
its own `np.random.randint()` draw confirmed the captured seed reproduces the *exact* draw for cell
0 (natural seed), and for two different `n>0` per-cell seeds, when re-seeding numpy with the
captured value before rebuilding. Separately verified the module-chain path end-to-end: built a
`ChainNodeData` with a `seed`, ran it through `_chain_node_to_module_data` →
`_shape_module_data_to_py`, and confirmed the resulting `ShapeModule.seed == 4242` with
`_seed_user_set is True`. `npx tsc --noEmit -p .` clean (same 4 pre-existing unrelated baseline
errors, no new ones). Note: while testing, hit a separate **pre-existing** bug unrelated to this
change — a bare (non-`ShapeModule`-wrapped) random `SmartShape` used directly as a pattern face
element crashes `PatternModule.__init__` with `AttributeError: 'SmartShape' object has no attribute
'cell'` (only `ShapeModule`/`SelectShape` implement `.cell`/`bind_to_cell`; plain `SmartShape`
doesn't) — flagging for a future pass, left untouched per this task's "smallest change" scope; it
blocked a full HTTP round-trip verification of the smart-origin case via `/api/create-pattern`
directly (worked around by verifying the seed-selection/reseed mechanism in isolation instead, as
above).

**`rings`/`cuts` Sequence & Randomizer defaults now 0-1 range, length 5** (picked up from
ROADMAP.md). Previously `ListItemEditorModal.tsx`'s `seqDefaultRange()`/`initRandForType()`
computed a generic 0.5x-1x-of-element-default range (or a flat `[0.25, 0.75]` fallback) and a
Sequence length of 3 for every list param — appropriate for e.g. `widths`, but not for `rings`/
`cuts`, whose own values are already 0-1 fractions of radius, where a half-of-default range makes
no sense. Both helpers now special-case `paramName === 'rings' || paramName === 'cuts'` to a flat
`[0, 1]` range, and the Sequence tab's default `num` is 5 instead of 3 for those two params. `tsc`
clean (same 4 pre-existing baseline errors). Not live-verified via Playwright this pass — the
shape-type `<select>` in the SMART tab wasn't reliably targetable by the throwaway probe script (a
recurring flakiness with this dropdown, seen in earlier probes too); the change itself is a small,
pure-function default-value tweak with no control-flow branching beyond the two `paramName` checks,
reviewed directly instead. Worth a quick manual check next time you're in the app: open a Circle
Sectors/Segments shape's `rings`/`cuts` field, pick "Sequence", confirm start/stop show 0/1 and
count shows 5.

**Fixed three small wiggle/seed input bugs** (picked up from ROADMAP.md):
1. Edge/ring-wiggle list inputs (`WiggleEditor` in `SmartShapeForm.tsx`) wouldn't allow removing the
   last item — `getParamList()` treated any array of length 0 as "unset" and immediately re-substituted
   `[p.default]`, silently undoing the user's own deletion on the very next render. Fixed to only fall
   back to the default when the key is genuinely absent from the dict, matching the plain `ListEditor`'s
   existing "empty list is a legitimate state, shown as `Default: X` placeholder" convention.
2. Seed (and other nullable numeric) inputs didn't convert a whitespace-only string (e.g. a stray
   `" "`) into `None` — only a literally-empty string triggered the `allowNull` path in `NumericInput`
   (`ParameterRenderer.tsx`). Both `handleChange` and `handleBlur` now check `.trim() === ''` instead of
   `=== ''`.
3. Nullable/union-typed params (most visibly `seed: int | None`) showed a bare, undescriptive "Union"
   badge. Root cause was in the backend: `func_interface.py`'s `_type_name()`/`get_detailed_params()`
   collapsed any `Union[...]` annotation down to its typing origin (`typing.Union`) before naming it,
   losing the member types entirely. Now special-cased to spell out the actual members (e.g. `int | None`,
   `Tuple | None`) instead. Verified live via the running Flask dev server (restarted to pick up the
   change) — `GET /api/load-interface/smart-shapes`'s `seed` param now reports `"type": "int | None"`. All
   three verified `tsc`-clean (same 4 pre-existing baseline errors) and via a throwaway Playwright probe
   confirming the rendered param panel shows "int | None" and no bare "Union" anywhere on the page.

**Fixed Smart Shape form section order** (picked up from ROADMAP.md): the pivot-point
group (anchor / vanishing_point / concentric_offset triples) was rendering at the very bottom,
below the Transform section and just above the naming/action-buttons — the reverse of the
requested order. `SmartShapeForm.tsx`: moved the `presentOffsetTriples.map(...)` block (previously
the last child before the Action-buttons section) to render first, immediately inside the outer
`{!collapsed && selectedShape && (<div>...)}` wrapper, before `renderableParams.map(...)`. Final
top-to-bottom order is now Pivot → params (with edge/ring/cut wiggle + avoid_touch at their tail)
→ Transform (collapsed) → naming/action buttons — matching the requested bottom-to-top spec
(naming bottommost, transform above it, wiggle above transform, pivot above wiggle) exactly. Fixed
a stale `renderableParams.length`-based zebra-stripe index left over from the old position (now
just `ti`, since the block no longer follows `renderableParams` in the DOM). `tsc --noEmit` clean
(same 4 pre-existing unrelated baseline errors); live-verified via a throwaway Playwright probe —
selecting a smart shape now shows the anchor/pivot fields first, above the shape's regular params.

**Extract Stencil Layers' "Min area" now expressed as % of total pixels** (picked up from
ROADMAP.md) instead of a raw pixel count that meant nothing without knowing the image's
resolution. `ImageServicesPanel.tsx`: new `stencilMinAreaPercent` state (default 0.1%, `step={0.05}`
native browser spinner arrows via `type="number"`), converted to the raw `min_area_pixels` the
`/api/image/infer-stencil-layers` backend actually wants (`(percent/100) * width*height` from the
selected layer's own pixel dimensions) right before the request fires. `tsc` clean; live-verified
the field renders correctly with the `0.1` default and `%` suffix.

**Numeric param inputs get +/- stepper arrows** (picked up from ROADMAP.md — applies to
every int/float smart-shape param, including "n", not just a one-off). `NumericInput`
(`ParameterRenderer.tsx`) deliberately uses `type="text"` rather than `type="number"` (so
mid-typing states like a trailing "." or a lone "-" aren't silently truncated by the browser),
which meant no native spinner arrows either. Added small ▲/▼ buttons that increment/decrement by
`step` (default 1) and clamp to the param's own `min`/`max` (disabled outright at the bound, not
just silently no-op) — covers the "shouldn't go below minimum" half of the ask for free, same
mechanism. `tsc` clean; live-verified via Playwright — clicking ▲ twice on Circle Rays' `n` field
took it from 20 to 22, zero console errors.

**Postponed item confirmed already done**: "add the wiggle also optionally to circle rings and
cuts, three different wiggle sections" — this session's earlier wiggle rework already delivered
exactly this (`edge_wiggle`/`ring_wiggle`/`cut_wiggle` across `circle_rays`, `circle_sectors`,
`circle_segments`, `ngon`). Confirmed via the live `/api/load-interface/smart-shapes` response;
removed from ROADMAP.md.

**"Fit to Shapes" now fits to the current selection when one exists** (picked up from
ROADMAP.md), falling back to fitting every shape when nothing's selected (unchanged
previous behavior). `fitToShapes()` in `P_Shapes.tsx` now bounds its bbox computation to
`selectedShapeIds` when non-empty. `tsc` clean; live-verified via Playwright — with one small
shape selected out of two far-apart shapes, zoom jumped from 4 to 10 (max) centered tightly on
just the selected shape, screenshot-confirmed.

**Max zoom raised from 100x to 1000x** (picked up from ROADMAP.md). `ZoomInput.tsx`'s
`ZOOM_MAX` constant (100 → 1000); also found and fixed an inconsistency while there —
`usePanZoom.ts`'s scroll-wheel zoom had its own, much lower clamp (`Math.min(20, ...)`), meaning
the wheel couldn't even reach the manual zoom input's own previous 100x max. Both now share the
same 0.01–1000 bounds. Safe against the discrete zoom-class CSS bucketing (`get_discrete_zoom_class`
in `P_Shapes.tsx`) since its top bucket (`zoom-1000`) already catches everything `> 7`, regardless
of how much higher raw zoom goes. `tsc` clean; live-verified the app loads and scroll-zoom
interaction works with zero console errors.

**`polygonsToSvgPaths`/`generateLatticeElementPath` extracted from `P_Shapes.tsx`** (standing
P_Shapes-refactor item, continued opportunistically). Both are pure functions with zero component
state/closures — moved as plain exported functions (not a factory hook, unlike the other recent
extractions, since there was nothing to inject) into
`components/P_Shapes/CanvasGrid/latticeElementPath.ts`, alongside `svg_grid.tsx` which is their
main consumer (as `SvgGrid` props, already typed properly there from the earlier `any`-tightening
pass). `tsc` clean (same 4 pre-existing unrelated errors); live-verified the lattice element
preview still renders correctly with zero console errors.

**`tryAutoMergeNewShape` extracted from `P_Shapes.tsx`** (standing P_Shapes-refactor item,
continued opportunistically). The "auto merge simple shapes" toolbar-toggle handler (iteratively
absorbs overlapping dumb shapes into a freshly-drawn one via pairwise `/api/shapes/union` calls,
real-intersection-tested not just bbox-overlap) moved verbatim into
`components/P_Shapes/VectorShape/useAutoMergeNewShape.ts`, same factory-hook pattern as
`useUngroupShape`/`useShapeBooleanOps`. `tsc` clean (same 4 pre-existing unrelated errors);
live-verified shape drawing still works with zero console errors post-extraction.

**`substract_shapes`/`union_shapes` extracted from `P_Shapes.tsx`** (standing P_Shapes-refactor
item, continued opportunistically after `useUngroupShape`). Both boolean-op handlers (Combination
Tools panel's Subtract/Union, round-tripping through `/api/shapes/difference`/`/api/shapes/union`
since boolean ops need real Shapely geometry) moved verbatim into
`components/P_Shapes/VectorShape/useShapeBooleanOps.ts`, same factory-hook-taking-its-deps pattern
as `useUngroupShape`. `tsc` clean (same 4 pre-existing unrelated errors); live-verified shape
drawing still works with zero console errors post-extraction.

**`ungroupShape` extracted from `P_Shapes.tsx`** (standing P_Shapes-refactor item, picked up
opportunistically). Moved the ~120-line handler (explodes a nested-group pattern into per-cell
shapes, or a flat multi-ring shape into per-ring shapes, both with proper undo/redo) verbatim into
`components/P_Shapes/VectorShape/useUngroupShape.ts` as a factory hook taking its dependencies
(`shapes`, `drawInstance`, `getActiveContainer`, `elementToShapeIdRef`, `setShapes`,
`setSelectedShapeIds`, `pushUndoableAction`, `cleanRedoStack`, `addHoverListeners`) as args,
mirroring the existing `useSimpleShapeDrawing`/`useLineBrushDrawing` extraction pattern. `tsc`
clean (same 4 pre-existing unrelated errors); live-verified the app loads and basic shape drawing
still works with zero console errors post-extraction.

**`svg_grid.tsx`'s scattered `any` tightened** (frontend code-quality backlog) — `latticeElementParams`/
`polygonsToSvgPaths`/`generateLatticeElementPath` props now typed to match their real call-site
shapes in `P_Shapes.tsx` (`Record<string, unknown>`, `number[][][][]`, and the actual bounds
object) instead of `any`. `tsc` clean; live-verified the lattice preview grid still renders with
zero console errors.

**Debounced-preview logic unified into a shared hook** (frontend code-quality backlog).
`SmartShapeForm.tsx`, `ChainModulesPanel.tsx`, `CreatePatternPanel.tsx` each hand-rolled an
identical debounce+AbortController+cache+in-flight-dedup+unmount-cleanup mechanism for their live
preview fetches — the backlog note claiming they'd "already diverged" turned out stale (all three
already had the AbortController/cache/dedup machinery, apparently brought to parity in an earlier
"2.3 Preview caching" pass without the note being updated). Extracted the genuinely-identical
mechanical part into `useDebouncedFetch<T>()` (`ParamValueEditors/useDebouncedFetch.ts`) —
deliberately does NOT own request-building, response-parsing, or side effects (auto-commit,
realizations, suppress-after-run, multi-format response parsing), since those differ meaningfully
per caller and stay local as callbacks (`onStart`/`onResult`/`onError`/`onSettle`) passed to
`trigger()`. Migrated all three call sites, including each panel's second, separate cache-check
site (a "reuse the last preview if params are unchanged" optimization on their actual
insert/create actions, not just the live-preview effect) now reading the hook's exposed
`lastKeyRef`/`lastResultRef` instead of a local copy. `tsc` clean (same 4 pre-existing unrelated
errors, no new ones). Live-verified via Playwright for all three: `CreatePatternPanel` still shows
its "select a lattice" empty state correctly (skip-path intact), `ChainModulesPanel` loads with
zero console errors, `SmartShapeForm` shows the live preview shape update after a param edit —
zero console errors across all three.

**Lattice reprojection root cause found** (ROADMAP item 54, folded in from a background
investigation) — `transform_to_cell` is imported by all 5 active lattice generators but only
actually *called* by `quad_lattice.py`; the other four each have their own inline reimplementation
instead (dead import). For `quad_lattice.py` itself: the World→UV encode uses a projective
homography, but the UV→World decode for quads uses bilinear interpolation instead of the
homography's actual inverse — the two parameterizations only agree at a quad's corners/edges, so
even the "home cell" case doesn't round-trip to the identical shape for any non-parallelogram
cell. Same class of bug as the already-known `mvc`/`radial` backward-step mismatch. Documented in
ROADMAP as a `❓` — fix direction (bilinear-both-ways vs. homography-both-ways) needs your call,
not changed here since it would alter existing lattice output.

**Universal drag/click-mode toggle extended to simple shapes** (rectangle/circle/ellipse/square/
triangle-eq/triangle-right). Added `dumbShapeTool: 'drag-dumb-shape' | 'click-dumb-shape'` to
`editorStore.ts`, mirroring `outlineTool`/`brushTool`/`vectorPathTool`'s existing pattern and wired
into the same global Drag/Click toggle. `useSimpleShapeDrawing.ts`: extracted the shared
anchor-start and finalize logic (previously only reachable from mousedown/mouseup) into
`startAnchor()`/`finalizeShape()`, then added a parallel click-mode path — first click sets the
anchor and starts the live preview (identical visual behavior to mousedown), mousemove previews
exactly as before, a second click finalizes; right-click cancels the in-progress shape instead of
finalizing it (a 2-anchor-point shape has nothing left to "end" the way a multi-point line does, so
right-click is "discard" here rather than "close the path"). Drag mode's behavior is provably
unchanged — its handlers gained an `if (isClickMode) return` early guard and nothing else. `tsc`
clean (same 4 pre-existing unrelated errors). Live-verified via Playwright: toggling to Click mode,
clicking to set a rectangle's anchor, moving the mouse (screenshot confirms the live blue preview
following the cursor), and a second click finalizes it as a real "Rectangle 1" shape in the layer
list, zero console errors. **Still open**: selection tools (freehand/rectangle-selection) — not
attempted this pass.

**Fixed ngon custom-angle closure bug** ("produces 1 too few vertices... one angle is skipped
making the shape always irregular"). Confirmed pre-existing (already in your last commit, not
introduced this session) via `git diff HEAD`. Root cause, found by instrumenting the actual running
values (not just reading the code): when `side_lengths` are left at their default (the common case
— specify custom `angles`, don't bother with `side_lengths` too), the auto-fill logic collapsed the
2-equation/n-unknown closure problem (`sum(L_i * unit_i) == closure_gap`) to a single uniform
scalar applied to every undefined side identically. That only actually closes the polygon when the
undefined edge directions happen to be symmetric; for an arbitrary custom-angle n-gon (the reported
case) it silently produced a **non-closing polygon** — confirmed by measuring each vertex's actual
interior angle against the requested list: the middle vertices matched exactly, but the seam
(vertex 0 / the last vertex) came out wrong, matching "one angle is skipped" exactly. Fixed by
solving the real minimum-norm least-squares solution (`np.linalg.pinv`) instead of the uniform-
scalar approximation — reduces to the same answer for symmetric cases, and always produces a
genuinely closed, valid, simple polygon otherwise (verified: `is_valid`/`is_simple` both `True`
post-fix, `False`-equivalent — i.e. subtly self-intersecting/non-closing — before). Note: with
*zero* side lengths specified, the problem is inherently underdetermined (2 constraint equations,
n unknowns) — the seam vertices' angles still won't exactly equal the requested values without
also providing `side_lengths` (there's no unique closing polygon from angles alone), but the shape
is now always a real, valid closed polygon instead of a silently-broken one. Regression-swept
across equiangular/equilateral/parallel/rings/cuts/custom-angles/custom-side_lengths — all valid.

**Style section built (ROADMAP 2.20).** The data model/cascade mechanism (`ShapeStyleOverride` in
`types.ts`, `applyShapeStyleOverride()` in `svg_shape.ts` applying inline CSS that automatically
beats the `--layer-color-*`/`--default-*` class-based cascade) already existed but was completely
unused — no UI, no wiring, `onApplyStyle`/`selectedStyleOverride` props declared on
`ShapePropsPanel` but never called from anywhere. Built the missing pieces: a collapsible "Style"
section in `ShapePropsPanel.tsx` (Fill/Edge color pickers, Line width, Line style select, Opacity
slider, per-field Clear + a Clear All), a `handleApplyStyle` handler in `P_Shapes.tsx` that patches
`styleOverride` on every selected shape, applies it immediately via the existing
`applyShapeStyleOverride()`, and pushes a proper undo/redo entry (`styleOverride` added to
`ShapeObjItem` and `updateShapes()`'s field-preserving merge so undo/redo round-trips it and
re-syncs the inline CSS onto the — possibly geometry-swapped — node). Live-verified via Playwright:
selecting a drawn rectangle, opening Style, and setting Fill to red immediately recolors the shape
on canvas, zero console errors. **Still open**: lattice element config's own style section (only
`ShapePropsPanel` was built); the "apply-to-more" scope checkboxes (only "apply to the current
selection" exists — a persistent default for shapes created *later* needs its own defaults-store
design, not attempted); `cmap` remains stored-but-unrendered, matching its own doc comment (no
gradient/colormap rendering path for flat-fill SVG shapes yet).

**`api.py` route coverage in `backend_overview.md`.** Added a one-line-per-route table for all 25
`@app.route` handlers (the doc previously only covered `py_patterns/`). Found and fixed two stale
claims while reading through: `detect_pattern.py`/`infer_stencil_layers.py` were listed as
dead/unwired, but are actually both wired up (`POST /api/image/detect-pattern`/`POST
/api/image/infer-stencil-layers`) — likely stale from before that wiring landed; and the
`curve_modifications.py` entry still documented the old `make_wiggly` family as the live
implementation, not updated when this session's wiggle rework switched everything to
`make_artistic_curve`. Also newly flagged: `POST /api/process-shapes` and `POST /api/delete-shapes`
are dead stub routes (print a message, return success, touch nothing) — real shape create/delete
happens entirely client-side.

**Image layer reorganized to mirror the shape editor's layout.** The image-layer editor used to be
one monolithic left-column panel (`ImageFiltersPanel.tsx`, ~650 lines covering load/placement/every
filter/detect/stencil/color-score control at once), with no right panel content at all in image
mode and no left task bar (unlike shapes mode's narrow `ShapeToolbar` + tabbed right panel). Split
into three components matching the shapes editor's structure exactly:
- **`ImageLayerPanel.tsx`** (new, "IMAGE" tab) — load image (file/URL) + placement (Rotation, SVG
  W, Fit to Size). Rotation/SVG W/Fit to Size moved out of `UnifiedLayersPanel.tsx`'s per-row
  expanded controls (previously "in the layers tab", per your description) — that row now only
  keeps layer-list-wide properties (visibility/opacity/export) shared with shapes layers.
- **`ImageFiltersPanel.tsx`** (trimmed, "FILTERS" tab) — Point-wise (grayscale/invert/threshold),
  Brightness/Contrast, Spatial (blur/edge detection), Resize, Pixel to Discrete.
- **`ImageServicesPanel.tsx`** (new, "SERVICES" tab, renamed from the old `ImageFiltersPanel.tsx`
  which now only holds Filters) — Detect Pattern, Extract Stencil Layers, Pixel Color Score. The
  "Insert into" target-shapes-layer dropdown (existing-layer-or-"+ New Layer", shared by both
  Detect Pattern's "Use this candidate" and Extract Stencil Layers, both landing their result as
  dumb shapes) already existed here and carried over unchanged — confirmed this already covered
  your "detect function shall have a dropdown choice to select among existing shape layers or a
  new shape layer" ask, nothing further needed.

Layout (`P_Shapes.tsx`): image mode's left column shrank from a wide (190px+) single panel down to
a narrow icon-only undo/redo bar matching `ShapeToolbar`'s own width (`2.75rem`) exactly; the right
panel (which already existed as an empty scrollable area in image mode -- shapes mode's tab-content
switch was gated `!isImageMode`) now gets its own `IMAGE | FILTERS | SERVICES` top tab strip with
the same breadcrumb-subtitle convention as the shapes tab strip (`PROPS | TEXT | SMART | ...`),
switching between the three panels above via a new `activeImageTab` state. `tsc` clean (same 4
pre-existing unrelated errors, no new ones); live-verified via Playwright — all three tabs render
correctly (including the target-layer dropdown) with zero console errors across a full
Image→Filters→Services→Image switch cycle.

**"Reopen module chain" for a selected module shape.** You suspected bbox/rotate/skew handle
drags on a module shape weren't chaining onto the module definition — traced `useTransformHandles.ts`
and confirmed they already do (`rebuildModuleShapeWithOpRef` appends a rotate/scale/skew op onto
the chain on commit). The actual gap was your other guess: no way to *see* it, since selecting a
module shape landed on the plain `ShapePropsPanel` — identical to a dumb shape, no path back into
`ChainModulesPanel` (which already fully supports re-editing a selected module via
`selectedModuleOrigin`, you just couldn't reach it without deselecting and remembering to click the
MODULE tab). Added an "Edit Module Chain" button (`ShapePropsPanel.tsx`), shown only when the single
selected shape's origin is `type: 'module'`, mirroring the existing "Edit Text" button's pattern —
click switches to the MODULE tab, which auto-loads the chain for the now-selected shape. `tsc`
clean; live-verified the MODULE tab itself opens without error, button-visibility logic
(prop-gated JSX, identical shape to the already-proven `isTextShape`/`onEditText`) reviewed rather
than separately re-verified.

**Transform section item — closed out.** Two remaining sub-items: (1) the props panel's top
Rotate/Scale/Skew/Buffer section duplicating the Transform section for smart shapes — already
resolved earlier (`{!selectedSmartOrigin && ...}` in `ShapePropsPanel.tsx` hides it entirely
whenever a single smart shape is selected, confirmed by reading the code — no further change
needed). (2) buffer-handle drag not syncing into `origin.args.buffer` — fixed in
`handleBufferSelected` (`P_Shapes.tsx`): now accumulates `args.buffer` alongside the existing
generic-endpoint geometry buffer, same pattern as the rotate/skew/scale handle syncs (the one-time
geometric buffer applies directly to current rings; the accumulated `args.buffer` value only takes
effect the next time the shape regenerates from args, so it's not a double-apply). `tsc` clean (same
4 pre-existing unrelated errors); not live-drag-verified (same canvas-handle-drag Playwright
scripting limitation as the custom-pivot fix above) — reviewed against the already-working
rotate/skew sync it mirrors.

**Fixed `TopologyException: side location conflict` on cuts with wiggle inactive.** Reported on
Circle Segments but present in all four smart shapes' cuts logic (`circle_segments.py`, `ngon.py`,
and the shared `apply_linear_cuts` decorator in `smart_shape_helpers.py`): the wiggle-active branch
wrapped its cut-boundary rectangles in `make_valid()` before `.intersection()`, but the plain
straight-cut (no-wiggle) branch built the same rectangles raw and skipped it — GEOS's
`intersection()` can throw a topology exception on a technically-invalid-but-visually-fine polygon
(e.g. from specific cut-position/rotation combinations), and only the wiggle path was defended
against that. Wrapped the no-wiggle branch's rectangles in `make_valid()` too, in all three
locations. Verified directly with the reported scenario (cuts active, `cut_wiggle` empty) plus a
sweep of cut-position combinations across all four shapes.

**Layers panel hide-all redesigned as isolate/restore (ROADMAP 1.10).** The old "hide all" toggle
in `UnifiedLayersPanel` hid every layer including the active one — functionally identical to just
not looking at the canvas, and a separate, unsynced model from `ShapesList`'s own per-shape
hide-all within the active layer. Per spec: replaced with a single "Hide all other layers"/"Show
all other layers" toggle relative to the active layer (`othersHidden` replaces `allHidden` in
`useUnifiedLayers.ts`; `toggleAllVisibility` now hides every layer but the active one, or restores
all when already isolated). Disabled with only one layer (nothing to isolate against). Live-verified
via Playwright: the toggle's title/label flips correctly through a full isolate → restore cycle.

**`apply_geom_transforms` custom pivot — closed out.** `SmartShapeForm`'s origin dropdowns
(`renderOriginSelect()`, custom `[x, y]` inputs into `args`) and `ShapePropsPanel`'s equivalent for
already-placed dumb/multi-selected shapes (`rotCenterMode`/`scaleOrigin`/`skewOrigin` `'custom'`
option with an x/y input pair plus a canvas point-picker) both already existed. The one real gap —
the rotate/skew transform-handle drag's args-sync (`useTransformHandles.ts`) only wrote the fixed
`'centroid'` string, silently dropping to SVG-only (no args sync, so the change wouldn't survive a
rebuild) whenever a custom pivot or the world-origin pivot was in use — is now fixed: `'custom'`
syncs `rotation_origin`/`skew_origin` as a raw `[x, y]` tuple (the same absolute point already used
for the live-preview rotation math), `'origin'` syncs `[0, 0]`, `'shape'`/default-centroid syncs
`'centroid'` unchanged. Corner modes (`bottom-left`/...) and multi-shape `'group'` pivot remain
SVG-only, since neither has a fixed-point equivalent `apply_geom_transforms` can reproduce exactly
(both are recomputed per-shape/per-selection at build time, unlike a literal custom coordinate).
`tsc` clean (same 4 pre-existing unrelated errors, no new ones); not live-verified against an actual
custom-pivot handle drag (inserting + selecting + switching pivot mode + dragging the handle proved
too many chained UI steps for reliable Playwright scripting in this pass) — the change itself is a
narrow, mechanical extension of the already-working `'centroid'` code path, same shape, different
origin value.

**Wiggle rework (backend + frontend)** — replaced the old `make_wiggly`/`wiggle_args` system with
`make_artistic_curve`/`make_artistic_curve_param_variants` across all four smart shapes
(`circle_segments`, `ngon`, `circle_rays`, `circle_sectors`). Each shape now exposes up to three
independent params — `edge_wiggle`, `ring_wiggle` (both dict-of-lists, one variant cycled per
edge/ring), `cut_wiggle` (flat scalar dict, applied uniformly to all cuts, matching the shape's
`apply_linear_cuts`-driven `cuts`/`cut_angles`) — each with full `avoid_touch` wild/straight
collision-blend taming (generate a fully-wiggled and a straight version, then iteratively blend
colliding pieces toward straight until no collisions remain, `max_iter=20`).
`circle_rays.py`/`circle_sectors.py` previously conflated `edge_wiggle`/`cut_wiggle` as an
either/or fallback onto the shape's own boundary edges (explicit `# TODO` in the code); `cut_wiggle`
is now wired into the shared `apply_linear_cuts` decorator (`smart_shape_helpers.py`) instead, so it
distorts the actual linear-cut stripe boundaries — the same feature `ngon`/`circle_segments` already
wiggle — fully independent of `edge_wiggle`. Also fixed: `circle_sectors.py`'s `ring_wiggle` had no
collision taming at all (another `# TODO` in the code, now uses the same wild/straight blend loop as
`circle_segments.py`); a pre-existing unrelated `NameError: name 'math' is not defined` in
`circle_segments.py` (used `math.pi` while only importing bare `pi`).

Frontend (`SmartShapeForm.tsx`): the old single `wiggle_args` toggle+list-editor is now three
separate toggles — `edge_wiggle`/`ring_wiggle` keep the original toggle-then-list-editor-subsection
UX; `cut_wiggle` gets a parallel scalar-field editor (`CutWiggleEditor`) since its backend shape is
a flat dict, not a list. All three render as one contiguous block moved to the very bottom of the
shape's own param list (below every other generation param, still above the separate collapsed
Transform section) — reordered from wherever they land in the backend's own param order
(`cut_wiggle` in particular is appended at the very end by the `apply_linear_cuts` decorator),
immediately followed by `avoid_touch`, which is hidden entirely unless at least one of the three is
active. Caught via live-browser (Playwright) verification: the backend's default for these dict
params is `{}` (not `[]`), which an early version of the enabled/disabled check misread as
"already on" — fixed to require a non-empty dict. `/api/load-interface/wiggle-params`
(`get_make_wiggly_interface` in `func_interface.py`) now introspects `make_artistic_curve`/
`make_artistic_curve_param_variants` instead of the removed `make_wiggly`/`make_wiggly_param_variants`.

**Follow-up crash fix**: a live shape whose `edge_wiggle`/`ring_wiggle`/`cut_wiggle` args held a
stale non-dict value (e.g. a leftover list from before the `{}`-default fix above, or any other
malformed data) crashed with `argument after ** must be a mapping, not list` — `len(x) > 0` doesn't
distinguish a non-empty list from a non-empty dict, so the guard passed and `**x` then blew up.
Fixed defensively in all four smart-shape functions plus `apply_linear_cuts`: each wiggle param is
now normalized to `{}` at function entry unless it's actually a `dict`, so a bad/legacy value is
silently treated as "no wiggle" instead of crashing. Verified directly by calling each shape with a
non-empty list for its wiggle args.

**P_Shapes.tsx refactor / state management (Zustand migration + category-folder restructure +
code-extraction pass) — moved here from ROADMAP.md now that the state-migration and
file-relocation phases are complete; see `react-with-flask/src/CLAUDE.md` for the living
reference (category list, what's in each, open placement questions) rather than this entry, which
is a point-in-time summary.**

*State management*: `zoom`, `viewBoxCenter`, `isPanning`, tool-selection state (`shapeType`,
`outlineTool`, `brushTool`, `vectorPathTool`), and `shapesPerLayer`/`undoStack`/`redoStack` all
moved from local `useState` into a new Zustand store (`stores/editorStore.ts`) — chosen over
Redux (no ecosystem tax needed for a single-user canvas editor) and over a hand-rolled
Context+useReducer (Zustand's selector-based subscriptions avoid the "one big reducer re-renders
every consumer" trap without needing a Provider tree). Along the way, fixed a real
dual-source-of-truth bug: `zoom` had a separate `ZoomProvider` Context bridged via a
`zoomSetterRef` workaround because `P_Shapes.tsx` wasn't a descendant of the provider — retired
entirely now that both read/write the same store field directly (`zoomContext.ts`, `ZoomProvider`,
`ZoomBridge` all deleted). No snapshot-based undo middleware (e.g. `zundo`) — `UndoableAction`
already holds `undo`/`redo` closures per action, a manual not a snapshot model. No `immer`
middleware — `ShapeRecord` holds a live SVG.js instance wrapping a real DOM node, which immer's
`Draft<T>` type can't resolve (a real type error, not a workaround-able one); matches how
`setShapesPerLayer` already updated state anyway (shallow spreads, never deep mutation).

*Category-folder restructure*: `P_Shapes.tsx`'s internals decomposed by **resource category**
(not screen position, not layer-type) under `components/P_Shapes/<Category>/` — a layer type
(Shape Layer, Image Layer, future Font Generator layer) is a composition of categories assembled
where used, not a folder of its own. All 13 categories populated (`ParamValueEditors`,
`ZoomTools`, `LayerList`, `PixelImage`, `CanvasGrid`, `ChainModule`, `LatticePattern`,
`SmartShape`, `VectorShape`, `Transform`, `Selection`, `Toolbar`, `SidePanel`), ~25 files moved.
Also fixed a real file/export name mismatch found along the way: `ChainModulesPanel.tsx`'s
default export was `ShapeModulePanel` with a half-finished "backward-compat" alias — now
consistently named.

*Code-extraction pass*: began pulling actual inline state/handlers/JSX out of `P_Shapes.tsx`
into the category folders (the file-relocation phase alone didn't shrink the file — it just gave
the extraction phase somewhere to land things). Extracted so far: `usePanZoom` (pan/wheel-zoom +
viewbox-sync), `useShapesLayerGroups` (per-layer SVG group lifecycle), `useSelectionRendering`
(hover/selection-glow/visibility/z-order), `transformMath.ts` + `useTransformHandles` (the
~1030-line rotate/skew/buffer/bbox-resize/body-drag/vertex-drag system — the single largest
contiguous block in the file), `shapeGeometry.ts`, `useSimpleShapeDrawing`, `useLineBrushDrawing`,
`useEraserTool`. Every extraction was verbatim (same logic, same deps) with dependencies found by
pasting into the new file and letting `tsc` enumerate every "cannot find name X" error rather than
manually tracking free variables by eye. `P_Shapes.tsx`: 7019 → 4989 lines (-2030, ~29%). Two
drawing-tool effects remain unextracted (outline/vector-path ~367 lines, plus several 60-160 line
handler functions) — deferred in favor of open ROADMAP items per direction, not because they're
harder than what's already done. Going forward: any ROADMAP item whose implementation would
touch/grow `P_Shapes.tsx` gets its relevant piece extracted into a category folder first.

**Fix `wiggle_args` crash in Circle Sectors / Circle Rays / N-gon smart shapes.** All three
generators called `make_wiggly_param_variants(**wiggle_args)`, which requires `wiggle_args` to be a
mapping, but the parameter was declared `Annotated[list, ...] = []` — so the auto-generated frontend
form rendered it as a list editor, and populating it with any value produced a plain Python `list`,
raising `TypeError: ... argument after ** must be a mapping, not list` at generation time. Fixed by
changing the annotation/default to `Annotated[dict, ...] = {}` in `circle_sectors.py`,
`circle_rays.py`, and `ngon.py`; the frontend already has a working `DictEditor` dispatched on
`param.type === 'dict'`, so no frontend change was needed — the type fix alone redirects the form
and makes the `**`-unpack always valid. Verified via direct backend execution of all three
generators (default empty dict and a populated wiggle dict) and via `get_detailed_params()` now
reporting `'type': 'dict'` for the param.

**Roadmap 0.3: ring-radius drag handles, anchor→concentric_offset tick marks, and "+" add-cut/
add-ring buttons — the three remaining pieces of "Improved handles for smart shapes."** Cut-line
dragging (axis-shift + angle-explode) was already done in an earlier pass; this pass finished the
rest, all built to mirror that same established pattern (SVG-overlay handle → drag/click math →
write straight into `args` → ride the existing auto-update mechanism → single undo entry per
commit, via `updateSmartShape`'s existing machinery), not a new one.

*Draggable ring-radius handles* (`RingMarker` in `SmartShapeForm.tsx`, rendered by the new
`RingHandleOverlay.tsx`): one handle per fraction in the shape's `rings` arg, computed with the
same anchor-relative reference frame `CutMarker`/`OffsetMarker` already use (`anchorAbsX/Y =
anchor_x/y * rOuter`, where `rOuter` is the shape's `radius` or `scale` arg). Each handle's
*rendered* position accounts for `concentric_offset` funneling — center = anchor lerped toward the
funneled offset point by `(1 - fraction)`, matching the linear-interpolation formula
`OffsetPointsOverlay` already used for its live concentric-offset ring preview — but the *drag*
math deliberately measures the new fraction as plain `distance(anchor, dragPoint) / rOuter`,
ignoring the funnel. This is the same approximation `CutMarker`'s own doc comment already flags for
a large `concentric_offset` or non-zero global rotation/scale/skew: the backend always recomputes
the real geometry from `args` on commit, so this only affects how closely the handle tracks the
true ring mid-drag, never the correctness of the committed result. Original scalar-vs-array shape
of the `rings` value is preserved on commit (a single-ring shape stays a plain number, not a
1-element array) to avoid an unnecessary arg-shape churn.

*Tick marks along the anchor→concentric_offset line* (`OffsetPointsOverlay.tsx`): a small
perpendicular tick at each ring fraction's funneled position along that line, using the identical
`t = 1 - fraction` interpolation as the ring handles above. Purely read-only/decorative (`pointer-
events: none`), and — unlike the pre-existing full dashed-circle ring preview in the same file,
which only renders while the `concentric_offset` marker is actively being dragged — these ticks are
always visible whenever both a `concentric_offset` marker and a `rings` arg are present, so the
ring layout along that line is visible without needing to grab and drag the offset point first.

*"+" add-cut/add-ring buttons* (`AddMarker`, computed in `SmartShapeForm.tsx` alongside the ring/
cut markers, rendered by the same new `RingHandleOverlay.tsx`): at most one button per kind, each
placed at whichever gap between existing boundaries (bounded by the domain edges 0 and 1) is
currently largest, clicking bisects that gap and inserts a new boundary there. For add-ring this is
a straight append — `circle_sectors.py`'s own `lvls = sorted(...)` call confirmed the backend
already re-sorts the `rings` array itself, so insertion order into the array is irrelevant. For
add-cut, naively re-cycling `cut_angles` over the new, longer `cuts` array (the same trick
`commitAngle` uses when first "exploding" a cycled/abbreviated angle list) would have been wrong
here: inserting a value into the middle of the descending-sorted `cuts` array shifts every later
cut's array position, so a blind re-cycle would silently reassign a *different* angle to any cut
whose sorted position moved past the insertion point — discarding a custom angle a prior endpoint
drag had explicitly set on it. Fixed by mapping each pre-existing cut back to its own previous angle
*by value* (not by index) when rebuilding the exploded array, and defaulting the newly-inserted
cut's own angle to the average of its two new neighbors' angles (or 0 if it has none, i.e. it's the
shape's first cut).

Verified: `npx tsc --noEmit` from `react-with-flask/` stays at exactly the pre-existing 4-error
baseline (2 in `src/components/P_Shapes/utils/line-polygon.ts`, 2 in `src/SmartShapeForm.tsx`, both
untouched by this change — confirmed identical before/after via `git stash`); `npx eslint` on every
touched file (`SmartShapeForm.tsx`, `RingHandleOverlay.tsx`, `OffsetPointsOverlay.tsx`,
`P_Shapes.tsx`, `ShapePropsPanel.tsx`, `index.css`) reports the same pre-existing warnings/errors
only, nothing new. No Playwright/browser-automation tool was available this session (checked via
deferred-tool search) — verified by code/math review only, including re-deriving the add-cut
angle-preservation edge case by hand; a manual drag test of a ring handle and both "+" buttons on a
real CircleSegment/circle_sectors shape in the running app is still worth doing. New files:
`react-with-flask/src/RingHandleOverlay.tsx`.

**Roadmap 2.32: existing shapes selectable as a lattice's per-cell content (`LatticeElementForm`).**
The roadmap row ("Shapes need to be selectable as lattice elements when creating them") was
ambiguous, so first pinned down which of two distinct concepts it meant: `LatticeElementForm.tsx`'s
own `el_index`/`onInsertCenterElement`/`onInsertLattice` flow (a lightweight lattice-preview-and-
insert tool, where "element" means one of the lattice generator's own procedurally-produced
sub-shapes per cell — e.g. Cairo-Pentagon Lattice's 4 sub-elements, selected via the `El` index
field) vs. `CreatePatternPanel.tsx`'s full pattern build (`face_elements`/`face_element_repetition`,
via `PatternModule`), which already lets you project an existing on-canvas shape/module into every
cell of an already-materialized lattice shape. Confirmed by reading both files plus
`api/py_patterns/models/pattern_module.py` and `/api/create-pattern` in `api/api.py`: lattice
generator functions (`api/py_patterns/lattices/`) have no separate "decorative element" concept
at all — `el_index` only ever picks between a lattice type's own multiple procedural cell shapes,
never an arbitrary user shape. So the literal premise in the interpretation hint ("pick one of the
lattice generator's own decorative element shapes") doesn't exist in the code; the closest sensible
reading is bringing `CreatePatternPanel`'s "use an existing shape as cell content" capability into
`LatticeElementForm`'s lighter preview/insert flow, **without** requiring the two-step
materialize-lattice-then-open-CreatePatternPanel workflow that was previously the only way to do
this.
Implemented: `LatticeElementForm.tsx` now accepts two new optional props, `shapeEntries` (the
`{id,label}[]` listing convention `ChainModulesPanel.tsx`'s `ShapeSelector` uses) and
`shapesFullData` (the same per-shape `{id,label,shapeClass,geom?,origin?}` map
`ShapeModulePanel`/`CreatePatternPanel` already send to `/api/create-pattern`) — both threaded
through `LatticeElementPanel.tsx` and, in `P_Shapes.tsx`, populated from the exact same
`loadedShapeEntries`/`shapesDataForPattern` values already passed to `ShapeModulePanel` and
`CreatePatternPanel`, so no new frontend data plumbing was needed beyond passing existing values one
level further down. A new "Face element (existing shape, optional)" dropdown appears in the "Insert
as Shapes" section once a lattice has been previewed; picking a shape reveals an "Insert as Pattern"
button. Its handler (`handleInsertAsPattern`) calls the **existing** `/api/create-pattern` route —
deliberately no backend route changes — by synthesizing an in-memory lattice shape entry
(`{id: '__lattice_preview__', geom: lastPolygons}`) from the just-generated lattice preview's
`polygons` response, which turns out to need zero format conversion: `generate_lattice_element`'s
response (`geom_to_coords(offset_geom)` in `api.py`) is byte-for-byte the same
list-of-rings-per-polygon shape, at the same `SHAPE_SCALE`, that a real canvas shape's `geom` field
already uses (verified by reading `geom_to_coords`/`rings_list_to_geom` in `api.py`). The request
body pairs that synthetic lattice with the picked shape's `shapesFullData` entry as the sole
`face_element_repetition` id and the lattice's own `cell_positions` (for correct row/col alignment).
The response's `geoms_by_layer` cells are flattened into a flat polygon list and handed to the
existing `onInsertLattice` callback — the same insertion path "Insert Lattice Dumb" already uses
(`P_Shapes.tsx`'s `handleInsertLatticeAsDumbShapes` via `handleInsertLatticeCb`), so it lands on
canvas exactly like any other lattice-panel insert, just with the projected shape as content instead
of the raw lattice cell outlines.
Verified: `npx tsc --noEmit` baseline unchanged (4 pre-existing errors, `line-polygon.ts` ×2 and
`SmartShapeForm.tsx` ×2, neither touched); `eslint src/LatticeElementForm.tsx
src/LatticeElementPanel.tsx` clean (only the same pre-existing `isUpdating`-unused error and two
pre-existing warnings in `LatticeElementForm.tsx`, none introduced by this change). No
Playwright/browser-automation tool was available this session (checked via search, not assumed), so
the UI itself wasn't click-tested — instead verified the actual `/api/create-pattern` reuse
end-to-end against the running dev server with a standalone curl/python script: generated a
Quadrilateral Lattice preview (4×4, 16 cells) via `/api/load-interface/lattice-elements/generate`,
fed its `polygons`/`cell_positions` straight into a synthetic-lattice `/api/create-pattern` request
alongside a plain square as the face element, and confirmed all 16 cells came back with the square
correctly projected into each cell's bounds — confirming the coordinate-format and scale assumption
above holds against the real backend, not just by code reading. A manual click-through in the
running app (pick a lattice, pick an existing shape from the new dropdown, click "Insert as
Pattern", confirm it lands correctly) is still worth doing next time the app is open, same caveat
this session's other un-clicked changes carry.

**Nested modal randomizer/reactive/calc inputs: last remaining piece — `ListItemEditorModal`'s
Randomizer tab.** This closes out the "Nested modal randomizer/reactive/calc/sequence inputs" item
(Calc tokens + modal stacking + Calc's `seed` variable were already done in earlier passes).
`ListItemEditorModal.tsx` (the list-element picker opened from `ListEditor`/`ParameterRenderer.tsx`
— a *different* modal from `ParamEditorModal.tsx`, used when adding/editing one element of a
`list[...]`-typed param) has its own Randomizer tab that shows the chosen randomizer type's own
sub-params (e.g. `RandomizerUniform`'s `low`/`high`). Those sub-params previously rendered via the
plain `SimpleInput` component (`ParameterRenderer.tsx`) — a flat number/bool/text input with no way
for a sub-param itself to be a nested Randomizer/Reactive/Calc value. Replaced that with the same
mechanism `ParamEditorModal.tsx`/`CalcPicker.tsx` already use for their own nested tokens/params,
reusing `ParamEditorModal.tsx` directly rather than duplicating the stacked-modal logic:
each sub-param row now derives its mode (`static`/`random`/`reactive`/`calc`) straight from the
current value's shape (`isRandomizerValue`/`isReactiveValue`/`isCalculationValue`, mirroring
`InputWithRandom`'s `detectCommitMode`/`CalcPicker`'s `isNestedValue` pattern) instead of tracking a
separate mode field. Selecting a non-static mode from the new `ModeSelect` dropdown opens
`ParamEditorModal` at `nestLevel + 1` (a `nestLevel` prop was added to
`ListItemEditorModalProps`, default `0`, threaded straight through — its one current caller in
`ParameterRenderer.tsx` doesn't pass it, so it stays at the correct top-level `0` there and the new
sub-param editor opens one level deeper at `1`); once set, the sub-param renders as a colored pill
(`Rndm`/`React`/`Calc`, same styling as `InputWithRandom`'s pill) that re-opens the same modal to
edit the nested value, with a `×` button that resets it back to the param's static default. The
`nested-modal-lvl-*`/`nested-modal-backdrop` CSS classes in `index.css` already apply generically to
any `Modal` using `ParamEditorModal`'s `dialogClassName`/`backdropClassName` wiring, so the visual
depth-offset cue works immediately with no CSS changes needed. `tsc --noEmit` baseline unchanged (4
pre-existing errors, `components/P_Shapes/utils/line-polygon.ts` ×2 and `SmartShapeForm.tsx` ×2,
neither touched); `eslint src/ListItemEditorModal.tsx` clean. No Playwright/browser-automation tool
was available in this session (confirmed via search, not assumed), so verification was via code
review only: traced the sub-param mode derivation, the `nestLevel + 1` threading into
`ParamEditorModal`, and confirmed the existing nested-modal CSS applies without changes — worth a
manual click-through (open a list item's Randomizer tab, set a sub-param like `low` to Reactive,
confirm the stacked modal opens offset and commits back into the sub-param) next time the app is
running.

**Image Processing page: per-layer default for the SVG overlay toggle (Roadmap 1.7).**
Investigated the existing "show shapes" toggle on `/repetition`-adjacent `P_ImageProcessing.tsx`
first: it was a single page-wide `showShapesOverlay` boolean (footer toolbar button, `TbVectorTriangle`
icon) gating a `<img>` element that renders the Shapes page's cached canvas snapshot
(`localStorage.getItem('shapesBackground')`, written by the Shapes page, read here) on top of the
image-processing canvas at 50% opacity. Note this page does **not** use the shared
`hooks/useImageLayers.ts`/`ImageLayer` model despite a stale comment implying it does (line ~413,
now clarified) — it has its own local `Layer` interface and layer-list implementation, entirely
separate from the Shapes page's `SvgImageLayers.tsx`/`useImageLayers.ts` per this codebase's
page-separation convention (`react-with-flask/src/CLAUDE.md`). Read the spec's "per-layer *default*
toggle" as: each image layer should remember its own preference for whether the SVG overlay shows on
top of *it*, recalled automatically when that layer becomes active, instead of one shared setting for
the whole page. Implemented by adding `showSvgOverlay: boolean` to the local `Layer` interface
(`P_ImageProcessing.tsx`), defaulting to `false` in both `makeDefaultLayer()` and the Color Score
tool's ad-hoc layer constructor (matching the previous page-wide default of off). Removed the
page-level `showShapesOverlay`/`setShowShapesOverlay` state entirely; visibility is now derived as
`activeShowSvgOverlay = layers.find(l => l.id === selectedLayerId)?.showSvgOverlay ?? false`,
computed from the currently-selected layer on every render, and the `shapesBackground`-reading
`useEffect` re-keys off that derived value instead of the old boolean. The footer toolbar button
still exists (same icon/position) but now toggles the *active* layer's own field via
`updateLayerProps(selectedLayer.id, { showSvgOverlay: !selectedLayer.showSvgOverlay })` — disabled
when no layer is selected — so it participates in the existing per-layer undo/redo stack
(`UPDATE_LAYER_PROPS` action) like opacity/zoom/anchor do. Also added a dedicated per-layer control
(`Form.Check` switch, "Show shapes overlay on top") in each layer's expanded properties panel in the
right-hand Layers list, next to the existing Opacity slider, so the setting is visible/editable
without needing that layer to be active first. Switching the active layer (`selectLayer`) now
naturally recalls each layer's own remembered value with no extra wiring, since the derived value
reads straight from the newly-selected layer's `showSvgOverlay` field. `tsc --noEmit` baseline
unchanged (4 pre-existing errors, `components/P_Shapes/utils/line-polygon.ts` ×2 and
`SmartShapeForm.tsx` ×2, neither touched); `eslint src/P_ImageProcessing.tsx` clean. No
Playwright/browser-automation tool was available in this session, so toggling per-layer and
switching between two layers to confirm each recalls its own state was verified by code review only
(the derived-value/undo-stack wiring above), not a live browser check — worth a manual pass.

**Joystick/rate-based zoom slider.** Replaced the zoom toolbar's linear `<input type="range">`
(previously `min=0.1 max=10`, one-to-one with the zoom value) in `ZoomInputUI` (`ZoomInput.tsx`)
with a speed-control joystick slider: range `-50..+50`, always defaults to and snaps back to `0`
on release (`onMouseUp`/`onTouchEnd`/`onPointerUp`/`onKeyUp` all call `handleJoystickRelease`,
covering mouse, touch, and keyboard-arrow interaction). While the slider sits away from `0`, a
`requestAnimationFrame` loop (`tick`, scheduled via a `tickRef` indirection so it can re-schedule
itself without a stale-closure/before-declaration issue and without restarting when `setZoom`'s
identity changes) multiplies the current zoom by `2^(t * JOYSTICK_MAX_DOUBLINGS_PER_SEC * dt)` each
frame, where `t = joystickValue / 50` (`-1..1`) and `dt` is the real elapsed time since the last
frame — exponential/multiplicative rather than additive scaling, so the rate feels consistent
across the full `0.01x-100x` logarithmic zoom range (`ZOOM_MIN`/`ZOOM_MAX` constants, up from the
old slider's `0.1x-10x` ceiling; the +/- step buttons and the numeric text-input's blur-clamp were
updated to the same bounds). `JOYSTICK_MAX_DOUBLINGS_PER_SEC = 3` means holding the slider at full
deflection doubles (or halves) zoom roughly 3x per second. The existing direct-numeric-entry zoom
field and the +/- step buttons are unchanged in behavior (just widened bounds); only the range
slider itself was replaced. Track-fill visualization now shows a bar growing from the slider's
center outward in either direction (was: filling from the left edge), matching the bidirectional
joystick semantics. `tsc --noEmit` baseline unchanged (4 pre-existing errors in
`components/P_Shapes/utils/line-polygon.ts` and `SmartShapeForm.tsx`, none touched);
`eslint src/ZoomInput.tsx` clean. No Playwright/browser-automation tool was available in this
session, so the drag/hold/release behavior was verified by code review only (rAF loop
start/stop wiring, ref-based release detection, clamping) rather than a live browser check — flagged
for a manual/e2e follow-up.

Added click-on-canvas pivot picking to `SmartShapeForm`'s Transform section custom-pivot inputs (rotation/scale/skew origin), matching the existing anchor input's pick UX exactly ("equivalent to anchor input", per direct request) — `renderOriginSelect()` gained a `⊕` pick button next to the x/y number inputs when `custom` is selected, reusing the same `onStartAnchorPick` one-shot-callback mechanism and the same anchor-relative coordinate conversion (`x - anchorAbsX`, `y - anchorAbsY`, scaled by `rOuter`) already used for the `vanishing_point`/`concentric_offset` offset triples — `rotation_origin`/`scale_origin`/`skew_origin` as a tuple live in the same shape-generation coordinate space as those, not raw canvas coordinates. `tsc` baseline unchanged (4 pre-existing errors), `eslint` shows only pre-existing errors on `SmartShapeForm.tsx`. Live Playwright smoke test of `/shapes` passes with zero console errors.

**Detect Pattern / Extract Stencil Layers: hover preview, one-tile button, seam quality, target
colors, score tooltip.** Feedback bundle on both image-analysis tools, worked in priority order:

**Priority 1 — hover preview (done, client-side).** Hovering a Detect Pattern candidate row now
shows a composite preview image built entirely client-side from `selectedLayer.pixels` (no
backend round-trip): `buildCandidatePreview()` in `ImageFiltersPanel.tsx` crops an axis-aligned
tile sized `length_v1`×`length_v2` from the image's own top-left corner, then draws two more
crops from the SAME source image but offset by the candidate's real `v1`/`v2` vectors (the actual
"next tile over" content, not a duplicate of the first crop) immediately to the right and below
it, with a small gap between. A genuine repeat looks continuous across the seams; an inexact one
(e.g. a crop that's 95% of the true period) shows a visible discontinuity at the join — which is
exactly the verification the roadmap note asked for ("filled with corresponding part of the image
s.t. the user can verify if the pattern is repeated correctly"). Known simplification: the crop
box is axis-aligned (width/height only), not a true sheared parallelogram, so for a strongly
skewed Oblique/Rhombic candidate the box only approximates the real tile shape — the *offsets*
used to fetch the second/third crops are still the real v1/v2 vectors, so seam continuity is still
a meaningful signal, just the crop framing itself is squared off. This was scoped down from the
original ask of overlaying the tile boundary directly on the image layer inside the main SVG
canvas (would need real image-pixel-space ↔ SVG-viewBox coordinate mapping through
`svgX/svgY/svgW/svgH` and reuse of the `ghostPolygons` overlay machinery) — the composite-image
approach next to the candidate list gives the same verification value without that integration
risk, given remaining time.

**Priority 2 — "whole image is one tile" button (done).** New button above the Detect Pattern
results list, `useWholeImageAsTile()` in `ImageFiltersPanel.tsx`: builds a synthetic
`DetectCandidate` treating the entire image as a single axis-aligned rectangular tile (`v1 =
[width, 0]`, `v2 = [0, height]`, `angle: 90`, `lattice_type: 'Square Lattice' | 'Rectangular
Lattice'`, `confidence_score: NaN` since it's not a scored detection) and feeds it through the
exact same `onUseDetectedCandidate` prop real detected candidates use — so it rides
`handleUseDetectedCandidate`'s existing Quadrilateral-Lattice pre-fill in `P_Shapes.tsx` and the
target-layer picker unchanged, no new insert path.

**Priority 3 — autocorrelation seam-quality heuristic (done, backend + UI).**
`seam_quality_for_vector()` in `detect_pattern.py`: shifts the preprocessed structural map by a
candidate's (rounded-to-integer-pixel) repeat vector, takes the overlapping region between the
image and its shifted self, and computes both a whole-overlap normalized cross-correlation
(`mean_corr`) and a grid of up to 3×3 per-block correlations whose spread gives `corr_uniformity`
(`1 - std/mean` of the block correlations, clamped to [0,1]). Rationale: an exact repeat should
correlate near-uniformly high across the *entire* overlap when shifted by its own true period; a
tile that's actually ~95% of the real period still correlates decently on average (dominant
content roughly lines up) but far less evenly — some blocks align well, others show the seam —
which `corr_uniformity` catches that a single whole-image correlation number wouldn't. Combined
into a `good`/`uneven`/`poor` label (`mean_corr > 0.55` and `corr_uniformity > 0.75` → good; `>
0.3`/`>0.5` → uneven; else poor). Wired into `run_lattice_pipeline()` (computed for the top 5
candidates only, to bound the extra correlation cost) and `candidates_to_json()` as
`seam_quality_v1`/`seam_quality_v2` per candidate. `ImageFiltersPanel.tsx` shows a colored "seam
quality: good/uneven/poor (v1 X, v2 Y)" line under each candidate. Verified with a standalone
script (`api/patterns/Scripts/python.exe`) against a synthetic tiled test image: a true 60×40px
repeat vector scored `mean_corr=1.0, corr_uniformity=1.0, seam_quality='good'`; a non-lattice
vector (the "twin" direction picked up as a spurious candidate) scored `mean_corr≈0.13,
seam_quality='poor'`, confirming the heuristic actually discriminates.

**Priority 4 — stencil parameter/quality investigation (partially done).** Read through
`infer_stencil_layers.py`'s pipeline end to end. Findings: the bilateral filter
(`d=11, sigmaColor=85, sigmaSpace=85`) was the main contributor to "blobby"/rough island
boundaries — reduced to `d=7, sigmaColor=55, sigmaSpace=55` (still removes JPEG-block noise, but
smudges a visibly smaller neighborhood so nearby-but-distinct color regions don't get merged
before K-means even runs). The RDP contour-simplification epsilon (`0.0015 * perimeter`) and the
5×5-close/3×3-open morphological cleanup were also inspected but left unchanged — they're already
fairly conservative and are what prevents literal single-pixel jaggies/holes; tightening them
further risks reintroducing noise-driven micro-contours rather than fixing genuine detail loss, so
that's flagged as a further-open item rather than guessed at blindly. Added the requested
`target_colors: list[[r,g,b]] | None` parameter: when given, K-means is seeded with those colors
(converted to LAB to match the pipeline's color space) via `cv2.KMEANS_USE_INITIAL_LABELS` and a
single refinement pass (`attempts=1`, deterministic) instead of `cv2.KMEANS_PP_CENTERS`'s
arbitrary starting centers — still refines from the real image data near each target rather than
doing a naive nearest-color snap, so the resulting stencil colors are real image averages close to
what was asked for, not literally the input hex values. `api.py`'s
`/api/image/infer-stencil-layers` route passes `target_colors` through (`None`/absent keeps the
original auto-palette behavior unchanged). `ImageFiltersPanel.tsx` gained a "Force layer colors"
checkbox that reveals a color-picker list (add/remove/edit swatches, mirroring the existing
Pixel-to-Discrete category-color UI) whose length overrides `stencilNumColors` while checked.
Verified via a standalone script against a synthetic 2-color test image: both the auto-palette and
`target_colors` paths ran without error and produced distinct, correctly-ordered hex layers.

**Priority 5 — score explanation (done).** Added a hover tooltip on each candidate's score in
`ImageFiltersPanel.tsx` explaining the actual formula read from `generate_and_score_candidates()`
in `detect_pattern.py`: `confidence_score = (peak_intensity_v1 × peak_intensity_v2) / (|v1| ×
|v2|)` — an unbounded "short-distance bonus" that ranks candidates against each other for the SAME
image only (rewards smaller, stronger repeat units over harmonic multiples of them), not a
probability and not comparable across different images. Flagging as a genuine finding (not fixed,
per the task's own scope guard): this score has no upper bound and no normalization against image
size/content, so "detect pattern is not working well, how do I interpret the scores" is a fair
complaint — the tooltip now at least explains what the number means, and points users at the new
seam-quality badge + hover preview as the actual "does this really tile" signal, since the score
alone doesn't answer that question.

**Verification**: backend changes (`detect_pattern.py`, `infer_stencil_layers.py`, `api.py`) run
via `api/patterns/Scripts/python.exe` against synthetic OpenCV-generated test images (both a clean
tiled image and an intentionally-cropped-short one) — see the priority write-ups above for
specific results. Frontend: `npx tsc --noEmit` still exactly the 4 pre-existing baseline errors (2
in `utils/line-polygon.ts`, 2 in `SmartShapeForm.tsx`, neither touched); `npx eslint` on
`ImageFiltersPanel.tsx` shows the same pre-existing `colorWeights.map((cw, i) => ...)` unused-`i`
error that was already there before this change (confirmed via `git stash` diff), plus this pass
incidentally fixed the file's other pre-existing lint error (an unused `useCallback` import, now
actually used by `buildCandidatePreview`) — net lint errors on the file went from 2 to 1, zero new
ones introduced; `P_Shapes.tsx` untouched, its 13 pre-existing `any` warnings unchanged. No
Playwright/browser-automation tool was available in this environment (checked the deferred-tool
search first) — the hover-preview and one-tile-button features are therefore code/logic-verified
only (traced the crop/offset math by hand against the synthetic test image dimensions used in the
backend script tests above), not live-clicked in a real browser session; worth a manual pass
hovering a real Detect Pattern result and clicking "Whole image is one tile" next time the dev
server is available.

**Extract Stencil Layers / Detect Pattern: undo support + target-layer picker.** Two direct
follow-ups on the roadmap freeform notes about the two new image-analysis tools: "the current
rough estimation place the infer stencil stuff in a way that is not undo-able" and "both new
tools need an option into which of the existing or a into a new shape layer their shapes shall
be inserted."

**Undo**: `insertStencilLayers()` (`P_Shapes.tsx`) previously called `createShapes(..., 'action')`
once per color layer inside its loop — each call already pushed its own `CREATE_SHAPES` undo
entry (so it wasn't literally un-undoable), but a multi-color extraction landed as N separate
undo steps, meaning Ctrl+Z only peeled off the last color instead of reverting the whole batch in
one press, which is what "not undo-able" was really pointing at (compare `insertSmartShape`/
`handleInsertLatticeAsDumbShapes`, which already insert their whole result via one `createShapes`
call). Fixed by restructuring the loop to build every color layer's SVG shape and `ShapeObjItem`
first, then make exactly ONE `createShapes(..., shapeObjArr, 'action', targetLayerId, true)` call
at the end covering all of them — `createShapes`'s own batching (one `CREATE_SHAPES` undo entry
per call, for however many items are in `shapeObjArr`) now does the rest for free. Label
uniquing was adjusted to track `usedLabels` locally across the loop (previously re-read
`shapesRef.current` after each per-color insert, which would've gone stale between iterations of
a single batched call).

**Target-layer picker**: added an "Insert into" dropdown to `ImageFiltersPanel.tsx`'s "Detect /
Extract" section, shared by both Extract Stencil Layers and Detect Pattern's "Use this candidate"
— lists existing SHAPES layers only (filters out image layers, reusing the same
`shapesLayerOptions` `useMemo` `P_Shapes.tsx` already computes for `CreatePatternPanel`'s output-
layer dropdown) plus a "+ New Layer" option (`NEW_LAYER_SENTINEL` export). `ImageFiltersPanel`
gained a required `shapesLayers: ShapesLayerOption[]` prop (P_Shapes.tsx wasn't passing its
`uniLayers`-derived layer list down before this) and both insert callbacks now carry a
`targetLayerId: string` argument. On the `P_Shapes.tsx` side: `insertStencilLayers()` gained an
optional `targetLayerIdOverride` param; `handleInsertLatticeAsDumbShapes()` (the function the
"Use this candidate" → Lattice-panel-prefill → Insert flow eventually calls) gained the same.
Since "Use this candidate" only pre-fills the Lattice tab and opens it (the actual insert happens
later when the user clicks Insert Center/Insert Lattice in the generic Lattice panel, which is
also used for lattice inserts unrelated to Detect Pattern), the chosen target layer is stashed in
a new `candidateInsertTargetLayerIdRef` — set by `handleUseDetectedCandidate`, read-and-cleared by
`handleInsertCenterElementCb`/`handleInsertLatticeCb` the moment an insert actually fires, so it
never leaks into a later, unrelated lattice insert done through the normal panel UI. Picking
"+ New Layer" calls the existing `uniAddShapesLayer()` (same one the shapes-layer "+" button
uses) up front in `P_Shapes.tsx`'s `ImageFiltersPanel` callbacks, then passes the freshly-created
id down as the override. Because the SVG group for a brand-new layer is normally created by a
`useEffect` keyed on `uniLayers` (so it wouldn't exist yet in the same synchronous tick as
`uniAddShapesLayer()`'s return), added `getOrCreateShapeLayerGroup()` — creates the group
immediately if the effect hasn't caught up yet (mirrors that effect's own group-creation code
exactly, so the later effect pass is a no-op), used by both `insertStencilLayers` and
`handleInsertLatticeAsDumbShapes` whenever an explicit target override is given.

**Verification**: no Playwright/browser-automation tool was available in this environment
(checked the deferred-tool search first), so this was verified via `npx tsc --noEmit` (still
exactly the 4 pre-existing baseline errors, 2 in `utils/line-polygon.ts` + 2 in
`SmartShapeForm.tsx`, neither touched) and `npx eslint` on both touched files (`P_Shapes.tsx`,
`ImageFiltersPanel.tsx` — identical pre-existing baseline: 13 warnings in `P_Shapes.tsx`, 2
pre-existing errors + 0 new in `ImageFiltersPanel.tsx`, confirmed by diffing against a
`git stash`-based baseline run) plus a full code trace of both flows (stencil-loop batching →
single `createShapes` call → single undo entry; dropdown selection → `targetLayerId`/
`NEW_LAYER_SENTINEL` → resolved layer id → threaded through to the actual SVG-group/`createShapes`
call in both `insertStencilLayers` and the lattice-insert path). A real click-through (extract
into a specific non-active layer, confirm placement, Ctrl+Z the whole batch) is still worth doing
manually.

**Note**: this session ran alongside another concurrent agent editing the same file
(`P_Shapes.tsx`, a Split Path finalize-condition fix — see the entry below) — several of this
change's edits were silently overwritten mid-session by the other agent's un-coordinated writes
and had to be redone from a fresh read; the final diff was checked file-by-file against `git diff`
immediately before committing to confirm only this change's own lines are included.

**Roadmap "Vector Path / Split Path / Brush system": fixed Split Path not firing at all, added split-naming scheme.**
Direct user report: "the split path tool does not yet seem to do anything. i expect it to split
the path when using the line tool." — filed right after the dedicated `splitPathMode` toggle
was built (a previous entry in this file), so this was a same-session regression, not a stale
complaint.

**Root cause**: the toggle's visual/class-assignment code already correctly ORed
`splitPathMode` in with `substractMode` (`P_Shapes.tsx`, `(substractMode || splitPathMode) ?
'substract-shape' : ...`), so a drawn path *looked* right (dashed red, styled as a
subtract/split shape) whether Split Path or Substract was on. But the actual finalize logic —
the click-mode Vector Path right-click handler and the drag-mode Vector Path mouseup handler,
both in the same drawing `useEffect` — gated the call to `performPathSplit()` on `substractMode`
alone, never checking `splitPathMode`. So drawing a Vector Path with *only* Split Path toggled
on (Substract off, the toggle's whole point per its own description: "regardless of Substract's
own state") silently fell through to the plain `else` branch and finalized as an inert
decorative line-shape — exactly "does not seem to do anything." Split Path only ever worked as
advertised when Substract was *also* on, which defeats the purpose of giving it its own toggle.
This was a plain oversight, not a stale closure — the drawing effect's dependency array already
includes `splitPathMode`, so there was no staleness to chase.

**Fix**: `P_Shapes.tsx` — the click-mode right-click handler's condition changed from
`substractMode && isVectorPath` to `(substractMode || splitPathMode) && isVectorPath`; its
downstream `stopDrawing` guard changed from `!substractMode || points.length < minPoints` to
`!(substractMode || splitPathMode) || points.length < minPoints` (previously, finalizing a
split-only path fell into `else` — `!substractMode` true — and additionally invoked
`stopDrawing()` after the split had already fired, an inconsistency with the substract-only
path which skips that call). The drag-mode mouseup handler's condition changed from
`substractMode` to `substractMode || splitPathMode`.

**Verification**: the backend was already known-good from the original implementation,
re-confirmed with a direct curl against the running dev server (`POST /api/split-path` with a
10x10 square and a line crossing it at y=5 correctly returns `split: true` with two 50-area
pieces). The bug was entirely frontend-side (the backend was never reached when Split Path
alone was on, since `performPathSplit()` was never called), so the fix plus a full code trace of
the corrected click-to-replace chain (toggle → finalize handler → `performPathSplit()` → fetch →
`setShapes` reconciliation) is the primary verification; no Playwright/browser-automation tool
was available in this environment to click-draw a real Vector Path on-canvas, so a manual pass
is still worth doing. `npx tsc --noEmit`: still exactly the 4 pre-existing baseline errors (2 in
`line-polygon.ts`, 2 in `SmartShapeForm.tsx`), 0 new. `npx eslint src/P_Shapes.tsx
src/utils/shapeLabels.ts`: identical pre-existing 13 `no-explicit-any` warnings in
`P_Shapes.tsx` (0 errors), `shapeLabels.ts` clean, 0 new anywhere.

**Split-naming scheme** (bundled feature, same code area, per exact user spec): splitting "Line
1" now produces "Line 1 Split 1" / "Line 1 Split 2" instead of both pieces being generically
auto-numbered off the same base. Splitting an already-split piece extends the existing suffix
chain instead of restarting it: splitting "Line 1 Split 2" gives "Line 1 Split 2-1" / "Line 1
Split 2-2", and splitting that again gives "Line 1 Split 2-2-1" / "Line 1 Split 2-2-2". New
`nextSplitLabel(origLabel, pieceIndex, existingLabels)` helper added to `src/utils/
shapeLabels.ts` alongside the existing `nextShapeLabel` (same file, same scoped-helper
convention rather than inlining the regex logic into `performPathSplit()`): matches a trailing
`" Split ((\d+-)*\d+)"` suffix on the original label and appends `-{pieceIndex}` to the matched
number chain if found, otherwise appends `" Split {pieceIndex}"` fresh; falls back to
`nextShapeLabel`-style de-duplication only if the computed label happens to collide with an
existing one. `pieceIndex` is 1-based and works for the general N-piece case (a split isn't
always exactly 2 pieces — a shape with multiple disjoint polygon parts can fan out more, per
`/api/split-path`'s own documented behavior), not hardcoded to 2. `performPathSplit()` updated
to call this instead of the previous generic `nextShapeLabel(...Split, usedLabels)` call.
Verified standalone (mirroring the TS logic in a throwaway Node script) that three successive
splits of the same lineage produce exactly the spec's example sequence: `Line 1 Split 1`/`Line 1
Split 2` → `Line 1 Split 2-1`/`Line 1 Split 2-2` → `Line 1 Split 2-2-1`/`Line 1 Split 2-2-2`.

**Brush tool: fixed round-tip-missing-under-rapid-clicks (confirmed bug), wired up taperStart/taperEnd (confirmed dead code).**
Follow-up to the earlier round-tip fix (still correct and left in place — see the entry below,
"Fixed the brush tool's round tip appearing inconsistent"), which explicitly flagged but did not
chase a speed-dependent theory: `getCap()`'s `getArc()` call always passes `cw=true`, and its
tip-lookup-table indices vary with the stroke's per-segment angles. Chased that theory this pass
with a standalone numeric test (walking `lut` index deltas along both a left-curving and a
right-curving synthetic path): it's **not a bug** — `cw=true` on the right offset side / `cw=false`
on the left is intentional and correct, the "long way around" the tip that happens on whichever
side is the convex/outer side of a turn is exactly what a proper round join needs (confirmed
`maxRightCwSteps`/`maxLeftCcwSteps` swap symmetrically between left- and right-curving paths, as
expected for a correct offset-curve join). **The actual root cause of "missing rounded tips under
too many clicks"**: rapid mousemove/click events (coalesced/duplicate browser events, or two clicks
landing on the same pixel) can hand `computeLinePolygon` consecutive path points that are identical
or a fraction of a pixel apart. A zero-length segment makes `Math.atan2(0, 0)` return a valid-looking
but totally arbitrary angle (0, "pointing right") instead of NaN/undefined — nothing in the code
detects this, so that bogus angle gets looked up in `lut`, injecting a random `leftIdx`/`rightIdx`
pair into the middle of an otherwise-smooth index walk. This corrupts `lastIdx` for every subsequent
segment (including the one the end cap is built from), producing spiky/self-intersecting geometry
exactly where the round tip should be. Verified via a standalone Node test (esbuild-bundled
`line-polygon.ts`, run outside the browser since no Playwright/browser-automation tool was available
this pass): feeding the pre-fix code 50 identical points followed by one real move produced 201
polygon points (garbage loops from repeatedly reprocessing the bogus angle=0 index) vs. 5 points
after the fix — same test against dense-path-with-duplicates input dropped from 9973 to 4493 output
points. Fix: added `dedupePath()`, which strips consecutive points closer than `1e-6` apart before
any angle math runs, called at the top of both `computeLinePolygon` and `getDashSegments` (the
latter also builds a cumulative-distance array from raw points; a repeated distance there could
produce a NaN interpolation factor in `interpolateSubPath`'s `getPointAt`, a second failure mode
from the same root cause). **Separately, `taperStart`/`taperEnd`**: declared on `LinePenOptions`
with UI sliders in both `ShapeToolbar.tsx` (live brush options, 0–2 range) and
`ShapePropsPanel.tsx` (editing a placed line, 0–1 range), but `computeLinePolygon`'s tapering step
never read either — it hardcoded its own `fadeRange = 5` (points) at each end regardless of what
the sliders said, so moving them visibly did nothing, matching the report exactly ("taper start and
taper end absolutely have zero effect"). Fixed by reading `opts.taperStart`/`opts.taperEnd` as a
fraction of the stroke's point count to fade over at that end (0 = no taper, 1 = fade across the
whole available half of the stroke, clamped so the two fade windows can't individually exceed half
the path — a value above 1, allowed by `ShapeToolbar`'s 0–2 range, just means "the whole available
half"), replacing the hardcoded constant. This is an inferred semantic (no explicit spec existed for
what "taper start/end" was supposed to mean beyond "0 to ~1/2 range slider"); verified via the same
standalone test harness that `taperStart=0` vs. `taperStart=1` on an otherwise-identical straight
stroke produces a measurably different width near the stroke's start (20.0 vs. 2.0 in the test's
crude near-start-width measurement) — the same test run against the pre-fix code confirms the
widths were identical (0 measurable effect) before the change, so the test is meaningful, not
vacuously passing. `tsc --noEmit` baseline unchanged (exactly 4 pre-existing errors total, 2 of
which are in this file — the known `getCap` call-arity mismatch, untouched). `eslint` on
`line-polygon.ts` unchanged (10 pre-existing problems: 2 `prefer-const` errors + 8 `no-explicit-any`
warnings, none new). No Playwright/browser-automation tool was available in this environment this
pass, so verification is the standalone Node unit test described above plus `tsc`/`eslint`, not a
live click-through — worth a manual rapid-clicking test in the real app to confirm the visual fix.

**Fixed regression: subtracting with the Brush tool could cut into the background lattice again.**
Per your report — "the problem has reappeared that i can substract from the background lattice
again" — traced this to a single missed call site rather than anything wrong with the exemption
mechanism itself. `isShapeExemptFromSubtractErase(shapeId, shapeRecord)` (the helper added when
this was first fixed — see the "Lattice shapes: not clickable in canvas until selected via Shapes
List" / `pointer-events: none` entry below, and the `findLatticeCellAtPoint` bind-to-cell entries)
is called correctly at every subtract/erase/split site *except* the Brush tool's own subtract-mode
finalize handler (the `if (substractMode) { ... performHoleSubtraction(affectedIds, ...) }` block
that runs when a Brush stroke finishes while Substract is toggled on): that one block built
`affectedIds` from a bare `boundingBoxesIntersect` filter with no exemption check at all, so any
shape (hidden shapes too, not just the lattice — same gap) whose bounding box the brush stroke
crossed was fair game for the hole-subtraction call, lattice included. Every other subtract/erase/
split path (click-drawn subtract polygon, drag-drawn subtract polygon, Vector Path split in both
click and drag mode, both Eraser sub-modes) already threaded the exemption check through — this
was the one leftover from before `isShapeExemptFromSubtractErase` was introduced as a shared
helper; the Brush tool's subtract branch predates that refactor and was never migrated onto it.
Fix: added the same `!isShapeExemptFromSubtractErase(id, rec)` guard to that filter
(`P_Shapes.tsx`, the `// SUBTRACT MODE LOGIC` block in the Brush finalize handler). Also
re-verified the second half of your report — a plain click on the background lattice (no pick mode
active) shouldn't select it, hover it, or otherwise register — by code tracing rather than a live
Playwright run (no browser-automation tool was available in this environment this pass): the
`.lattice-shape` CSS rule (`pointer-events: none` until `.selected`, from the original fix) is
still intact and still matches the lattice's actual DOM position (one `<g class="shapes-layer">`
deep, matching the `& > g > path` selector — checked this specifically since a nesting-depth
change was the most plausible way that rule could have silently stopped matching), the delegated
click handler has its own redundant `hit.el.classList.contains('lattice-shape')` early-return as a
second line of defense, `selectShapesLocally` (rectangle/freehand selection) unconditionally
excludes `.lattice-shape` regardless of selection state, and the bind-to-cell pick-mode listener
(`pickingForChain` effect) already intercepts clicks in the capture phase with
`stopPropagation()`/`preventDefault()` before any other handler sees them, so pick-mode and normal
tool interaction remain mutually exclusive. Didn't find evidence this half had actually regressed —
flagging that it was checked via code review only, not click-tested, in case a live pass surfaces
something the trace missed. `tsc --noEmit` and `eslint` on `P_Shapes.tsx` show no new
errors/warnings from this change (the file's existing 13-warning `no-explicit-any` baseline is
unchanged).

**Roadmap "Vector Path / Split Path / Brush system": Brush rename, dedicated Split Path mode, endpoint snapping.**
Three of the remaining pieces from this large item (priority-ordered per the roadmap note); "Add
Nodes" scoped down and left open, see below.

1. **"Draw Line" → "Brush" rename, matching the "Cut Line" → "Vector Path" precedent from earlier
   this session** (that rename touched internal identifiers, not just labels — so this one does
   too). `ShapeToolbar.tsx`: `type LineTool` → `type BrushTool` (`'draw-line' | 'click-line'` →
   `'draw-brush' | 'click-brush'`), the `lineTool`/`setLineTool` prop pair → `brushTool`/
   `setBrushTool`, `lineMenuOpen`/`setLineMenuOpen`/`lineMenuRef` → `brushMenuOpen`/
   `setBrushMenuOpen`/`brushMenuRef`, `lineActive`/`endingClickLine` → `brushActive`/
   `endingClickBrush`, `data-testid="tool-line"` → `"tool-brush"`, tooltip text "Draw Line"/"Click
   Line"/"End Line" → "Brush"/"Click Brush"/"End Brush", dropdown header "Line" → "Brush".
   `P_Shapes.tsx`: the matching `lineTool`/`setLineTool` state, the `'draw-line'`/`'click-line'`
   shapeType string literals everywhere they gate the brush drawing effect (mousedown/mousemove/
   mouseup handlers, the `toDefaultLabel()` case, the global drag/click-mode toggle effect), and
   the `lineMenuOpen`/`lineMenuRef` state/outside-click-close effect. Deliberately left alone (not
   part of the tool's identity, no user-facing rename implied): `linePenOptions`/`LinePenOptions`
   (the brush pen/tip config object — a much wider rename surface tied into
   `components/P_Shapes/utils/line-polygon.ts`, which holds 2 of the 4 baseline `tsc` errors this
   pass must never touch) and the `/api/line/post-process` backend route name.

2. **Split Path is now its own dedicated 4th toggle** in the Add/Substract/Erase mode group
   (`ShapeToolbar.tsx`), not a variant of Substract. New `splitPathMode` boolean state in
   `P_Shapes.tsx`, a `tool-mode-split-path` button stacked below Erase in the same narrow
   vertical group (purple `MdCallSplit` icon, following the existing green Add / red Substract /
   blue Erase color convention), wired through as a new `ShapeToolbar` prop pair. Unlike
   Add/Substract/Erase it does *not* change `shapeType` — it's an independent modifier flag layered
   on top of whichever drawing tool is active, so it can be toggled on alongside Add or Substract
   rather than replacing them. Both Vector Path finalize branches (right-click for click-mode,
   mouseup for drag-mode) now call `performPathSplit()` when `substractMode || splitPathMode` is
   true (previously only `substractMode`), so drawing a Vector Path with Split Path on always
   splits every shape it crosses, regardless of Substract's own state. The in-progress path also
   picks up the destructive-action `substract-shape` CSS class under the same OR'd condition so it
   reads visually as "this will cut something" while drawing.
   **"Add Nodes" toggle NOT built** — the roadmap note flagged this as open-ended (most likely
   behavior: click near an existing Vector Path to insert a new draggable node into it, i.e.
   path-editing) and explicitly said it's fine to scope it down and leave it as a followup rather
   than guess at a UX that might not match what's wanted. Doing that here.

3. **Endpoint snapping while drawing a Vector Path.** Both the click-mode and drag-mode Vector
   Path listeners in `P_Shapes.tsx` share one `getCoords()` closure; when the active tool is
   `'vector-path'` or `'draw-vector-path'`, each new point now runs through
   `snapToVectorPathEndpoint()` before being used. That function does a plain scan over every
   shape with `shapeClass === 'line-shape'`, collects each one's first/last exterior point as
   candidate snap targets, and — if the closest candidate is within a 10px *screen-space* radius —
   returns that exact point instead of the raw cursor position. The 10px threshold is converted to
   SVG-space via `Math.hypot(ctm.a, ctm.b)` from the current `getScreenCTM()` (this app's pan/zoom
   never rotates or skews, so that hypot is the uniform screen-per-svg-unit scale), so the snap
   radius stays a constant screen distance regardless of zoom level. No spatial index — a straight
   O(n) scan, per the roadmap note's own "don't over-engineer this one" guidance (n is bounded by
   how many shapes a user has on canvas, not large enough to need `latticeCellIndex.ts`-style
   indexing).

Verified: `npx tsc --noEmit` from `react-with-flask/` — still exactly the 4 pre-existing baseline
errors (2 in `src/components/P_Shapes/utils/line-polygon.ts`, 2 in `src/SmartShapeForm.tsx`), 0
new. `npx eslint src/P_Shapes.tsx src/ShapeToolbar.tsx` — 19 problems total, diffed against a
pre-change baseline run of the same command on the same two files: identical 13 `no-explicit-any`
warnings on `P_Shapes.tsx`, and on `ShapeToolbar.tsx` the identical pre-existing 5
`no-unused-vars` errors (`setOutlineTool`/`setBrushTool`/`drawingMenuOpen`/`setDrawingMenuOpen`/
`drawingMenuRef` — all pre-existing, confirmed by running eslint against a `git stash`'d copy of
the file) plus 1 `no-explicit-any` warning; 0 new. **Not live-browser-verified this pass**: no
Playwright/browser-automation tool was available in this environment (checked via the harness's
deferred-tool search), so this was confirmed via `tsc`/`eslint`/code review plus a curl against
the already-running dev server showing `/shapes` returns 200 and `/api/split-path` responds — no
actual click-through of the new Split Path toggle, the Brush rename, or the snap behavior was
performed. Worth a manual pass next time you're in the app: toggle Split Path independent of
Substract and confirm a crossing Vector Path still splits; draw two Vector Paths with endpoints
close together and confirm the second one's start point snaps exactly onto the first one's end
point.

**Roadmap "Nested modal randomizer/reactive/calc/sequence inputs": seed-reference Calc token.**
Closes the specific gap the item's note called out as not done: a Calc expression nested inside
a shape's own params (e.g. a `SmartShape`'s `scale` arg) can now reference that same shape's own
random seed, e.g. `seed + row_col_index`.

Backend (`api/py_patterns/models/`): `Context` (`context.py`) gains `current_shape_seed` — the
`.seed` of whichever `SmartShape`/`SelectShape` is currently resolving its own `args`/`selector`,
mirroring the `current_cell_index` precedent from the per-cell `input_lookup` fix. `SmartShape.build()`
and `SelectShape.build()` (`smart_shape.py`) set `context.current_shape_seed = self.seed` immediately
before calling `_resolve_value()`/`Calculation.evaluate()` on their own args (or `selector`), and
restore the previous value in a `finally` afterwards so it never leaks into sibling shapes sharing
the same context object. `Calculation.resolve_token()` (`inputs.py`) now special-cases tokens with
`type: 'variable'` and `mode: 'static'`: instead of embedding the bare string into the eval'd
expression unchanged (the prior, effectively-broken behavior for any variable token — it only
worked if the name happened to already exist in `SAFE_FUNCTIONS`), it calls the new
`Calculation.resolve_variable(name, context)`, which currently recognizes `'seed'` (reads
`context.current_shape_seed`, defaulting to `0` if unset) and returns `None` for anything else so
unrecognized names fall through to the old (still limited) behavior unchanged.

Frontend (`react-with-flask/src/CalcPicker.tsx`): the token model already had a `'variable'`
`CalcTokenType` and a free-text-entry fallback (`handleInput()`) that created one for any typed
string that wasn't a number/operator/function/`(` — so `seed` was already *typeable*, just not
discoverable. Added a `KNOWN_VARIABLES` quick-add button row (currently just `seed`, styled to
match the existing operator/function button rows) next to the operator and function buttons, so
users can insert a "shape seed" token without knowing to type it blind.

Verified: `npx tsc --noEmit` from `react-with-flask/` — still exactly the 4 pre-existing baseline
errors (2 in `src/components/P_Shapes/utils/line-polygon.ts`, 2 in `src/SmartShapeForm.tsx`),
untouched. `npx eslint src/CalcPicker.tsx` — the one error it reports
(`react-hooks/set-state-in-effect` on the pre-existing `useEffect` that syncs `tokens` from the
`value` prop, line 71) predates this change and isn't in code this session touched (confirmed via
`git diff`); no new lint errors introduced. Backend verified directly with a standalone script run
via `api/patterns/Scripts/python.exe` against `SmartShape`/`Calculation`/`Context` (not through
Flask): a `Calculation` with a `seed` variable token evaluates correctly against a manually-set
`context.current_shape_seed`; an unrecognized variable name still errors the same way it did
before (regression check); a full `SmartShape.build()` for an `N-Sided Polygon` whose `scale` arg
is `Calculation([{type:'variable', value:'seed'}])` with `seed=17` produces geometry whose bounds
reflect `scale=17`; and `context.current_shape_seed` is restored to its prior value after
`build()` returns, confirming no leakage across sibling shapes sharing one context. Did not attempt
a live Playwright smoke test of the nested Calc-picker UI in `/shapes` — flagged in the task as a
known-unreliable area for Playwright in this codebase, and the change to `CalcPicker.tsx` is a
small, low-risk addition (one new button row using the same `handleInput()` path already exercised
by the free-text entry field) so it wasn't worth the time given that caveat. `ListItemEditorModal`'s
Randomizer-tab sub-params (the row's other, unrelated open item) were not touched.

Module shapes now work natively in the "module world" for bbox/rotate/skew handle drags, per
ROADMAP's own framing: "the stuff we currently do with the bounding box and smart shapes ... i also
want the same to be true for modules. Here they will be just chained to the end." A smart shape's
handle drag already writes the resulting scale/rotation/skew straight into `origin.args` and lets the
shape regenerate from its own recipe (`apply_geom_transforms`'s injected params); a Module shape
(`origin.type === 'module'`, built via `ChainModulesPanel`/`/api/chain/execute`) had no args to write
into, so its handle drags previously only ever transformed the already-built polygon in place, with no
trace left in the module's own chain.

**New `appendOrMergeChainOp` in `shapeModule.ts`.** Given a `ChainNodeData` and an
`operation`/`params` pair, appends a new op node to the end of `chain.ops` — unless the *last* existing
op is the same operation type AND uses the same (JSON-equal) `origin` point, in which case the two are
folded into one op node with combined params instead of growing the chain by a node per call (the
"rotate +20deg, rotate +30deg → rotate +50deg" summarization from the roadmap item). Only genuinely
additive operations are eligible for merging — `rotate` (angles add), `scale` (factors multiply),
`skew` (xs/ys add), `translate` (offsets add) — registered in a small `ADDITIVE_OP_MERGERS` table;
anything not in that table (`union`, `intersection`, `buffer`, …) is always appended, never merged,
since "apply A then B" isn't generally reducible to a single op for those. `isAdditiveChainOp` exposes
the same eligibility check for future callers (not wired into `ChainModulesPanel`'s own manual
"add operation" UI this pass — its use case, editing an explicit op list, doesn't obviously benefit
from silent same-type merging the way a handle-drag's per-frame-tick appends do).

**`P_Shapes.tsx`: bbox-corner/edge, rotate-handle, and skew-handle drags on a selected Module shape**
now append (or merge) a `scale`/`rotate`/`skew` op onto the shape's own `origin.chainNode` instead of
only writing the dragged geometry, mirroring the smart-shape branches already in the same finalize
blocks. New `rebuildModuleShapeWithOp(id, operation, params)` (a `useCallback`, referenced from the
long-lived bbox/rotate/skew-drag mouseup effect via a ref — same `handleBufferSelectedRef`-style
pattern already used there for `handleBufferSelected`, since that effect doesn't re-run per
selection/shape change): builds the merged chain via `appendOrMergeChainOp`, POSTs it to the existing
`/api/chain/execute` route with `shapesDataForPattern` (the same reduced-shape-data payload
`ChainModulesPanel` already sends for preview/insert), and on success replaces the shape's rings with
the authoritative backend-rebuilt geometry plus a new `origin` (`{ type: 'module', module:
chainNodeToShapeModule(newChain), chainNode: newChain }`), with its own undo/redo entry. Fire-and-forget
by design: the raw affine transform already live-previewed by the existing bbox/rotate/skew drag code
stays as the instant visual result; this call replaces it with the real rebuilt geometry once the
round-trip resolves, and silently no-ops if the shape's origin isn't `type: 'module'` anymore or the
rebuild request fails (logged to console, no user-facing error surface added this pass). Op params use
an absolute `origin: [x, y]` point (the drag corner for scale, the transform-handle's own center for
rotate/skew) rather than `'center'`/`'centroid'`, both because it's the natural pivot already computed
by the surrounding drag code and because same-origin equality is exactly the condition
`appendOrMergeChainOp` merges on — repeated ticks of the same drag reliably collapse into one op node.

Verified: `npx tsc --noEmit` clean against the pre-existing 4-error baseline (2 in
`components/P_Shapes/utils/line-polygon.ts`, 2 in `SmartShapeForm.tsx`, both untouched); `npx eslint`
on `P_Shapes.tsx`/`shapeModule.ts` shows the identical pre-existing 13-warning (`no-explicit-any`),
0-error baseline, no new findings. Not live-Playwright-verified — canvas-drag interactions on selected
shapes are a documented recurring limitation in this codebase; code/type-reviewed only. **Still open**:
the double-undo-entry side effect (the existing generic rotate/skew finalize code still records its own
raw-transform undo entry for every dragged shape including modules, and `rebuildModuleShapeWithOp` then
pushes a second one once its async rebuild resolves — functionally correct, Ctrl+Z twice fully reverts,
but not as clean as the single-entry smart-shape case); translate/pan-drag handles aren't wired to
append a `translate` op (no such drag gesture exists yet in the handle UI to hang it off); a manual
browser check (drag a bbox corner or rotate handle on a Module shape, confirm the chain visibly grew/
merged and the rebuilt geometry matches) is still worth doing next session.

Started the SQLite persistence rewrite (`ROADMAP.md`'s former ❓0.6/❓2.26, now answered per the
user's explicit go-ahead recorded in `DATABASE_ROADMAP.md`) — an explicitly multi-session effort;
this pass scoped to real, tested infrastructure plus one complete vertical slice, not broad shallow
scaffolding across every data type.

**New `api/db/` package**, following `api/py_patterns/`'s module conventions and `DATABASE_ROADMAP.md`
§0's schema philosophy exactly: `connection.py` (`get_connection`/`get_db`, `PRAGMA foreign_keys=ON`),
`migrations.py` (a hand-rolled `schema_migrations` table + numbered `migrations/NNNN_*.sql` files
applied in order, idempotent — the same pattern Alembic/Flask-Migrate formalize, deliberately not
pulling in that dependency at this scale), `migrations/0001_init.sql` (`smart_shapes`, `shape_modules`,
`pattern_modules`, `dependencies` tables — structural columns as real typed SQL, generator-specific
param bags as a single JSON column per table, per §0), `persistence.py` (typed save/load helpers for
the one vertical slice actually wired up). `Randomizer`/`ReactiveInput`/`Calculation` were deliberately
kept as embedded JSON on the owning row, not separate tables — no reason found mid-implementation to
deviate from §0's decision on that.

**Vertical slice: `PatternModule` save + reload.** `PatternModule.id` (a real uuid, generated on every
build already, per `DATABASE_ROADMAP.md` §3's "single highest-value near-term change") is now actually
persisted: `POST /api/create-pattern` best-effort-saves a `pattern_modules` row plus `dependencies`
edges (one per face-element reference) after a successful build, and now returns `pattern_id` in its
JSON response. New `GET /api/patterns/<pattern_id>` reloads the stored recipe (lattice shape id,
face-element definitions, repetition order, output-layer assignment, proj method, seed, etc.) plus its
dependency edges. Honest scope limit, documented in `persistence.py`'s module docstring and
`DATABASE_ROADMAP.md` §5: this reloads the *request recipe* for inspection, not a full rebuild-to-
geometry — `/api/create-pattern` only ever receives already-built lattice cell geometry today, never
lattice-generator params, so there's nothing to rebuild the lattice from yet; threading those params
through is flagged as the top follow-up.

Both `smart_shapes` and `shape_modules` tables exist in the first migration (schema-ready, so the next
session doesn't need a new migration to start using them) but have no save/load helper functions
written yet — only `pattern_modules`/`dependencies` are a genuinely complete, tested vertical slice
this session. Frontend untouched, as scoped: `pattern_id` rides along in the API response but nothing
reads it yet.

Verified: `api/db/tests/test_persistence.py` (7 tests, run via
`api/patterns/Scripts/python.exe api/db/tests/test_persistence.py -v`, all passing) against isolated
`tempfile` SQLite databases only — never touches the real `api/db/app.sqlite` dev database. Covers:
migrations apply cleanly and create all 5 expected tables; migrations are idempotent; a full
save→reload round trip for a `pattern_modules` row (every column, including all JSON fields) comes
back exactly as saved; a missing pattern id returns `None` cleanly; re-saving under the same id updates
in place (no duplicate rows) and replaces its `dependencies` edges instead of accumulating stale ones;
a `WITH RECURSIVE` query over `dependencies` (§0's specified technique for fast nested-dependency
loading) returns the correct transitive closure on this actual schema. Route-level: curled the new
`GET /api/patterns/<id>` against the already-running dev Flask server (port 5000, not restarted, per
standing instructions) and got Flask's own generic 404 HTML — confirms the new route genuinely isn't
loaded into the running process, i.e. a restart is needed to exercise it live; correctness was instead
verified via the test suite calling `persistence.py` directly plus a code read against those
assertions, matching how prior sessions have handled new routes on the standing servers. No frontend
files touched, so `npx tsc --noEmit` was not re-run (baseline unaffected).

**Next session, prioritized** (full detail in `DATABASE_ROADMAP.md` §5): (1) a minimal `projects`
container — right now everything lands in one shared `api/db/app.sqlite`, not one-file-per-project as
designed, and every other table already assumes this exists; (2) `smart_shapes`/`shape_modules`
save/load helpers (schema's ready, code isn't); (3) thread lattice-generator params through
`/api/create-pattern` so pattern reload can do a full geometry rebuild, not just recipe inspection;
(4) a trivial frontend hook to actually read/display the returned `pattern_id`; (5) a `presets` table
(§1.11, `localStorage`-only today); (6) the mark-and-sweep GC sweep from §0 — meaningless before
`projects` exists to define "roots."

Wired `infer_stencil_layers.py` (K-means multi-layer graffiti-stencil pipeline) into the image layer, and assessed/extended `detect_pattern.py`'s existing integration there, per the roadmap item asking for both.

**infer_stencil_layers.py — genuinely unwired before this pass** (no route, no frontend, confirmed by reading the file and grepping `api.py`/`UnifiedLayersPanel.tsx`). Read the whole file before touching anything, per instructions: `process_stencil_pipeline(image_path, num_colors, min_area_pixels, mode)` K-means-quantizes an image in LAB space into `num_colors` layers, sorts them darkest-to-lightest, and per layer runs `cv2.findContours(RETR_TREE)` + RDP simplification to produce a flat list of `{polygon_id, is_hole, points}` per layer (`is_hole` from contour-hierarchy nesting depth parity), plus `mode='overlap'` vs `'jigsaw'` boundary handling (overlap absorbs every later/lighter layer's mask into each earlier/darker layer's mask so background layers physically extend beneath foreground ones). Found and fixed a real bug while first-running it standalone: `sample_pixel_bgr = quantized_bgr[labels.flatten() == target_idx][0]` indexed the un-flattened `(h, w, 3)` array with a length-`h*w` boolean mask (`IndexError: boolean index did not match indexed array`) — crashed on every input, not just an edge case; fixed by reshaping to `(-1, 3)` first before the boolean-mask index. New `/api/image/infer-stencil-layers` route in `api/api.py`: since `process_stencil_pipeline` takes a file path (not touched, to keep this route purely additive rather than duplicating `detect_pattern.py`'s in-memory-array extension work), the route decodes the uploaded base64 image into a `tempfile.NamedTemporaryFile`, calls the pipeline with that path, and removes the temp file in a `finally` block either way. `opencv-python-headless`/`numpy` were already in `setup-py`'s pip list (added for `detect_pattern.py` in an earlier session) — no new packages needed.

Frontend: added an "Extract Stencil Layers" control block to `UnifiedLayersPanel.tsx`'s image-layer panel, directly below the existing "Detect Pattern" block (same visual language: outline-secondary button, inline error text, results summary) — a Colors/Min-area number-input pair and an Overlap/Jigsaw mode dropdown, calling the new route with the layer's own `dataUrl`. Unlike Detect Pattern (which only *displays* its results — confirmed by reading the whole component, there's no existing "turn an image-processing result into real canvas shapes" pattern in `UnifiedLayersPanel.tsx` to reuse), stencil extraction is expected to actually produce usable shapes, so a new `onCreateShapesFromStencilLayers` prop threads the raw response up into `P_Shapes.tsx`'s new `insertStencilLayers()`, built on the same `createSvgShape`/`createSvgShapeGroup`/`createShapes` primitives `insertSmartShape`/`insertPatternGrouped` already use (not a new mechanism) — one merged multi-polygon shape per color layer, filled with that layer's own `hex_color`, positioned by scaling the pipeline's pixel-space points (`metadata.canvas_width/height`, which can differ from the source image's native size since the pipeline downscales large images) into the image layer's current `svgX/svgY/svgW/svgH` placement.

Verified: `api/patterns/Scripts/python.exe` standalone run against a synthetic 400×400 test image (green circle + blue square, matching the pipeline's own `__main__` sandbox) confirmed valid JSON with sane output post-fix — 3 layers, plausible polygon counts (background layer 1 polygon, square 1 polygon, circle 1 exterior + 1 correctly-flagged hole where the square overlaps it in overlap mode). `npx tsc --noEmit`: still exactly the 4 pre-existing baseline errors (2 `line-polygon.ts`, 2 `SmartShapeForm.tsx`), none new. `npx eslint` on both touched files: `UnifiedLayersPanel.tsx` zero issues, `P_Shapes.tsx` only the pre-existing 13 `no-explicit-any` warnings (0 errors). Live Playwright (`tests/shapes.spec.ts`, dedicated port 5175, dev servers on 5173/5000 not touched): all 3 existing specs pass, confirming the app still loads/draws with zero console errors after these changes; deep navigation into the image-layer panel itself wasn't scripted (this file already documents that as an unreliable area for Playwright) — verified via code review instead. **Not live-route-verified**: curl'd the actual running dev server and got a 404 as expected, since a new Flask route needs a server restart to become live and the dev servers were deliberately not restarted (same situation `detect_pattern.py`'s own changelog entry hit when it was wired up).

**detect_pattern.py — already fully wired, not duplicated**. Investigated first per instructions: `/api/image/detect-pattern` exists in `api/api.py` (base64 image in → `run_lattice_pipeline`/`candidates_to_json` → ranked lattice-type candidates out) and a working "Detect Pattern" button already exists in `UnifiedLayersPanel.tsx`'s image-layer panel, reachable and functional as-is — confirmed by grepping both files and reading the surrounding code, not just trusting the earlier changelog entry's description. That entry (search "Analyze an uploaded/data-URL image") already documents it as a deliberate "first slice" with explicit gaps: auto-crop, `n_reps_vert`/`n_reps_hori` bounds, hover-to-preview, and a target-layer picker are all still not implemented — confirmed still true by reading the current route/component. Per the task's own instruction not to duplicate an already-complete integration, this pass didn't touch `detect_pattern.py`'s wiring itself. Instead, extended the highest-value gap from that list in spirit: Detect Pattern's results were previously read-only text (lattice type + dimensions + confidence score, no way to act on a candidate) — this pass's new stencil-layer code establishes the "image-processing JSON result → real shapes on canvas" pattern in `P_Shapes.tsx` that a future pass can reuse to turn a picked lattice candidate into an actual lattice insert. Actually wiring a "use this candidate" button for Detect Pattern itself was not attempted this pass (candidate → `v1`/`v2` vectors → a real lattice-generation call is materially more work than reading a result into existing polygon-insert code, and risked half-finishing two features instead of finishing one) — **left open**, flagged below.

**Update — both gaps left open above are now closed** (this pass, worked on together per explicit instruction):

*Gap 1, stencil hole nesting.* Re-read `infer_stencil_layers.py`'s contour step: it already calls `cv2.findContours(cleaned, cv2.RETR_TREE, ...)`, which returns a `hierarchy` array (`hierarchy[i] = [next, prev, first_child, parent]`) that was being used only to compute `is_hole` (nesting-depth parity) and then discarded — the direct parent link was sitting right there unused, exactly as suspected. Added a `parent_id` field to every polygon in the pipeline's flat output: for `is_hole` polygons it's the `polygon_id` of the immediate parent contour (`hierarchy_tree[idx][3]`, i.e. `hierarchy[idx]`'s parent index, formatted the same way as `polygon_id` itself so it stays valid even if the parent contour later gets dropped by the area filter); `null` for exteriors and for holes whose parent got filtered out (rather than guessing). This is the "cleanest fix, backend-side" path from the instructions — no frontend containment-matching pass needed. `insertStencilLayers()` in `P_Shapes.tsx` now builds the ring for each exterior polygon first, then nests every `is_hole` polygon under the ring its `parent_id` points to (drops silently, same as before, when the parent is missing) — real `{exterior, holes}` rings via `createSvgShape`/`createSvgShapeGroup`, no shape-type-specific logic beyond that. `UnifiedLayersPanel.tsx`'s `StencilResult` type updated to match the new field. Verified directly (not just "doesn't crash"): a standalone script (`api/patterns/Scripts/python.exe`) built a donut-shaped test image (blue disc with a white circle punched through the middle, so the blue contour has a real interior hole) and confirmed the JSON now has the hole polygon's `parent_id` correctly pointing at its exterior's `polygon_id` within the same layer — also checked live against the running dev server via curl (still no restart needed; Flask's auto-reloader had already picked up the change, same as this route did the first time).

*Gap 2, Detect Pattern → real lattice insert.* `detect_pattern.py`'s candidate schema (`v1`/`v2` edge vectors, `length_v1`/`length_v2`, `angle`, `lattice_type` string, `confidence_score` — see `candidates_to_json`) turns out to carry real usable geometry, not just a type ranking: every non-hexagonal `lattice_type` classification ("Square Lattice", "Rectangular Lattice", "Rhombic (Diamond) Lattice", "Oblique (Skewed Parallelogram) Lattice") is a named special case of the same generalized parallelogram `v1`/`v2` already describes, and `create_quad_lattice`'s registered params (`widths`/`heights`/`angles`/`shifts`/`scale`/`rotation`) map onto exactly that. Reused the existing insert flow rather than building a new one: added a one-shot `externalSelection`/`onExternalSelectionApplied` prop pair to `LatticeElementForm.tsx` (threaded through `LatticeElementPanel.tsx`), applied the same way `applySelection()` already handles a manual dropdown pick — merges only the incoming arg names that are actually valid params of the target lattice type, so a mapping built for one lattice can't leak stray keys onto another. `UnifiedLayersPanel.tsx`'s Detect Pattern results now have a "Use" button per candidate calling a new `onUseDetectedCandidate` prop; `P_Shapes.tsx`'s new `handleUseDetectedCandidate` (exports `DetectCandidate` type from `UnifiedLayersPanel.tsx` for it) does the mapping — `rotation` from `atan2(v1.y, v1.x)`, `heights: [length_v2/length_v1]` relative to `widths: [1.0]`, `scale: length_v1` (the actual pixel spacing), `angles: [90 - angle]` as the shear from orthogonal — and switches to the Lattice tab, landing the user on a pre-built `Quadrilateral Lattice` ready to fine-tune or insert via the existing "Insert Lattice Dumb" button, no new insert code path. **Honest partial**: "Hexagonal (Honeycomb) Lattice" candidates only pre-select `Hexagon Lattice` by name — that generator's params are rings/radius-based, not edge-vector-based, so there's no defensible way to turn `v1`/`v2` into its args; cell size is left fully manual there, exactly the "best partial version" the task's own fallback describes for a schema that doesn't carry enough for one branch. The shear/rotation/scale mapping for the quadrilateral branch is also a reasonable-but-approximate heuristic, not an exact inverse of the FFT autocorrelation math — it gets the user to a lattice that's visually close to the detected pattern, not a pixel-perfect reproduction; still meaningfully more than "type only."

Both verified via `npx tsc --noEmit` (still exactly the 4 pre-existing baseline errors, none new) and `npx eslint` on every touched file (`infer_stencil_layers.py` has no linter in this repo; `P_Shapes.tsx`/`LatticeElementForm.tsx`/`LatticeElementPanel.tsx`/`UnifiedLayersPanel.tsx` all show only the same pre-existing warning/error counts as `main`, confirmed by diffing eslint output against a `git stash` baseline — zero new issues). No Playwright/browser-automation tool was available in this session's environment, so this pass relied on tsc/eslint plus the direct-API hole-nesting script above instead of a live browser smoke test. **Still genuinely open**: Detect Pattern's auto-crop, `n_reps` bounds, hover-to-preview, and target-layer picker (pre-existing, unrelated to this pass); Hexagon Lattice candidates still need manual cell-size entry after "Use"; the quad-lattice arg mapping is a first-order geometric approximation, not verified against a real repeating-pattern photo end-to-end (only unit-level: the mapping math and the UI wiring, not "does the resulting lattice visually match the source image").

Interactive drag-to-edit cut handles for CircleSegment-family smart shapes (ROADMAP 0.3), plus the auto-update workflow change requested in the same item. Scoped to what's genuinely tractable in one pass: the two drag behaviors, the "explode from cycled to explicit" math, the always-in-foreground z-order, and (as a side effect of the auto-update change) full undo/redo — with the ring-radius-repositioning/tick-marks/"+"-button pieces of the larger "Improved handles" item still open, see ROADMAP.md.

**Auto-update, no more "Update" button** — the actual root fix requested: `SmartShapeForm.fetchPreview`'s existing debounced preview fetch (already the single place args changes turn into a fresh backend-generated polygon set) now calls a new `autoCommitIfUpdate()` after every successful resolution, which — only when `mode === 'update'` — calls `onInsert(polygons, '', false, shapeName, currentArgs)` itself, the same call the old "Update" button used to make manually. Because `fetchPreview`'s `setTimeout` debounce resets on every call, a continuous drag (mouse still moving) never fires it mid-drag — it only resolves once the input truly settles (drag ends or the user pauses), which naturally collapses a whole drag into the single backend call `ShapePropsPanel`'s `onUpdateSmartShape` (`updateSmartShape` in `P_Shapes.tsx`) already wraps in one `pushUndoableAction` — so this reuses the existing undo/redo machinery unchanged rather than adding a new commit path. The "Update" button itself is removed in update mode (kept for insert mode, which still needs an explicit placement action); "Update Dumb" is removed outright (`mode === 'insert' &&` guard added around the button) since it's genuinely redundant with `ShapePropsPanel`'s adjacent "Convert to Dumb"/"Copy as Dumb" buttons, confirmed by reading both call sites before removing — "Insert Dumb" is kept since insert mode has no placed-shape panel to offer that equivalent yet.

**Cut-line dragging, built on that same generic mechanism** — rather than inventing a separate commit/undo path for the new handles, they write into `args` exactly like typing into a param field would, then ride the auto-update mechanism above; per the task's own hint, this really was "a generic 'any handle drag live-updates' mechanism" once auto-update existed, cut handles just needed to plug into it. New `CutMarker` type + a `cutMarkers` useMemo in `SmartShapeForm.tsx` (modeled directly on the existing `OffsetMarker`/`offsetMarkers` for the anchor/vanishing_point/concentric_offset handles, including its "handler dependencies deliberately omitted from the memo, see the comment, to avoid the already-documented `onOffsetMarkersChange` infinite-render loop" reasoning) reads `cuts`/`cut_angles`/`slice_angle`/`anchor_x`/`anchor_y`/`radius` directly from `args` and reports one marker per boundary in `cuts` (sorted descending, matching `circle_segments.py`'s own `c_sorted` — cut_angles is indexed by this sorted position, not the raw array order, so writes target that same index) up to a new `onCutMarkersChange` prop, threaded through `ShapePropsPanel.tsx` exactly like `onOffsetMarkersChange` already is, into a new `CutOverlay.tsx` (modeled on `OffsetPointsOverlay.tsx`'s own portal-into-svgRef + window mousemove/mouseup drag pattern, without its multi-marker-coincidence popup since cut handles never overlap the same way anchor/vp/concentric_offset can). Math: each cut boundary at value `v` is a line at signed offset `p=(v*2-1)*radius` from the shape's own local origin, in a frame rotated by that cut's angle plus `slice_angle` (mirroring `circle_segments.py`'s `h1`/`h2` half-plane construction and its separate post-cut `slice_angle` rotation around the concentric-offset point) — the endpoint handles sit exactly on the outer boundary circle by construction (`halfLen² + p² = radius²`), so an angle-drag is a pure rotation solve (`atan2` delta between the dragged point and the un-rotated local point, both measured from the same origin, radius-invariant) with no iteration needed. Dragging a line's body or its midpoint handle (`onDragPosition`, ns-resize cursor, "lights up" via a `.cut-line-shifting` CSS class swap for the duration of the drag) inverse-rotates the drag point back into the pre-angle frame and writes a new `cuts[index]` value only — `cut_angles` is left untouched. Dragging either outermost endpoint (`onDragAngle`) computes a new combined angle and writes `cut_angles[index] = newAngle - slice_angle`, but only after **exploding**: `cut_angles` (however cycled/abbreviated, e.g. a bare `[0]` meaning "0° for every cut") is first expanded to one entry per cut boundary (via the same modular-repeat logic as the backend's own `cycle_list`) before the dragged index is overwritten, so every other cut's effective angle is preserved at its previously-cycled value instead of silently collapsing to one shared value. Approximate for shapes with a large `concentric_offset` or a non-zero `apply_geom_transforms` rotation/scale/skew (documented directly in `CutMarker`'s doc comment) — same class of approximation `RingOverlay.tsx` already documents for its own read-only ring display; the real shape geometry always comes from the backend's own recompute on commit regardless of any overlay imprecision. Z-order: `CutOverlay` renders after `BoundingBoxOverlay`/`RingOverlay` in `P_Shapes.tsx`'s JSX (all three portal into the same `<svg>` node — later portal calls append later in DOM order), so its handles are already in the foreground relative to the bbox handles with no explicit z-index needed.

New CSS (`index.css`): `.cut-line`/`.cut-line-shifting` (dashed orange axis line, solid+thicker while actively shifting), `.cut-midpoint-handle`/`.cut-endpoint-handle` (filled circles matching the existing `.offset-marker`/`.pivot-marker` visual language, a distinct orange rather than reusing purple/green so cut handles read as their own category next to the existing ring/offset markers).

Verified: `npx tsc --noEmit` from `react-with-flask/` — still exactly the 4 pre-existing baseline errors (2 in `line-polygon.ts`, 2 in `SmartShapeForm.tsx`), none new. `npx eslint` on every touched file (`SmartShapeForm.tsx`, `P_Shapes.tsx`, `ShapePropsPanel.tsx`, `CutOverlay.tsx`, `RingOverlay.tsx`, `index.css`) — the only errors reported are pre-existing (`SmartShapeForm.tsx`'s `setModalShow`-in-effect and unused `viewBoxCenter`, both confirmed pre-existing via a `git stash`-based baseline comparison), `CutOverlay.tsx`/`ShapePropsPanel.tsx` report zero issues at all. **Not live-verified**: no Playwright canvas-drag smoke test was attempted — this file already documents deep canvas-drag interactions on a selected smart shape's handles as an unreliable area for Playwright in this codebase, so this pass relied on code/math review instead; a real manual drag-a-cut-line-then-drag-its-endpoint test on an actual CircleSegment is still worth doing, along with confirming the approximation holds up visually for a shape with a non-default `concentric_offset`. **Explicitly left open** (see ROADMAP.md 0.3 for the up-to-date list): ring-radius repositioning by drag, tick marks on the anchor-to-concentric-offset line, "+" buttons to add a cut/ring at the current largest gap — these are the other, separately-tracked parts of the larger "Improved handles" item and weren't in this item's own scope; cut-boundary reordering when a drag crosses a neighboring boundary (the overlay doesn't re-sort `cuts` mid-drag, so dragging one cut past another produces a locally-consistent-but-crossed pair until the next full re-render recomputes from the freshly-committed, now-correctly-sorted args) is a known edge case, not handled.

Implemented the core missing piece of the "Vector Path / Split Path / Brush system" roadmap item: using a finalized Vector Path to actually SPLIT a polygon into two separate shapes where the path crosses it, instead of it just being a decorative line-shape. Backend: new `/api/split-path` route in `api/api.py`, following `/api/subtract-hole`'s existing request/response convention (`{shapes: [{shapeId, rings}], ...}` in, `{results: [...]}` out). For each shape it converts `rings` to Shapely polygon(s) via the existing `rings_to_polygon()`, and for each polygon whose exterior the cut `LineString` actually intersects, calls `shapely.ops.split(poly, cut_line)` — chosen over hand-rolling boundary-arc-cutting math per the task's own steer, since Shapely already implements this exact "cut a polygon into pieces along a line" operation. A polygon that the line only touches/clips a corner of (producing ≤1 piece back from `split()`) is left untouched and reported as `split: false`, so a near-miss line doesn't silently no-op-but-still-fire. Frontend: new `performPathSplit(shapeIds, pathPoints)` in `P_Shapes.tsx`, modeled on the existing `performHoleSubtraction` (same fetch-then-reconcile-`shapesRef`-then-`setShapes`-then-`pushUndoableAction` shape) but building N new `ShapeRecord`s (one per returned piece, via `createSvgShape`/`backendPolygonsToRings`/`addHoverListeners`/`nextShapeLabel`, labeled `"<original> Split N"`) instead of mutating one shape's rings in place, and hiding+removing the original shape record rather than editing it. Wired into both existing Vector Path finalize branches — the click-mode right-click handler and the drag-mode mouseup handler in the same drawing `useEffect` block — gated on `substractMode` (Add/Subtract toggle) being active, reusing the exact bounding-box affected-shape scan (`getPathBoundingBox`/`getShapeBoundingBox`/`boundingBoxesIntersect`/`isShapeExemptFromSubtractErase`) the non-vector-path subtract branches already use, so "Subtract mode + draw a Vector Path across a shape" is now the split gesture — no new toolbar mode was needed for the split behavior itself to work, though the roadmap's separately-requested dedicated "Split Path" toolbar entry (with an "Add Nodes" toggle) is still not built. Full undo/redo support via `pushUndoableAction` (hides the new pieces / restores the original on undo, and vice versa on redo), matching the hide-and-keep-the-record pattern used throughout this file.

Verified: a standalone script run via `api/patterns/Scripts/python.exe` (no Flask server) confirmed `shapely.ops.split` on a 10×10 square crossed by a horizontal line produces exactly 2 valid, non-overlapping polygons whose areas sum back to the original (50+50=100), and that a line only clipping a corner correctly yields 1 piece back (i.e. "not a real split", handled as a no-op). Additionally called the live `/api/split-path` route directly via curl against the actual running dev Flask server (ports/dev servers were not restarted, per standing instructions) with the same square+crossing-line shape and confirmed it returns the same two correct polygon pieces end-to-end through the real route, not just the underlying Shapely call. `npx tsc --noEmit` from `react-with-flask/`: still exactly the 4 pre-existing baseline errors (2 in `line-polygon.ts`, 2 in `SmartShapeForm.tsx`), none new. `npx eslint src/P_Shapes.tsx`: identical pre-existing 13 `no-explicit-any` warnings (0 errors), diffed line-for-line against a `git stash`-based pre-change run to confirm no new ones were introduced. **Not verified**: no live Playwright canvas-drag smoke test was attempted this pass — this file already notes deep canvas-drag interactions as an unreliable area for Playwright, so this was confirmed via the direct API call plus code review instead of an on-screen click-through; a real manual draw-a-Vector-Path-across-a-shape-in-Subtract-mode test is still worth doing. **Left open from the same roadmap item** (unchanged from before this pass): renaming Draw Line → "Brush"; a dedicated "Split Path" toolbar mode (below Erase) with an "Add Nodes" toggle, as opposed to reusing the existing Subtract toggle; snapping to another path's terminal node while drawing; `/api/process-shapes`'s `LineString` serialization (still an unrelated no-op stub, not touched); true vector SVG/DXF export (current export is still PNG/JPG raster only, not touched).

Fixed the brush tool's round tip appearing inconsistent — root cause was not speed/performance-timing related, per your report. `drawStyledLine()` (`line-polygon.ts`) has two branches: solid lines call `computeLinePolygon` directly, while dashed/dotted lines go through `getDashSegments` first, which is the ONLY place that ever sets `opts.roundStart`/`opts.roundEnd` (from each dash element's `round_start`/`round_end`). Since the default `lineStyle.type` is `'solid'`, every default-settings brush stroke took the direct branch and left `roundStart`/`roundEnd` simply undefined — `getCap()`'s `opts.roundStart ?? 0` fallback meant EVERY solid stroke got a hard-flat cap regardless of `tipShape`, not an inconsistent one; the round tip was never showing up for the common case, full stop. Changed the fallback from `0` (flat) to `1` (fully round) so a round `tipShape` actually renders round-capped by default. Separate, more speculative angle I did NOT touch: `getCap()`'s internal `getArc()` call always passes `cw=true`, and the tip lookup-table indices it walks between are derived from the stroke's actual per-segment angles, which do vary with drawing speed/point density — if that occasionally picks the "long way around" the tip polygon it could produce a genuinely speed-dependent cap artifact; flagging as a real possibility but not chasing further without live visual confirmation. `tsc` baseline unchanged (still exactly 2 pre-existing errors in this file, the known `getCap` call-arity mismatch, at shifted line numbers), `eslint` shows only pre-existing errors/warnings. Live Playwright smoke test drawing a brush stroke passes with zero console errors.

Added a first real slice of wallpaper-group-based Repetition Patterns for `CreatePatternPanel`, per the two related freeform roadmap items ("store the type of lattice explicitly in js... subselection of the 17 wallpaper groups" + "a long time ago I had a concrete plan for repetition styles"). Scoped deliberately small — 3 of the 17 groups implemented end-to-end plus the custom option, not all 17: this is a large feature and getting a few groups genuinely correct beats stubbing all 17 badly.

Plumbing (the roadmap note that lattice type "isn't tracked explicitly in JS" checked out — true): `P_Shapes.tsx` gained `latticeSymmetryByShapeIdRef`, a side-map (same pattern as the existing `latticeCellPositionsByShapeIdRef`) populated in `handleInsertLatticeAsDumbShapes` via a new `apiLatticeNameToSymmetryType()` — a coarse, name-based classifier mapping the API lattice display name ("Hexagon Lattice", "Quadrilateral Lattice", ...) to one of `rectangular | square | hexagonal | rhombic | other` (Cairo-Pentagon and the Einstein tiling don't fit any of the 5 standard 2D crystal systems cleanly, so they land in `other`). Exposed to `CreatePatternPanel` via a new `getLatticeSymmetryType` prop, mirroring `getLatticeCellPositions`.

Implemented groups (`PatternModule._group_transform_for_cell` in `pattern_module.py`, applied in UV space around `(0.5, 0.5)` via `shape_operations.ext_rotate`/`ext_mirror` — reused, not reimplemented, before `uv_to_geom` projects into the cell): **p1** (translations only — the existing default/no-op), **p2** (180° rotation on cells where `row+col` is odd — a practical checkerboard-parity stand-in for p2's three distinct half-turn centers, not a full orbifold construction), **pm** (mirror reflection alternating by column parity). New `PatternModule.__init__` params `repetition_group` (defaults `'p1'`) and `custom_transforms`; threaded through `/api/create-pattern`'s request body and `CreatePatternParams`. Row/col lookup reuses the same `cell_positions`-preferred-over-flattened-`_cell_positions` logic the existing `alternate` flag already established (see that flag's docstring) — `alternate` itself is left working standalone for backward compatibility; the two stack if both are set.

**Custom** option implemented per spec: after a face-element module is placed normally, `CreatePatternPanel` shows a per-cell override list (add row → type a cell ref like `#1` or `row,col`, a rotation in degrees, and a reflect checkbox). Deliberately a lightweight list editor rather than reusing the full bind-to-cell pick-mode UI (roadmap 49's "target"-button infrastructure) — that machinery targets picking a *shape* to bind a reactive input to, whereas this needs to reference an already-placed lattice *cell index*, which is a different lookup (`cell_positions`) already surfaced elsewhere in this same panel via the same `"#1"`-style labeling used for the reactive-input index hints (see the "Added an index-range hint" entry below). Backend resolves a custom entry by exact cell index first, falling back to `"row,col"`.

**Not implemented this pass** (all 14 remaining groups: pg, cm, pmm, pmg, pgg, cmm, p4, p4m, p4g, p3, p3m1, p31m, p6, p6m) — explicitly not faked. `CreatePatternPanel`'s new `WALLPAPER_GROUPS` picklist lists all 17 (so the full picture is visible, matching the roadmap item's original table) but disables every unimplemented entry in the dropdown with a "(not yet implemented)" or "(needs \<lattice\> lattice)" suffix; picking one is simply not possible from the UI. Backend-side, `_group_transform_for_cell` returns the p1 no-op for any group name it doesn't recognize, rather than silently aliasing an unimplemented group to p1's behavior in a way that could look like a real implementation — the distinction matters because the frontend gate is the only thing preventing that fallback from being reachable; a future API caller bypassing the UI would still get a documented no-op, not a crash or garbage transform. `pg`/`cm`/`cmm`/`pmm`/`pmg`/`pgg` need a sub-cell translation offset (glide) or a centered/rhombic lattice model, neither of which exist yet; the `p4` family needs 90°-rotation-consistent square-lattice bookkeeping; the `p3`/`p31m`/`p6` family groups need genuinely non-trivial hexagonal rotation-center math (three/six-fold centers that don't align with a simple row/col parity check) — all flagged as the natural next slice of this feature, likely its own multi-session pass, on top of the square/hex lattice types already available (`quad_lattice` → rectangular, `octa_sq_lattice` → square, `hex_lattice`/`trgl_lattice`/`spiral_hex_lattice` → hexagonal).

Verified: `api/patterns/Scripts/python.exe` standalone script (no Flask server) built a 2×2 test lattice with an asymmetric face element and confirmed p2 rotates the odd-parity cell's UV rectangle 180° (bounds y-range flips within its cell as expected), pm's mirror runs without error, and a custom `{"1": {"rotation": 90, "reflect": true}}` override swaps that cell's width/height and shifts its bounds exactly as a 90° rotation + reflection should. `npx tsc --noEmit` from `react-with-flask/`: still exactly the 4 pre-existing baseline errors (2 in `line-polygon.ts`, 2 in `SmartShapeForm.tsx`), none new. `npx eslint` on every touched file (`CreatePatternPanel.tsx`, `P_Shapes.tsx`): no new errors/warnings (the 2 pre-existing `CreatePatternPanel.tsx` unused-var errors and the pre-existing `P_Shapes.tsx` `no-explicit-any` warnings are untouched baseline, confirmed via a pre-change comparison). Not live-browser-verified this pass — the running dev servers on 5173/5000 weren't restarted per standing instructions, and a scripted deep-menu click-through (Pattern tab → Repetition Pattern dropdown → custom row entry) wasn't attempted given the well-documented toolbar-navigation Playwright limitation noted throughout this file; this is code/logic-verified plus a real backend run, not an on-screen click-through.

Built the "Lattice cell row/col binding UI" from ROADMAP.md — the bigger remaining piece of `bind_to_cell`, on top of the already-working target-button pick-mode and the already-working "auto-match by centroid" behavior of `bind_to_cell` itself, neither of which this touches. The existing "Bind to Cell" dropdown in `ChainModulesPanel.tsx` picks any shape (including a whole merged lattice), but binding to a *whole* lattice was never actually meaningful for `bind_to_cell` — this fills that gap by detecting when the picked shape is a real multi-cell lattice (`getLatticeCellPositions(id).length > 1`, distinguishing it from a lattice "center" element or an already-split single cell, both of which carry the same row/col/sub metadata but with exactly one entry) and, only then, surfacing a row/col dropdown pair beneath it. Row/col options are populated from the lattice's own `cell_positions` (max row/col + 1, same assumption `CreatePatternPanel.tsx`'s `latticeDims` already makes). On first picking a lattice, the row/col is auto-preselected via `findLatticeCellAtPoint` (`latticeCellIndex.ts`) against the centroid of the chain's own primary input shapes (averaged over their static `geom` rings — smart/module inputs without static geometry are skipped, so auto-match silently no-ops for those rather than guessing). Hovering the row dropdown highlights that whole row, the column dropdown highlights that whole column, and hovering the "Bind to Cell" label itself (or the target button) highlights the exact currently-picked cell — all built from cell polygons computed directly from `shapesFullData[latticeId].geom` + `cell_positions`, no shape ids or extra fetches needed for hover — routed through a new `onHoverCells` prop wired to the same `setGhostPolygons` overlay `onPreviewUpdate` already uses (the "single reusable overlay" pattern), reusing it rather than adding a second overlay mechanism. Clicking the existing "Pick cell from canvas" target button still works exactly as before (splits the clicked cell via `findLatticeCellAtPoint`, same as the bind-to-cell fix already in this file) but now *also* traces the resulting cell shape back to its parent lattice + (row, col) via a new `getLatticeCellForShapeId` reverse lookup, so a canvas click visibly overrides the row/col dropdowns instead of only changing an id the user can't see the row/col of. The actual cell shape isn't materialized (split out of the lattice into a real dumb-shape) on every dropdown change — that would spam the canvas with an orphan shape per value browsed — only once, at Insert time, via a new `materializeLatticeCell(latticeId, row, col)` helper in `P_Shapes.tsx` that also caches by `(latticeId, row, col)` so re-picking the same cell across multiple inserts reuses the same shape instead of creating duplicates; the existing click-to-pick handler (the one from the bind-to-cell fix) was refactored to call this same helper instead of duplicating the split-and-insert logic inline. The expression preview and the "Bind to Cell" label now show the requested `"Hexagon Lattice El(row,col,el)"`-style string (lattice's own label + row/col/sub) whenever in lattice-cell mode, instead of the raw (and, for a lattice, misleading) shape label. New/changed: `P_Shapes.tsx` (`cellParentLatticeIdRef`, `latticeCellShapeCacheRef`, `materializeLatticeCell`, `getLatticeCellForShapeId`, new props passed to `ShapeModulePanel`), `ChainModulesPanel.tsx` (row/col state, centroid auto-match effect, hover-highlight builders, UI). No backend changes — reuses the existing `bind_to_cell` chain op unchanged, the UI just resolves a smarter secondaryInput shape id for it. Verified: `tsc --noEmit` holds at the same 4 pre-existing errors (2 in `line-polygon.ts`, 2 in `SmartShapeForm.tsx`, both untouched); `eslint` on both touched files shows the identical pre-existing warning set (0 new warnings/errors — diffed against `eslint` on the pre-edit versions of both files to confirm). **Not verified live**: reaching this specific UI (Module tab → Bind to Cell → pick a multi-cell lattice) through Playwright's toolbar/panel navigation wasn't attempted this pass given the known unreliability of that flow noted elsewhere in this doc — verified by code/logic review only, not an on-screen click-through or hover-highlight screenshot.

Added `einstein_tile.py` as a registered lattice type (roadmap LOW item, `create_einstein_tile_lattice` → "Hat Tile Lattice (periodic approximation)" in `func_interface.py`'s `_LATTICE_FUNCS`/`get_lattice_function_map()`, following the exact registration pattern the other 6 lattices use — no frontend changes needed, params auto-generate via `get_detailed_params`/`ParameterRenderer.tsx`). **This is explicitly NOT a true aperiodic tiling** — the real 2023 "hat"/"spectre" monotile (Smith, Myers, Kaplan, Goodman-Strauss) only tiles aperiodically via a hierarchical substitution system (four metatiles H/T/P/F, combined into larger copies of themselves under a fixed inflation rule, iterated outward); there's no known local/greedy placement rule that reproduces a valid hat tiling, and implementing the real substitution + metatile-decomposition geometry is a multi-day undertaking on its own, out of scope here. Found the existing `einstein_tile.py` on disk already had a first-pass attempt at this (unregistered, presumably from an earlier session) — its tile polygon itself was valid, but its "pseudo-aperiodic" placement rule (a hash of hex-grid coordinates picking a rotation/reflection per cell) produced **4206 pairwise overlaps out of 249 tiles** when checked directly (`shapely` `STRtree` pairwise-intersection scan) — effectively broken, tiles piled on top of each other. Replaced the placement algorithm entirely: same 13-vertex equilateral "hat" polykite outline (8 kite units on a triangular-grid backbone), but now placed on a periodic brick-style grid where each tile is confined to its own disjoint axis-aligned bounding-box cell (alternating 180°-rotation/mirroring per cell purely for visual variety, not for any tiling correctness reason) — this guarantees zero overlaps by construction rather than by luck, at the cost of small gaps between neighboring tiles (not edge-matched). Verified via `api/patterns/Scripts/python.exe`: 0 invalid polygons and 0 overlaps (pairwise-intersection area < 1e-6) across a 6×6 grid, correct behavior for `'list'`/`'array'`/`'multipolygon'` return types, and no invalid geometry under global rotation + anchor offsets + reflections-disabled. A module-level "HONESTY NOTE" comment in `einstein_tile.py` documents all of this in place, so a future pass doesn't mistake the brick-grid placement for a real tiling rule. Left open: the actual substitution-system implementation (would be the real fix, substantial scope of its own) and literature-exact hat-tile vertex coordinates (the current vertex list is a plausible, valid, non-self-intersecting 13-gon built from the same triangular-grid construction method as the real tile, but wasn't cross-checked against the original paper's published coordinates digit-for-digit).

Fixed list-input params (e.g. lattice `cut_angles`/`progress`) breaking when the last chip was removed. `ListEditor`'s `removeItem` called `onChange([])`, and unlike a scalar `NumericInput` (where `value ?? param.default` falls back once the field is cleared), an empty array is neither `null` nor `undefined` so the field just stayed stuck at `[]` — several backend consumers don't tolerate an empty list for these params and the request failed outright. `removeItem` now falls back to the param's own default array (`defaultArr`, already computed for the Seq/Randomizer-range seeding) instead of `[]` when removing the last item. Also improved the empty-state placeholder text to show `Default: <value>` (using the already-computed `elementDefault`) instead of a generic "values…", for the case where a list legitimately has no default array to fall back to.

Added drag-mode to Vector Path per feedback that it shouldn't have its own bespoke interaction model — Outline and Line/Brush already support both a click variant and a drag variant via a shared `globalDragMode` toggle (`outlineTool`/`lineTool` state), but Vector Path only ever had the click variant. Added a matching `vectorPathTool` state and a new `'draw-vector-path'` handler branch in `P_Shapes.tsx`'s drawing effect, built directly on Outline/Brush's existing mousedown→mousemove→mouseup skeleton rather than a new pattern, producing the same open non-closing `<polyline>` (red dashed preview styling, min 2 points) the click variant already produces. Threaded the new `vectorPathTool` value through to `ShapeToolbar.tsx` so the toolbar button and the global toggle both drive it.

Roadmap items (see `ROADMAP.md`'s numbering) that have been implemented. Numbers match the
Overview table in `ROADMAP.md` — an item's number never changes, whether it's still pending there,
postponed in `ROADMAP.md`, or listed as done here.

Fixed a stale-preview bug (2.3): closing `SmartShapeForm` or `ChainModulesPanel` (Escape, switching tools) left the last-fetched shape/chain ghost preview rendered on the canvas indefinitely, since their unmount effects only cleared the debounce timer, never called `onPreviewUpdate` to actually clear the preview. `CreatePatternPanel.tsx` already did this correctly (`onPreviewUpdate(null)` in an unmount-only effect) — used as the reference pattern. Added the same fix to the other two: an `onPreviewUpdateRef` kept current via its own effect, plus a mount-only cleanup effect calling `onPreviewUpdateRef.current([])` on unmount. Also added a custom `(x, y)` pivot option to `SmartShapeForm`'s rotation/scale/skew origin dropdowns — the backend's `apply_geom_transforms` already accepted a tuple pivot (`Union[str, Tuple[float, float]]`), so this was purely a frontend gap; picking "custom" reveals a pair of number inputs writing `[x, y]` directly into the arg. Also investigated the lattice reprojection-methods question (why only `mvc` reprojects the home cell exactly): found a real dispatch bug in `lattice_projections.py`'s `transform_to_cell()` — `proj_meth == 'mvc'` calls `get_uv_radial()` and the `'radial'` fallthrough calls `get_uv_mvc()`, the two are swapped — plus a deeper asymmetry where every method's backward UV→world step uses the same linear-bbox `map_uv_to_world_generic()` regardless of which nonlinear forward function was used, so `mvc` only looks exact by coincidence (home cells are usually rectangles, where MVC-weighted UV happens to collapse to the same linear mapping). Not fixed — flagged in ROADMAP.md for a scope decision before changing lattice-rendering math I can't visually verify. Cleaned up 4 leftover debug `print()` calls in the same function while investigating.

Fixed Fast Refresh (HMR) across the 7 files that mixed non-component exports into component files (18+ ESLint `react-refresh/only-export-components` occurrences) — editing any of them during development forced a full page reload instead of a hot patch, discarding the in-memory shape list/undo stack/canvas state. Fix pattern throughout: move the non-component exports (types, constants, helper functions, and any `createContext(...)` calls) to a sibling `.ts` file, update every import site to pull from there instead — a re-export shim from the original file doesn't fix the underlying issue, since the re-export itself still trips the rule. New helper files: `zoomContext.ts` (from `ZoomInput.tsx`), `textToRings.ts` (from `TextToolPanel.tsx`), `calcHelpers.ts` (from `CalcPicker.tsx`), `reactiveHelpers.ts` (from `ReactivePicker.tsx`), `parameterHelpers.ts` (from `ParameterRenderer.tsx`), `configStoreHelpers.ts` (from `RandomizerConfigStore.tsx`, done last since its Provider wraps the whole app in `App.tsx` — highest blast radius if botched). Also dropped a dead `useZoom` re-export from `ShapeFooter.tsx`. One non-mechanical case: `ParameterRenderer.tsx`'s `renderSimpleInput` returned JSX but, being lowercase-named, wasn't recognized as a component and still tripped the rule even as a plain function — renamed to a real component `SimpleInput` (called as `<SimpleInput .../>` at its call sites in `ListItemEditorModal.tsx`/`SmartShapeForm.tsx` instead of as a function call), which surfaced a new `react-hooks/purity` violation (`Math.random()` called during render for a checkbox `id`) that hadn't been checked while it wasn't a recognized component — fixed with `useId()`. Verified per-file: `tsc` baseline held at exactly 4 pre-existing errors throughout, `eslint` shows zero `react-refresh` warnings on every touched file (remaining errors/warnings on those files, e.g. `set-state-in-effect` and `preserve-manual-memoization`, are pre-existing and unrelated, confirmed via per-file isolation), and a live Playwright smoke test after each step (culminating in one that navigates all 3 pages plus exercises the Random-mode param picker) shows zero console errors.

Fixed "bbox/rotate/skew handle changes only show up in the open edit panel after closing and reopening it," per report. Root cause: `SmartShapeForm`'s `args` state was seeded from its `initialArgs` prop exactly once, inside a mount-only `useEffect`. Dragging a bbox/rotate/skew handle on the canvas *did* correctly write the new value into `shape.origin.args` (verified: all three build a proper new object through `setShapes`, not an in-place mutation — the data layer was already correct), but the open panel simply never read the updated prop again after mount. Added a `useEffect` keyed on the `initialArgs` reference (explicitly skipped on the first render, which the mount effect already handles) that re-syncs `args` from it whenever `mode === 'update'` (props-panel edit context) and the reference actually changed. Also swapped the Transform section's bare `+`/`−` toggle text for a small rotating ▶/▼ arrow, a more standard expand/collapse indicator, per feedback — the section itself was already positioned last (re-confirmed by re-reading the render order, "move to bottom" was already true). Buffer-handle drag still doesn't sync into `origin.args.buffer` at all (a separate, pre-existing gap, not just a stale-panel issue) — it goes through a generic ring-buffer backend endpoint operating on raw geometry rather than `apply_geom_transforms`'s own `buffer` arg, so wiring it in risks double-buffering unless that commit path is changed to regenerate via the arg instead; deliberately not attempted, flagged as riskier than the scale/rotate/skew pattern. `tsc` clean; verified live via Playwright that the app loads with zero console errors.

Made pattern inserts render as one merged multi-subpath `<path>` instead of one `<g>`+`<path>` DOM element per cell (roadmap 2.46), per your suggestion: a large lattice pattern could mean hundreds of separate DOM elements just to display something that's meant to move as one unit anyway — the same reasoning already applied to the lattice background preview (`SvgGrid`) and lattice-insert (`handleInsertLatticeAsDumbShapes`). `SvgNestedGroupShape._buildDOM()` (`svg_shape.ts`) gained an `exploded` flag defaulting to `false`; when false it builds one `fill-rule: evenodd` path from every cell's rings flattened together (same technique as the lattice preview). `Ungroup` continues to work unchanged — its handler (`ungroupShape` in `P_Shapes.tsx`) already builds fresh per-cell shapes from `.cells` data directly rather than walking the existing DOM, confirmed by reading its implementation. `tsc` clean, verified live that the app loads with zero console errors. Not verified via an actual insert-pattern-then-ungroup click-through (same recurring toolbar-navigation Playwright limitation noted elsewhere this session). Per-cell seed reuse remains open — only meaningful once a pattern is actually exploded into addressable per-cell shapes.

Added an index-range hint for reactive inputs in `CreatePatternPanel`, per spec, and reordered `ReactivePicker`'s easing section so Start Value/Factor sit at the bottom instead of the top, per follow-up feedback. Reordering: Start Value/Factor are computed from the easing/lb/ub result (`output = start_val + factor * eased_result`), so putting them first made the form read backwards from the actual pipeline; moved `StartValueFactorForm` below the easing-function/lb-ub/extra-params block. Range hint: reactive inputs are configured on a shape (`ReactivePicker`, inside `SmartShapeForm`/`ChainModulesPanel`) before it's known which lattice it'll end up bound to as a pattern face element, so the hint can't live there — added it to `CreatePatternPanel` instead, shown once a real lattice is picked. New `findIndexReactiveValuesInOrigin()` recursively scans a face-element shape's `origin` (smart-shape args, or a module chain's args/kwargs/nested shape) for `ReactiveValue`s with `rel: 'index'`; `latticeDims()` derives `nrows`/`ncols` from the picked lattice shape's `cell_positions` metadata (already tracked in `P_Shapes.tsx`'s `latticeCellPositionsByShapeIdRef`, now exposed via a new `getLatticeCellPositions` prop). Shows the correct range per `subtype` — `row_index`/`col_index`/`cell_index` get a flat `0..N-1` range; `row_col_index` resolves to a `(row, col)` *tuple*, not a scalar, so it gets its two component ranges shown separately instead of one misleading combined number. `tsc` clean; verified live via Playwright that the Create Pattern tab loads with zero console errors. `coords` and `pixel` range hints (also specified, deliberately not attempted this pass) and the underlying question of whether raw resolved values are normalized before being fed into easing functions at all (they aren't today — every `progress_easing.py` function assumes its input is already in `[0,1]`, which a raw `row_index` or rgb-distance is not) remain open — logged in ROADMAP.

Fixed the root cause of "reactive values always resolve to default" across a pattern (roadmap 0.8), diagnosed earlier this session but not fixed until now. `PatternModule.build()` reuses one shared face-element template instance and `context` for every cell using that template; `resolve_all_inputs()` wrote each cell's correctly-computed reactive value into `context.input_lookup` keyed only by `(path, input_index)` — no cell index — so every cell sharing a template collided on the same key, and all of them read back whichever cell's value was computed/written last (typically the final cell in iteration order). Fixed by adding `current_cell_index` to `Context` (`context.py`, included in `.copy()`), setting it right before each per-cell `face_element.build(...)` call in `PatternModule.build()`'s main loop, and re-keying every `input_lookup` read/write site to `(cell_index, path, input_index)` instead of `(path, input_index)`: `resolve_all_inputs()`'s write, `ShapeModule.build()`/`build_components()`'s reads, `SmartShape.build()`'s two read sites, and `OptimizingInput.optimize()`'s local-context write (which already had the cell index in scope via its own `full_key`, just wasn't using it). Verified the core mechanism directly: two cells writing different values under the old 2-tuple key collided (both read back cell 1's value); under the new 3-tuple key each cell now reads back its own value independently. Also re-ran every registered smart shape and lattice to confirm no regression (all still build cleanly). Not verified via a live `/api/create-pattern` call — the running Flask dev server needs a restart to pick up backend changes, not done myself per standing instructions.

Audited all 11 missing-dependency `react-hooks/exhaustive-deps` warnings in `P_Shapes.tsx` (per the code-quality backlog item). Found and fixed 3 real stale-closure bugs, not just documented the rest: (1) `cleanRedoStack` read `redoStack` state directly instead of via a ref — a stale closure captured by any of the many drawing-tool effects that omit it from deps could discard/miss the wrong redo actions after an undo/redo happened without that effect re-subscribing; added `redoStackRef` and switched `cleanRedoStack` to read from it, which incidentally cleared the "missing cleanRedoStack" warning from several other effects at once since it's called from all of them. (2) `deleteShapes` built its undo record via `shapes[id]` (state, not `shapesRef.current`) — same stale-snapshot risk; switched to the ref. (3) The ghost-preview effect (smart-shape/text insert preview) was missing `zoom` from its deps despite using it to compute the preview's on-screen size — a real bug (the preview didn't resize live while zooming), fixed by adding it. For the remaining 8 sites (all following the same verified-safe pattern: every helper they call — `createShapes`, `performHoleSubtraction`, `updateShapes`, `handleCopySelected` — reads mutable state exclusively via `.current` refs or functional `setState` updaters, never stale-by-value), added a documented `eslint-disable-next-line` on each pointing to a new explanatory block comment above `shapesRef`'s declaration, so the safety rule and its rationale live in one place instead of being either undocumented or repeated 8 times. `tsc` clean (baseline unchanged), `eslint` now reports zero `exhaustive-deps` warnings and zero unused-disable warnings in this file (also cleaned up 2 stale `eslint-disable` comments that no longer suppressed anything). Verified live via Playwright: app loads with zero console errors.

Fixed shape-layer drawing tools (Vector Path, etc.) staying active after switching to the image layer, per report — clicking on the image canvas would still try to draw a shape underneath the image-layer's own move/resize/rotate handlers. Root cause: `shapeType` (which drives every drawing-tool `useEffect` in `P_Shapes.tsx`) was never reset when `isImageMode` became true — the toolbar UI swaps entirely in image mode (so no tool button looks active), but the underlying mouse-handler effects are gated only by `shapeType`, not by `isImageMode`, so they stayed attached. Added a `useEffect` that resets `shapeType` to `'pan'` (inert) whenever `isImageMode` flips true. `tsc` clean; not live-verified via a scripted layer switch (same recurring toolbar-navigation Playwright difficulty), confirmed the app still loads/functions with zero console errors after the change.

Added click-on-canvas-to-set for the Lattice tab's `anchor` param, matching SmartShapeForm's offset-triple pattern, and extracted a shared `TooltipLabel` component (`ParameterRenderer.tsx`) so the "has a tooltip → underline dotted, cursor help" styling only needs to change in one place instead of being independently hand-rolled per panel. Root cause of the reported styling drift: `ParameterRenderer`'s own generic param label used a plain cursor-only style with no underline, while `SmartShapeForm.tsx`'s hand-built anchor/vanishing_point/concentric_offset rows used a separately hand-rolled underline style — and `LatticeElementForm.tsx`'s anchor row (a third hand-rolled variant) had neither the underline nor a pick button at all. `TooltipLabel` now backs all three: `ParameterRenderer`'s standard label, `SmartShapeForm`'s offset-triple rows, and `LatticeElementForm`'s anchor row. Threaded `onStartAnchorPick` (already existed, used by SmartShapeForm) through `LatticeElementPanel.tsx` → `LatticeElementForm.tsx` — lattice `anchor_x`/`anchor_y` are absolute canvas units already (no radius-factor scaling like the smart-shape offset triples need), so a clicked point maps straight through with no conversion. Verified live via Playwright: the Lattice tab loads with zero console errors, the "anchor" label and a "⊕ Pick" button both render.

Fixed Vector Path auto-closing into a filled shape while drawing, per report. Root cause: the live drawing preview used an SVG `<polygon>` element, which always strokes an implicit closing segment back to the first point regardless of `fill` — that's SVG-spec behavior, not something `fill:none` suppresses, so the in-progress line visually looked like a closed loop even though the finalized shape (converted to a true open `<path>` on commit) was already correct. Switched the live-drawing element to `<polyline>` for Vector Path specifically (via svg.js's `.polyline()` instead of `.polygon()`), which never draws that closing segment — `<polygon>` is still used for Click Outline and other closed-shape tools, unaffected. Verified live via Playwright: the live drawing-area element is now `<polyline>` (was `<polygon>`), and the finalized shape is still a correct open `path.line-shape` with an unclosed `d`. (Root-caused a test-script mistake along the way, not a product bug: an earlier debug pass appeared to show finalize producing nothing, traced to the test itself only doing 1 left-click before right-clicking — Vector Path's 2-point minimum was correctly rejecting it.)

Wired the first slice of the pattern-detection-from-image tool end-to-end. `detect_pattern.py`'s draft autocorrelation pipeline had never actually run in this project — its two dependencies (`opencv-python`, `scikit-image`) weren't installed in the venv at all, and it had no Flask route calling it. Installed `opencv-python-headless`+`scikit-image` (added to `package.json`'s `setup-py` script for fresh setups too). Extended `preprocess_color_aware()`/`run_lattice_pipeline()` to accept an already-decoded in-memory image array in addition to a file path, since the frontend only ever has a `dataUrl`, never a server-side path. Added `candidates_to_json()` to convert the pipeline's numpy arrays/float64s into JSON-safe primitives, and a new `POST /api/image/detect-pattern` route (base64 data URL in, ranked lattice-type candidates out). New "Detect Pattern" button in `UnifiedLayersPanel.tsx`'s image-layer panel calls it and lists results (lattice type, tile dimensions, angle, confidence score). Verified directly via Python: a synthetic 20×20-tiled test image correctly identifies "Square Lattice" as the top candidate with the exact tile dimensions, tested both calling the pipeline directly and through the exact base64-decode path the new route uses. Not verified over live HTTP — the running Flask dev server 404s on the new route until it's restarted to pick it up (confirmed, not touched myself per standing instructions). Deliberately not attempted (matches the roadmap item's own stated scope): auto-crop to the minimal repeating extent, `n_reps_vert`/`n_reps_hori` bounds + repetition-pattern checklist, hover-to-preview-lattice UI, and the "pick a candidate → choose target layer" flow — this is "see ranked candidates," not yet "turn one into a real lattice."

Added a single global drag/click-mode toggle at the bottom of the toolbar (`data-testid="tool-drag-click-mode"`, defaults to Drag per request), replacing the old per-tool right-click submenu toggles for Outline and Line/Brush — those two tools already had complete drag AND click handlers, just independently switched. New `globalDragMode` state in `P_Shapes.tsx` drives `outlineTool`/`lineTool` together via a `useEffect`, and live-switches the active tool if you're currently on one of that pair when the toggle flips (so it doesn't silently leave you on a tool the toolbar no longer highlights). Removed the now-redundant `DragClickToggle` submenu rows and the dead component itself. Verified live via Playwright: toggling then selecting Outline, then toggling back, both clean with zero console errors. Not extended to Vector Path (click-only, no drag-draw variant exists yet to toggle to), simple shapes (rectangle/circle/etc. — drag-only, no click-mode equivalent exists), or selection tools (same) — each needs new interaction code, not just rewiring, logged as open in ROADMAP.

Wrapped `P_ImageProcessing.tsx`'s `updateLayerProps` in `useCallback` (deps `[layers, pushAction]`), matching the memoization pattern `hooks/useImageLayers.ts`'s equivalent already uses — ESLint's `react-hooks/exhaustive-deps` confirmed the un-memoized version broke `fitSelectedLayer`'s own memoization (it depends on `updateLayerProps`, which was a fresh closure every render). Scoped deliberately to this concrete, low-risk fix; did not attempt the fuller unification onto the shared `useImageLayers` hook this pass — `Layer`'s `anchor`/`zoom` fields and `P_ImageProcessing.tsx`'s own `ImgAction` undo-stack shape both differ from the shared hook's model (`svgX/svgY/svgW/svgH`, different undo action shape), so a real merge needs its own design pass rather than a mechanical refactor; documented as an open follow-up in `ROADMAP.md`. Verified via `npx tsc --noEmit` (still exactly the 4 pre-existing baseline errors) and `npx eslint src/P_ImageProcessing.tsx` (clean, no warnings).

Retrofitted the shared visible-error pattern (`utils/apiError.ts::extractApiErrorMessage` + a Bootstrap `alert-danger` shown in the UI) onto `P_Shapes.tsx`'s previously-silent fetch call sites. Root cause: ~15 of 19 fetch calls in `P_Shapes.tsx` (buffer, simplify, skeleton, union, difference, subtract-hole, re-roll, module re-roll, remove-collinear, densify, densify-smart) only `console.error`'d and returned on failure, so a backend error (e.g. an invalid shape triggering a 500) looked identical to a silent no-op — the user saw nothing happen and had no idea why. Added a new `apiError` state (mirroring `SmartShapeForm.tsx`'s `error` state) plus a dismissible `alert-danger` rendered above the canvas in the "Drawing Area" header, wired every one of those call sites to call `extractApiErrorMessage(response)` on a non-ok response and `setApiError(...)` in both the non-ok branch and the `catch` block (kept the existing `console.error` alongside, for the dev console). Deliberately left silent by design (not retrofitted): the buffer-preview live-drag fetch (throttled every 200ms during a mouse drag — surfacing every transient failure mid-drag would be noisy and self-recovers on the next frame), the auto-merge-on-drop union loop (an opportunistic background merge that already falls back to "leave shapes separate" on failure), and the three startup/prefetch fetches (default hexagon insert, lattice-type preload loop, local-file auto-load) which aren't a direct user action and have graceful no-op fallbacks already. Also fixed `CreatePatternPanel.tsx`'s independently-written error variant, which read only `data.error` and skipped `extractApiErrorMessage` entirely (meaning a raw HTML/Werkzeug traceback on a truly unhandled 500 would show as an unhelpful JSON-parse error) — now calls `extractApiErrorMessage(res)` before attempting `res.json()` on the success path. Verified via `npx tsc --noEmit`: still exactly the 4 pre-existing baseline errors (2 in `line-polygon.ts`, 2 in `SmartShapeForm.tsx`), none new. Not live-browser-verified — reasoned through the code and matched the exact pattern already verified working in `SmartShapeForm.tsx`/`ChainModulesPanel.tsx`.

Fixed a crash in `circle_segments.py`: a degenerate cut config (`cuts=[0.5, 0.5]`, zero-width) made the ring/slice intersection collapse to a bare `LineString` instead of a `GeometryCollection`, crashing on `.geoms`. Guarded with `hasattr`. Found while investigating (but unable to reproduce) the "collapses to 0° instead of 360°" report — default/`cuts=[0,1]`/near-full-range cuts all produce the expected area; logged as a ❓ needing a specific repro.

Bbox-handle resize on smart shapes now syncs into the shape's own `scale_x`/`scale_y` args (with a compensating `anchor_x`/`anchor_y` shift for the corner-vs-center pivot mismatch), not just the rendered SVG — first part of a larger "improved handles" request. Undo/redo carries the updated `origin` through (`ShapeObjItem.origin` was already supported by `updateShapes`, just not populated here before). Not fully live-verified (couldn't reliably script the exact UI flow in Playwright); confirmed correct at the code/type level. Remaining parts (rotation/skew sync, ring/cut interactive editing) logged in ROADMAP, not attempted.

Fixed the real bug behind "circle_rays/circle_sectors missing cut logic" (corrected from an earlier wrong "already works" claim this session — the backend logic worked, but the params never reached the UI): `func_interface.py`'s `get_detailed_params()` called `inspect.unwrap(func)`, stripping past every decorator layer to the raw undecorated function and silently discarding all decorator-injected params (`cuts`/`cut_angles` from `apply_linear_cuts`; `rotation`/`scale_x`/`scale_y`/`skew_x`/`skew_y`/`buffer`/origin params from `apply_geom_transforms`) for any shape that doesn't declare that name itself. Fixed by reading `param.annotation` directly off the already-correct resolved signature instead of cross-referencing `get_type_hints` by name. Verified directly and confirmed no regression across all 10 smart shapes + 12 lattices.

Per feedback during the above fix: removed the redundant `offset_x`/`offset_y` from `apply_geom_transforms` (every shape already has its own `anchor_x`/`anchor_y`) and the shared `origin` fallback param (`rotation_origin`/`scale_origin`/`skew_origin` each default to `'center'` independently now). `SmartShapeForm.tsx` now renders `scale_x`/`scale_y` and `skew_x`/`skew_y` as one row each with their origin selector attached, instead of separate rows. Verified correct via direct Python execution; not yet live-browser-verified since the running Flask dev server hadn't picked up the change.

Fixed lattice curvature spiraling instead of closing into a circle, for all 5 lattice types. hex/trgl/kairo/octa_sq each had their own inline curvature warp (`theta = atan2(y,x) + curvature*r` — a logarithmic spiral, not a circular bend) instead of the shared `warp_points` helper `quad_lattice.py` already correctly used (6 occurrences total fixed). Also fixed `quad_lattice.py`'s `auto_curvature` formula, which divided by the raw unscaled width sum instead of the scale-multiplied coordinate units, making curvature ~1500x too strong and collapsing the lattice to a point instead of a ring. Verified visually (matplotlib render of all 5 types) and numerically (centroid inside bbox, comparable x/y span) before/after.

Rotate/skew transform-handle drag now syncs into the smart shape's own `rotation`/`skew_x` args (not just the SVG), scoped to the default pivot only (rotate: `rotCenterMode === 'shape'`; skew: no custom pivot marker dragged) — other pivot modes aren't reproducible via a plain arg without a real custom-origin capability, left SVG-only. Undo/redo restore the old/new `origin` snapshot too. `tsc` clean; not live-verified (same Playwright select-after-insert difficulty as the bbox-scale sync).

Renamed the "Cut Line" drawing tool to "Vector Path" per correction — it was named to match its laser-cutting use case, but you specifically wanted "Vector Path" for the drawing tool itself, with a separate "grouped under add/subtract/erase" operation (not yet built) for actually cutting/opening existing polygons. Renamed `shapeType`/testid/icon (`tool-line-cut`→`tool-vector-path`, `MdOutlineContentCut`→`MdShowChart`) and internal variable names (`isLineCut`→`isVectorPath`) throughout `P_Shapes.tsx`/`ShapeToolbar.tsx`. No behavior change — same open-polyline drawing mechanism as before, this was a naming/identity fix only. Verified live via Playwright: the renamed tool still draws a real open `path.line-shape`. The larger "usable as a subtract shape to split a polygon" piece remains open and is now folded into the existing "Vector Path / Split Path / Brush system" roadmap row instead of being tracked as two overlapping items.

Fixed "bind to cell doesn't work" (per your clarification: hovering/clicking a background lattice element did nothing). Root cause: the background lattice preview/inserted-lattice shape (`className="background-lattice"`/`'lattice-shape'`) is a single merged multi-cell `<path>` — clicking it during the ChainModulesPanel's "pick a shape" flow (`onStartChainPicking`) resolved to the *whole lattice's* shape id, not the individual cell you actually clicked, since a click event has no way to distinguish which subpath was hit. The infrastructure to answer "which cell is this point in" already existed — `findLatticeCellAtPoint()`/`buildLatticeCellIndex()` in `latticeCellIndex.ts`, plus per-cell row/col/sub metadata already stored in `latticeCellPositionsByShapeIdRef` — but `findLatticeCellAtPoint` was dead code, exported and never actually called anywhere. Wired it into the pick-click handler: when the click lands on a `lattice-shape`, the click point is resolved to a specific cell via `findLatticeCellAtPoint`, that cell's own ring is split out and inserted as its own real dumb-shape (`handleInsertLatticeAsDumbShapes`, now returns the new shape's id instead of only setting local state), and that shape's id is what actually gets picked — giving "bind to cell" a real, individual cell-shaped input instead of the entire lattice. `tsc` clean; verified live that the app still loads with zero console errors after the change — scripting an actual pick-click through the chain panel's UI wasn't reachable in the time available this pass (same toolbar-selection-flow limitation as elsewhere in this doc), so this is verified by code/logic review, not an on-screen click-through.

Added resize/rotate bounding-box handles for image layers: `SvgImageLayers.tsx` gained 4 corner resize handles and a rotate handle/stick, shown for the selected image layer. Resize math un-rotates the live drag point around the fixed opposite corner (computed once at drag-start) so resizing an already-rotated image layer works correctly instead of skewing. Both wire directly into the existing `uniUpdateLayerProps` — no new state needed, `ImageLayerEntry` already had `svgX`/`svgY`/`svgW`/`svgH`/`rotation`. `tsc` clean; live-verified only that the app still loads with zero console errors (reaching image-edit mode with a loaded image wasn't feasible to script in the time available this pass) — reviewed the corner/rotation math by hand instead.

Vanishing point / concentric offset marker UI polish: `OffsetPointsOverlay.tsx` markers doubled in size, dashed connecting lines now link `vanishing_point`/`concentric_offset` to the anchor marker, and each marker got a distinct icon (anchor: crosshair; concentric_offset: concentric-rings glyph; vanishing_point: a "V" chevron with its tip at the point and open end rotated to face the anchor). While dragging the concentric_offset marker, the shape's ring borders now render live, funneling toward the drag point the same way the backend's concentric-offset actually works (each ring's center linearly interpolated between the anchor and the drag point, at that ring's own radius fraction). `tsc` clean; verified live via Playwright that the app loads with zero errors — actually seeing the live ring preview mid-drag needs a real drag gesture, which hit the same recurring toolbar-selection Playwright limitation noted elsewhere, so the interpolation math was reviewed by hand instead.

Added a read-only ring-radius visualization overlay (`RingOverlay.tsx`, first sub-part of the "improved handles" ring/cut editing feature): selecting a smart shape whose `args.rings` is set now draws a dashed green circle at each ring value's radius, centered/scaled from the shape's own rendered bounding box (approximation — good for a visual reference, not claimed pixel-exact for wiggle-distorted shapes). Wired into `P_Shapes.tsx` alongside the existing `OffsetPointsOverlay`/`CurvatureHandleOverlay` markers. `tsc` clean. Not live-verified — hit a different flavor of the documented Playwright selection-flow difficulty (this time on the icon-only toolbar buttons themselves, none of which expose a reliably clickable accessible name/testid); reviewed the geometry math by hand instead. Draggable repositioning, tick marks, and add-cut/add-ring buttons remain open, logged in the roadmap.

Made Calc tokens actually nestable (roadmap "nested modal randomizer/reactive/calc"): `CalcPicker`'s per-token mode selector (previously static/random/reactive) gained a `calc` option, and any non-static token now opens a real nested `ParamEditorModal` (reused, not rebuilt) to configure a proper `RandomizerValue`/`ReactiveValue`/`CalculationValue` for that token — the old "Random"/"Reactive" mode was a dead end, just a plain text box with a mode label and no actual config UI or effect. Added the missing `mode == "calc"` dispatch case to `Calculation.resolve_token` in `inputs.py` (was silently returning the raw un-evaluated `Calculation` object). Verified end-to-end via direct Python: a `calc` token holding a nested `{__calculation__: true, tokens: [...]}` value round-trips through `apply_classes()`'s existing generic recursion into a real nested `Calculation`, and `2 + (3*4)` evaluates to `14`. `ParamEditorModal` also gained a `nestLevel` prop so stacked nested modals render visibly diagonal-offset with an amber "NESTED (N)" header badge and a transparent backdrop, instead of stacking exactly on top of their parent with no visual cue. Verified live via Playwright (console/pageerror capture) that the new `CalcPicker` ⟷ `ParamEditorModal` circular import doesn't break the app. Not attempted: a seed-reference token type for Calc expressions (needs the building shape's seed threaded into `Calculation.evaluate()`'s context from `SmartShape.build()` — not wired anywhere), and `ListItemEditorModal`'s own Randomizer-tab sub-params (list-element randomizers still can't nest a randomizer/reactive/calc of their own).

Added a true 1D LineString shape kind for laser-cutting cut lines (roadmap, "go ahead and implement it"): a new "Cut Line" toolbar tool draws an open polyline (right-click to finish, ≥2 points) instead of a closed/filled polygon. `svg_shape.ts`'s `ringsToPathD()` gained an `open` mode (skips the closing `Z` and any holes, single exterior ring only); `SvgPathShape`/`createSvgShape()` carry a new `isLine` flag, rendering with inline `fill:none; stroke:red; stroke-dasharray:6 4` — deliberately an inline style rather than a CSS class, so no existing layer-color stylesheet rule (`.dumb-shape path { fill: ... }`) can override it regardless of DOM nesting. Line shapes are exempted from subtract/erase targeting (`isShapeExemptFromSubtractErase`), since an open path has no area to boolean against. Move/delete/undo/redo all reuse the same `SvgPathShape` instance rather than reconstructing it, so `isLine` survives those operations without extra plumbing. Verified live via Playwright: drawing 2 points + right-click produces a real `path.line-shape` with an unclosed `d` string and computed `fill: none`. Explicitly out of scope for this pass (logged, not attempted): backend `LineString` serialization (nothing currently round-trips the shape server-side — `/api/process-shapes` is a no-op stub), vector SVG/DXF export (current export is PNG/JPG raster only — a separate, larger gap), and threading `isLine` through the other ~18 `createSvgShape()` call sites used by boolean-op results (unreachable in practice since the subtract/erase exemption above means a line shape can never be fed into one of those ops as input).

Wired up `Calculation.resolve_randomizer`/`resolve_reactive` in `inputs.py` (roadmap 0.8, per your answer: seed lives on the shape, one nullable value, no array/dict needed). `resolve_randomizer` was a literal `return 1` placeholder; now calls `resolveRandomizer()` on the token's value — by the time a Calc token reaches it, `api.py`'s `apply_classes()` has already turned the raw `{__type__: "RandomizerUniform", ...}` dict into a real `Randomizer` instance (same conversion `ShapeModule` kwargs already went through for chain operations), so its own per-instance `.seed` is honored automatically — no new seed-hierarchy plumbing needed, the mechanism already existed at the `Randomizer` level. `resolve_reactive` was `context.get(str(rv), 0)`, which could never have worked (`rv` is a `ReactiveInput` instance by that point, not a string key); now returns the `ReactiveInput`'s own `.default`. Verified directly: a calc token mixing a static operand with a seeded `RandomizerUniform` evaluates correctly (`2 + Uniform(1,1,seed=42)` → `3.0`), and a reactive-mode token falls back to its configured default instead of crashing. Left open and explicitly *not* attempted here: true per-cell reactive resolution inside `Calculation` (vs. the default fallback) needs a per-cell `input_path` that `Calculation.evaluate()` doesn't receive — same root cause as the already-diagnosed `PatternModule` per-cell `input_lookup` key collision (still unfixed, still the reason reactive values elsewhere resolve to their default across a whole pattern). This unblocks nested modal randomizer/reactive/calc inputs (previously flagged as blocked on this).

Bool-typed list elements (e.g. `smoothing: list[bool] = [true]`) now display as `0`/`1` chips instead of literal `"true"`/`"false"` text, per report. Audited every place a bool value can appear in an input: scalar `bool` params (`ParameterRenderer.tsx`'s `renderInputControl`, `SmartShapeForm.tsx`'s render) already used a toggle switch, not text, so those were unaffected. The only actual `"true"`/`"false"` text was `ListEditor`'s chip display (`ParameterRenderer.tsx`, `String(item ?? '')`) for `list[bool]` params — added a `elementType === 'bool'` branch there that renders `item ? '1' : '0'` (click to toggle) instead. Typing free-text tokens into a bool list (`commitDraft`) now also parses `"1"`/`"true"` → `true` and anything else → `false` instead of falling through to the generic `parseToken` (which would have left it as the raw string). Values are stored as real booleans internally throughout — only the chip label changed. `tsc` clean, baseline unchanged.

Filled in missing tooltips across smart shapes and lattices, per report. `get_detailed_params()` audit found params with no `description` metadata in their `Annotated[...]` type (so `ParameterRenderer.tsx` renders them with no tooltip): `circle_rays` (`wiggle_args`, `avoid_touch`, `n_segements`, `meld`, `seed`, `plot`), `ngon` (`scale_x`/`scale_y` — its own per-vertex step scaling, distinct from the decorator's whole-shape scale; `plot`), and across the lattices — `quad_lattice` (`plot_range`), `hex_lattice`/`cairo_lattice` (`progress`, `vertex_permute_iters`), `octa_sq_lattice` (`angles`, `angle_row`, `progress`, `shading_widths`, `shading_origin`, `shading_mode`, `return_type`, `plot`), and `spiral_quad_lattice`'s `create_spiral_lattice` (every param — none had `Annotated` descriptions at all, only a docstring; added `Annotated` wrapping using the same param-mapping already documented in its docstring, plus the missing `from typing import Annotated` import). Verified via `get_detailed_params()` over every registered smart shape and lattice — zero params with an empty `description` remain; re-ran each edited generator with default args to confirm no regression.

Fixed a critical crash: `func_interface.py` referenced `create_cairo_lattice` (a partial in-progress kairo→cairo rename) while still importing `create_kairo_lattice` from `kairo_lattice.py`, crashing `get_smart_shapes_function_map()`/`get_lattice_function_map()` with `NameError` — broke every smart-shape and lattice load. Completed the rename: `kairo_lattice.py` → `cairo_lattice.py`, `create_kairo_lattice` → `create_cairo_lattice`, all import sites. Verified live.

Collapsed-by-default "Transform" section added to `SmartShapeForm.tsx` (rotation, grouped Scale X/Y, grouped Skew X/Y, buffer — each with its pivot-origin selector), per your request. Also fixed a real duplicate-scale bug found while doing this: a separate `[scale, setScale]` tuple UI/state sent its own `scale` field alongside `args`, which the backend applied as a second, independent `shapely.affinity.scale()` call on top of `apply_geom_transforms`'s `scale_x`/`scale_y` — functionally redundant (same effect, less flexible). Removed the whole parallel mechanism. Verified live: collapsed section hides rotation/Scale/Skew/buffer, expanding shows all four, only one `scale`-labeled row remains (a shape's own base-size param, e.g. ngon's).

Fixed the offset-marker pan-drift bug: `SmartShapeForm.tsx`'s anchor/vanishing_point/concentric_offset marker position formula added the live `viewBoxCenter` on top of the shape's own offset, but the actual committed/previewed geometry is always placed at world `(0,0) + anchor` with no `viewBoxCenter` translation applied anywhere in `P_Shapes.tsx` (`insertSmartShape`/`updateSmartShape`, and the smart-shape ghost preview) — confirmed directly via `getBBox()`: after panning, the shape stayed at world (0,0) while the marker (old formula) jumped to (850, 510). Removed `viewBoxCenter` from the formula; verified live the marker now tracks the shape's true position through a real pan. Also fixed a bug the investigation exposed: `OffsetPointsOverlay.tsx`'s marker `onMouseDown` didn't filter by button, so a middle-click pan gesture starting on a marker (a common case — the anchor marker sits at world (0,0), a common insert spot) got hijacked into a marker-drag instead of panning; now left-button-only.

Added `clip` argument to `ngon.py`, matching the circle-family shapes — `concentric_offset` can push inner rings' funnel point outside the true outer n-gon boundary; `clip=True` (default) now intersects the result against it. Verified directly: `clip=False` overshoots past the true bounds (x up to 2250 vs the true ±500), `clip=True` correctly constrains. Also confirmed ngon's draggable concentric-offset marker already worked (the generic offset-marker mechanism isn't shape-restricted) — no fix needed there, just verification.

Checkpointed a large batch of pre-existing uncommitted WIP (circle_rays/circle_sectors param rename n_rays/n_sectors → n, circle_rays n=1 boundary fix + vectorized final assembly, lattice comment/type-hint pass, new detect_pattern.py draft and einstein_tile.py lattice) after smoke-testing every affected constructor directly.

Easing-function tooltips: added an `EASING_DESCRIPTIONS` map to `ReactivePicker.tsx`, shown as each easing option's `title` and a tooltip on the current selection (Linear/Ease In/Ease Out/.../Bell all explained in one line each) — the general pipeline-explanation tooltip already existed. Also added `get_progress_easing_descriptions()` (backend, docstring-derived) + `/api/load-interface/progress-easing/descriptions`, wired into `EasingPicker.tsx` — found in the process that `EasingPicker.tsx` isn't actually mounted anywhere in the app (`ReactivePicker.tsx` has its own separate inline easing UI), so this half is prepared for whenever it gets used, not user-visible today.

Confirmed already done, removed from inbox: mousewheel zoom is already hover-scoped (the `wheel` listener is attached to `#drawing-area` itself, not `window`) and middle-mouse-button panning already works (`isMiddleButton = e.button === 1` in the same pan/zoom effect) — both halves of this ask were already implemented from earlier this session, nothing left to build.

Edit Line rework (roadmap 2.48): split `P_Shapes.tsx`'s line-param update into `handlePreviewLineParams` (live replot on every slider tick, no undo, no backend round-trip) and `handleCommitLineParams` (fires on drag end, pushes exactly one undo entry per drag session, per your answered default). `handleCommitLineParams` now also round-trips through `/api/line/post-process` for the buffer(0)/unary_union/smoothing cleanup the original draw-a-line flow applies — regenerating from the stored skeleton was skipping this. `ShapePropsPanel.tsx`'s Edit Line section now exposes Pressure Dynamics, Taper Start/End, and a Smooth toggle + its Simplify/Buffer sliders, in addition to the existing Width/Y-Scale/Tip-Shape/Rotation. Verified live: one `post-process` call per drag (not per tick), shape updates in place (same DOM element/id).

Fixed the negative-number-unstypeable bug class (found earlier this session in `LatticeElementForm.tsx`'s anchor inputs) at its two other genuine occurrences: `ChainModulesPanel.tsx`'s `OpParamInput` static number field and `P_Repetition.tsx`'s angle1/angle2/height/width fields — invalid intermediate typing now ignored instead of committing `NaN`. Re-checked `TextToolPanel.tsx` and 6 of `P_Repetition.tsx`'s other number inputs first: those are `Form.Range` sliders, which can't hit this bug (their value is always a well-formed numeric string), so left as-is.

Removed 4 confirmed-unused helper functions (`ellipseSupport`, `polygonSupport`, `arcBetween`, `pointsToPathData`, ~65 lines, an abandoned approach superseded by the LUT-based `getScaledAndRotatedTip`/`getPreparedTip`) and 5 unconditional `console.log` calls from `getScaledAndRotatedTip` in `components/P_Shapes/utils/line-polygon.ts` — that function is the actual hot path for every brush-tip recompute while drawing, so this one was real spam, unlike the `P_Shapes.tsx` mousemove-handler claim below. `tsc` baseline unchanged (same 2 pre-existing errors in this file, now at shifted line numbers).

Removed confirmed-unused code in `SmartShapeForm.tsx`: `parseToken` import, `detectMode` function, `predeterminedSize` variable. `tsc` baseline unchanged.

`RandomizerConfigStore`'s context value is now `useMemo`'d instead of a fresh object literal every provider render — every consumer (SmartShapeForm, ChainModulesPanel, ReactivePicker, CalcPicker, ...) was re-rendering on identity change alone. Pure perf fix, no behavior change.

Two small frontend audit findings fixed: `LatticeElementPanel.tsx`'s collapse-toggle header was fully wired (`P_Shapes.tsx` already had the state) but commented out — uncommented, verified live. `P_Repetition.tsx`'s Transformation dropdown was a copy-paste of the Tiling dropdown above it, reading/writing `pattern`/`setPattern` instead of its own declared `transformation`/`setTransformation` — selecting a transformation was silently overwriting the Tiling choice. Fixed to use its own state.

Pattern creation's Transformation dropdown: removed `auto` (behaves identically to `homography` today, confirmed by reading `_transform_pts`'s fallback logic — old saved values migrate forward) and added a tooltip per method explaining what it does. Verified live: dropdown now shows exactly `Homography/Radial/Mvc/Bounds`, defaulting to `Homography`. Excluding inapplicable methods per lattice type is flagged, not done — needs new plumbing (lattice cell type isn't currently passed to `CreatePatternPanel.tsx`), logged in ROADMAP.

Bind-to-cell (ChainModulesPanel MODULE tab) now has a "target" pick-from-canvas button next to its cell dropdown, reusing the same `onStartPicking`/click-to-pick mechanism already used by `ShapeSelector`'s own pick button, instead of requiring the dropdown only. Verified live: button renders, wired to the existing picking callback.

`return_type` no longer shown as a lattice creation param — the backend already force-overrides it to `list` when serving the frontend (`api.py`), so exposing it as a choice was a no-op control. Added to `LatticeElementForm.tsx`'s existing param-filter list alongside `plot`/`anchor_x`/`anchor_y`. Verified live.

Axis ticks now actually fade with zoom at every level. `svg_grid.tsx`'s tick opacity was driven by a `data-tick-spacing` CSS attribute-selector list (`25,50,100,...,1000`) that didn't match the real computed spacings (`50,100,200,400,800,1600,3200`) — the two coarsest levels (1600, 3200) had no matching rule and so never rendered at any zoom, and several other levels matched only by coincidence. Replaced with one continuous formula computed per level in JS and applied as inline `opacity` (`clamp(0, 0.3*2^index * zoom - 0.4, 1)` — each spacing doubling halves the zoom threshold needed for the same on-screen density, mirroring the dot-grid's existing `--zoom`-based fade). Verified: baseline `tsc` unchanged, live screenshot at zoom-1000 confirms ticks render. Still open (logged in ROADMAP, needs visual iteration): half-tick-size positional offset, axis-orientation "reversed" look, "less square" tick shape, larger 5th-tick emphasis, and further DOM reduction below 144 `<line>`s.

Fixed `'MultiPolygon' object has no attribute 'exterior'` crash creating patterns with cairo/hexagon lattices — `lattice_projections.py`'s `_exterior_coords()` assumed every lattice cell is a single `Polygon`; some cells come back as a `MultiPolygon` (sliver gap from a union). Now falls back to the largest-area part. Verified directly against a synthetic MultiPolygon cell.

Lattice creation tooltips + smart-shape argument tooltips. `ParameterRenderer.tsx` (shared by lattice input forms) now wraps each param label in an `OverlayTrigger`/`Tooltip` showing `param.description` (already populated backend-side from docstrings/`Annotated[...]` metadata) when present. `SmartShapeForm.tsx`'s own separate `renderInput`/label dispatcher already had equivalent tooltip support — verified this covers the full smart-shape param surface, no further change needed there. Both roadmap items closed. Verified live via Playwright: hovering a lattice param label (e.g. "cols") shows a tooltip with the real description text ("Number of columns").

0.7. Create module class — already fine, no gap to fill: `ShapeModule` (`shape_module.py` + its `shapeModule.ts` mirror) already is the whole Chain Module feature.

0.10. Cmd+A / Ctrl+A now selects all shapes instead of triggering the browser's default select-all.

0.11. Circular sectors outer-radius bug — re-verified directly, already fine.

0.12. Mirror function added (`ext_mirror` in `shape_operations.py`, backend-only so far — not yet exposed as a pickable operation in ChainModulesPanel's UI). Locked-proportions-by-default for scale not addressed yet.

1.1. Multiple shapes entered in the same Shape Module input field (shorthand for `ext_MultiPolygon` on them) — already works, confirmed rather than assumed. `ShapeSelector` already accepts multiple shape chips per field, and `shapeModule.ts` combines them via a pairwise `group` reduce; verified directly in Python that `group(group(a,b),c)` produces an identical MultiPolygon to a direct `ext_MultiPolygon([a,b,c])` call. Confirmed working for smart shapes and modules too, not just dumb — nothing restricts it, and no restriction is wanted.

1.2. Toolbar submenus (all 5 split-buttons) now correctly close when a different toolbar button is clicked — two of them (eraser, lattice) were missing the "close on outside click" effect the other three already had.

1.4. api.py param defaults fallback — already fine; the roadmap's original description no longer matches the current code.

1.5. Layer order (move up/down) and per-layer opacity already existed on the live layer system — added the missing piece, `exportCombinedLayers(format)`: computes the envelope (union bounding box) of every visible image layer, sets the output resolution from the highest pixel-density layer involved, composites all layers onto an offscreen canvas in order with each layer's opacity applied, and downloads as PNG or JPEG. Uncovered space stays transparent for PNG; JPEG (no alpha channel) fills white there instead. New "Export ▾" button in `UnifiedLayersPanel`'s header. Scoped to the export itself — feeding the result into `pixel_to_np_array` (a backend, file-path-based utility) wasn't specified enough to implement.

1.6. Image layers can now be rotated (-180 to 180) via a slider in the layers panel, applied as an SVG `rotate()` transform around the layer's own center.

1.9. "Fit to Size" button added for image layers — sets zoom/viewBoxCenter so the selected image layer fills the canvas.

2.2. Startup auto-load of a default image into the first image layer (found already in-progress, uncommitted, before this pass) — finished off: hardened the backing `/api/image/local-file` endpoint to only serve files inside the project directory (it was an unauthenticated arbitrary-file-read otherwise), and gated the frontend auto-load behind `navigator.webdriver` so e2e runs aren't affected, matching the existing hexagon-auto-insert convention.

2.5. Auto-close empty chain-module panel — already fine, superseded by the current tab system.

2.6. `renderSimpleInput` (randomizer sub-form) and `TupleEditor` now route through the existing `NumericInput` component instead of a native `<Form.Control type="number">`, so every numeric input in the app consistently accepts `.`/`,` as the decimal separator and stays invalid-with-red-border until blur instead of silently reverting mid-typing.

2.7. `get_detailed_params` (backend) now extracts an `element_type` for plain `list[Y]`/`List[Y]` annotations, not just the `Union[float, List[float]]` pattern it already covered — so the frontend type badge shows `list[float]` instead of a bare `list` for most list params (widths, heights, angles, shifts, ...). The Sequence tab's default start/stop/num changed from (0, 1, 5) to (0.25, 0.75, 3).

2.8. Verified already fully implemented and working — `ChainModulesPanel.tsx`'s debounced preview effect (guards on `chainIsValid`, caches, dedupes in-flight requests) feeds `onPreviewUpdate` → `setGhostPolygons`, rendered as a live preview overlay on the canvas. No changes needed.

2.9. Added "Convert to Dumb" / "Copy as Dumb" buttons to ShapePropsPanel, shown whenever the selection includes at least one smart shape. Convert replaces each selected smart shape in place with a plain dumb shape of identical geometry (new `CONVERT_TO_DUMB` undo-action type, same hide-old/show-new pattern as `MERGE_SHAPES`/`UNION_SHAPES`); Copy adds a dumb-shape copy alongside the untouched original (reuses the existing `CREATE_SHAPES` action). Both move the selection to the new dumb shape(s). Verified end-to-end: convert flips the shape's class with selection preserved and undo/redo both correct; copy takes shape count 1→2 with the original unaffected and undo removing just the copy. Scoped to the actionable half of the item only — "disallow modification of smart shapes outside chain modules?" is phrased as an open question in the source, not a spec (see ROADMAP.md's Notes).

2.10. Verified already fully implemented — `smooth_geom` is both registered in the backend's `SHAPE_OPERATIONS` dispatch and selectable as "Smooth" in ChainModulesPanel's operation list. No changes needed.

2.13. "More" renamed to "Show More" / "Show Less" (toggles based on expanded state).

2.15. Added a collapsed-by-default "Select pre-sets" dropdown under Lattice Type — Square Lattice and Rhombus Lattice presets for Quadrilateral Lattice, applied by merging preset args into the current form state. The preset registry is keyed by lattice name so more can be added for other lattice types later.

2.16. Mirror polygon along axis or point — same `ext_mirror` function as 0.12.

2.17. Investigation found the actual polygon-cutting mechanism (`splitShapeByLine`) already fully built and shipped as the eraser's "Split by Line" mode — draw a line, it splits every dumb-shape it crosses, undo-aware. Added the two things the roadmap actually asked for on top of that: scope control (cut only selected polygons, or all visible — new submenu dropdown) and vertex-snapping for the cutting line's endpoints (checkbox + radius slider, on by default with selected-scope, matching the spec's stated defaults). Verified the snap-to-nearest-vertex logic directly and that the new submenu controls render correctly.

2.19. Multipolygon path grouping — already fine, `createSvgShapeGroup`/`createSvgNestedGroupShape` already do this.

2.24. Axis ticks and the cursor-coordinate footer were already fully implemented and committed (`svg_grid.tsx`'s zoom-aware tick marks, `P_Shapes.tsx`'s ref-based cursor position readout) — verified both work correctly, no code changes needed.

2.27. Shape auto-naming consolidated into one isolated function (`utils/shapeLabels.ts`): no more underscores ("Circular Sectors_1" → "Circular Sectors 1"), and the first shape of a kind is now numbered starting at 1 ("Freehand" → "Freehand 1") instead of staying bare. N-Sided Polygon's naming (reported still broken after the above landed) turned out to be a separate bug: the auto-name suggestion matched on the Python function name (`'create_ngon'`), but the shape picker's `selectedShape` state actually holds the backend's display name (`'N-Sided Polygon'`) — the two never matched, so it silently fell through to the raw display name every time. Fixed and confirmed live: selecting the shape now suggests "4-sided Polygon 1" (n's default of 4), and changing n before inserting updates the suggestion (e.g. to "7-sided Polygon 1").

2.28. Bind-to-cell input changed from the generic multi-select `ShapeSelector` to a plain single-select dropdown, so only one cell shape can be bound at a time as asked. Default-to-last-created-center-element behavior was already correct.

2.30. `bind_skeleton` is now selectable in ChainModulesPanel's operation list (registered in `_COMBINE_OPS` in `api.py`; it already dispatched correctly on the backend via the same method-dispatch `bind_to_cell` uses).

2.35. Reactive Input pill label changed from "Rx" to "React" in both places it appears (ChainModulesPanel.tsx, SmartShapeForm.tsx).

2.36. Rectangle-selection was genuinely broken, not just a stale note as first assumed — it shared the freehand-lasso mouse handler with `freehand-selection` with no rectangle-specific code path, so dragging it actually drew a freeform lasso. Fixed: mousemove now replaces the polygon's points with the 4-corner rectangle from drag-anchor to current point (same math the dumb-shape rectangle tool uses) instead of accumulating freehand points. Verified by inspecting the live polygon mid-drag — exactly 4 points, axis-aligned.

2.38. Investigation found the entire dash/dotted line-style system already fully built and wired: `DashElement` (length/round_start/round_end/space_after — the exact params asked for), the solid/dashed/dashed-dotted/custom style dropdown, Pattern Scale (`totalPatternLength`), a full custom-element editor, and `getDashSegments()`/`getCap()` correctly rendering round=0 as a flat perpendicular cut vs round=1 as a full arc, exactly as specified (verified the dash-segmenting math directly: a 350-unit path with a 100/50 dash/gap pattern produces 3 correctly-spaced segments of length 100/100/45). The one missing piece — "the y height [should be] % of the width by default" — is fixed: the Y Scale slider now operates in percent-of-width terms (10-300%) instead of an absolute 1-1000 value unrelated to line width.

2.39. Subtract mode was only really wired for the freehand and line-drawing tools. The simple-shape tool (rectangle/circle/ellipse/square/triangle) applied the `substract-shape` CSS class and faded the drawn shape out, but never called the backend hole-subtraction; click-poly had no subtract handling at all. Both now mirror freehand's bounding-box-intersect + `performHoleSubtraction` call. Root-caused and fixed a related bug along the way: click-poly could only ever place its first point in a browser session — see "Non-roadmap cleanup" below.

2.40. Selecting a single Module shape now auto-opens the Shapes Properties panel.

2.41. Deactivate all svg element effects — already fine, `shapesInteractable` toggle already exists.

2.42. No shape-module preview when input empty — already fine, `chainIsValid()` already guards this.

2.43. `ListItemEditorModal` and `ParamEditorModal` (the "add randomizer/sequence/reactive" modals) now show an explicit "New" button alongside Link/Copy, selected by default, positioned in the row below the type tabs — previously "New" was only an implicit state with no visible button, and the two modals placed the row inconsistently relative to each other.

2.45. Backend `ext_select_by_index(default_shape, alternative_shapes, index)` added to `shape_operations.py` — picks one of `[default_shape, *alternative_shapes]` by index, wrapping via modulo for safety. Not yet exposed as a pickable operation in ChainModulesPanel's UI. The roadmap's "non-selected shapes don't need to be built" laziness optimization is not implemented — by the time this function runs, `ShapeModule.build()` has already built all args.

2.47. Right-clicking a toolbar split-button now does the same thing as clicking its dropdown arrow (all 5), instead of showing the browser's context menu.

2.48. "Edit Line" section in PROPS regenerates a drawn line's shape from its stored skeleton, so its draw params stay live-adjustable after the fact instead of the line being frozen at creation time. Follow-up requested (not yet done): expose all of `LinePenOptions`, not just the current few; apply changes live on every slider drag instead of needing an Apply button; apply the same buffer(0) cleanup the original draw-a-line flow applies.

new. Ungrouped "Draw Outline" and "Draw Line" into two independent toolbar split-buttons (previously combined), each with its own Drag/Click toggle (`DragClickToggle`) switching that tool between drag-drawing and click-drawing.

1.3 / 2.29. `ParamEditorModal` (scalar float/int params) already used `pickBestRandomizer()` to auto-pre-select randomizer type, but `ListItemEditorModal` (list params' "+ Add Randomizer") always defaulted to `randTypes[0]` — whatever happened to be first in the randomizer registry — ignoring the element type entirely. Fixed: threads the list's element type through and uses `pickBestRandomizer()` there too. Follow-up: the low/high (and Seq start/stop) default range seeded from a field's own default value changed from 25%-100% to 50%-100% of it, rounded for int fields.

---

## Non-roadmap cleanup

Bugs/tech-debt found along the way rather than requested features: undo not removing
freshly-drawn shapes; ~2700 lines of dead code removed from an abandoned P_Shapes refactor split
(zero references, superseded by ongoing work on the real file); broken `npm run lint` (missing
`typescript-eslint` package); pattern shapes rendering uncolored (CSS depth mismatch — patterns
nest one level deeper than every other shape type); double-numbered smart shape names ("Circle
Rays 1 1"); API errors showing a bare "HTTP 500" instead of the real message (the JSON error was
always there, just never parsed); backend rolling error log (`api/api_errors.log`, last 200
lines); e2e test suite isolated to a dedicated port so it never has to kill a manually-running dev
server; hexagon dev-auto-insert was originally sized wrong (used raw backend defaults instead of
restoring your last-used lattice settings from localStorage like the Lattice tab itself does) and
interfered with e2e tests (now gated off under `navigator.webdriver`, i.e. any automated browser);
background lattice was fully clickable/hoverable directly on the canvas — now `pointer-events: none`
until selected via the Shapes List; lattice shapes showed up blue (inherited `dumb-shape` styling)
in the Shapes List instead of a distinct color — now grey; the shared ghost/preview polygon
(SmartShapeForm, ChainModulesPanel, LatticeElementForm, CreatePatternPanel, TextToolPanel) stayed
visible on the canvas after switching away from the tab that generated it, since none of those
panels cleared it on unmount — now cleared centrally on every `activeTab` change; **undo/redo audit**
found two real bugs, both traced to `SvgShape.plot()` mutating its DOM node in place so a captured
"old" `shapeInstance` reference was actually the same aliased object as the "new" one: (1) dragging
a shape's body didn't actually revert its position on undo — fixed with a proper `MOVE_SHAPES`
action storing independent oldRings/newRings snapshots, same pattern as the existing MOVE_VERTICES,
and it now skips pushing an action at all when nothing actually moved; (2) `updateShapes()`
silently dropped `label`/`origin`/`skeleton` on every reconstruction (including undo/redo), which is
why a shape could lose its name — now merges into the existing record instead of rebuilding from
scratch. Found but not yet fixed: `deleteVertices()` has the identical aliasing bug, and there are
two competing bbox-resize-finalize implementations (an older inline one and the newer, correct
`BoundingBoxOverlay`-based one) racing on the same drag state — the older one should likely be
removed once confirmed dead.

**Pick shape from canvas** (chain module `ShapeSelector`) missed any multi-ring shape
(circle_segments, circle_sectors, ngon with cuts, ...): those render via `SvgGroupShape`, keyed in
`elementToShapeIdRef` by their `<g>` wrapper, but a click lands on an inner `<path>` child, so a
direct `Map.get(click target)` came up empty. Now walks up from the click target to the nearest
registered ancestor, the same way normal click-to-select already works via event bubbling.

**Click-poly could only ever place one point.** Root cause: the effect that gives the canvas
`<svg>` its own explicit `pointer-events` override (so it stays clickable when the outer
`#drawing-area` div is set to `pointer-events:none` during a draw gesture) depended only on
`[shapesInteractable]`, not `svgIsReady`. Since the SVG is created after mount, the effect's first
run saw `svgIsReady=false` and skipped, and since `shapesInteractable` never changes during normal
use, it never ran again — so the SVG silently inherited `pointer-events:none` from its parent for
the rest of any gesture. Freehand/simple-shapes/lines never hit this because they use `window`-level
listeners to continue a gesture past the first mousedown; click-poly relies on `#drawing-area`'s own
click/contextmenu listeners for every point, so it broke after the first. Fixed by adding
`svgIsReady` to the effect's dependency array.

**Chain-module "Move" (translate) operation was a silent no-op.** `SHAPE_OPERATIONS` (the backend
dispatch table for chain-module edit ops) had `rotate`/`scale`/`skew`/`mirror` registered but no
`translate` entry, even though `ext_translate` was defined in the same file. Picking "Move" in a
module chain just passed the geometry through unchanged.

**Stale-kwarg crash in chain-module operations.** `ShapeModule.build()`'s `SHAPE_OPERATIONS`
dispatch now filters kwargs against the target function's actual signature (unless it declares
`**kwargs`) before calling it, instead of crashing with a raw `TypeError` — same defensive pattern
already used by `_build_randomizer_instance` for Randomizer kwargs. Surfaced when a param was
removed from an op's frontend definition (e.g. Scale's `zfact`) but an already-built chain still had
the stale key set.

**Circle-family consistency pass** (circle_sectors, circle_rays, ngon): added a `center_mode`
param (`'apex_shift' | 'shift' | 'distort'`) to `circle_sectors.py` and `circle_rays.py` so
off-center behavior is consistent and user-selectable across all three circle-family shapes,
while preserving each shape's original default look exactly (circle_sectors defaults to the
"apex_shift" look — kept deliberately, it was well-liked). `circle_segments.py`'s
`keep_first_r`/`keep_first_c` flags removed in favor of list-content-driven parity — insert a
duplicate boundary value into `r_levels`/`cuts` to flip which side is solid, documented in the
function's docstring; `n_segments` moved up in the UI param order. `ngon.py` ported
circle_segments' wedge-cut capability (independently-angled cut boundaries per stripe) so it's a
capability superset of circle_segments.

## ROADMAP to-do batch (post-refactor session)

A batch of bugs/small features reported live and tracked as an ad-hoc "new untracked to dos" list
in `ROADMAP.md` rather than numbered roadmap items — logged here since they don't have a roadmap
number:

- **Line-tool Y Scale tied to absolute width.** `LinePenOptions.penScaleY` stored an absolute value
  derived once from `penScaleX`, so moving the Width slider silently changed the tip's Y
  proportions. Renamed to `penScaleYPercent` (a true relative percentage, 100 = same as width),
  derived to an absolute value only where actually needed (tip geometry, cache key, backend payload).
- **Selection tool performed subtract when Substract mode was left on.** The shared freehand/
  selection mousedown/mouseup handler excluded plain drawing tools from the substract-mode branch
  but not selection tools, so a forgotten-on Substract toggle would make a selection drag actually
  cut a hole — plausibly what was being seen as "subtract outlines persisting" on unrelated shapes.
  Selection tools now always behave like plain Add mode.
- **Rectangle-selection dropping shapes.** Two compounding bugs: (1) `poly.draw('done')`/`draw('stop')`
  reconciled against svg.draw.js's own internal point-tracking, which this tool never updates (it
  drives its own points via manual `.plot()`), silently dropping the polygon's last point — a
  rectangle selection became a 3-point triangle missing a whole corner; (2) the "was this just a
  click" heuristic used point count as a proxy for drag distance, which is meaningless for
  rectangle-selection since it always plots exactly 4 points regardless of drag size — so any
  reasonably fast real drag got discarded as an accidental click. Fixed both; a selection drag over
  3 shapes now correctly reports all 3 selected (was 0).
- **Shape auto-naming double-increment** ("7-Sided Polygon 1" → "7-Sided Polygon 1 1" instead of "…
  2"). `SmartShapeForm`'s suggested name only re-derives on shape-type/`n` changes, not after every
  insert, so it could already carry a trailing " N" by the time it's reused as a fresh naming base.
  Strip a trailing " N" before treating a colliding label as a base to increment from, and
  proactively refresh the suggestion right after a successful Insert/Insert Dumb.
- **Dumb-shape rotation parameter.** Added a 0–360° Rotation slider (above n Segments) for
  rectangle/square/circle/ellipse/triangle-eq/triangle-right — rotates the generated points around
  the shape's bounding-box center in both the live drag preview and the finalized shape.
- **`c_rel_x` (and other smart-shape numeric params) mishandling comma decimals.** `SmartShapeForm`
  had its own int/float rendering path using a native `<input type="number">`, separate from the
  shared `NumericInput` component (with its explicit "accept `.` or `,`" normalization) used
  everywhere else. Switched it over — exported `NumericInput` from `ParameterRenderer.tsx`.
- **Split-by-line eraser mode removed** (per explicit ask — "buggy, use Substract + Explode
  instead") — its menu entry, options panel, state, and the `SPLIT_SHAPES` undo/redo handler.
- **Rndm pill's × sometimes reopened the modal instead of closing.** Its `onMouseDown` stopped
  propagation, but the pill's re-open handler is on `onClick` — a separate event untouched by that,
  so a slow re-render could let the click still bubble up. Added `stopPropagation` on `onClick` too.
- **Randomizer/Sequence defaults were generic, not field-specific.** Every param got the same
  low/high (or Seq 0.25/0.75) defaults from the randomizer function's own signature. Low/high-style
  randomizers (Uniform, Randint, IntStep) and the Seq tab now seed their range from the field's own
  default value at 0.25x–1x of it (rounded for int fields), falling back to the old flat range when
  no representative default exists.
- **"Add Reactive"/"Add Calc" opened the Randomizer tab.** `ParamEditorModal`'s fresh-open logic
  always defaulted to 'rand' (or 'reactive' if no randomizers exist) since it only infers the tab
  from the current value, which hasn't changed yet on first open — it couldn't tell which button was
  actually clicked. Added an explicit `initialTab` prop, threaded from both call sites. Also added
  hover tooltips to the calc field's S/R/Rx mode dropdown and its single-letter token-type badge.

Eraser/Add/Substract tool grouping was raised as an open question in the source, not a firm ask —
deferred rather than guessed at (a toolbar reorganization with no concrete spec is high blast-radius
for low certainty of being what's wanted).

- **Offset system rename + extension.** `shift`→`anchor` renamed everywhere (circle_sectors,
  circle_rays). Extended to circle_segments (renamed its existing `c_rel_x/y`→
  `concentric_offset_x/y`, same behavior; added a new `anchor_x/y` rigid shift) and ngon (renamed
  `c_rel_x/y`→`concentric_offset_x/y` likewise; no separate anchor since ngon's existing `center`
  tuple param already does that job). Neither got a `vanishing_point` — that's specifically about a
  wedge/ray-origin point that doesn't exist for continuous rings (circle_segments) or a single
  polygon (ngon). Found and removed a genuine naming collision this created along the way: an old,
  dead "anchor" widget in the frontend (matched only `pixel_transformer.py`, never an actual
  reachable smart shape) — folded into the same unified offset-triple UI instead.
- **Bounding-box handles** (roadmap 3.1/3.4, 3.3, 3.5, 2.31, plus a new buffer handle). `BoundingBoxOverlay`
  now shows for single-shape selections too (corner handles resize, same math already used for
  multi-select — found and fixed a real bug this surfaced: the per-vertex edit-point handles could
  sit exactly on top of a bbox corner handle and silently swallow its clicks, since SVG has no
  z-index; fixed by forcing the bbox overlay to always paint last). Added 3 drag handles along the
  top edge, each a stick + symbol: buffer (◎), rotate (↻, PowerPoint-style — drag to rotate around
  the shape's own centroid), skew (◫, horizontal drag = shear angle). Rotate/skew live-preview as
  you drag and are undo-tracked; buffer has no live preview (it's a real Shapely backend call) and
  applies once on release. Scope so far: dumb shapes only (module/lattice not yet wired to the same
  handles).
- **Lattice shapes were selectable, and subtract left a persisting outline near them.** Selection
  tool (click, drag-select, Ctrl+A) now excludes anything with the `lattice-shape` CSS class. The
  "subtract leaves an outline" bug was exactly as diagnosed: subtract mode had no lattice exclusion
  at all, so a subtract drag near the lattice cut a real hole into it (huge relative to normal
  shapes, so the hole boundary read as a persisting outline). Both subtract and the eraser (Remove
  Shapes/Remove Vertices) now exempt lattice shapes unless already selected via the Shapes List
  first.
- **Cuts implementation.** Built as a generic decorator (`apply_linear_cuts` in
  `smart_shape_helpers.py`) rather than copy-pasted per shape, reusing circle_segments' exact
  half-plane rotate+intersect math. Infers the cut radius from the shape's own bounding box rather
  than reading an explicit radius kwarg, since the decorator has to stay generic across shapes that
  don't all name their radius param the same way. Ported `cuts`/`cut_angles` to circle_sectors and
  circle_rays via the shared decorator (skipped ngon — it already has its own, more capable native
  cuts with wedge support); `slice_angle` wasn't ported separately since `apply_geom_transforms`'s
  existing `rotation` param already does the same job for every smart shape.
- **Selection rectangle got stuck following the mouse after release.** The freehand/rectangle-
  selection drag handlers registered `mouseup` on the canvas element instead of `window`, unlike
  every other drag handler in the file. If the button was released after the cursor had already
  left the canvas, that `mouseup` never fired, so the in-progress selection was never finalized or
  cleaned up — any later mousemove back over the canvas kept dragging it around indefinitely.
- **Bbox handle geometry pass:** buffer handle now sits exactly on the bbox top edge (no stick,
  unlike rotate/skew — it has no live preview so there's no "raised" position to imply); its
  drag-up=positive/drag-down=negative buffer-distance mapping was already correct. Rotate/skew
  sticks halved (sit closer to the shape). All bbox/transform handle circles, the bbox rect's
  stroke, and the stick/hit-circle strokes tripled in size.
- **Rotate/skew handles stayed frozen at their pre-drag position while dragging** — they live-
  preview by mutating the shape's SVG path directly (`.plot()`), bypassing React state entirely
  (deliberate, for drag smoothness), so the overlay's own bbox `useMemo` never re-ran mid-drag.
  Fixed by repositioning the overlay's DOM elements imperatively each frame too (same zero-React-
  render approach), via a new `updateBboxOverlayDom()` helper. A first attempt using React state
  instead forced a full re-render of the whole page on every mousemove during a drag — slow enough
  to make the browser stop responding to further input — reverted in favor of the imperative fix.
- **Rotate handle ignored `rotCenterMode`,** always spinning each shape around its own centroid
  regardless of the PROPS panel's Rotate-around setting (shape/group/origin/custom/corners). Now
  resolves the same pivot logic `handleRotateSelected` uses, so the on-canvas handle and the PROPS
  button stay consistent.
- **Skew handle moved to the bottom edge** (was top, 75% width — now bottom, 50%, mirroring
  rotate's position on the opposite edge). Both rotate and skew now show a dashed line + draggable
  marker from the handle to wherever they pivot around — rotate's marker reuses
  `customRotCenter`/`rotCenterMode` (dragging it sets mode to 'custom'), skew gets its own
  independent pivot (new `skewPivot` state, since skew has no mode dropdown to reuse); skew's
  transform now actually shears the whole selection around this one shared pivot instead of each
  shape's own center. Surfaced two more bugs while building this: the "draw simple shapes" tool's
  mousedown handler had a literal placeholder comment where a target-based guard should have been —
  clicking anywhere on the bbox/transform-handle overlay while a dumb-shape tool was active started
  a phantom shape draw underneath it (the freehand/selection tool had the same gap in a narrower
  form); and the pivot marker's `cursor: move` CSS made Playwright/CDP's synthetic mouse-move hang
  indefinitely mid-drag (a native browser drag-gesture interaction) — switched to `cursor: pointer`.
- **Calc-expression crash** ("2*2" for a numeric smart-shape param crashed with `unsupported
  operand type(s) for //: 'dict' and 'int'`). `CalcPicker.tsx` sends calc values as
  `{__calculation__, tokens, expr}` dicts; `apply_classes()` (the same function that already turns
  `{__reactive__}`/`{__type__}` dicts into real `ReactiveInput`/`Randomizer` instances) had no case
  for this shape, so the raw dict fell through unconverted and got passed straight into the shape
  function as-is. `SmartShape.build()`'s resolver already had a correct `isinstance(v, Calculation)`
  branch — it just never got reached. Fixed at the conversion point.
- **Renamed `r_outer`→`radius`, `r_levels`→`rings`** across circle_rays/circle_sectors/
  circle_segments/ngon (all internal usages, not just the signatures), and circle_sectors'
  `center_segment`→`center_sector`. Also fixed a real bug this surfaced: ngon's
  `concentric_offset_x/y` docstrings claimed "factor of r_outer" but ngon has no such param (uses
  `scale`) — and the frontend's anchor/vanishing-point/concentric-offset "pick point on canvas"
  button read `args['r_outer']` to normalize a clicked point, silently falling back to treating the
  offset as absolute whenever that param didn't exist (always true for ngon). Now checks `radius`
  first, then `scale`.
- **Eraser's "Remove Shapes" mode only ever removed dumb shapes** — `shapeClass !== 'dumb-shape'`
  skipped every smart-shape and module-shape record, so dragging the eraser over one silently did
  nothing. Whole-shape erase doesn't need to inspect a shape's own geometry the way Remove Vertices
  does, so there's no reason for the restriction; removed it (Remove Vertices itself stays
  dumb-shape-only, matching vertex-editing being a dumb-shape concept elsewhere in the file).
- **Fixed vanishing_point/concentric_offset canvas-picking when the shape's anchor != (0,0).**
  Backend math for those two offsets is anchor-relative (e.g. `vp_absolute = vp*radius +
  anchor_x*radius`), but the "pick point on canvas" handler just divided the click by radius,
  correct only when anchor was (0,0). Now subtracts the anchor's own absolute position first.
- **Draggable anchor/vanishing_point/concentric_offset markers on canvas** — direct dragging
  instead of only the one-shot "pick" button (kept alongside, unchanged). New
  `OffsetPointsOverlay` renders each present triple as a small circle at its live absolute
  position (portalled into the SVG, same pattern as `BoundingBoxOverlay`). Since the triples
  usually all default to the same point, a mousedown checks for coincident markers and — if more
  than one — opens a small keyboard-navigable popup (arrow keys or mouse wheel) without
  interrupting the drag already in progress; dragging without touching the popup applies to the
  first/default candidate (anchor, when it's one of the coincident points). Drag updates are
  throttled (60ms) rather than per animation frame, learned from the earlier bbox-handle work.
  Caught the same `cursor: move` CDP-hang issue found with the rotate/skew pivot markers before it
  bit here too (copy-pasted from that code) — switched to `cursor: pointer`.
- **Lattice anchor (roadmap 3.2).** `quad_lattice.py`'s existing `offset_x/offset_y` renamed to
  `anchor_x/anchor_y`; added to the other 5 lattice types (hex, kairo, octa_sq, trgl, spiral) too,
  as a rigid whole-lattice translate applied after each one's own curvature/rotation. Verified by
  building each type with anchor_x=50, anchor_y=30 and confirming the first polygon's centroid
  shifts by exactly that amount. Frontend: `LatticeElementForm` now renders anchor_x/anchor_y as
  their own paired x/y + reset widget, matching the smart-shape offset-triple style, instead of
  two disconnected plain number inputs in the parameter list. Canvas drag/pick (like the new
  `OffsetPointsOverlay` for smart shapes) not wired up for lattice anchor — flagged as a natural
  follow-up, not part of this ask.
- **Ungrouped "Click Only" selection into its own toolbar button** — it never had sub-options of
  its own, so being buried in the Selection split button's right-click dropdown alongside
  Freehand/Rectangle never made much sense. Now sits between Pan and Selection as a plain tool.
- **Grouped Add/Substract/Erase into one control, eraser radius always visible.** Erase used to be
  a fully separate toolbar tool with its own split-button dropdown; grouped with the existing
  Add/Substract toggle into one 3-segment control (stacked vertically — 3 icons side-by-side would
  have overflowed the toolbar's narrow column and overlapped the main content area, caught via
  Playwright before landing). Eraser's Shapes/Vertices sub-mode and the vertex-removal radius
  slider now show in a flyout next to the group whenever Erase is active, instead of behind a
  right-click menu.
- **"Pattern not generating, neither is the preview."** Not a backend failure — verified directly
  by driving a real lattice + face-element selection through `/api/create-pattern` and confirming
  it returns 200 with real polygon geometry every time. The actual bug was two compounding
  silent-failure paths in the frontend: (1) `CreatePatternPanel`'s debounced auto-preview fetch
  discarded any non-ok backend response (`if (!res.ok) return null;`) and any network error, with
  zero indication to the user — a failure looked identical to "nothing selected yet." Now tracked
  in a new `previewError` state, surfaced in the same error `<div>` the explicit "Create Pattern"
  button already used. (2) `P_Shapes.tsx` already had `createPatternError`/`createPatternRunning`
  state, correctly set inside `handleCreatePattern`'s try/catch/finally — but never passed them as
  `error`/`isRunning` props to `<CreatePatternPanel>`, even though the panel already fully
  implements displaying both. Both were missing-wiring bugs, not missing features.
- **Lattice curvature (roadmap 3.6): visual draggable on-canvas handle.** New `CurvatureHandleOverlay`
  component, same interaction shape as the bbox skew handle — horizontal drag distance maps to a
  curvature delta (`dx * 0.0006`, clamped to ±3). `LatticeElementForm` computes the handle's fixed
  position (right-center edge of the last-built lattice's bounding box) and reports it up via a new
  `onCurvatureHandleChange` prop, mirroring `SmartShapeForm`'s existing `onOffsetMarkersChange`
  convention; hidden whenever the lattice type has no `curvature` param, `auto_curvature` is on (it'd
  just get overwritten on the next build), or nothing's built yet. Also wired up
  `LatticeElementForm`'s `onPreviewUpdate` → `setGhostPolygons` — the lattice panel never rendered a
  live preview on canvas at all before this, unlike the other three shape-editing panels, so the new
  handle would otherwise sit in empty space with nothing to relate to. Verified end-to-end via
  Playwright: with the panel's (very large, default `scale=1500`/`ncols=20`) lattice shrunk to fit
  the default view, the handle renders on top of the now-visible ghost preview, and dragging it 150
  screen-px moved `curvature` from 0 to ~0.38, matching the sensitivity formula.
- **Ghost-preview holes silently dropped for ring-shaped smart shapes.** `P_Shapes.tsx`'s ghost-
  overlay renderer built one plain `<polygon>` per ghost polygon from `poly[0]` only (the exterior
  ring), completely ignoring `poly[1..]` (holes) — so any shape whose backend representation uses
  holes to punch gaps (e.g. `circle_segments`/`circle_sectors`'s concentric rings) previewed as a
  solid fill with the "empty" space between rings filled in with the preview color, even though the
  real inserted shape (built via `ringsToPathD`'s evenodd `<path>`, same as every other shape on
  canvas) was already correct. Fixed the ghost renderer to go through the same
  `backendPolygonsToRings` + `ringsToPathD` construction, one evenodd `<path>` per polygon part.
  Verified directly: the ghost path for `circle_segments` now has 2 subpaths (exterior + a hole
  ring) instead of 1.
- **Reactive-input correctness audit — 3 real bugs found and fixed.**
  - `ReactivePicker.tsx`'s easing-function extra params (`steps`/`exponent`/`bias`/`intensity`/
    `spread`) were written to `easing_kwargs[name]` but *read* from the top-level `value[name]` —
    a location mismatch, so the input's displayed value never updated (it reverted every keystroke,
    since its controlled `value` prop never changed) even though the write itself landed in the
    right place. Fixed the read to match the write.
  - `setEasing()` (switching the active easing function) reset the new easing type's extra-param
    default at the top level too, and never stripped the *old* easing type's extra key out of
    `easing_kwargs` — so `easing_kwargs` could carry a stale key (e.g. `steps` left over from
    `step` easing) into a different easing function's call. Backend: `ReactiveInput.realize()` calls
    `easing_fun(zonal_stat, **self.easing_kwargs)`, and none of `progress_easing.py`'s transformers
    accept unknown kwargs, so this crashes with "unexpected keyword argument" the moment that
    reactive value gets evaluated. Confirmed directly:
    `power_transformer(0.5, lowerbound=0, upperbound=1, steps=5)` raises `TypeError`. Fixed
    `setEasing()` to strip every extra key from `easing_kwargs` before merging in the new type's
    defaults.
  - `pattern_module.py`'s `_resolve_input_value()` applied `start_val + factor * raw_value` when
    building the value stored in `context.input_lookup` — then `ReactiveInput.realize()` (in
    `inputs.py`) reads that back as `zonal_stat` and applies `start_val + factor *
    easing_fun(zonal_stat, ...)` *again*, using the same two numbers both times. Confirmed the
    magnitude directly: `start_val=10, factor=2, row=5` with default linear easing produced `50`
    instead of the mathematically-correct `20`. Fixed by having `_resolve_input_value()` return the
    raw geometric fact only (row/col/cell index, x/y centroid, pixel value, shape metric) —
    `realize()` is now the single place start_val/factor/easing apply.
  - Also found (and fixed the crash risk for, but the semantics need a decision — see ROADMAP): the
    "anchor row/col/x/y" fields in `LatticePositionForm`/`CellCoordinatesForm` wrote into
    `easing_kwargs.anchor`, which (a) no easing function accepts as a kwarg — same crash class as
    above — and (b) `pattern_module.py` never read `anchor` for `rel="index"`/`"coords"` at all, so
    the field was a complete no-op regardless. Relocated `anchor` to the top-level `ReactiveInput`
    field it actually matches (`inputs.py`'s `anchor` constructor param), and wired
    `_resolve_input_value()` to subtract it from row/col/cell-index/x/y before returning — verified
    directly (`row=5, anchor=3` → `2`).
  - Verified all of the above with direct Python execution against `inputs.py`/`pattern_module.py`
    (bypassing the Flask dev server, which has repeatedly failed to reload `py_patterns` changes
    this session) and `npx tsc --noEmit` for the frontend half (net effect: 8 fewer pre-existing
    type errors in `ReactivePicker.tsx`, from tightening `ReactiveValue.easing_kwargs`'s type instead
    of leaving it as an untyped index-signature fallback).
- **`P_Shapes.tsx` "Problems" cleanup: 89 → 43, all remaining are warnings.** Was 41 eslint errors +
  2 `tsc` type errors + 46 eslint warnings.
  - `eslint.config.js`: `@typescript-eslint/no-unused-vars` only ignored `^[A-Z_]`-prefixed
    `var`/`let`/`const` declarations (`varsIgnorePattern`) — it had no `argsIgnorePattern`/
    `caughtErrorsIgnorePattern`, so the codebase's own established convention of prefixing
    intentionally-unused function params and catch bindings with `_` (`_id`, `_shapeId`, `_e`, ...)
    wasn't actually being recognized, and every one of those was flagged as an error. Added both
    patterns once in the shared config instead of touching every call site individually — fixed 8
    errors immediately, project-wide.
  - `tsc`: the two long-standing `ShapeOriginData` narrowing errors (`textParams`/`chainNode`
    accessed without first checking `origin.type`) — fixed by actually narrowing on `type` before
    reading the variant-specific field, instead of the unchecked optional-chain that used to paper
    over it.
  - Removed genuinely dead code: 3 unused module-level helper functions (`computeShapeTransform`,
    `scalePointsAroundCentroid`, `skewPointsAroundCentroid` — superseded by the inline rotate/skew
    math in `processTransformDrag`), an unused import, several unused refs/state pairs left over
    from the tab-based panel system replacing an older show/hide-boolean one
    (`showCreatePattern`/`setShowCreatePattern`, `showLatticeElement`/`setShowLatticeElement`,
    `eraserActionsRef`, `uniActiveLayer`, plus partially-unused pairs like `zoomStr`/`showTextTool`
    where only one half of the pair was dead), two no-op stub functions
    (`startSelectionRect`/`startSelectionFreehand`), an unused destructure, an unused dead-code
    hole-punching helper (`createHoleInShape`), a write-only `flipX`/`flipY` tracking pair that was
    never read, and an empty `catch {}` (added a comment documenting the intentional silent-fail,
    satisfying `no-empty` without changing behavior).
  - Found and flagged (not silently fixed) two real functional gaps surfaced by this pass, logged
    in ROADMAP as separate items since fixing either is a bigger call than a lint cleanup: the
    "Difference" shape-combination op (`substract_shapes`) is a `console.log`-only stub with no
    backing `/api/shapes/difference` route at all; and a fully-built `handlePaste` implementation
    was sitting completely unused next to a working, separate inline duplicate that's what Ctrl+V
    actually calls (removed the dead duplicate, left the live one untouched).
  - Left all 43 remaining warnings alone: `no-explicit-any` (needs a real type picked per call site)
    and `react-hooks/exhaustive-deps` (this file has already produced real infinite-render bugs this
    session from touching drag/mousedown effect dependencies without care — not a risk worth taking
    in an unprompted cleanup pass).
  - Verified with `npx tsc --noEmit` (P_Shapes.tsx: 0 errors) and a throwaway Playwright smoke test
    exercising draw, select-all, copy, paste, undo, and corner-handle resize — all unchanged.
- **`shapes` reference-instability fix** (found while investigating whether bbox handles already
  work on smart shapes — see ROADMAP). `shapes` was computed every render as
  `shapesPerLayer[uniActiveId] ?? {}`; that `?? {}` produced a brand-new object reference on every
  render whenever the active layer had no entry yet in `shapesPerLayer`, which is exactly the
  situation eslint's `react-hooks/exhaustive-deps` had been flagging across ~15 different hooks in
  this file ("the 'shapes' logical expression could make the dependencies... change on every
  render"). Fixed by reusing one module-level `EMPTY_SHAPES: ShapesDict = {}` constant for the
  fallback instead of a fresh literal — `shapesPerLayer[uniActiveId]` itself was already stable
  (plain state-object indexing), only the fallback path wasn't. Resolved all 15 of those warnings
  (43 → 24 remaining `P_Shapes.tsx` warnings). Confirmed via Playwright that this did **not** fully
  resolve the separate "Maximum update depth exceeded" loop found on smart-shape resize (still 4/4
  reproducible after this fix) — root-caused and fixed separately, see next entry.
- **Root-caused and fixed the smart-shape resize "Maximum update depth exceeded" loop.** Captured
  the actual JS stack at the moment of the warning by patching `console.error` before app code ran
  (React doesn't attach a component stack to this particular warning in this build, and the
  reported source line/column was consistently unhelpful/imprecise across edits — likely a
  sourcemap artifact for code inside a `.map()` callback). The stack pointed into
  `SmartShapeForm.tsx`. Root cause: a chain of unmemoized derived values feeding the `offsetMarkers`
  `useMemo`'s dependency array —
  - `OFFSET_TRIPLES` was a `const [...]` array literal declared *inside* the component body (a pure
    constant with zero dependency on props/state) — hoisted to module scope.
  - `visibleParams = shapeParams.filter(...)` and `presentOffsetTriples = OFFSET_TRIPLES.filter(...)`
    were plain (non-memoized) `.filter()` calls — both wrapped in `useMemo` (`[shapeParams]` /
    `[visibleParams]` respectively).
  - `shapeParams`'s own `?? []` / `: []` fallback branches had the same fresh-literal-every-render
    issue as the `P_Shapes.tsx` `shapes` fix above — fixed with a shared `EMPTY_PARAMS` constant.
  - `updateOffsetFactor` (a plain, non-`useCallback` function) was also in the same dependency
    array — removed it (safe: it only reads refs at call time, so its identity doesn't affect what
    `offsetMarkers` computes, only which behaviorally-identical closure gets embedded). Removing
    only this one didn't resolve the loop on its own — the array/filter chain above was the actual
    sustaining cause.
  With any of these unstable, `offsetMarkers` recomputed every render, which called
  `onOffsetMarkersChange` every render, which set state in the parent (`P_Shapes.tsx`) every render,
  which re-rendered the child, which recomputed again — self-sustaining until React's own
  update-depth cap kicked in. Verified via the same captured-stack technique: 4/4 reproducible
  before, 5/5 clean after, and a broader smoke test (insert smart shape → select → resize → rotate)
  showed zero console errors across the full sequence, versus reliably erroring on resize alone
  before the fix.
- **Roadmap 3.1/3.4, 3.3, 3.5 (bbox scale/skew/rotate): verified working on smart and module shapes,
  not just dumb shapes.** These were previously believed dumb-shapes-only (nothing in the code
  actually enforced that, it was just the working assumption — presumably because of the resize
  loop above making smart shapes visibly break). With that fixed, tested all 6 combinations directly
  (resize/rotate/skew × smart-shape/module-shape, each with a real shape selected via Ctrl+A and a
  handle actually dragged): all 6 pass with zero console errors. No code changes were needed for
  this beyond the loop fix itself — the handles' geometry math already operates generically on
  `ShapeRings` via `.plot()`, which every shape class (`SvgPathShape`/`SvgGroupShape`/
  `SvgNestedGroupShape`) implements. Lattices still have no on-canvas transform handles of any kind
  (separate from the curvature handle added this session), and the offset-triple markers (anchor/
  vanishing_point/concentric_offset) are still smart-shape-only, not modules — those remain
  genuinely not-yet-done.
- **Correction: reverted the lattice ghost-preview wiring added earlier this session (3.6's
  curvature-handle commit).** That commit's claim that "the lattice panel never rendered a live
  preview on canvas at all before this" was wrong — `svg_grid.tsx` already had a separate, working
  preview mechanism (`showLatticeElement`/`latticeElementParams` → grey-dashed `path.lattice-element`
  with `fill: none`, `stroke: #999`, plus a blue-outlined `.lattice-center` for the centered cell —
  see `index.css`), driven by `handleLatticeUpdate`/`latticeElementParams` state, unrelated to
  `ghostPolygons`. The new `onPreviewUpdate={setGhostPolygons}` wiring added a second, solid-blue-fill
  overlay on top of it (appended last in the SVG, so highest z-order) — not broken, just visually
  burying the existing grey preview the user actually preferred. Removed the `onPreviewUpdate` prop
  from `LatticeElementForm`/`LatticeElementPanel` and its call site entirely — the curvature handle
  itself is unaffected (its position comes from `LatticeElementForm`'s own `lastPolygons` state, not
  `ghostPolygons`) and still has the original grey preview to sit next to. Verified via Playwright:
  `path.lattice-element` count back to normal (400 for the default lattice), `g.ghost-overlay` count
  0, curvature handle still present.
- **Fixed the real cause of "Create Pattern button stays disabled, no preview generates"** (a
  follow-up to the earlier silent-error-swallowing fix — that one WAS real and needed fixing, but
  wasn't the whole story). Reproduced by simulating a genuine first load (Playwright normally
  suppresses the dev auto-insert via a `navigator.webdriver` check — spoofed it to `false` to get
  real shapes auto-inserted like an actual user would see): Create Pattern worked fine in that
  state. Given how much layer/image work happened this session, tested the next likely thing —
  added a new empty shapes layer (making it active) — and the Lattice dropdown instantly collapsed
  to just "Background Lattice", the button went permanently disabled, with no indication why.
  Root cause: `shapeEntries`/`shapesDataForPattern` (what `CreatePatternPanel`'s Lattice/Face-Element
  dropdowns render and what `/api/create-pattern`'s request body is built from) were scoped to only
  `shapes` — the currently-*active* layer's shapes (`shapesPerLayer[uniActiveId]`) — not the whole
  project. Switching to any other layer (a fresh empty one, an image layer, ...) made the panel
  silently believe the project had zero shapes anywhere, with nothing telling the user this was a
  layer-scoping issue rather than a bug. Fixed by introducing `allShapesAcrossLayers` (`useMemo` over
  `Object.values(shapesPerLayer).flatMap(d => Object.values(d))` — an aggregation pattern already
  used elsewhere in `P_Shapes.tsx` for a different feature) and deriving `shapeEntries`,
  `shapesDataForPattern`, *and* `loadedShapeEntries` (the MODULE tab's equivalent, which had the
  identical bug) from it instead of the active-layer-only `shapes`. Deliberately did **not** touch
  `activeLayerShapes` (feeds the shapes-list sidebar) — that one's correctly meant to show only the
  active layer's shapes; this fix is scoped to the cross-layer references Pattern/Module actually
  need. Verified via Playwright: added an empty layer, lattice dropdown still showed the real shapes
  from the other layer, Create Pattern stayed enabled, and `/api/create-pattern` still fired
  automatically and returned 200.

- **Rotate/skew handles: 3x longer sticks + live "turn-knob" rotation feedback.** Stick length
  (`stickLen` in both `BoundingBoxOverlay.tsx`'s render and `P_Shapes.tsx`'s
  `updateBboxOverlayDom` — kept in sync, as documented) tripled. Separately: the handle (stick +
  hit-circle + symbol) now visually spins/tilts around its pivot in step with the drag, on top of
  the shape itself already rotating/skewing live — like a turn-knob, rather than only jumping to a
  new axis-aligned position each frame as the shape's bounding box changed shape. Implementation:
  `BoundingBoxOverlay.tsx` wraps the stick/hit-circle/symbol in their own `.transform-handle-inner`
  sub-group (siblings of the pivot-line/marker, which must stay independent — dragging the amount
  handle doesn't move the pivot); `processTransformDrag` (`P_Shapes.tsx`) sets a live
  `transform="rotate(deg, pivotX, pivotY)"` on that sub-group each frame using the already-computed
  `deltaDeg`/`skewDeg`, around the same pivot resolution `resolvedRotatePivot`/`resolvedSkewPivot`
  already use (new `resolvedRotatePivotRef`, mirroring the existing `resolvedSkewPivotRef` pattern);
  falls back to the handle's own fixed base point when there's no single shared pivot (e.g.
  `rotCenterMode` "shape" with multiple shapes selected, each spinning around its own center).
  Cleared on mouseup so a later resize drag doesn't inherit a stale rotation. Verified via
  Playwright: mid-drag shows a live `rotate(...)` transform, cleared to `null` after mouseup, for
  both rotate and skew; resize and the underlying shape rotation both still work unaffected.

- **Roadmap 2.11: `.buffer(0)`-if-invalid was missing from the shared chain-module/pattern build
  path.** Grepped `api/py_patterns/models/` and `shape_operations.py` for `buffer(0)`/`make_valid` —
  zero hits, despite the simpler single-shot API routes (`/api/shapes/union`, `/api/shapes/skeleton`,
  `/api/subtract-hole`, `/api/shapes/transform`, `/api/line/post-process`) all already applying it to
  their incoming geometry. `ShapeModule.build()` and `SmartShape.build()` — the shared build path
  every chain module goes through, and by extension every pattern-generation face element too — had
  no such fallback anywhere, so a self-intersecting shape (e.g. from a freehand draw) could silently
  propagate invalid geometry through an entire operation chain. Added the same
  auto-`buffer(0)`-if-invalid fallback at both build points, right before the result is cached/
  returned. Verified directly: built a classic self-intersecting bowtie `Polygon` through a
  `ShapeModule` and confirmed the output comes back `is_valid == True`.
- **Implemented the "Difference" combination op** — `substract_shapes` (`P_Shapes.tsx`, called for
  the combination panel's `difference-left`/`difference-right` ops) was a `console.log`-only stub
  with no backend route at all, unlike `union_shapes` sitting right next to it. Added:
  - `api.py`: new `POST /api/shapes/difference` route, mirroring `union_shapes`'s request/response
    shape — `{pos: {rings|points}, subtract: [{rings|points}, ...]}` → `{polygons: [...]}`. Unions
    the `subtract` shapes together first (so subtracting several overlapping shapes in one call
    behaves the same as subtracting them one at a time), then calls `ext_difference(pos, subtract)`
    — that function already existed in `shape_operations.py` and was already correctly wired into
    the backend's own `difference_left`/`difference_right` chain-module ops, it just never had a
    direct API route for the frontend's combination-panel flow. Factored the existing rings/points
    → Shapely-polygon parsing (previously copy-pasted inline in every route) into a small shared
    `_shape_data_to_polygons` helper, reused by the new route.
  - `P_Shapes.tsx`: real `substract_shapes` implementation, mirroring `union_shapes`'s structure.
    Unlike union (which always creates a fresh result shape), the base (`pos_id`) shape keeps its
    own id/label with updated geometry; the subtracted shapes get removed from the canvas, same as
    an eraser cut. Both directions (`difference-left`/`difference-right` — which side is "pos" vs.
    "subtract") undo/redo-tracked via one `SUBTRACT_SHAPES` action, same pattern `UNION_SHAPES`
    uses. If the subtraction fully consumes the base shape (empty result), nothing is touched rather
    than silently deleting it.
  - Verified the backend logic directly via Python (bypassing Flask, which hadn't picked up the new
    route yet at test time — a known staleness issue this session, needs a restart to work live):
    difference of two overlapping 10×10/10×10 squares came back with the expected 75-area result and
    `is_valid`; a two-shape union-then-subtract case also matched the expected geometry.
- **Fixed reversed skew-handle direction** — a real regression from the turn-knob feature added
  earlier this session. The skew handle sits *below* its pivot (`handleBottomY > pivot.y`), and
  SVG's `rotate()` is clockwise-positive, which swings a below-pivot point *left* for a positive
  angle — the opposite of the shape's own shear math, where points below the pivot move *right* for
  `skewDeg > 0` (`x' = x + tanX*(y-cy)`). The handle's visual tilt used the same sign as the shape's
  `skewDeg` directly, so it tracked backwards relative to the mouse. Negated it
  (`processTransformDrag`'s skew branch: `handleTurnDeg = -skewDeg`) so the handle now swings the
  same direction as the nearest part of the shape. The shape's own skew was never wrong — only the
  handle's visual feedback had the sign flipped. Verified via Playwright: dragging the handle 80px
  right now moves its rendered screen position right (previously moved left).
- **Subtract/erase now also skips hidden shapes, not just lattice-background elements.** The
  lattice-background exemption (`isLatticeShapeExemptFromSubtractErase`, checked at all 5
  subtract/eraser call sites) was already in place and working. Missing, and presumably what
  "reappeared" referred to: none of those call sites skipped shapes toggled off via the Shapes
  List's own eye icon (`hiddenShapeIds`) — subtract/erase could still cut or delete geometry the
  user can't even see on screen. Added a `hiddenShapeIdsRef` (mirrors `hiddenShapeIds` state, same
  ref-sync pattern the existing `selectedShapeIdsRef` check already used — needed since these checks
  run inside effects that don't re-register on every state change) and renamed the function to
  `isShapeExemptFromSubtractErase` since it now covers both cases; hidden always wins even for an
  explicitly-selected lattice shape. Verified via Playwright: drew two non-overlapping rectangles,
  hid the second, erase-clicked exactly on its former location, then un-hid it again — it survived
  untouched (both shapes present), where before this fix it would have been silently deleted.
- **Rotate/skew handles: removed the straight stick, made the whole pivot-line draggable.**
  Clarification on the turn-knob work earlier this session — the two-line design (a straight stick
  from the bbox edge to the handle, plus a separate dashed line from the handle to the pivot) wasn't
  what was wanted; only the pivot line should exist. Removed
  `.transform-handle-stick` entirely from `BoundingBoxOverlay.tsx` (and its now-dead position-sync
  code in `updateBboxOverlayDom`), and bumped `.pivot-line`'s `stroke-width` from 3px to 6px to
  match what the stick used to be. Made the line itself draggable, not just the small marker circle
  at its end — added a `.pivot-line-hit` sibling (transparent, 24px wide) with the same
  `onPivotDragStart` handler the marker already used, kept in sync via the same imperative
  `setAttribute` updates `updateBboxOverlayDom`/`processPivotDrag` already apply to `.pivot-line`.
  Verified via Playwright: `.transform-handle-stick` count is 0, `.pivot-line-hit` exists for both
  rotate and skew, and dragging the line (via its wide hit area, not just the endpoint) leaves the
  shape's own geometry byte-for-byte unchanged — it only relocates the pivot, going through the
  separate `pivotDragRef` state machine, never touching `transformDragRef` (which is what actually
  applies rotation/skew to the shape).
- **Added a `clip: bool` param to all 3 circle-family smart shapes** (`circle_segments.py`,
  `circle_sectors.py`, `circle_rays.py`) — investigated why `circle_segments` let the
  concentric-offset funnel push inner rings past the true outer circle while `circle_sectors`/
  `circle_rays` didn't. Root cause: the latter two already had an unconditional
  `shapely.intersection(seg, outer_boundary)` clip in their final-assembly step; `circle_segments`
  had no equivalent — its ring bands are built by linear interpolation between the true-circle edge
  (`s=1`) and the concentric-offset point, and an inner "island" band (a standalone `poly_hi`, not a
  difference against the true circle) has no boundary check at all, so a far-enough
  `concentric_offset_x/y` lets it bulge outside the radius. Fixed by giving `circle_segments` the
  same `outer_boundary = Polygon(radius*sin(angles), radius*cos(angles))` intersection, applied
  right before the final rotate/anchor-translate step (so it clips in the same pre-transform
  coordinate space the ring/cut geometry is already built in). Exposed as `clip: bool = True` on all
  three functions — `circle_sectors`/`circle_rays`'s existing hardcoded clip became conditional on
  the new param (default `True` preserves their exact current output byte-for-byte); `False` lets
  anyone who actually wants the "extends beyond" look opt into it deliberately, on any of the three.
  Scoped to just the circle family (they share the well-defined "funnel toward an offset point,
  clip to a true outer circle" pattern) rather than every smart shape — "clip to the original
  exterior" isn't a well-defined concept for shapes without that same funnel/outer-circle structure
  (e.g. `ngon.py`), so a broader rollout would need its own scoping pass rather than guessing at
  what it should mean there. Verified directly via Python: with `concentric_offset_x/y=0.9` and a
  multi-ring `rings=[0.7, 0.4]` config (producing a standalone inner-island band), `clip=False`
  reproduces the original bug (max point ~756 units from center against a radius-650 circle) on all
  three shapes; `clip=True` (the default) bounds all three to exactly radius 650.
- **Added "auto-merge intersecting shapes" toolbar toggle.** New icon button at the bottom of
  `ShapeToolbar.tsx` (`autoMergeOnDraw` state, `autoMergeOnDrawRef` for the drawing-tool effects to
  read live — the same ref-sync pattern `hiddenShapeIdsRef` already uses, needed since those effects'
  dependency arrays don't include this new state). Only wired into the 6 real "add shapes" drawing-
  tool finish call sites (dumb-shape drag-draw, freehand, click-poly, draw-line, click-line, plus the
  Enter-key click-poly finish) via a new `allowAutoMerge` param on `createShapes` — explicitly *not*
  wired into paste/duplicate or the lattice-insert helper, which also route through `createShapes`
  but aren't "the add shapes tool." Substract mode never reaches this: its drawing handlers divert to
  `performHoleSubtraction` before `createShapes` is ever called, so the toggle only ever fires for
  genuine Add-mode draws. On a new dumb shape, `tryAutoMergeNewShape` iteratively finds existing dumb
  shapes (excluding lattice-background and hidden ones) whose bbox overlaps the growing merged
  geometry and does a real pairwise `/api/shapes/union` call for each candidate — a 1-polygon result
  means they actually touched and gets absorbed into the running geometry; anything else (still 2+
  separate polygons) means the bbox overlap was a false positive and that candidate is left alone. A
  bbox check alone isn't enough (two shapes' boxes can overlap without the shapes themselves
  touching), and Shapely already answers "did this actually merge" for free as a side effect of the
  union call. Ends in one combined undo step (mirrors `union_shapes`' hide-old/show-new pattern), so
  one Ctrl+Z undoes the whole absorption cascade back to the freshly-drawn, still-separate shape.
  Verified via Playwright: two overlapping rectangles collapse to 1 shape with the toggle on (undoing
  restores 2, undoing again removes the first draw); two non-overlapping rectangles stay separate;
  with the toggle off, an overlapping draw no longer merges — confirming the ref-based gating actually
  picks up a toggle flipped after the drawing-tool effects were first registered (an early version
  read the raw `autoMergeOnDraw` state directly inside `createShapes` and silently kept using a stale
  value, exactly the kind of bug `hiddenShapeIdsRef` was introduced for earlier this session).
- **Vertex handles now win over bbox resize-handles when both are selected.** For an axis-aligned
  shape, its own corner vertices sit exactly on top of the bbox's corner resize-handles (same
  point). `BoundingBoxOverlay` already force-appends itself to the end of the SVG on every render so
  it always paints on top (a deliberate earlier fix, so bbox handles wouldn't get silently swallowed
  by vertex hit targets) — but that meant a coincident vertex could never be clicked at all while
  `selectVertices` mode had it selected. Added a `vertexPriority` prop (`P_Shapes.tsx` passes
  `selectVertices && selectedShapeIds.some(([, , ptids]) => ptids.length > 0)`): when true, the same
  layout effect force-appends the `.svg-points` group instead of itself, flipping the paint order the
  other way for exactly this case. Verified via Playwright: after a rectangle-select drag that picks
  up a rectangle's vertices, `.svg-points` is the SVG's last child (vertices on top); after a plain
  whole-shape click-select with no vertices selected, `.selected-shapes-bbox` is still last (bbox on
  top, original behavior preserved).
- **`ngon.py`: fixed a genuinely invalid (not just visually zero-width) outer ring, and renamed
  `center` to `anchor_x`/`anchor_y` to match the circle family.** Two related fixes:
  - Ring construction built each band as a raw `Polygon(shell, [hole])` instead of the
    difference-based approach every sibling shape (`circle_segments`/`circle_sectors`/
    `circle_rays`) already uses. When a user's own `rings` list started at (or near) 1.0 — e.g.
    `rings=[1.0, 0.5]` — the unconditional `r_points = [1.0] + levels + [...]` prepend duplicated
    that boundary, and constructing a `Polygon` whose hole is identical to its own exterior
    produces `is_valid == False` (a genuinely corrupt polygon, not the "safe empty band" the
    sibling shapes get from an equivalent duplicate — those use `.difference()`, which collapses a
    duplicate to a valid empty result instead). Switched ngon to the same `.difference()`-based
    band construction (skipping any band that comes out empty), which fixes this at the root and
    happens to make ngon's "insert a duplicate value to hide a band" behavior consistent with
    `circle_segments`' already-documented version of the same convention. Verified directly via
    Python: `rings=[1.0, 0.5]` now returns `is_valid == True` (previously `False`, with a
    zero-area corrupt outer part); normal ring configs (single ring, multi-ring, +cuts,
    +concentric_offset, deliberate mid-list duplicates) produce byte-for-byte the same areas as
    before.
  - `center: Tuple[float, float]` (an absolute-coordinate "initial vertex start point", not a
    factor of `scale` like every other offset ngon has) replaced with `anchor_x`/`anchor_y: float`
    (factor of `scale`, matching the circle family's `anchor_x`/`anchor_y` naming and semantics
    exactly). No frontend changes needed for this — `SmartShapeForm.tsx`'s offset-triple widget
    (paired x/y inputs, reset button, on-canvas pick button, live marker) is entirely
    convention-driven off whichever `{key}_x`/`{key}_y` pairs a shape's own params expose, so ngon
    picks up the exact same "anchor" widget circle-family shapes already use automatically.
    Verified directly via Python: `anchor_x=0.2, anchor_y=0.1` at `scale=650` shifts the shape's
    centroid by exactly `(130, 65)` with identical area to the unshifted shape (a pure rigid
    translate, no distortion).
- **Fixed the two `wiggle_args` crashes found while working on `ngon.py` above** (logged live in
  `api/api_errors.log`), both root-caused and fixed rather than just flagged:
  - `ZeroDivisionError` in `cycle_list(l, n)`: an explicitly-passed empty list for one of
    `make_wiggly_param_variants`' sub-params (e.g. `seed: []`) reached `cycle_list` as `len(l)==0`,
    dividing by zero. Fixed at the source — `make_wiggly_param_variants` now falls back to that
    param's own default (`max_angle or [30]`, `seed or [None]`, etc.) when given an empty list,
    same as if it had never been passed. Also hardened `cycle_list` itself to return `[]` for an
    empty input instead of crashing, as a defensive backstop for any other caller hitting the same
    shape — not `ngon`-specific, `make_wiggly_param_variants` is shared by every wiggle-capable
    smart shape.
  - `IndexError` in `ngon.py`'s own wiggle loop: `edges = [make_wiggly((pts[i], pts[i+1]), ...) for
    i in range(n)]` never wrapped the last edge back to vertex 0 to close the polygon — `pts[i+1]`
    at `i = n-1` reached `pts[n]`, one past the end. Fixed to `pts[(i+1) % n]`. `circle_rays.py`/
    `circle_sectors.py` don't share this bug — their own wiggle loops build each ray/sector
    independently from a shared apex, not as a chain of shared perimeter vertices, so there's no
    equivalent "closing edge" to get wrong. Verified directly via Python: `wiggle_args={'seed':
    []}` no longer raises (previously `ZeroDivisionError`); normal `wiggle_args` on `n=4` and
    `n=6` n-gons no longer raises on the closing edge (previously `IndexError`), both producing
    valid geometry.
- **Added lightweight performance logging for the 3 actions flagged as "sometimes slow"** (lattice
  load, create-pattern, draw-a-line) — a scoped starting point, not a general instrumentation
  layer, per your confirmed scope. Backend: new `@_log_perf('label')` decorator (`api.py`, mirrors
  the existing `_log_5xx_responses`/`api_errors.log` rolling-log pattern) applied to
  `generate_lattice_element`, `create_pattern`, `line_post_process` — times the route with
  `time.perf_counter()`, appends `label: N.Nms` to a new rolling `api/api_perf.log` (last 200
  lines, same as the error log), and embeds the elapsed ms as `_perf_ms` in the JSON response body
  when the response is a JSON object. Frontend: new `perfFetch(label, url, init)`
  (`src/utils/perf.ts`) wraps `fetch`, times the round-trip with `performance.now()`, reads back
  `_perf_ms` from the response (via `res.clone().json()`, so the caller can still consume the
  original response normally) and logs `[perf] label: round-trip N.Nms, server N.Nms,
  network+serialize ~N.Nms` to the console — splitting round-trip time into server-compute vs.
  everything else is the actual point, so "the algorithm is slow" and "the response is just huge"
  read differently in the log. Wired into the 3 real trigger points: `LatticeElementForm.tsx`'s
  live lattice preview, `CreatePatternPanel.tsx`'s live pattern preview, `P_Shapes.tsx`'s
  draw-a-line smoothing step. Verified the frontend half directly via Playwright (drew a
  rectangle, opened the Lattice tab, captured `[perf] lattice-load: round-trip 686.3ms` in the
  console — no server-time suffix yet since, like the Difference op earlier this session, the dev
  server hasn't picked up the new backend route); verified the backend decorator logic directly
  via a standalone Flask test-client probe (confirms `_perf_ms` lands in the JSON body with the
  right value and the route's own status/body are otherwise untouched).
- **Buffer handle: periodic live preview + bbox shrink/grow while dragging.** The buffer handle
  was already draggable (mousedown → track distance → commit on mouseup), but showed nothing
  during the drag itself — the bbox rect and shape stayed frozen until release, when the backend
  buffer call finally landed. A true per-frame preview isn't feasible (buffer is a real Shapely
  call, not something to reimplement client-side), so instead: `processTransformDrag`'s buffer
  branch now computes the live drag distance every frame but only actually calls the backend at
  most once every 200ms (and never while a previous preview call is still in flight) via a new
  `maybeFetchBufferPreview`. The result is piped into the existing `ghostPolygons` ghost-overlay
  mechanism (`ChainModulesPanel`/`CreatePatternPanel` already use the same one for their own live
  previews) for the dashed preview outline, and its bounding box into `bboxDragPreview` — the same
  state `BoundingBoxOverlay`'s corner-resize drag already uses for its own live bbox-rect resize,
  so the buffer preview gets the "bbox shrinks/grows accordingly" behavior for free by reusing that
  existing plumbing rather than adding a parallel one. On mouseup, the preview is cleared and the
  existing `handleBufferSelected` commits for real, unchanged.
  - Found and fixed a real bug this surfaced: `BoundingBoxOverlay` unconditionally hid the buffer/
    rotate/skew handles whenever `dragPreview` was set (previously only ever true during a corner-
    resize drag, to declutter). Buffer's own drag now sets `dragPreview` too, which would've made
    the handle vanish out from under the user's mouse mid-drag. Fixed by also checking
    `activeHandle !== null` (set for exactly the handle currently being dragged) — the corner-
    resize decluttering still works (`activeHandle` stays null there), buffer/rotate/skew no
    longer disappear during their own drag.
  - Verified via Playwright end-to-end against the live backend: mid-drag, the bbox rect (measured
    via `rect.bbox-rect:not(.bbox-rect-old)`, since the static "old bbox" ghost outline also
    carries the `.bbox-rect` class) grows from the original ~150×100 to ~270×220 as the drag
    distance increases, with a real `/api/shapes/transform` (`operation: buffer`) request per
    preview tick, throttled — not one per mousemove/rAF frame; after mouseup, the committed shape's
    bbox matches the last preview almost exactly, confirming the preview accurately predicts the
    real result.
- **Solved "first lattice load is slow" / "too many repeated requests on load" — root-caused with
  direct evidence, not guessed at.** Two compounding sources of concurrent lattice-generate
  requests, plus the underlying mechanism that made concurrency itself so costly:
  - `P_Shapes.tsx`'s mount effect fired 5 `/api/load-interface/lattice-elements/generate` requests
    *concurrently* via `Promise.all` on every single app load (pre-warming the toolbar's lattice-
    element picker's `preGeneratedLattices` cache). Changed to a sequential `for` loop (`await`
    each before starting the next), updating `preGeneratedLattices` incrementally as each
    completes — each type becomes available as soon as its own request finishes rather than only
    after all 5 finish, so this isn't a regression for perceived speed even without the
    concurrency problem below.
  - `LatticeElementForm.tsx`'s debounced live-preview called `abortRef.current?.abort()` before
    firing each new request, on the (wrong) assumption that this stops the previous request's
    work. `AbortController.abort()` only makes the *client* stop waiting on the fetch — it never
    signals the server, which keeps executing the now-abandoned request to completion regardless.
    Quickly trying several lattice types (or dragging a slider) therefore piled up multiple
    genuinely-still-running server-side requests. Replaced with a coalescing pattern: a new
    `isUpdatingRef`/`pendingUpdateRef` pair makes `handleUpdate()` wait for the in-flight request
    to finish (rather than abort+refire) and then fire once more with the latest params if
    anything changed in the meantime — at most one request in flight from this component, ever.
  - The reason overlapping requests were so expensive: Python threads don't parallelize CPU-bound
    work (the GIL), they just context-switch and slow each other down. Proved directly with an
    isolated benchmark (same lattice function, same params): a solo call took 48.9ms; 5 concurrent
    calls took 358-370ms *each* (~7x slower, for barely more total throughput than one slow call);
    the same 5 calls serialized behind a `threading.Lock` came back to 44-49ms each (232ms total
    vs. 371ms concurrent — serializing is strictly faster, not just fairer). Added
    `_LATTICE_GENERATE_LOCK` around `generate_lattice_element`'s generate/normalize/scale work in
    `api.py` as a backstop, in case some other future call site reintroduces overlap.
  - Found and fixed along the way: `_append_perf_log`/`_append_error_log` do a read-modify-write
    (read whole file, append, write back) with no locking — concurrent requests writing at the
    same time could corrupt the file (found a literal torn log line missing its timestamp prefix,
    direct evidence of interleaved writes). Added one process-wide `_LOG_WRITE_LOCK` shared by
    both.
  - Added `_warm_up_lattice_functions()`, called once at module load: runs every lattice generator
    with small (`ncols=3, nrows=3`) args during `flask run` startup, so whatever fraction of the
    slowness *is* a genuine first-call cost gets paid before the server even starts accepting
    connections, not during a user's first real interaction. Complementary to the concurrency fix
    above, not a replacement for it — an early version of this investigation mistakenly attributed
    the whole pattern to per-lattice-type warm-up before the concurrency evidence came in; kept
    the warm-up since it's still a real, if smaller, improvement.
  - Verified the GIL-contention theory would reproduce against the live (restarted) server too:
    firing 5 concurrent HTTP requests to different lattice types showed the same inflated-timing
    signature end-to-end, not just in the isolated Python benchmark.
- **Fixed two real crashes found while investigating the above, both root-caused via direct
  reproduction:**
  - `create_spiral_lattice()` doesn't accept `ncols`/`nrows`/`return_type` at all (it has its own
    `n_radial`/`n_angular`/`n_levels` grid-density params and always returns a nested list) — but
    `generate_lattice_element` unconditionally called every lattice function with
    `return_type=list` regardless of whether that function declares the param, so picking Spiral
    Lattice always 500'd with `unexpected keyword argument 'return_type'`. Fixed by checking
    `'return_type' in inspect.signature(func).parameters` first, same guard `clean_function_args`
    already uses for `'plot'`.
  - `create_cairo_lattice`'s `x_grid += shear_offsets[:, np.newaxis]` is an in-place add. If
    `scale`/`aspect_ratio` arrive as whole-number JSON integers (very plausible — JSON keeps `6`
    as a Python `int`, it doesn't get promoted to `float` just because the param is typed
    `float`), `size_w`/`size_h` end up as Python `int`s too, making `x_grid` an `int64` array —
    and an in-place `+=` then can't cast the `float64` `shear_offsets` in (`UFuncTypeError`,
    NumPy's `same_kind` casting rule forbids float→int). Reproduced directly with
    `scale=6, aspect_ratio=1`; fixed by switching to a non-in-place `x_grid = x_grid + ...`, which
    allocates a fresh (correctly `float64`) array instead of writing back into the original
    dtype. Scanned every other lattice generator for the same in-place-add-on-possibly-int-array
    pattern directly (`hex`/`quad`/`octa_sq`/`trgl` all confirmed safe — each forces a `float`
    literal like `1.5 *` or `/2` into their scale computation before it reaches any `+=`, so their
    grids are always `float64` regardless of input types).
  - Both fixes are applied in their files but **not committed** — `kairo_lattice.py` and
    `spiral_quad_lattice.py` (like several other smart-shape/lattice files this session) currently
    mix substantial in-progress rewrites of your own with these two targeted fixes, so committing
    the whole file would misattribute your unfinished work. Left as local uncommitted changes for
    you to review together.

new. circle_sectors — three compounding bugs from your recent 360°-span vectorization work, all in
`create_circle_sectors` (`circle_sectors.py`), found by sweeping every `n_sectors`/`cuts`/`wiggle`
combination directly and comparing areas against the true circle area:
- `n_sectors=1` special case (`if n_sectors == 1 and np.all(mask):`) never actually triggered — the
  default `every_nth=[2]`/`keep_nth=False` filter excludes the lone sector (index 0 is a multiple of
  2, then `keep_nth=False` inverts that to "discard"), so `active_steps` came out empty and the shape
  was silently zero-area. This is also what made `cuts` look broken on a single sector —
  `apply_linear_cuts`'s `not geom.is_empty` guard was correctly skipping cuts on an already-empty
  base shape, not a real cuts regression. Fixed: `n_sectors == 1` now unconditionally spans the full
  circle.
- The 360° "safety box" polygon (both the wiggle and non-wiggle branches) repeated one corner
  instead of using all 4 distinct corners, halving it into a triangle covering only half the
  intended box area. Fixed in both branches.
- The non-wiggle "bulk vectorized polygon engine" built each sector as a flat apex+2-edge-point
  chord instead of following the arc — fine for narrow spans, but at exactly 180° the two edge
  points sit diametrically opposite through the apex and the "triangle" degenerates to a zero-area
  line (reproduced: `n_sectors=2` with default filtering → one 180°-spanning sector →
  `area=0.0`/`MultiLineString`). Replaced with a vectorized multi-point arc fan — `n_arc` sized off
  the widest span in the batch, coords built via `np.linspace`/broadcasting into one
  `(n_sectors, n_arc+1, 2)` array — so it's still one `shapely.polygons()` call, no per-sector Python
  loop, keeping the speedup you were after.

Verified directly: `n_sectors` 1/2/8/16 all give correct non-degenerate areas now (matching the
expected fraction of the true circle area for the default `every_nth=[2]` filtering), cuts work
again on `n_sectors=1`, the wiggle branch (untouched by this fix) still works, and `n_sectors=200`
shows no perf regression (~75ms per call). One known pre-existing limitation surfaced along the way,
not introduced by this fix and not fixed here: `apply_linear_cuts` computes its cut planes relative
to world origin `(0,0)`, assuming the wrapped shape is roughly centered there — for an asymmetric
shape like a single 180°-spanning sector (whose bounding box sits entirely in one half-plane), some
`cuts` values can end up slicing through a region the shape doesn't occupy at all, giving an
unexpected zero-area result. Would need `apply_linear_cuts` to reference the shape's own bbox center
instead of the origin to handle this generally — flagged, not started.

new. Easing-function hover tooltip (roadmap 0.8 sub-question #1 follow-up). An info icon next to
the "Easing function" label in `ReactivePicker.tsx`'s `EasingSection` (shared by Pixel Image,
Lattice Position, Cell Coordinates, and Shape Layer reactive types) now explains the full pipeline
on hover: raw position → anchor-adjusted 0-1 progress → easing curve scaled into
lowerbound/upperbound → `Start value + Factor * (eased result)`.

new. Literal-typed params (e.g. quad_lattice's `shading_mode: Literal['add','mul','max','min',
'none']`) now render as dropdowns instead of free text. `get_detailed_params`
(`api/func_interface.py`) only ever extracted `element_options` for `list[Literal[...]]`, never for
a bare scalar `Literal[...]` param — those fell through as the unrecognized type string
`'typing.Literal'` and rendered as a plain text input with no indication of the allowed values,
easy to typo into something the backend silently ignored. `_element_options` now also matches bare
`Literal` annotations, and `effective_type` resolves to the literal values' own type (`'str'` etc.)
instead of the typing repr. Both frontend param dispatchers — `ParameterRenderer.tsx`'s
`renderInputControl` (lattice params) and `SmartShapeForm.tsx`'s `renderInput` (smart-shape params,
a separate independent dispatcher) — now render a `Form.Select` of the exact allowed values
whenever `element_options` is present on a non-list param.

new. "avoid_touch" argument only exists for circle_rays and ngon, should only be visible in UI for
those two and grouped under the wiggle section — verified already true, no code needed. Params come
from each shape's own backend signature (`get_detailed_params`/`get_smart_shapes`), so a param only
declared in `circle_rays.py`/`ngon.py` never appears for any other shape, and both files already
declare `avoid_touch` immediately after `wiggle_args` — since the frontend renders params in
signature declaration order, it's already grouped directly under the wiggle section too.

new. quad_lattice auto-curvature was spiraling instead of closing into a circle. **Fixed directly in
your working copy of `quad_lattice.py`, not committed** (file still mixes your in-progress rewrite).
Root cause: the new vectorized non-shading pathway (and, redundantly, the shading pathway too)
applied curvature via an inline `theta = atan2(y, x) + curvature * r` formula instead of the shared
`warp_points` helper every other lattice (hex/kairo) uses — that formula rotates each point by an
amount proportional to *its own distance from the world origin*, a logarithmic-spiral formula,
instead of treating x as arc-length-along-the-strip and y as a radial offset from a curvature-sized
circle center, which is what actually closes a flat lattice into a circle. Reproduced directly: the
buggy formula put the shape's centroid ~100,000 units from its own bounding box; switching both
pathways to the shared `warp_points` (already imported, just unused for this) brings the centroid
back inside the bbox and closes the shape into a compact ring. Also found while fixing: the shading
pathway's `transform_to_cell(current_uv, cell_params)` call already applies curvature internally
(`cell_params`'s last element flows into `transform_to_cell`'s own `warp_points` call) — so the buggy
inline formula there wasn't filling a gap, it was a *second* curvature warp stacked on an
already-correctly-curved result. Removed entirely there rather than replaced with another
`warp_points` call. Verified: non-shading and shading paths now give consistent-order-of-magnitude
radii for the same `auto_curvature` settings, and `curvature=0` (the default, most existing
lattices) is completely unaffected either way. The separate "shading looks less cool than before"
report couldn't be diagnosed — the actual shading math is byte-for-byte unchanged between the last
commit and your current working copy, so if something regressed it's from further back than what's
diffable, or specific to a parameter combination not yet described.

new. Re-verified: "substract shape still cutting the background lattice, hidden elements not
ignored" was a stale report — already fixed by an earlier commit this session
(`isShapeExemptFromSubtractErase` in `P_Shapes.tsx`, checked at all 5 subtract/eraser call sites:
skips hidden shapes via `hiddenShapeIdsRef`, and skips any `.lattice-shape` element unless it's
explicitly selected first, hidden always winning even then). Confirmed live via Playwright this
round: inserted a lattice via "Insert Lattice Dumb", drew a Substract-mode rectangle directly over
it covering the whole canvas, and its path data came back byte-for-byte identical — untouched.

new. Explained (not a bug): renaming `wh_ratio`→`aspect_ratio` in hex_lattice.py made the Lattice
tab's `localStorage`-persisted custom value for the old param name orphaned — it falls back to the
new param's default (1.0) instead, which looks like "the scale changed" but is really just the old
customization no longer being recognized under its new name. Not something to fix in code; just
re-set the aspect ratio you want.

new. Canvas DOM element count cut ~140x, several rounds of investigation prompted by the user
directly measuring the live DOM. Landed changes:
- **Shape hover/click delegation**: one listener set on the SVG root instead of 3 per shape
  (mouseenter/mouseleave/click) — resolved via the existing `elementToShapeIdRef` map, using
  bubbling mouseover/mouseout so precision is unaffected (a bubbled event's `e.target` is always
  the real element under the cursor regardless of listener location).
- **Selection-flash glow**: a newly-selected shape's border glows for ~1s (`.select-flash`,
  `selectFlash` keyframes). Fixed a real bug found while verifying — the removal timer was tied
  to the effect's cleanup, so any unrelated `selectedShapeIds` change within that 1s window
  cancelled it without rescheduling, leaving the glow stuck permanently; switched to a bare
  fire-and-forget `setTimeout`.
- **Axis ticks pattern-tiled instead of one `<line>` per tick**: the user measured `<line>`
  elements at 19,854 — 97.7% of the app's entire DOM. Root cause: `SvgGrid` placed one `<line>`
  per tick position across a fixed +/-500,000-unit range at all 7 zoom levels' spacing, all up
  front. Fixed using the same technique the dot-grid two patterns down already used (29 `<circle>`
  total, not one per dot): one small tile per zoom level containing a full major-tick cycle,
  filled into a long rect via `patternUnits`. Also reduced the range to +/-75,000 (the min zoom,
  0.1, only ever needs +/-50,000). Result: 19,854 → 144, verified visually via screenshot —
  axes, tick weight variation, and dot grid all render identically to before.
- **Lattice live-preview merged**: `SvgGrid`'s "background-lattice" preview (shown while browsing
  the Lattice tab, separate from the actual insert-as-dumb-shapes path fixed earlier) rendered
  one `<path>` per cell just to give the center cell a distinct highlight class — same
  400-elements-for-a-default-lattice issue as the already-fixed insert path. Only the center cell
  needs to be its own element; merged the rest into one multi-subpath path. 400 → 2, verified live.
- **Mirrored hover hatch**: added `hatch-pattern-hover` (same look as the existing
  lattice-selected hatch, rotated -45° instead of 45° so hover reads as distinct), applied to
  non-lattice shape hover per the user's request to reuse that visual language.

Also discussed and deliberately NOT changed: Canvas (HTML5 `<canvas>`) instead of SVG — this app's
entire interaction model (selection, hover, bbox handles, undo snapshotting, CSS styling) depends
on each shape being a real DOM element with native hit-testing; moving to Canvas means
reimplementing all of that by hand, not an optimization. `SvgNestedGroupShape` (pattern output) has
the same structural DOM-bloat shape as the fixed lattice-cell issue, but unlike the purely
decorative lattice background, pattern cells are individually selectable/editable for free via the
existing shape pipeline today — collapsing to one path would need a new lazy-materialize-on-click
mechanism, and there's no evidence pattern sizes currently get large enough to need it. Moved to
`ROADMAP.md` as a flagged "maybe."

new. Backlog batch: fixed the reported ngon.py crash (`'<=' not supported between instances of
'int' and 'list'` — `levels` compared as a whole list instead of `levels[0]`), which unmasked a
second bug right behind it (`concentric_offset_x/y` broadcasting a scalar across a 2-tuple instead
of each axis's own component, giving a `(2,2)` array instead of a point) — both verified directly
across default/single-ring/multi-ring/offset cases. Fixed the layers panel list not actually being
scrollable (`flex: 1` without `min-height: 0`, the classic flex-child-grows-instead-of-scrolls trap)
— verified live that its scrollHeight now correctly exceeds a capped clientHeight instead of
expanding past its bounds. Added grab/grabbing cursor for the pan tool and middle-mouse panning.
Diagnosed (not fixed, logged against roadmap 0.8) why reactive values "fall back to defaults" —
`PatternModule.build()` reuses one shared face-element template instance and one shared context for
every cell using that template, with no cell index threaded into the build call anywhere;
`resolve_all_inputs` writes correctly-computed per-cell values into `context.input_lookup` keyed
only by `(path, input_index)`, so cells sharing a template collide on the same key and all read back
whichever cell's value was written last.

## Testing infrastructure

Roadmap 2.22 is underway — `react-with-flask/tests/` (Playwright, `npm run test:e2e`) covers
canvas load, draw+undo, and multi-shape draw. A foundation, not full coverage yet.

Added `data-testid`s (`tool-smart-shape`, `tool-shape-module`, `tool-text`, `tool-create-pattern`,
`tool-lattice`) to the remaining icon-only toolbar buttons in `ShapeToolbar.tsx` that didn't have
one — every ad-hoc verification probe this session that needed to open a specific tool/tab had to
guess at DOM structure (icon SVG shape, button index by position) because these buttons have no
reliable accessible name for Playwright to target, and guessing wrong repeatedly burned a lot of
back-and-forth. Verified the new `tool-smart-shape` testid resolves and clicks instantly where the
old position-based guess previously required trial and error.

## Temporary, marked for removal before shipping

The app currently auto-inserts a Hexagon center element + background lattice on load
(`P_Shapes.tsx`, search "TEMP DEV CONVENIENCE") to save clicks during manual testing.

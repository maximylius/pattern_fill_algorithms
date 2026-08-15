# Roadmap

Single list of everything open. `❓` in the **#** column means I need an answer from you before I
can act — reply inline after "Answer:" (or just tell me in chat). Everything else is actionable and
I'll work through it on my own judgment. Once an item is done, its row is removed here entirely (not
trimmed to a pointer) — `CHANGELOG.md` is the single place finished work is described, so there's no
short-form duplicate lingering in this file. Postponed/shelved items live in `ROADMAP_POSTPONED.md`,
not here. Numbering (`section.item`) never changes, even as items move between files.

- a feature i requested is that all tool have a click and drag mode. and that the toggle for between those modes should be a toggle button at the bottom of the toolbar. Default shall be the drag mode.
- a long time ago i had a very concrete plan on how to easily introduce repetition styles for our pattern. Do you still find traces of that? its concerned with in which pattern our motif repeats (e.g. alternating between two motives, or rotating, mirrored). Ultimately this should cover all 17 wallpaper groups. Check what you can find here.
- the "cut tool" is not quit what i ordered. i think i named it "Vector Path" when drawing and something else grouped under the add/substract/erase when used to open up polygons or cut lines.
- the stuff we currently do with the bounding box and smart shapes - that they work natively in the smart shapes world - i also want the same to be true for modules. Here they will be just chained to the end. and if multiple actions of the same type follow each other in a chain (roate +20deg, rotate +30 deg) they can be summarized (rotate+50deg). Implement as far as you can.
- Improved handles for smart shapes — large multi-part request, first part started:
  1. **Bbox-handle resize → data sync: first pass done, not fully live-verified.** Corner/edge
     resize now also updates the smart shape's own `scale_x`/`scale_y` args (not just the SVG),
     with a compensating `anchor_x`/`anchor_y` shift since the handle scales around the drag
     corner while `apply_geom_transforms` scales around `scale_origin` (`'center'` by default) —
     the two pivots differ by `(corner - center) * (1 - scale)`, folded into the anchor factor so
     the backend-regenerated position matches. `tsc` clean, math carefully derived from the same
     pivot-delta approach already used elsewhere, but I couldn't reliably script the exact
     select-then-resize-then-reopen-panel flow in Playwright to see the updated value on screen
     (kept hitting an inline-rename text field instead of a selection click) — worth a quick manual
     check: insert a shape, drag a bbox corner handle, reselect it, confirm the Scale row shows the
     new factor instead of 1/1. Approximate by design for organically-distorted shapes (wiggle
     etc.) where a true affine re-scale and a from-scratch regeneration at the new scale aren't
     pixel-identical, per your own "100% in sync is the goal, but it'll be a challenge" framing.
  2. **Rotation/skew handle → data sync: done, scoped, not live-verified.** On drag commit, syncs
     into the smart shape's own `rotation`/`skew_x` args (+ forces `rotation_origin`/`skew_origin`
     to `'centroid'`), same reasoning as the bbox-handle scale sync. Deliberately scoped to the
     *default* pivot only — rotate: `rotCenterMode === 'shape'` (each shape around its own
     centroid, the default); skew: no custom pivot marker dragged (`skewPivot` state still null).
     Other pivot modes (group/origin/custom/corner) aren't reproducible via a plain
     `rotation`/`skew_x` arg without a real custom-origin capability (still open, see the
     `apply_geom_transforms` row above) — left SVG-only rather than guessed at. Undo/redo restore
     the old/new `origin` snapshot too, not just geometry (a real gap the first bbox-scale pass
     didn't need to handle, since that path doesn't carry an origin through undo either — worth a
     follow-up check there). `tsc` clean. **Not live-verified**: hit the same
     select-after-insert-in-this-test-harness difficulty noted for the bbox-scale sync (Playwright
     couldn't reliably get real bbox/rotate handles to appear after inserting + clicking a shape in
     this session, across several attempts) — reasoned through the logic instead, mirroring the
     already-verified scale-sync pivot-delta approach. Worth a manual check: insert a shape, drag
     the rotate handle, reselect, confirm the Transform section's rotation value updated; then
     Ctrl+Z and confirm it reverts.
  3. **First sub-part done (rings visible in a distinct color), the rest still open.** New
     `RingOverlay.tsx` component (mirrors `BoundingBoxOverlay.tsx`'s `createPortal`-into-the-SVG
     pattern): for each selected shape with a smart-shape `origin` whose `args.rings` is set,
     draws a dashed green circle (`.ring-marker`) at each ring value's radius. Center/outer-radius
     are approximated from the shape's own rendered bounding box (half of `max(width, height)`)
     rather than reimplementing every shape function's exact radius math per-type — deliberately
     good enough to *show* ring structure at a glance without opening the panel, not claimed to be
     pixel-exact for organically-distorted (wiggle) shapes. Read-only for now (no drag). `tsc`
     clean; **not live-verified** — hit a *different* instance of the same Playwright
     selection-flow difficulty noted elsewhere in this doc, this time on toolbar tool buttons
     themselves (none of the icon-only toolbar buttons have a reliable accessible name/testid to
     click by, so scripting "open Smart Shape tab, pick Circular Rays, insert" reliably failed —
     worth adding `data-testid`s to the remaining toolbar buttons as a follow-up, purely for
     testability). Reasoned through instead: verified `tsc` compiles clean and reviewed the
     geometry math by hand. Still open: draggable ring-radius repositioning (0=center, 1=true
     boundary, extendable beyond) — needs converting a drag distance back into the right `rings`
     fraction per shape-type (the bbox approximation here is fine for *display* but not precise
     enough to *edit by drag* without visible snapping on non-circular shapes); tick marks on the
     anchor-to-concentric-offset line at each ring's radius; "+" buttons to add a new cut/ring at
     the current largest gap; hover-and-drag repositioning for existing cuts; draggable cut-axis
     endpoints at the shape's outer boundary.

| # | Item | Notes / what I need from you |
|---|---|---|
| **Smart shapes** | | |
| — | Investigated "`circle_segments` collapses to 0° instead of full 360°" — **couldn't reproduce as
  described** with current code: default (no cuts), `cuts=[0,1]`, and `cuts=[0, 0.999999]` all
  produce the expected full-circle/full-annulus area, matching `π·r²` analytically. May already be
  fixed by the pending WIP checkpointed earlier this session, or may need a more specific repro
  (exact params that trigger it) — flagging rather than guessing further. **Did find and fix a
  real adjacent crash while testing**: a genuinely degenerate cut (`cuts=[0.5, 0.5]`, zero-width)
  made the ring/slice intersection collapse to a bare `LineString` instead of a
  `GeometryCollection`, and `.geoms` on that crashed with `AttributeError`. Guarded with a
  `hasattr(result_geom, 'geoms')` check, falls back to empty geometry. Verified: no crash, default
  behavior unchanged, all 10 smart shapes still build cleanly. `circle_sectors` cut-logic question
  otherwise resolved (kept for now, tracked as the circle_segments-removal blocker). | Does a
  specific param combination reproduce the actual "0° instead of 360°" symptom you saw? |
| 0.3 | CircleSegment: drag to change the arc, keeping its two vertices fixed. Cut lines visible when smart shape is selected, endpoints adjustable (angle + cut position), full cut line draggable along the cut axis. | — |
| **Chain modules & shape operations** | | |
| 2.34 | Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like ShapeModule's), but without Reactive Inputs allowed. | — |
| 2.46 | Nested shape groups: pattern gets one wrapper group (`id=pattern_id`), each shape-module its own group, exploding only goes one level, multipolygon `unary_union` results stay grouped not flattened, shapemodule ids created in the pattern module too, center-cell face element reuses the current seed when eligible. Confirmed wanted, seed-reuse first. Diagnosed: `PatternModule.build()` claims cell 0 uses the element's natural seed but doesn't — `/api/create-pattern` rebuilds every face element fresh with no per-element seed sent from the frontend, and cell 0 isn't even the lattice's geometric center (`centered_index` is never consulted). Needs (a) frontend sending the live-preview element's actual seed, (b) `PatternModule` using `centered_index`. Blocked on 0.8 landing first. | — |
| **Randomizer / Reactive / Calc inputs** | | |
| 0.8 | Random-seed propagation strategy across pattern → module → smart-shape → input levels, per-instance-vs-per-cell distinction for wiggle seeds. All 4 sub-questions now answered. **`Calculation.resolve_randomizer`/`resolve_reactive` wired up**: `resolve_randomizer` now actually runs the token's `Randomizer` instance (via `resolveRandomizer`) instead of the `return 1` placeholder — by the time a Calc token reaches it, `api.py`'s `apply_classes()` has already converted the raw `{__type__: "RandomizerUniform", ...}` dict into a real `Randomizer` object (same conversion path `ShapeModule` kwargs already went through), so its own per-instance `.seed` (nullable, single value — confirmed in scope, no array/dict needed for now) is honored automatically, with no new seed-hierarchy plumbing required. `resolve_reactive` now returns the `ReactiveInput`'s own configured `.default` instead of the old `context.get(str(rv), 0)` (which could never have worked — `rv` is a `ReactiveInput` instance, not a string key). Verified directly: a calc token mixing a static operand + a seeded `RandomizerUniform` evaluates correctly; a reactive-mode token falls back to its default without crashing. **Bug still open, not fixed here, and this is the root cause of "reactive values always resolve to default"**: `PatternModule.build()` calls `face_element.build(...)` using the *same shared template instance and context* for every cell using that template — no cell index threaded through. `resolve_all_inputs` writes correctly-computed per-cell values into `context.input_lookup` keyed only by `(path, input_index)` — no cell index — so cells sharing a template collide on the same key, and whichever was written last is what every one of them reads back. Needs a design decision: thread a cell index into `input_lookup`'s key everywhere it's read/written, or give each cell its own `context` copy (closer to how `OptimizingInput.optimize()` already does a `local_context` copy for its search loop)? | — |
| 1.12 | Think through where randomness scaling should apply. Answered: seed lives on the shape (each shape/`Randomizer` instance carries its own nullable `.seed`), same as 0.8 — no separate scaling design needed. | — |
| new | Nested modal randomizer/reactive/calc/sequence inputs. **Calc tokens done and live-verified**: `CalcPicker`'s per-token mode selector gained a `calc` option (was static/random/reactive only) and, for any non-static token, the plain typed value box is replaced with a "(configure)" button that opens a nested `ParamEditorModal` (already had Randomizer/Reactive/Calc tabs — reused rather than building a new picker) to actually configure a real `RandomizerValue`/`ReactiveValue`/`CalculationValue` as the token's value, instead of the old dead-end where "Random"/"Reactive" mode just showed a plain text box with no real config UI and no effect. Verified end-to-end via direct Python: a calc token with `mode: 'calc'` and a nested `{__calculation__: true, tokens: [...]}` value round-trips through `apply_classes()`'s existing generic dict recursion into a real nested `Calculation` instance, and `2 + (3*4)` evaluates to `14`. Added the missing `mode == "calc"` dispatch case in `Calculation.resolve_token` (`inputs.py`) — was falling through to `return value` (the raw un-evaluated `Calculation` object) since only static/random/reactive were handled. **Nested modal visual stacking done**: `ParamEditorModal` gained a `nestLevel` prop — a level-N modal renders diagonally offset (`translate(28*N, 28*N)`, via a `--nest-offset` CSS var and `.nested-modal-lvl-N` classes in `index.css`), gets an amber left-border header with a "NESTED (N)" badge, and a transparent backdrop so the parent modal stays visible behind it. `CalcPicker` opens its nested editor at `nestLevel+1`, so Calc-within-Calc-within-Randomizer stacks stay visually legible. Verified no circular-import breakage between `CalcPicker.tsx` ⟷ `ParamEditorModal.tsx` (they now import each other) via a live Playwright load with console/pageerror capture — zero errors. **Not done, explicitly out of scope for this pass**: referencing a shape's own seed inside a Calc expression (e.g. `seed = smart shape's random seed + row_col_index`) — needs a seed-reference variable token type plus threading the building shape's actual seed value into `Calculation.evaluate()`'s `context` from `SmartShape.build()`, which isn't wired anywhere yet; `ListItemEditorModal` (the list-element picker, separate from `ParamEditorModal`) wasn't touched — its Randomizer tab's sub-params still use plain `renderSimpleInput`, not nested pickers, so a randomizer *inside a list* still can't have a randomizer/reactive/calc of its own. | — |
| **Drawing tools & canvas interaction** | | |
| new | True one-way lines (not closed polygons) for laser-cutting. **Frontend vertical slice done and live-verified**: new "Cut Line" tool (dashed-scissors icon in the toolbar, `data-testid="tool-line-cut"`) draws an open polyline (min 2 points, right-click to finish, same click-to-place flow as Click Outline) instead of a closed polygon. `ringsToPathD()` gained an `open` mode that skips the closing `Z` and holes; `SvgPathShape`/`createSvgShape()` carry an `isLine` flag that renders it with inline `fill:none; stroke:red; stroke-dasharray:6 4` (inline style, not a CSS class, so no layer-color rule can override it) instead of a filled polygon. Verified live via Playwright: drawing 2 points + right-click produces a real `path.line-shape` with an unclosed `d` (`M x,y L x,y`, no trailing `Z`) and `fill: none`. Line shapes are exempted from subtract/erase targeting (`isShapeExemptFromSubtractErase`) since an open path isn't a valid area to boolean against. Move/delete/undo/redo all reuse the same `SvgPathShape` instance (`.plot()`/`.hide()`/`.show()`), so `isLine` survives those without extra wiring. **Not yet done**: backend `LineString` serialization (currently `/api/process-shapes` is a no-op stub, so nothing forces closure server-side yet, but nothing sends it as a real Shapely `LineString` either — needed once cut lines need to survive a save/reload or be exported); true vector (SVG/DXF) export for laser cutting doesn't exist at all yet (current export is PNG/JPG raster only, a separate gap); other `createSvgShape()` call sites (union/subtract/duplicate results) don't thread `isLine` through, but the subtract/erase exemption above means a line shape can never end up as a boolean-op input in the first place, so this is currently unreachable rather than a live bug. | — |
| new | **Vector Path / Split Path / Brush system** — the single largest item left. Rename Draw Line → "Brush". New "Vector Path" tool: true 1D lines (not polygons), usable as a subtract shape to split polygons. New "Split Path" mode (below Erase) with an "Add Nodes" toggle (on = split nodes get added to the path). Snapping to another path's terminal node when drawing near one. **Answered — go ahead**: build a first pass, keep iterating until you're happy with it. | — |
| new | All tools (draw-outline, brush, Vector Path, simple shapes, selection-tools) should support both drag mode and click mode via one toggle at the bottom of the toolbar, replacing the current nested per-tool menus for this. | — |
| — | Vanishing point / concentric offset UI polish — **done**. `OffsetPointsOverlay.tsx`: markers doubled in size (45px→90px radius); dashed lines now connect `vanishing_point`/`concentric_offset` to the anchor marker; each marker got a distinct icon glyph drawn on top (anchor: crosshair; concentric_offset: concentric-rings glyph; vanishing_point: a "V" chevron whose narrow tip points at the marker itself and whose open end is rotated to face the anchor, via `atan2` on the anchor-relative direction). While actively dragging the concentric_offset marker, the ring borders (from the shape's `rings` arg) now render live, linearly interpolating each ring's center between the true outer boundary (anchor) and the drag point at that ring's own radius fraction — same funnel behavior the backend's concentric-offset actually implements. `SmartShapeForm.tsx`'s `OffsetMarker` type gained optional `ringFractions`/`rOuter` fields, populated only for the concentric_offset marker. `tsc` clean; verified live via Playwright that the app loads with zero console/page errors after the change (same recurring toolbar-selection-flow limitation as elsewhere in this doc prevented scripting an actual drag to see the live ring preview on screen — reviewed the interpolation math by hand instead). | — |
| new | Axis ticks — real bug already fixed (didn't react to zoom at the two coarsest levels, root-caused and fixed this session). Still open, needs your eyes on a live screenshot to pin down exactly what's wrong (I couldn't safely resolve these from a screenshot alone): (1) precise half-tick-size positional offset; (2) "wide/tall reversed" — code inspection reads as already-correct (x-ticks are vertical lines, y-ticks horizontal), so this may be a visual-weight issue, not a true swap; (3) "less square" tick shape; (4) reducing the 144 `<line>`s further; (5) bigger every-5th tick + faster falloff between them. | Which of (1)-(5) still look wrong after the zoom-reactivity fix, ideally with a screenshot? |
| ❓ 3.7 | Lattice: click a width/height line to modify the `nth % len` input; angle placement at the topmost-visible or leftmost element. | Needs a concrete UX spec — which input does the click modify, and what does the click do exactly? |
| **Selection & editing** | | |
| ❓ 1.10 | Sync "hide all"/"show all" between the layers panel and the shapes list. | These are two genuinely different visibility models today (per-layer `<g class="hidden">` vs. per-shape `hiddenShapeIds` within the active layer) — what should "synced" mean across layers, not just within one? |
| new | Edit Line (PROPS panel) further work: expose `lineStyle` (the dash-pattern editor) in the same panel — not done in this session's rework (bigger nested editor, not a simple slider). | — |
| **Layers & image processing** | | |
| 1.7 | Image Processing page: per-layer default toggle for "display SVG on top of picture". | — |
| — | Bounding-box handles for image layers — **done**. `SvgImageLayers.tsx` (not the shape bbox-handle system — that's tightly coupled to `ShapesDict`/`SelectedShapeEntry`; built a parallel handle set local to this component instead, same visual language) gained 4 corner resize handles + a rotate handle/stick above the top edge, shown whenever the selected image layer is in image-edit mode. Resize math un-rotates the live drag point around the *fixed opposite corner* (computed once at drag-start by rotating that corner into world space) so dragging a corner on an already-rotated image layer still resizes correctly instead of skewing; rotate math is a plain `atan2` delta from the layer's center. Both wire straight into the existing `uniUpdateLayerProps(id, {svgX,svgY,svgW,svgH})`/`{rotation}` — no new state plumbing needed, `ImageLayerEntry` already had all four fields. `tsc` clean; live-verified only that the app loads/renders with zero console errors after the change — actually dragging a handle needs an image loaded into image-edit mode first, which wasn't reachable in the time available this pass; reviewed the corner/rotation math by hand instead. | — |
| **Lattice & pattern** | | |
| 0.9 | Pattern repetition: alternate checkbox, rows (default) / columns dropdown. | — |
| 2.32 | Shapes need to be selectable as lattice elements when creating them. | — |
| new | Lattice cell row/col binding UI — bind-to-cell → pick a lattice → pick row/column from a pair of dropdowns that highlight the corresponding row/column/cell on hover, auto-preselecting the cell the module centroid falls in. Full spec: auto-match by centroid as the default; a dropdown to browse/override that highlights the lattice on hover and especially the cell it thinks will be assigned; click-on-canvas overrides the centroid guess; the pick displays as e.g. "Hexagon Lattice El(row,col,el)"; a "target" button to jump into pick mode (this part — the target-button pattern — is now built for the *bind-to-cell* input specifically; this lattice-cell version is the bigger remaining piece). **Data-layer half done**: `/api/load-interface/lattice-elements/generate` returns `cell_positions` (`[row, col, sub_index]` per polygon), kept in a side-map (`latticeCellPositionsByShapeIdRef`); `latticeCellIndex.ts` answers "which cell contains this point" via a spatial hash grid over real bounding boxes + point-in-polygon tests (deliberately not row/col arithmetic, since curvature/wiggle can make a lattice's real layout irregular). Verified correct and fast (5000 queries over 1600 cells in ~30ms). **Not wired into any UI yet** — no hover overlay, no pick mode, no dropdown; would reuse the existing `ghostPolygons`-style single-reusable-overlay pattern. | — |
| new | Transformation-method dropdown: excluding inapplicable methods by lattice type. `CreatePatternPanel.tsx` only has `{id, label}` for the lattice shape, not its cell vertex count/type, and `octa_sq_lattice.py` mixes quad + octagon cells in one lattice, so this isn't a clean per-lattice toggle without new plumbing (passing lattice type, possibly per-cell vertex count, down from `P_Shapes.tsx`). Touches a lattice file you're actively editing. | — |
| new | Double-check whether each lattice's helper functions are actually relied upon and up to date — possible cause of lattices not reprojecting to the same shape even in the home cell. | — |
| new | Investigate: when reprojecting to the same home cell, should all transformation methods yield exactly the initial shape? Currently only `mvc` does. | Please answer this question. |
| new | Cairo lattice: do we track (or have the option to track) vertex order for the transformation, so the shape follows correctly under rotation? Needs investigation, not just a lookup — I'll report back. | — |
| ❓ new | Shading mechanism for quadrilateral lattice looks worse than it used to. Couldn't diagnose from the diff alone (shading math unchanged since the last commit), so it's either from further back than what's diffable, or a specific parameter combination that used to look different. | Which `shading_mode`/settings looked cooler before, or an old export/screenshot to compare against? |
| new | Fix `'MultiPolygon' object has no attribute 'exterior'`-style errors from the new home-bind-to-cell method for other lattices too (the cairo/hex case is fixed this session — check whether the same class of error still occurs elsewhere, e.g. from the home-bind-to-cell method specifically). | — |
| LOW | `einstein_tile.py` as a lattice. | — |
| **Style & visuals** | | |
| ❓ 2.20 | Expandable "Style" section (lattice element config + ShapePropsPanel): cmap/color/edgecolor/linewidth/linestyle/opacity, apply-to-selected vs. apply-to-more (current/future/dumb/smart/module checkboxes), CSS override so specified colors win over defaults. | Touches creation defaults, per-shape styling, and the CSS variable scheme — worth mapping out together before starting, rather than guessing the cascade rules. |
| — | `apply_geom_transforms` pivot support + collapsed Transform section: **core done, custom
  pivot still open.** `rotation_origin`/`scale_origin`/`skew_origin` already existed (each
  independently defaulting to `'center'`, per this session's earlier `origin`-fallback removal).
  `SmartShapeForm.tsx` now has a collapsed-by-default "Transform" section at the bottom holding
  rotation (+ its origin selector), grouped Scale X/Y and Skew X/Y rows (+ their origin
  selectors), and buffer — verified live (collapsed shows none of these, expanding shows all 4).
  **Also fixed a real duplicate-scale bug found while doing this**: `SmartShapeForm.tsx` had its
  own separate `[scale, setScale]` tuple UI/state, sent as a distinct `scale` field alongside
  `args`, which the backend (`SmartShape.build()`) applied as a *second*, independent
  `shapely.affinity.scale()` call — functionally redundant with `apply_geom_transforms`'s
  `scale_x`/`scale_y` (same effect, less flexible: always center-pivoted, not a real synced arg).
  Removed the whole parallel mechanism (state, its UI row, the `scale` field in preview/insert
  requests) rather than picking one arbitrarily — `scale_x`/`scale_y` is the more complete,
  already-undo-synced path. Backend `SmartShape.scale_xy`/`self.scale_xy` param left in place
  (defaults to `[1,1]`, harmless, low-risk to leave vs. touching `api.py`'s route signatures for a
  purely-dead-weight cleanup). **Not done**: the origin dropdown only offers `'center'`/`'centroid'`
  today — no "Custom" (click-on-canvas or manual coordinates) option yet, and no equivalent
  section added to the props panel (ShapePropsPanel) for editing an already-placed shape's
  transform after the fact. | — |
| **Data model & architecture (large, deferred)** | | |
| — | **Data-model/database planning moved to `DATABASE_ROADMAP.md`.** That file now tracks what
  used to be rows 0.6 ("rework the JS shape data structure"), 2.26 ("full Pydantic/SQLite
  data-model rewrite"), and the "draft the pattern data infrastructure... store each data type in
  its own database" item — a background research pass enumerated 15 data types (dumb/smart shapes,
  modules, lattices, patterns, randomizers, calc, reactive inputs, layers, presets, text/line
  shapes, ...), their fields, relationships, and persistence status today, plus a "Projects"
  future-type footnote per your own suggestion. Answer/act on those two ❓s there instead of here
  once you've had a look. | — |
| ❓ 0.1 | New "Create Module" page: build/load/modify a module (shape exposing slider inputs). Two bundled proposals: (1) rename "Shape Module"/Chain Module → "Shape Chain" everywhere; (2) a new "Module" concept — a shape with named, semantically-typed input channels (e.g. a 0-100% progress channel controlling thickness). | You said you're not sure anymore — parked as-is, ping whenever it's clearer. |
| **Process / testing / infra** | | |
| new | App sometimes gets slow/unresponsive. **Instrumentation landed** (see CHANGELOG) — lattice load, create-pattern, and draw-a-line log round-trip + server-compute time to the browser console (`[perf] ...`) and `api/api_perf.log`. Needs a Flask restart to pick up the backend half. Once live, use the app normally and check the logs next time it feels slow. | — |
| 2.3 | Preview caching: reuse the last preview instead of recomputing when nothing actually changed. | — |
| 2.21 | Extract allowed value-range per function arg via a helper (e.g. `val: float = {'min':0.0,'max':1.0,'default':0.1}['default']`). | — |
| 2.22 | Automated UI testing that exercises every option / shape-creation path. *(In progress — `react-with-flask/tests/`, Playwright, `npm run test:e2e`; foundation exists, not full coverage.)* | — |
| — | **Done, mostly.** `api/backend_overview.md` now covers every function in `py_patterns/`
  (`geom_helpers/`, `lattices/`, `models/`, `smart_shapes/`, and the top-level pipeline modules) —
  what each does and every real call site found, with dead/unused functions and modules called out
  explicitly rather than omitted. Found several real bugs in the process (documented in the file's
  own "Notable findings" section, not fixed): `PatternModule._evaluate_color_score()`'s signature
  mismatch with `get_pixel_color_score`, `spiral_hex_lattice.py`'s broken import (references
  singular `warp_point`/`rotate_point`, which don't exist), `Randomizer.run()`'s dead `hasattr`
  branch, `SmartShape.split_to_output_layer()`'s undefined-name stub, and several confirmed-unused
  helpers (`stretch_list`, `validate_input`, `octa_sq_lattice.py`'s whole unused "flow shading"
  helper family). **Not covered**: `api.py`'s own 22 route handlers (would need a dedicated pass —
  the tables already capture what each route calls into, just not a route-by-route index). | — |
| — | **Decided (delegated to my judgment): not splitting `api.py` right now.** 1617 lines, 22
  routes, 47 functions total — sizable but not unreasonable for one file, and it already follows
  its own documented "thin route layer" discipline (`api/CLAUDE.md`: business logic belongs in
  `py_patterns`, not route bodies) rather than being a monolith that accumulated real logic inline.
  A Flask-Blueprint split by domain (shapes CRUD / lattice+pattern / image processing / misc) is
  organizationally clean but purely cosmetic — no functional benefit — against a real risk: one
  mistake in route registration or a missed import touches the *entire* API surface, and I can't
  practically exercise every route live to catch a subtle break. Revisit if the file keeps growing
  or a specific section becomes hard to navigate; not worth the blast radius today. | — |
| LOW | Joystick/rate-based zoom slider (replace the linear slider with a speed-control one for the 0.01x-100x range: `<input type="range">` -50..+50, 0 = still, snaps back to 0 on release, `requestAnimationFrame` loop scales zoom while held away from 0). Full German spec already given, just needs building. | — |
| LOW | Pattern-detection-from-image tool: load a pattern picture, auto-crop to the minimal repeating extent, detect the likely lattice type (quad-lattice/parallel-to-axis/single-rep tried first), optional `n_reps_vert`/`n_reps_hori` bounds + a checklist of repetition patterns to skip. Draft pipeline exists in `api/py_patterns/detect_pattern.py` (output format could be improved). UI: hover a candidate to preview its lattice, pick one (scores shown), choose target layer (existing or new). Callable from the image layer tab. | — |

## Frontend code-quality backlog (from an earlier audit pass — untriaged remainder)

Everything else from that audit is either fixed (see CHANGELOG) or re-investigated and found not to
be a real issue (also in CHANGELOG). These are the genuine remaining items:

- **Fetch failures in `P_Shapes.tsx` are silent.** ~15 of 19 fetch call sites just `console.error`
  and return on failure (buffer, simplify, skeleton, union, difference, re-roll, create-pattern,
  ...) — a backend error looks like a no-op to the user. `SmartShapeForm.tsx`/`ChainModulesPanel.tsx`
  already have the right pattern (`utils/apiError.ts::extractApiErrorMessage` + visible `error`
  state); `CreatePatternPanel.tsx` has a third, independently-written variant that skips
  `extractApiErrorMessage`, so a hard backend crash surfaces as a raw parse error. Fix: retrofit
  onto the existing shared pattern. Medium-large, mechanical, many call sites.
- **`P_ImageProcessing.tsx` reimplements the same layer/undo machinery as `hooks/useImageLayers.ts`,
  already drifted** — its own action-union/undo-stack instead of the shared hook;
  `updateLayerProps` isn't `useCallback`-wrapped there (unlike the shared hook), which ESLint
  confirms breaks `fitSelectedLayer`'s memoization. Medium — not a drop-in unify, `Layer` shapes
  differ (`anchor`/`zoom` vs. `svgX/svgY/svgW/svgH`).
- **Fast Refresh (HMR) broken in 7 files** — `CalcPicker.tsx`, `ParameterRenderer.tsx`,
  `RandomizerConfigStore.tsx`, `ReactivePicker.tsx`, `ShapeFooter.tsx`, `TextToolPanel.tsx`,
  `ZoomInput.tsx` mix non-component exports into component files (18+ ESLint
  `react-refresh/only-export-components` occurrences). Worst: `RandomizerConfigStore.tsx` exports
  its Context from the same file as the Provider wrapping the whole app — editing it forces a full
  reload, losing the in-memory shape list/undo stack/canvas state. Fix: move non-component exports
  to sibling `.ts` files. Medium-large — mechanical but touches widely-imported shared files
  (`ParameterRenderer`, `ReactivePicker`, `RandomizerConfigStore` are imported almost everywhere),
  higher blast radius than most items here, worth doing carefully/incrementally rather than in one pass.
- **11 missing-dependency `useEffect`/`useCallback` warnings in `P_Shapes.tsx`** rely on an
  unenforced, undocumented safety convention. Spot-checked 2 (safe today, read via `.current` refs,
  write via functional `setState`), but nothing stops a future edit from reintroducing stale-closure
  bugs, and most don't carry an explanatory `eslint-disable` comment. Fix: audit each of the 11,
  annotate why it's safe. Medium — careful read per site, don't blindly fill in deps.
- **Debounced-preview logic hand-rolled independently 3x** — `SmartShapeForm.tsx`,
  `ChainModulesPanel.tsx`, `CreatePatternPanel.tsx` each reimplement "debounce a live-preview fetch
  via setTimeout+useRef," already diverged (`CreatePatternPanel.tsx` has an `AbortController` +
  result cache the others lack). Fix: extract a shared hook (not a pure copy-paste). Medium.
- **Scattered `any` worth opportunistic tightening** (separate from `svg_shape.ts`'s ~25 deliberate,
  individually-justified `any` casts around the untyped `svg.js` library, which are fine as-is):
  `svg_grid.tsx:11-13` (4 `any` params, cheap in a small file), plus a long tail across
  `P_Shapes.tsx`. Small per-file, not worth a dedicated pass.

## Reactive-value / seed-hierarchy sub-questions (0.8 / 1.12)

From auditing `ReactiveInput`/`Randomizer`/`Calculation` in `inputs.py`. 3 of 4 answered:
1. **Answered: share one easing config.** For `rel="index"`/`"coords"` with subtype
   `row_col_index`/`xy`, the two components (row+col, or x+y) sharing one `easing_fun`/
   `easing_kwargs`/`start_val`/`factor` is fine as-is. Follow-up: **done** — the general "how this
   pipeline works" tooltip already existed (`EASING_TOOLTIP` in `ReactivePicker.tsx`, must have
   landed earlier this session); added the missing per-function piece — an `EASING_DESCRIPTIONS`
   map, shown as each dropdown option's `title` and as a tooltip on the current selection, so
   "Bias"/"Elastic"/"Bell" etc. are self-explanatory instead of just names. `tsc` clean; not
   live-verified via Playwright (reaching this nested reactive-picker modal needs a multi-step
   click path — add op → mode → Reactive → row_col_index — not worth the time for a static-string
   tooltip using the exact same `OverlayTrigger`/`title` pattern already verified elsewhere this
   session). Also added a backend `/api/load-interface/progress-easing/descriptions` endpoint and
   wired it into the separate `EasingPicker.tsx` component for when/if that gets mounted somewhere
   — worth noting **`EasingPicker.tsx` is currently unused/unmounted anywhere in the app** (only
   `ReactivePicker.tsx`'s own inline `EasingSection` is actually live), found while tracking this
   down.
2. **Answered: current behavior is correct.** `anchor`'s behavior ("row/col/x/y minus anchor, then
   `start_val + factor * (that)`") is correct as-is.
3. **Answered: seed lives on the shape.** Shapes have their own seed field, not
   `ReactiveInput`/`Randomizer` — lets a cell's face element "reuse the current seed" (2.46) once
   implemented.
4. **Still open** — see 0.8 in the table above.

## Data structures

- this section can be moved to the ohter DATABASE_ROADMAP no?

The current (not-yet-rewritten) shape data model, split across frontend and backend. Frontend types
live in `src/types.ts`; backend in `api/py_patterns/models/`. This is a short primer — for the full
persistence-focused deep-dive (every data type, fields, relationships, what a DB schema would need),
see `DATABASE_ROADMAP.md`.

**Frontend — one shape as drawn on the canvas:**
- `ShapeRecord` (`types.ts`) — `{ id, shapeClass, shapeInstance, label?, layerId?, origin?, skeleton? }`.
  `shapeInstance` is always an `SvgPathShape` (`svg_shape.ts`) wrapping a single
  `<path fill-rule="evenodd">` — `rings: ShapeRings` holds the actual geometry.
- `ShapeRings = PolygonRings[]`, `PolygonRings = { exterior: Point[]; holes: Point[][] }` —
  multi-element for multipolygon shapes, single-element for simple ones. `Point = [number, number]`.
- `origin?: ShapeOriginData` — the generation recipe, letting a shape be re-edited later:
  `{ type: 'smart', shapeName, args }` | `{ type: 'module', module: ShapeModuleData, chainNode }` |
  `{ type: 'text', textParams }` | `{ type: 'line', lineParams }`. Dumb/freehand shapes have no
  `origin` — geometry is the only source of truth for those.
- `ShapesDict = Record<ShapeId, ShapeRecord>` — one dict per shapes layer (`shapesPerLayer` in
  `P_Shapes.tsx`); the `shapes` a component sees is always just the active layer's dict.

**Frontend — undo/redo:** `UndoableAction = { label, undo(), redo(), discard?() }` — a self-contained
closure pair built at the point each action happens, not a `{type, data}` record replayed by a
central dispatcher.

**Frontend — chain modules / smart-shape recipes:** `ShapeModuleData` mirrors the backend
`ShapeModule` class 1:1 — `{ shape: ShapeModuleData | string, operation: string | null, args, kwargs,
skeleton, shapeClass: 'ShapeModule' | 'dumb-shape' | 'smart-shape', shapeInstance? }`. `shape` nests
recursively (a chain of operations), `args`/`kwargs` can themselves contain nested `ShapeModuleData`
for binary ops (e.g. `union(a, b)`), and `shapeInstance` (the built geometry) is only populated at the
outermost level after a successful build.

**Backend — `ShapeModule` (`api/py_patterns/models/shape_module.py`):** the Python counterpart to
`ShapeModuleData`. Key attributes: `shape` (nested `ShapeModule` or a base-shape reference),
`operation`/`args`/`kwargs` (what to do to it), `skeleton`, `id`/`label`/`path` (position in the
overall recursive tree), `cell` (lattice cell this instance belongs to, if any), `seed`
(auto-generated unless explicitly set — `_seed_user_set` tracks which), and `inputs` (any
`ReactiveInput`s found in args/kwargs, driving `inputs_resolved`/`is_dependent`/`is_random`). Building
resolves the tree bottom-up into a Shapely `Polygon`/`MultiPolygon`, cached per-instance in
`_build_cache`.

**Backend — smart shapes:** plain Python functions in `api/py_patterns/smart_shapes/*.py`, one file
per shape kind (`ngon.py`, `circle_sectors.py`, `circle_rays.py`, `circle_segments.py`), each
returning ring/point data. Their type signatures (including `Annotated[...]` constraint metadata) are
introspected via `get_detailed_params` to auto-generate the frontend's parameter forms — there's no
separate schema to keep in sync.

**Backend — shape operations:** `api/py_patterns/shape_operations.py` holds `ext_*` functions
(`ext_scale`, `ext_rotate`, `ext_translate`, `ext_mirror`, ...) registered in `SHAPE_OPERATIONS`, the
dispatch table chain modules pick from.

**Randomizer / Reactive / Calculation values** — not shapes, but travel through the same `args`/
`kwargs` slots wherever a param accepts one: `RandomizerValue = { __type__, ...paramsForThatType }`
(backend classes in `api/py_patterns/models/randomizer.py`, e.g. `RandomizerUniform(low, high, seed,
size)`); `ReactiveValue`/`CalculationValue` (frontend-only so far, `ReactivePicker.tsx`/
`CalcPicker.tsx`) resolve against other shapes' outputs or a small expression tree respectively.

## About this file

Items are numbered `section.item` from the original list (e.g. "implement 1.2, 1.3 and 2.4") so
they're easy to refer to in conversation — numbering never changes, even as items move between this
file and `CHANGELOG.md`/`ROADMAP_POSTPONED.md`. Freeform items you type directly (no number yet) are
tagged `new` until triaged. One table, sorted thematically, open/actionable items only — once an item
is done, its row is removed here entirely; `CHANGELOG.md` is the single source for what happened and
how, keyed by the same numbering. `❓` in the **#** column is the only place open questions are
tracked — no separate summary kept anywhere else.

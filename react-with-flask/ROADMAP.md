# Roadmap. This file should not include the finished itmes - those should be moved to CHANGELOG.md!

Single list of everything open. `❓` in the **#** column means I need an answer from you before I
can act — reply inline after "Answer:" (or just tell me in chat). Everything else is actionable and
I'll work through it on my own judgment. Once an item is done, its row is removed here entirely (not
trimmed to a pointer) — `CHANGELOG.md` is the single place finished work is described, so there's no
short-form duplicate lingering in this file. Postponed/shelved items live in `ROADMAP_POSTPONED.md`,
not here. Numbering (`section.item`) never changes, even as items move between files.

- also please start building the  infer_stencil_layers.py tool into the image layer aswell as the detect_pattern.py tool into the image layer
- ❓ new | Found while building the range hint below: raw reactive values (row_index, rgb distance, etc.) are fed straight into easing functions as `progress` — but every `progress_easing.py` function (`linear_transformer`, `ease_in_quad`, ...) assumes its input is already in `[0,1]` (e.g. `progress ** 2`, `floor(progress * steps)`). There's no normalization step converting a raw value like row_index=17 into a 0–1 progress before easing runs, so today `lb`/`ub` only rescale the *output* of the eased curve, not the *input* — a raw index outside [0,1] would blow up any non-linear easing function's shape. Is this intentional (user is expected to pre-normalize via lb/ub some other way I'm missing), or a real gap that needs a normalization step added before `easing_fun(zonal_stat, ...)`? | Is there an existing normalization step I'm missing, or does raw-value-to-[0,1] normalization need to be added to the pipeline? No this reactice value pipeline is still very untested - its quiet likely that such errors exist. also if you have suggestions on how to improve that pipeline or UI they are very welcome |
- new | Reactive-input easing range hint — **`index` case done** (per your spec + follow-up: show it in `CreatePatternPanel` once a real lattice is picked, not earlier in `ReactivePicker` where lattice dims aren't knowable yet). See CHANGELOG. **Still open**: `coords` (coordinate-range hint, needs anchor + subtype) and `pixel` (rgb-distance min/max, possibly needs a cheap heuristic instead of a full-image scan) — you said Shape Layer/Shape Itself can stay unhelped for now.
- the stuff we currently do with the bounding box and smart shapes - that they work natively in the smart shapes world - i also want the same to be true for modules. Here they will be just chained to the end. and if multiple actions of the same type follow each other in a chain (roate +20deg, rotate +30 deg) they can be summarized (rotate+50deg). Implement as far as you can.
- Improved handles for smart shapes — large multi-part request. Bbox-handle scale sync and
  rotation/skew data-sync are implemented (see CHANGELOG for the pivot-delta math and undo/redo
  details); both are code/type-verified but not live-verified in a real browser session — worth a
  manual check next time you're in the app: drag a bbox corner or the rotate handle, reselect the
  shape, confirm the Transform section's Scale/rotation value updated, then Ctrl+Z to confirm it
  reverts. Ring visualization (part 3) has its read-only display done (see CHANGELOG); still open:
  draggable ring-radius repositioning, tick marks on the anchor-to-concentric-offset line, "+"
  buttons to add a cut/ring at the current largest gap, hover-and-drag repositioning for existing
  cuts, draggable cut-axis endpoints.
- new | Transform section position/indicator + live handle→panel sync — **mostly done**. The Transform section was already the last block after a shape's own params (confirmed by re-reading the render order), so "move to bottom" was already true; added the actually-missing piece — a small rotating ▶/▼ arrow instead of the bare +/− text, matching a more standard expand/collapse convention. **Root cause of "handle changes only show up after closing and reopening the panel" found and fixed**: `SmartShapeForm`'s `args` state was seeded from the `initialArgs` prop exactly once, in a mount-only effect — so a bbox/rotate/skew handle drag on the canvas *did* correctly write the new value into `shape.origin.args` (verified: all three already build proper new objects through `setShapes`, not in-place mutation), but the open edit panel never re-read it. Added a `useEffect` keyed on `initialArgs` (skipped on the initial mount, which already seeds correctly) that re-syncs `args` whenever `mode === 'update'` and the prop reference actually changes. Covers bbox-scale, rotate, and skew. **Still open**: buffer-handle drag doesn't write to `origin.args.buffer` at all (not just a stale-panel issue) — it goes through a generic ring-buffer backend endpoint (`/api/shapes/transform`, `operation: 'buffer'`) operating on raw geometry, not through `apply_geom_transforms`'s own `buffer` arg; wiring it into args risks double-buffering (once via the generic endpoint, again if the shape ever regenerates from args) unless the buffer-handle commit path is changed to regenerate via the smart-shape's own `buffer` arg instead — deliberately not attempted, since that's a different, riskier change than the scale/rotate/skew pattern. Also not attempted: consolidating the props panel's "top section intended for dumb shapes" into the Transform section for smart-shape edits — needs a closer look at what that top section actually contains before restructuring it. | Well currently when selecting a single smart shape we see the same top section we see when selecting a dumb-shape. infact we dont need any of this though - as its 100% duplication once the show more option is emebeded into the transform section. And because you havent done that yet: move the transform section to the bottom (so below concentric offset). |

| # | Item | Notes / what I need from you |
|---|---|---|
| **Smart shapes** | | |
| 0.3 | CircleSegment: drag to change the arc, keeping its two vertices fixed. Cut lines visible when smart shape is selected, endpoints adjustable (angle + cut position), full cut line draggable along the cut axis. | Do you know what i mean here? when selecting a smart shape the cuts shall be interactable when selecting the line you can shift the cut along the cut axis. which should light up while shifting. The endpoints on the outer most ring can be moved directly changing the cut angle. You would have to implement the math here. and as soon as an angle get manually dragged to cut angles field should "explode" and no longer be "abbreviated" through a cycling method, as this individual mouse drag of a cut angle should only change a single cut angle. (i.e. before cut angle input field is [0] meaning 0deg cut angle for all, but now we want wo alter one single angle manually that why we first need to transform this input field values to refer to each cut angle individually). This handle shall be aswell in the forground relative to the bounding box handles. Also i dont like the workflow that the user has to press "Update" after updating the shape. It shall be automattically be updated. if the user is unhappy with the update he should press the undo button. The "Update Dumb" button at the bottom can be removed as its redundant with the top buttoms "Convert to Dumb" and "Copy as Dumb". |
| **Chain modules & shape operations** | | |
| 2.34 | Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like ShapeModule's), but without Reactive Inputs allowed. | I dont understand what you mean here. |
| 2.46 | Nested shape groups for patterns — **merged-path-by-default done**. `SvgNestedGroupShape._buildDOM()` now builds ONE merged multi-subpath `<path>` (`fill-rule: evenodd`) at insert time instead of one `<g>`+`<path>` per cell — a large lattice pattern went from hundreds of DOM elements to one. `Ungroup` (`ungroupShape` in `P_Shapes.tsx`) already read `.cells` data directly rather than walking the DOM, so it explodes into real per-cell shapes unchanged regardless of which representation was rendered — verified by reading its implementation, no behavior change needed there. `tsc` clean; verified live that the app loads with zero console errors after the change; not verified via an actual pattern-insert-then-ungroup click-through (same recurring toolbar-navigation Playwright limitation). **Still open**: per-cell seed reuse (matching the live-preview element's seed for the `centered_index` cell) only becomes meaningful once a pattern is actually unlocked/ungrouped into addressable per-cell shapes — not attempted this pass. | Well implement that. |
| **Randomizer / Reactive / Calc inputs** | | |
| — | Random-seed propagation + the "reactive values always resolve to default" bug — **done**, see CHANGELOG for the per-cell `input_lookup` key fix. | — |
| new | Nested modal randomizer/reactive/calc/sequence inputs — Calc tokens + modal stacking done (see CHANGELOG). **Not done, explicitly out of scope so far**: referencing a shape's own seed inside a Calc expression (e.g. `seed = smart shape's random seed + row_col_index`) — needs a seed-reference variable token type plus threading the building shape's actual seed value into `Calculation.evaluate()`'s `context` from `SmartShape.build()`, which isn't wired anywhere yet; `ListItemEditorModal` (the list-element picker, separate from `ParamEditorModal`) wasn't touched — its Randomizer tab's sub-params still use plain `renderSimpleInput`, not nested pickers, so a randomizer *inside a list* still can't have a randomizer/reactive/calc of its own. | Try implementing as far as possible. |
| **Drawing tools & canvas interaction** | | |
| new | **Vector Path / Split Path / Brush system** — the single largest item left. Vector Path tool (true 1D lines, renamed from an earlier "Cut Line" misnomer, drawn as an open `<polyline>` not an auto-closing `<polygon>`) is done and live-verified — see CHANGELOG. **Core piece now done**: using a Vector Path to actually SPLIT a polygon into two separate shapes where the path crosses it — the "grouped under add/subtract/erase, used to open up polygons or cut lines" piece you specifically flagged as missing. New `/api/split-path` route (via `shapely.ops.split`, `api/api.py`) + `performPathSplit()` in `P_Shapes.tsx`, wired into both Vector Path finalize paths (right-click for click-mode, mouseup for drag-mode) when Subtract mode is active: scans affected shapes by bounding-box intersection (same scan `performHoleSubtraction` uses), sends each to the backend, and replaces the original shape with one new shape per resulting piece, with full undo/redo. Reuses the existing Add/Subtract toggle rather than a separate mode — pick Subtract, then draw a Vector Path across a shape, and it splits on finalize. Verified server-side with a standalone Shapely script (square cut by a crossing line → two valid 50/50-area polygons) and a live curl against the running dev API (`/api/split-path` on a real square+crossing-line request returned two correct polygon pieces). `tsc` baseline unchanged (still exactly the 4 pre-existing errors), `eslint` shows the identical pre-existing 13-warning baseline on `P_Shapes.tsx` (diffed against a pre-change run), 0 new. **Not live-browser-verified**: no Playwright drag-canvas smoke test was attempted this pass (noted elsewhere in this doc as an unreliable area) — confirmed via a direct API call plus code review only, a manual click-through is still worth doing. **Still open**: Rename Draw Line → "Brush" (not done); new dedicated "Split Path" toolbar mode (below Erase) with an "Add Nodes" toggle — not built; the current implementation reuses the existing Subtract toggle instead of adding a new mode; snapping to another path's terminal node when drawing near one (not done); backend `LineString` serialization for `/api/process-shapes` (still an unrelated no-op stub — not touched, out of scope for the split feature); true vector (SVG/DXF) export (current export is PNG/JPG raster only, not touched). | Well implement that. |
| new | Universal drag/click-mode toggle — **Vector Path drag mode done**, matching your feedback. Added a `vectorPathTool` state (`'draw-vector-path' | 'vector-path'`, mirroring `outlineTool`/`lineTool`) wired into the same global drag/click toggle, and a new mousedown/mousemove/mouseup handler branch for `'draw-vector-path'` in `P_Shapes.tsx`'s drawing effect — modeled directly on Outline/Brush's existing drag block, producing the same open, non-closing `<polyline>` (red dashed styling) the click variant already produces, minimum 2 points, ends on mouse-up. `tsc` baseline unchanged, `eslint` shows zero new errors on either touched file. Not fully live-verified — a Playwright drag simulation ran with zero console errors but I couldn't confirm a shape actually landed (0 matches on a `path.line-shape` selector after the simulated drag), which may be a real gap or just the same recurring canvas-mouse-simulation limitation noted elsewhere this session; worth a real manual drag-draw test. **Still open**: simple shapes (rectangle/circle/square/triangle — drag-only, no click-mode variant exists) and selection tools (freehand/rectangle-selection — same) still only support one interaction mode each. | Well i feel that for the vector path you kind of reinvented the wheel no? So functionally the drawing of the line is no different than the brush or draw outline tools - so it could easily adopt their eventlistener structure to listen to mousemove while mousedown or to listen to the mouse positions at clicks only with right click endeing the shape. |
| ❓ new | Axis ticks — took my own screenshot this time (`svg_grid.tsx`'s tick geometry, `index.css`'s `.axis-tick` rules) instead of guessing blind. Findings: (1) the "blurry square" at (0,0) isn't a position bug — it's the coordinate-axis line (1.5px stroke) plus the x-tick and y-tick major ("10th-level") strokes (3px each) all legitimately crossing exactly at true world origin, which reads as a dense blob at a glance; I did NOT find an actual coordinate offset in the tiling math (pattern tiles are phase-aligned to world 0 for every zoom level I checked, `-svg_units/2` divides evenly into `tileW`). (2) Per-level sizing (`10th`=3px, `5th`=2.25px, `normal`=1.5px stroke-width) IS present and did look differentiated in my screenshot (the origin tick reads visibly chunkier than its neighbors) — so "every 5th bigger" may already be working; possibly your report predates a fix, or you're seeing a specific zoom level I didn't check. Since `vector-effect: non-scaling-stroke` keeps stroke width in fixed screen-pixels per CSS level rather than continuously scaling with zoom, "size responsive to zoom" can only ever be steppy (3 discrete levels), not smooth — flagging in case that's the actual complaint rather than a bug. Didn't touch the geometry — the "move up/left by half" fix as literally described would shift the pattern's tile-internal line positions, but I couldn't confirm there's a real offset to correct without risking making it worse. | Can you send an actual screenshot (ideally zoomed on the origin) showing what looks wrong versus what I found? Without one I'd be guess-editing coordinates. |
| **Selection & editing** | | |
| ❓ 1.10 | Sync "hide all"/"show all" between the layers panel and the shapes list. | These are two genuinely different visibility models today (per-layer `<g class="hidden">` vs. per-shape `hiddenShapeIds` within the active layer) — what should "synced" mean across layers, not just within one? |
| new | Edit Line (PROPS panel) further work: expose `lineStyle` (the dash-pattern editor) in the same panel — not done in this session's rework (bigger nested editor, not a simple slider). | — |
| **Layers & image processing** | | |
| 1.7 | Image Processing page: per-layer default toggle for "display SVG on top of picture". | — |
| **Lattice & pattern** | | |
| 2.32 | Shapes need to be selectable as lattice elements when creating them. | — |
| new | Double-check whether each lattice's helper functions are actually relied upon and up to date — possible cause of lattices not reprojecting to the same shape even in the home cell. | Check but relatively low priority to the more frontend oriented stuff |
| ❓ new | Answered: this is a bug, not expected numerical behavior. `lattice_projections.py`'s `transform_to_cell()` has a dispatch typo — `proj_meth == 'mvc'` actually calls `get_uv_radial()`, and the catch-all `else` (meant for `'radial'`) calls `get_uv_mvc()` instead — the two are swapped. Separately, `_transform_pts()` (used by `geom_to_uv`/`uv_to_geom`) pairs each forward projection function with `map_uv_to_world_generic()` as its "inverse," but that backward function is just a linear bounding-box remap — it's the true inverse of neither `radial`'s nor `mvc`'s genuinely nonlinear forward math. `mvc` only *looks* exact today because home cells are typically axis-aligned rectangles, where MVC-weighted UV coincidentally collapses to the same linear bbox mapping the backward step already does — not because the pair is actually symmetric. Also cleaned up 4 leftover debug `print()` calls in the same function while investigating (harmless but noisy, unrelated to the math itself). **Not fixed**: swapping the `mvc`/`radial` dispatch and/or writing true backward inverses changes how every lattice's reprojection looks, and I can't visually verify lattice rendering without you in the loop — flagging for your call on scope (just the dispatch swap? or also fix the backward-function asymmetry?) before touching it. | Should I just fix the mvc/radial dispatch swap, or also write proper inverse functions for the backward pass? |
| new | Cairo lattice: do we track (or have the option to track) vertex order for the transformation, so the shape follows correctly under rotation? Needs investigation, not just a lookup — I'll report back. | — |
| ❓ new | Shading mechanism for quadrilateral lattice looks worse than it used to. Couldn't diagnose from the diff alone (shading math unchanged since the last commit), so it's either from further back than what's diffable, or a specific parameter combination that used to look different. | Which `shading_mode`/settings looked cooler before, or an old export/screenshot to compare against? |
| **Style & visuals** | | |
| ❓ 2.20 | Expandable "Style" section (lattice element config + ShapePropsPanel): cmap/color/edgecolor/linewidth/linestyle/opacity, apply-to-selected vs. apply-to-more (current/future/dumb/smart/module checkboxes), CSS override so specified colors win over defaults. | Touches creation defaults, per-shape styling, and the CSS variable scheme — worth mapping out together before starting, rather than guessing the cascade rules. Answer: isnt it clear? Where ever the user specifies somehting that overwrite the default. Also this css on purpose has some placeholder defined here i think.|
| new | `apply_geom_transforms`: custom pivot — **`SmartShapeForm` origin dropdowns done**. The backend already accepted a `(x, y)` tuple for `rotation_origin`/`scale_origin`/`skew_origin` (`Union[str, Tuple[float, float]]` in `apply_geom_transforms`), so this was a pure frontend gap. `renderOriginSelect()` gained a `custom` option; picking it shows a pair of number inputs storing `[x, y]` into `args[key]` directly. Not live-verified (same recurring toolbar/param-panel Playwright navigation limitation — couldn't script opening a smart shape's param form to reach the select), verified via `tsc`/`eslint` instead. **Still open**: no equivalent added to `ShapePropsPanel` for editing an already-placed shape's transform after the fact, and the rotate/skew handle data-sync still only writes `'centroid'` as its pivot, not a custom point. | Well it does not seem so hard to allow a custom tuple instead of these strings to implement that. so go ahead and omplement. If no equivalent is done - then do the equivalent. doesnt seem hard. |
| **Data model & architecture (large, deferred)** | | |
| — | Data-model/database planning lives in `DATABASE_ROADMAP.md` (15 data types mapped, relationships, persistence status, two open ❓s there — not repeated here). | — |
| ❓ 0.1 | New "Create Module" page: build/load/modify a module (shape exposing slider inputs). Two bundled proposals: (1) rename "Shape Module"/Chain Module → "Shape Chain" everywhere; (2) a new "Module" concept — a shape with named, semantically-typed input channels (e.g. a 0-100% progress channel controlling thickness). | You said you're not sure anymore — parked as-is, ping whenever it's clearer. |
| **Process / testing / infra** | | |
| 2.3 | Preview caching — **caching itself already implemented** in all 3 preview-generating panels (`SmartShapeForm.tsx`, `ChainModulesPanel.tsx`, `CreatePatternPanel.tsx`), each with its own cache-key-match short-circuit + in-flight-promise dedup (`CreatePatternPanel.tsx` additionally has an `AbortController`). **Stale-preview-after-unmount bug fixed**: `CreatePatternPanel.tsx` already cleared its preview (`onPreviewUpdate(null)`) in an unmount-only effect; `SmartShapeForm.tsx` and `ChainModulesPanel.tsx` didn't — both only cleared their debounce timer on unmount, never the visible ghost preview itself, so closing either panel (Escape, switching tools) left the last-fetched shape/chain preview rendered on the canvas indefinitely. Fixed both to match `CreatePatternPanel.tsx`'s pattern: an `onPreviewUpdateRef` synced via its own effect (so the unmount effect can call the latest callback without pulling `onPreviewUpdate` into its own deps) plus an unmount-only effect calling `onPreviewUpdateRef.current([])`. `tsc` baseline unchanged, `eslint` clean (no new warnings), live Playwright smoke test confirms zero console errors. **Still open, not attempted**: the 3 implementations remain independent hand-rolled copies (the code-quality-backlog item below) — this pass fixed the shared bug across all 3 without unifying them into one hook yet. | — |
| 2.21 | Extract allowed value-range per function arg via a helper (e.g. `val: float = {'min':0.0,'max':1.0,'default':0.1}['default']`). | — |
| 2.22 | Automated UI testing that exercises every option / shape-creation path. *(In progress — `react-with-flask/tests/`, Playwright, `npm run test:e2e`; foundation exists, not full coverage.)* | — |
| new | `api.py`'s own 22 route handlers still aren't covered by `backend_overview.md` (everything else in `py_patterns/` is) — would need a dedicated route-by-route pass. | — |
| LOW | Joystick/rate-based zoom slider (replace the linear slider with a speed-control one for the 0.01x-100x range: `<input type="range">` -50..+50, 0 = still, snaps back to 0 on release, `requestAnimationFrame` loop scales zoom while held away from 0). Full German spec already given, just needs building. | — |
| LOW | Pattern-detection-from-image tool — first slice wired end-to-end (upload → ranked lattice-type candidates), see CHANGELOG. Flask dev server needs a restart to pick up the new route — not done myself, per standing instructions. **Not done** (matches the item's own scope): auto-crop to the minimal repeating extent, `n_reps_vert`/`n_reps_hori` bounds + repetition-pattern checklist, hover-to-preview-lattice UI, "pick one → choose target layer (existing or new)" flow. | — |

## Frontend code-quality backlog (from an earlier audit pass — untriaged remainder)

Everything else from that audit is either fixed (see CHANGELOG) or re-investigated and found not to
be a real issue (also in CHANGELOG). These are the genuine remaining items:

- **`P_ImageProcessing.tsx` reimplements the same layer/undo machinery as `hooks/useImageLayers.ts`,
  already drifted** — its own action-union/undo-stack instead of the shared hook. The concrete
  `updateLayerProps` memoization bug is fixed (see CHANGELOG). **Still open**: the fuller
  unification onto `hooks/useImageLayers.ts` itself — `Layer` shapes differ (`anchor`/`zoom` vs.
  `svgX/svgY/svgW/svgH`) and `P_ImageProcessing.tsx`'s action-union undo stack (`ImgAction`) isn't
  a drop-in match for the shared hook's undo shape either, so a real merge needs a deliberate
  design pass on reconciling both the layer geometry model and the undo action shape, not a
  mechanical refactor.
- **Debounced-preview logic hand-rolled independently 3x** — `SmartShapeForm.tsx`,
  `ChainModulesPanel.tsx`, `CreatePatternPanel.tsx` each reimplement "debounce a live-preview fetch
  via setTimeout+useRef," already diverged (`CreatePatternPanel.tsx` has an `AbortController` +
  result cache the others lack). Fix: extract a shared hook (not a pure copy-paste). Medium.
- **Scattered `any` worth opportunistic tightening** (separate from `svg_shape.ts`'s ~25 deliberate,
  individually-justified `any` casts around the untyped `svg.js` library, which are fine as-is):
  `svg_grid.tsx:11-13` (4 `any` params, cheap in a small file), plus a long tail across
  `P_Shapes.tsx`. Small per-file, not worth a dedicated pass.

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

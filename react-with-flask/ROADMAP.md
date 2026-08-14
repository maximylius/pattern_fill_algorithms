# Roadmap

## new untracked to-dos (dont delete this heading)

Raw inbox for things you type here directly — I triage these into the table below once there's a
clear question. Once the work is done, the line is removed here entirely (not trimmed to a pointer)
— `CHANGELOG.md` is the single place finished work is described, so there's no short-form duplicate
lingering in this file.

- add the tooltips to the lattice creation (read them from hints of the function signature) and i think for the lattice creation input fields you are not reusing the logic of the other input fields - which you should. The only thing: the lattice input fields are not allowed to take in Randomizers, Reactive and Calc. Or maybe i am wrong here: maybe they are allowed to take in reactive for the progress field.
- add keybindings to the mouswheel: to change the zoom setting when hovering over canvas. And when holding down mouse-wheel button it should allow to pan. clear?
- i want that the the modal inputs for randomizer, reactive, calc, and sequence that their inputs can be again randomizer, reactive or calc. And that in calc i can refer to the shapes seed (i.e. that i have a seed for some random field of a smart shape be the smart shapes random seed + row_col_index). When going to neste modals another modal would pop up infront slightly offest so that user knows we are in nested modal here.
- the vanishing point UI should actually be connected with a line to the offset and be a bit bigger (x2).
  The same for the concentric offset point. When dragging the concentric offset point it would be
  cool if the ring borders would be visible while dragging it. The anchor point should get an Anchor icon. The concentric offset point should get an icon like the one for buffer (multiple rings). Vanishing point should get maybe something like a "V" with the narrow tip at the vanishing point and the open part pointing towards the anchor.
- apply_geom_transforms in backend: i am not sure if we dont have a shortcoming here: they dont have pivot points defined. Lets try to make this capable of taking in the pivot points. Once they are i think it would be great to have a transform section at the bottom of the input for smart shapes that is collapsed by default. it should include the rotate, scale x and y option, skew x and y and buffer. The origin shall be selectable from a dropdown that we have in the props panel. But we want a last option "Custom". and when this is selected we get the same input group that allows to click on the canvas or manually enter the coordinates. Ofcourse the pivot can be different between rotation, scale and skew. Also add this custom option to the props panel. 
- when selecting a draw-line it shall open the props panel and by default have the line section expanded. same with smart shapes and modules.
- the naming of the background lattice must also be enumerated if the name is already taken.
- i feel that we once had way cooler shading mechanism for quadrilateral lattice than we currently do. did we accindentally overwrite them? — Couldn't diagnose from the current diff alone: comparing your dirty `quad_lattice.py` against the last commit, the actual shading math (`get_global_shading_progress`, the bilinear UV blend, `tilt_strength`, `map_width`/`cosine_loop`/`triangle_wave`) is unchanged — same formulas before and after your current rewrite. So if something looks worse, it's either from further back than the last commit (nothing to diff against), or a specific *parameter combination* that used to look different — if you can tell me which shading_mode/settings looked cooler before (or point me at an old export/screenshot), I can dig further.
- also the auto-curvature for quad-lattice is not working anymore. its choosing a curvature way to high. Whats the issue here? the old curvature created a circle. now the curvature somehow creates a spiral. whats wrong? — **Found and fixed directly in your working copy (not committed — file still mixes your in-progress rewrite).** Root cause: your new vectorized non-shading pathway (and, redundantly, the shading pathway too) applied curvature via an inline `theta = atan2(y,x) + curvature*r` formula instead of the shared `warp_points` helper every other lattice (hex/kairo) uses. That formula rotates each point by an amount proportional to *its own distance from the world origin* — a logarithmic-spiral formula — instead of treating x as arc-length-along-the-strip and y as a radial offset from a curvature-sized circle center, which is what actually closes a flat lattice into a circle. Reproduced directly: the buggy formula put the shape's centroid ~100,000 units away from its own bounding box; after switching both pathways to call `warp_points` (already imported, unused for this), the centroid lands back inside the bbox and the shape closes into a compact ring as expected. Also found while fixing: the shading pathway's `transform_to_cell(current_uv, cell_params)` call *already* applies curvature internally (via `cell_params`'s last element), so the buggy inline formula there wasn't filling a gap — it was a second curvature warp stacked on top of an already-correctly-curved result. Removed entirely there rather than replaced. Verified: non-shading and shading paths now give consistent-order-of-magnitude radii for the same `auto_curvature` settings, and `curvature=0` (the default, most existing lattices) is completely unaffected either way.
- add tooltips for all remaining smart shapes input arguments.
- Edit Line section (PROPS panel, roadmap 2.48) needs more work: expose all of `LinePenOptions`,
  not just the current few; apply changes live on every slider drag instead of needing the Apply
  button (batch/condense undo entries so dragging a slider doesn't flood the undo stack — not sure
  of the best approach yet); and apply the same buffer(0) cleanup step the original draw-a-line flow
  applies at the end, since regenerating from the stored skeleton should get the same treatment.
- **Lattice cell row/col binding UI** — bind-to-cell → pick a lattice → pick row/column from a pair
  of dropdowns that highlight the corresponding row/column/cell on hover, auto-preselecting the cell
  the module centroid falls in, instead of manually clicking insert-center-element. Checked whether
  a datastructure for this already exists ("the explode function?") — no, only third-party library
  hits. Closest existing thing: `pattern_module.py`'s `_cell_positions`/`_cell_position_for_index`
  (backend already has per-cell row/col) and `/api/load-interface/lattice-elements/generate`'s
  `centered_index`. Nothing on the frontend/DOM side tracks row/col per rendered lattice-cell SVG
  element today — that part, plus the dropdown + hover-highlight UI itself, is all new work either
  way. Needs a scoping conversation before starting.
- Reminder: everything in `api.py` (including the spiral-lattice `return_type` fix, which lives
  entirely there — `spiral_quad_lattice.py` itself never needed a change) still needs a Flask
  restart to go live. kairo_lattice.py's dtype-casting crash is now fixed by your own edit
  (explicit `float(scale)`/`float(aspect_ratio)`) — my non-in-place `x_grid = x_grid + ...` fix is
  still there too, redundant but harmless; drop it if you'd rather keep just your version. Whole
  file still uncommitted along with the rest of your in-progress rewrite there.
- **Solved: "first lattice load is slow" / "too many repeated requests on load".** Root cause
  confirmed directly (not guessed): `P_Shapes.tsx` fired 5 lattice-generate requests
  *concurrently* (`Promise.all`) on every single app mount, to pre-warm the toolbar's lattice-
  element picker. `LatticeElementForm`'s own live-preview also "cancelled" a stale request by
  calling `AbortController.abort()` before firing the next one — which only stops the *client*
  from waiting, never the *server* from still computing — so quickly trying a few lattice types
  piled up several abandoned-but-still-running requests. Python threads don't parallelize
  CPU-bound work (the GIL), they just thrash each other: proved directly with an isolated
  benchmark — the same lattice call took 48.9ms solo, 358-370ms *each* when 5 ran concurrently
  (~7x slower), back down to 44-49ms each once serialized behind a lock. Fixed on both ends:
  `P_Shapes.tsx`'s prefetch now runs sequentially instead of via `Promise.all`;
  `LatticeElementForm.tsx` now coalesces rapid updates (waits for the in-flight request instead
  of abort-and-refire) instead of relying on `AbortController` to do something it can't; `api.py`
  additionally serializes `generate_lattice_element`'s heavy work behind a lock as a backstop.
  Also found and fixed along the way: concurrent requests could corrupt `api_perf.log`/
  `api_errors.log` (no write-locking — found a literal torn line missing its timestamp), and
  added a startup warm-up pass for all 6 lattice generators (pays part of the very-first-ever-call
  cost during `flask run` startup instead of a user's first interaction). All of this needs the
  Flask restart above to take effect — once restarted, try switching through a few lattice types
  quickly and it should no longer bog down.
- Explained (not a bug): renaming `wh_ratio`→`aspect_ratio` in hex_lattice.py made the Lattice
  tab's `localStorage`-persisted custom value for the old param name orphaned — it falls back to
  the new param's default (1.0) instead, which looks like "the scale changed" but is really just
  your old customization no longer being recognized under its new name. Not something to fix in
  code; just re-set the aspect ratio you want.
- i dont know how far we got with that but: we need to implement proper 1D lines (currently draw-lines is used to draw 2D polygons lines.). What I want is another tool called "Vector Path" and below the Draw Line tool which shall be renamed to "Brush". Make sure that the Vector Path can be used as substract shape to split polygons. So then I need a new mode (below Erase) which is called "Split Path". It has to options: default is "Add Nodes" on meaning that the split line nodes are added to the path. if thats toggle off then no nodes are added to the path. When drawing with path tool there should be a snapping happening when close to a terminal node of another path (not closed polygon). 
- i want all tools draw-outline, brush, Vector Path, simple shapes and selection-tools should all work with either drag mode or click mode. And there should be a toggle at the bottom of the toolbar for this. This erase the need for nested menus for some of those tools.
- i noticed that generaly speaking i would like the selected shape to be infront of the boundingbox handles. but the bounding box handles shall be infront of of unselected shapes. I assume that would be handled via z-index. if that easy to implement then please do it. 

Where I need a decision from you before I can act, the **What I need from you** column has a
question — reply inline after "Answer:" (or just tell me in chat) and I'll pick it back up. Rows
marked ❓ are the ones still genuinely open; this table is the only place they're tracked, so
scanning it (or searching for ❓) is the whole picture — no separate summary kept anywhere else.

| # | Item | What I need from you |
|---|---|---|
| **Smart shapes** | | |
| new | Is circle_segments still worth keeping now that circle_sectors has cuts too? | **Answered, postponed.** Keep it for now — still nice for the frontend since it gives users access to a "single sector circle" circle_sectors can't cleanly express. Backend goal: eventually remove circle_segments to keep the codebase smaller, but only after circle_segments can do a full 360° segment (it currently collapses to 0° instead) — that's the actual blocker, not a decision. |
| 0.3 | CircleSegment: drag to change the arc, keeping its two vertices fixed. | Answered — when out of tasks: Cut lines visible when smart shape is selected, endpoints adjustable (angle + cut position), full cut line draggable along the cut axis. Queued. |
| **Chain modules & shape operations** | | |
| 2.34 | Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like ShapeModule's), but without Reactive Inputs allowed. | — |
| 2.46 | Nested shape groups: pattern gets one wrapper group (`id=pattern_id`), each shape-module its own group, exploding only goes one level, multipolygon `unary_union` results stay grouped not flattened, shapemodule ids created in the pattern module too, center-cell face element reuses the current seed when eligible. | **Confirmed wanted** — do both, seed-reuse first, folded into the 0.8 discussion rather than treated separately. Investigated the seed-reuse part: `PatternModule.build()` (`pattern_module.py:444-455`) claims cell 0 "uses the element's natural seed" but neither half holds — `/api/create-pattern` rebuilds every face element fresh with no per-element seed sent from the frontend, and cell index 0 isn't even the lattice's geometric center (the real "center cell" concept, `centered_index` in `/api/load-interface/lattice-elements/generate`, is never consulted). A real fix needs (a) the frontend sending the live-preview element's actual seed through, (b) `PatternModule` using `centered_index`. Blocked on 0.8 landing first (see below), not on you — will pick this up once that design is settled. |
| **Randomizer / Reactive / Calc inputs** | | |
| ❓ 0.8 | Random-seed propagation strategy across pattern → module → smart-shape → input levels, with a per-instance-vs-per-cell distinction for wiggle seeds. | 3 of 4 sub-questions answered — see "Reactive-value / seed-hierarchy questions" below. Only #4 (`Calculation.resolve_randomizer`/`resolve_reactive` scope) still open. |
| ❓ 1.12 | Think through where randomness scaling should apply. | Same discussion as 0.8 above — your "seed lives on the shape" answer to sub-question 3 covers this too. |
| **Drawing tools & canvas interaction** | | |
| new | Discuss true one-way lines (not closed polygons) for laser-cutting — every path incl. draw-line currently makes a polygon; needs a distinct visual style (e.g. dashed, red). | Answer received: represent as a true Python line (e.g. Shapely `LineString`), not a polygon. Not yet implemented — this is a real data-model addition (new shape kind alongside dumb/smart/module, new SVG rendering, new backend serialization) — flagging before starting since it touches a lot of surface area. |
| ❓ 3.7 | Lattice: click a width/height line to modify the `nth % len` input; angle placement at the topmost-visible or leftmost element. | Answer: needs a concrete UX spec for the click-to-modify interaction — which input, what does the click do exactly? |
| **Selection & editing** | | |
| ❓ 1.10 | Sync "hide all"/"show all" between the layers panel and the shapes list. | Answer: these are two genuinely different visibility models today (per-layer `<g class="hidden">` vs. per-shape `hiddenShapeIds` within the active layer) — what should "synced" mean across layers, not just within one? |
| 2.14 | Clicking empty canvas (no drag, no shape hit) clears the current selection, unless Ctrl is held. | You asked me to pick — my recommendation: extend to the other two *selection* tools (`freehand-selection`, `rectangle-selection`), since they're semantically about selecting too; leave drawing/eraser/pan tools alone, since a click there means "start an action," not "select nothing." Going with this unless you say otherwise. |
| **Layers & image processing** | | |
| 1.7 | Image Processing page: per-layer default toggle for "display SVG on top of picture". | — |
| 1.8 | Layer color picker + opacity slider; centroid markers overlay (× for dumb shapes, `CgSmartphoneChip` icon for smart shapes). | — |
| **Lattice & pattern** | | |
| 0.9 | Pattern repetition: alternate checkbox, rows (default) / columns dropdown. | — |
| 2.32 | Shapes need to be selectable as lattice elements when creating them. | — |
| **Style & visuals** | | |
| ❓ 2.20 | Expandable "Style" section (lattice element config + ShapePropsPanel): cmap/color/edgecolor/linewidth/linestyle/opacity, apply-to-selected vs. apply-to-more (current/future/dumb/smart/module checkboxes), CSS override so specified colors win over defaults. | Answer: this touches creation defaults, per-shape styling, and the CSS variable scheme — worth mapping out together before I start, rather than guessing the cascade rules. Genuinely large / multi-system — not starting without a design pass together first. |
| **Data model & architecture (large, deferred)** | | |
| ❓ 0.6 | Rework the JS shape data structure. | Answer: paired with 2.26 below — do you want to tackle the backend rewrite first, or the frontend types independently? |
| ❓ 2.26 | Full Pydantic/SQLite data-model rewrite (detailed German spec: `BaseShape`, dependency graph, SQLite `shapes`/`dependencies` tables, project management). | Answer: this replaces the current data model wholesale — confirm you want to start this (and whether now, or after other work lands), since it's a multi-session undertaking. Not attempting without your explicit go-ahead. |
| ❓ 0.1 | New "Create Module" page: build/load/modify a module (an arrangement of shapes exposing slider inputs). | Two bundled proposals from your notes: (1) rename current "Shape Module"/Chain Module → "Shape Chain" everywhere; (2) a new "Module" concept — a shape with named, semantically-typed input channels (e.g. a 0-100% progress channel controlling thickness). You said you're not sure anymore — parked as-is; ping me whenever it's clearer, no rush. |
| **Process / testing / infra** | | |
| new | App sometimes gets slow/unresponsive. | **Instrumentation landed**, see CHANGELOG — lattice load, create-pattern, and draw-a-line now log round-trip + server-compute time to the browser console (`[perf] ...`) and `api/api_perf.log`. Needs a Flask restart to pick up the backend half (same as the Difference op). Once that's live, use the app normally and check the logs next time it feels slow — no more input needed from you until then. |
| 2.3 | Preview caching: reuse the last preview instead of recomputing when nothing actually changed. | — |
| 2.21 | Extract allowed value-range per function arg via a helper (e.g. `val: float = {'min':0.0,'max':1.0,'default':0.1}['default']`). | — |
| 2.22 | Automated UI testing that exercises every option / shape-creation path. | *(In progress — `react-with-flask/tests/`, Playwright, `npm run test:e2e`; foundation exists, not full coverage.)* |

### Reactive-value / seed-hierarchy questions (0.8 / 1.12)
From auditing `ReactiveInput`/`Randomizer`/`Calculation` in `inputs.py` (see CHANGELOG for the bugs
found and fixed along the way). 3 of 4 answered — only #4 still open:
1. **Answered: share one easing config.** For `rel="index"`/`"coords"` with subtype
   `row_col_index`/`xy`, the two components (row+col, or x+y) sharing one `easing_fun`/
   `easing_kwargs`/`start_val`/`factor` is fine as-is — no per-axis split needed. Follow-up (see
   untracked to-dos above): add a hover tooltip on the easing-function section explaining in
   detail how it works — not yet done.
2. **Answered: current behavior is correct.** `anchor`'s current behavior ("row/col/x/y minus
   anchor, then `start_val + factor * (that)`") is what you want — no change needed.
3. **Answered: seed lives on the shape.** Shapes have their own seed field — i.e. the seed lives
   on the pattern/module/shape objects that *own* the inputs, not on `ReactiveInput`/`Randomizer`
   themselves. This is what lets a cell's face element "reuse the current seed" (2.46) without the
   input itself needing to know about hierarchy — 2.46 can move forward once this is implemented.
4. Still open: `Calculation.resolve_randomizer`/`resolve_reactive` in `inputs.py` are still literal
   placeholders (`return 1`, `return context.get(str(rv), 0)`) — is wiring those up in scope for
   the seed-hierarchy work, or a separate follow-up?

## Frontend best-practices audit (untriaged — pick items to act on)

Read-only agent audit of `react-with-flask/src`, sourced from manual review plus `npx eslint src`
and `npx tsc --noEmit` (both clean against current config — everything below is a real finding, not
hypothetical). TS baseline unchanged (2 pre-existing errors each in `line-polygon.ts`/
`SmartShapeForm.tsx`). ESLint baseline: 59 errors / 46 warnings. Ordered most- to least-valuable;
sizes are rough. Nothing here has been acted on yet — pick what's worth doing.

1. ~~**Real bug: global keyboard shortcuts fire even when the Shapes page isn't visible.**
   `P_Shapes.tsx:1192-1196` registers `window.addEventListener('keydown', ...)` unconditionally on
   mount; since all 3 pages stay permanently mounted (CSS `display` toggle, per this file's own
   CLAUDE.md), the handler (Ctrl+Z/Y/A/C, Delete, Escape, ...) was always live. Pressing e.g.
   Ctrl+Z or Delete while on `/repetition` or `/stencil` silently undid/deleted shapes on the
   hidden Shapes page.~~ **Fixed** — added an `isPageActive` prop (App.tsx passes the same `isMain`
   route-match flag it already uses for the CSS toggle), synced into a ref, gates the keydown
   handler. **Verification caveat**: `tsc` is clean and the fix is correct at the source level, but
   live e2e verification via Playwright hit something odd in this dev session — clicking between
   nav links (Editor/Repetition Style/Stencil) left the visible page lagging one click behind
   what the URL said, even on a fresh `page.goto`. A *direct* URL load (`page.goto('/repetition')`)
   correctly showed/hid the right page every time, so the underlying CSS-toggle mechanism itself is
   fine — this looks like Vite HMR/dev-server staleness after an unusually long-running session
   (many hours, hundreds of hot-reloads), not a real bug, but I can't rule that out without
   restarting the dev server, which I didn't do unprompted. Worth a quick manual check (draw a
   shape, switch tabs via the nav, press Ctrl+Z, switch back) after your next restart.
2. **Fetch failures in `P_Shapes.tsx` are silent — no consistent error-surfacing convention.** 19
   fetch call sites, ~15 just `console.error` and return on failure (buffer, simplify, skeleton,
   union, difference, re-roll, create-pattern, ...) — a backend error looks like a no-op to the
   user. `SmartShapeForm.tsx`/`ChainModulesPanel.tsx` already have the right pattern
   (`utils/apiError.ts::extractApiErrorMessage` + visible `error` state); `CreatePatternPanel.tsx`
   has a third, independently-written variant that shows errors but skips
   `extractApiErrorMessage`, so a hard backend crash (HTML/Werkzeug error page instead of JSON)
   surfaces as a raw "Unexpected token '&lt;'" parse error instead of a readable message. Fix:
   retrofit `P_Shapes.tsx`'s silent call sites and `CreatePatternPanel.tsx`'s preview fetch onto the
   existing shared pattern. Medium–large (mechanical, many call sites).
3. **`P_ImageProcessing.tsx` reimplements the same layer/undo machinery as `hooks/useImageLayers.ts`,
   and has already drifted.** Independently defines its own action-union/undo-stack instead of
   reusing the shared hook; `hooks/useImageLayers.ts:259` wraps `updateLayerProps` in `useCallback`,
   `P_ImageProcessing.tsx:413` doesn't — a plain function recreated every render, which ESLint
   confirms breaks `fitSelectedLayer`'s `useCallback` memoization at line 566. Medium (not a
   drop-in unify — `Layer` shapes differ: `anchor`/`zoom` vs. `svgX/svgY/svgW/svgH`).
4. **Ad hoc numeric parsing bypasses the shared `NumericInput`.** ~~`LatticeElementForm.tsx`'s
   anchor X/Y inputs (`parseFloat(e.target.value) || 0` — typing `-` alone parsed to `NaN`,
   `NaN || 0` reset the field to `0` before a digit could follow, so negative anchor coordinates
   couldn't be typed via keyboard at all) — fixed, now routes through `NumericInput`, verified live
   via Playwright.~~ Same ad hoc `parseFloat`/`Number(...)` pattern (and likely the same class of
   bug, not individually re-verified) still remains in `TextToolPanel.tsx`, `ChainModulesPanel.tsx`,
   and `P_Repetition.tsx` — medium, a full consistency pass across those.
5. **Refs mutated/read during render** (violates React's render-purity contract; flagged by
   `react-hooks/refs`) in `hooks/useImageLayers.ts:205`, `hooks/useUnifiedLayers.ts:56`,
   `components/UnifiedLayersPanel.tsx:199,317` (a ref read during render drives the displayed
   swatch color), `svg_grid.tsx:15`. Low risk today, but inconsistent with the correct
   `useEffect`-based pattern already used ~10x in `P_Shapes.tsx`, and blocks future React Compiler
   adoption. Fix: move writes into `useEffect`; consider promoting `UnifiedLayersPanel`'s
   "last color" ref to real state since it affects render output. Small, 4 spots.
6. **Fast Refresh (HMR) broken in 7 files** — `CalcPicker.tsx`, `ParameterRenderer.tsx`,
   `RandomizerConfigStore.tsx`, `ReactivePicker.tsx`, `ShapeFooter.tsx`, `TextToolPanel.tsx`,
   `ZoomInput.tsx` mix non-component exports into component files
   (`react-refresh/only-export-components`, 18+ occurrences). Worst: `RandomizerConfigStore.tsx`
   exports its Context object from the same file as the Provider that wraps the entire app —
   editing this file forces a full reload, losing the in-memory shape list, undo/redo stack, and
   canvas state. Real daily-workflow cost for a single-dev tool. Fix: move non-component exports to
   sibling `.ts` files. Medium (mechanical, 7 files).
7. **11 missing-dependency `useEffect`/`useCallback` warnings in `P_Shapes.tsx`** rely on an
   unenforced, undocumented safety convention. Spot-checked 2 (`createShapes`, line 984;
   `performHoleSubtraction`, line 2927) — both safe today (read via `shapesRef.current`, write via
   functional `setShapes(prev => ...)`), but nothing stops a future edit from reading non-ref state
   directly and silently reintroducing stale-closure bugs, and unlike a few other spots in the same
   file, none of these 11 carry an explanatory `eslint-disable` comment. Fix: audit each of the 11,
   annotate with why it's safe (don't blindly fill in the deps — that reintroduces listener churn).
   Medium — needs a careful read per site.
8. **Debounced-preview logic hand-rolled independently 3x** — `SmartShapeForm.tsx`,
   `ChainModulesPanel.tsx`, `CreatePatternPanel.tsx` each reimplement "debounce a live-preview fetch
   via setTimeout+useRef." Already diverged: `CreatePatternPanel.tsx` additionally has an
   `AbortController` + result cache the other two lack. Fix: extract a shared
   `useDebouncedPreview`-style hook (not a pure copy-paste — behavior isn't currently equivalent).
   Medium.
9. **`RandomizerConfigStore`'s context value isn't memoized** — a fresh object every provider
   render, so every consumer (SmartShapeForm, ChainModulesPanel, ReactivePicker, CalcPicker, ...)
   re-renders on identity rather than actual data change. Low impact today, one-line `useMemo` fix.
   Small.
10. **Dead code in `components/P_Shapes/utils/line-polygon.ts`**: 4 unused helpers
    (`ellipseSupport`, `polygonSupport`, `arcBetween`, `pointsToPathData`, ~65 lines) from an
    abandoned approach superseded by the LUT-based `getScaledAndRotatedTip`/`getPreparedTip`. Also:
    `getScaledAndRotatedTip` has 5 unconditional `console.log` calls on a hot path (every brush-tip
    recompute). Small.
11. **40+ `console.*` calls in `P_Shapes.tsx`**, several inside mouse-move/drawing handlers that
    fire on every point placed while drawing — spams the console and adds overhead in the tightest
    interaction loop. Small.
12. **Confirmed unused in `SmartShapeForm.tsx`**: `parseToken` import, `detectMode` function,
    `predeterminedSize` variable — each verified single-occurrence, no other references. Small.
13. **`LatticeElementPanel.tsx`: vestigial collapse-toggle** — `setCollapsed` destructured but never
    called (the toggle header is commented out), so `collapsed` still hides the panel via
    `display: none` but there's no way to un-collapse it anymore. Small, minor UI regression.
14. **`P_Repetition.tsx`: "Transformation" dropdown wired to the wrong state** — copy-paste from the
    "Tiling" dropdown above it, uses `pattern`/`setPattern` instead of the declared-but-unused
    `transformation`/`setTransformation`, so selecting a transformation overwrites the Tiling
    choice. Page is an acknowledged placeholder stub, so low priority. Small, 2-line fix.
15. **Scattered `any` worth opportunistic tightening** (separate from `svg_shape.ts`'s ~25
    deliberate, individually-justified `any` casts around the untyped `svg.js` library, which are
    fine as-is): `svg_grid.tsx:11-13` (4 `any` params, cheap to type in a 183-line file), plus a long
    tail across `P_Shapes.tsx`. Small per-file, not worth a dedicated pass.

Checked and found acceptable, not flagged: `ShapePropsPanel`'s ~25-prop interface (direct
parent→child, not drilling); `key={index}` usage in list renders (all fixed-length or
fully-controlled rows, the reordering bug doesn't apply); the always-mounted 3-page structure
(intentional per CLAUDE.md — only the keyboard leakage above, #1, is a real bug from it);
`P_Repetition.tsx`/`P_Stencil.tsx` are acknowledged stubs, not audited beyond #14.

## Data structures

The current (not-yet-rewritten — see 0.6/2.26) shape data model, split across frontend and backend.
Frontend types live in `src/types.ts`; backend in `api/py_patterns/models/`.

**Frontend — one shape as drawn on the canvas:**
- `ShapeRecord` (`types.ts`) — `{ id, shapeClass, shapeInstance, label?, layerId?, origin?, skeleton? }`.
  `shapeInstance` is always an `SvgPathShape` (`svg_shape.ts`) wrapping a single
  `<path fill-rule="evenodd">` — `rings: ShapeRings` holds the actual geometry.
- `ShapeRings = PolygonRings[]`, `PolygonRings = { exterior: Point[]; holes: Point[][] }` —
  multi-element for multipolygon shapes, single-element for simple ones. `Point = [number, number]`.
- `origin?: ShapeOriginData` — the generation recipe, letting a shape be re-edited later:
  `{ type: 'smart', shapeName, args }` | `{ type: 'module', module: ShapeModuleData, chainNode }` |
  `{ type: 'text', textParams }`. Dumb/freehand shapes have no `origin` — geometry is the only source
  of truth for those.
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
they're easy to refer to in conversation — numbering never changes, even as items move around this
table or off to `CHANGELOG.md`/`ROADMAP_POSTPONED.md`. One table, sorted thematically, open/
actionable items only — once an item is done, its row is removed here (not trimmed to a pointer);
`CHANGELOG.md` is the single source for what happened and how, keyed by the same numbering. No
separate summary of open questions or scope decisions is kept anywhere else in this file either —
the ❓ rows in the table above and their own "What I need from you" text are the whole story.
Postponed/shelved items live in `ROADMAP_POSTPONED.md`, not here.

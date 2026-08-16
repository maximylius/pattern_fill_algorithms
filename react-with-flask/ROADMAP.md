# Roadmap. This file should not include the finished itmes - those should be moved to CHANGELOG.md!

Single list of everything open. `❓` in the **#** column means I need an answer from you before I
can act — reply inline after "Answer:" (or just tell me in chat). Everything else is actionable and
I'll work through it on my own judgment. Once an item is done, its row is removed here entirely (not
trimmed to a pointer) — `CHANGELOG.md` is the single place finished work is described, so there's no
short-form duplicate lingering in this file. Postponed/shelved items live in `ROADMAP_POSTPONED.md`,
not here. Numbering (`section.item`) never changes, even as items move between files.


- P_Shapes.tsx refactor / state management — **agreed plan, in progress.** Discussed in chat: using
  Zustand (not Redux — no ecosystem tax needed for a single-user canvas editor; not a hand-rolled
  Context+useReducer either, since a single big reducer/Context re-renders every consumer unless
  you add selector ceremony, which is exactly the kind of thing that stalls migrations). Zustand's
  selector-based subscriptions give the same "one place all mutations go through" discipline
  without a Provider tree, so point 2 of the original plan (unified EditorContext) is dropped —
  not needed with Zustand. Sequencing: custom hooks (point 4) can be extracted today with no
  architecture change; component decomposition (point 3) comes after state migration, not before,
  so it isn't redone once the store lands. Following your own suggested 3-step rollout:
  - **Step 1 (scaffold, no behavior change) — done.** `src/stores/editorStore.ts` created with a
    `view` slice (zoom, viewBoxCenter, isPanning) and `tool` slice (shapeType, outlineTool,
    brushTool, vectorPathTool) fully typed, but nothing in `P_Shapes.tsx` imports it yet — the
    existing `useState` calls are untouched, so this has zero effect on current behavior.
    `tsc --noEmit` baseline unchanged (still exactly the 4 pre-existing errors).
  - **Step 2 (migrate a few slices) — in progress.** `viewBoxCenter`/`isPanning` migrated to the
    store; the now-redundant `viewBoxCenterRef` mirror (kept in sync via its own `useEffect`,
    existed only to dodge stale closures in event handlers) was deleted entirely — its two call
    sites now read `useEditorStore.getState().viewBoxCenter` directly, which is exactly the kind of
    ref-mirror Zustand is meant to make unnecessary.
    **`zoom` also migrated, and the dual-source-of-truth bug it had is fixed**: `P_Shapes.tsx`'s
    local `zoom` state and the separate `ZoomProvider` React Context (mounted inside `ShapeFooter`,
    a descendant component P_Shapes.tsx couldn't reach directly) were bridged via a `zoomSetterRef`
    workaround — now both read/write the same `useEditorStore` zoom field directly, so the whole
    Context/Provider/bridge indirection is retired: `zoomContext.ts` deleted, `ZoomProvider` and
    `ZoomBridge` removed from `ZoomInput.tsx`, `ShapeFooter.tsx` no longer wraps its children in a
    provider or takes an `onZoomChange` prop, and `P_Shapes.tsx`'s redundant `handleZoomChange`
    (duplicated the existing `[zoom, viewBoxCenter]` viewbox-sync effect) is gone along with
    `zoomSetterRef`. The `--zoom` CSS var write (read by `svg_grid.tsx` for grid/tick/hatch scaling)
    now lives in a single `useEffect` in `ZoomInputUI`. Verified: `tsc --noEmit` baseline unchanged
    (still the 4 pre-existing errors), `eslint` shows no new warnings, all 3 committed Playwright
    specs pass, plus a throwaway probe confirming both the zoom slider button and canvas
    wheel-zoom correctly update the shared `--zoom` var end-to-end (deleted after use, per
    convention). Noticed but **not touched** (pre-existing, out of scope for this migration): the
    wheel-zoom handler clamps to 0.1–20x while the slider/joystick clamp to 0.01–100x — an existing
    inconsistency, not introduced by this change.
    **Tool-selection state migrated too**: `shapeType`, `outlineTool`, `brushTool`,
    `vectorPathTool` now all read/write `useEditorStore`. `setShapeType` accepts a value or
    updater function (matches `setViewBoxCenter`/`setZoom`'s pattern) to preserve the existing
    functional-update call site in the drag/click-mode toggle effect. Verified the same way:
    `tsc`/`eslint` clean (no new warnings after adding the now-stable store setters to two
    `useEffect` dep arrays), all 3 Playwright specs pass — these exercise `shapeType` directly
    (drawing tools, undo/redo), so this is a meaningful regression check, not just a compile check.
    This closes out the `view` and `tool` slices scaffolded in Step 1 — every field in
    `editorStore.ts` is now actually wired in.
  - **Step 3 (full migration) — `shapesPerLayer`/`undoStack`/`redoStack` wired in.**
    `shapesPerLayer`, `undoStack`, `redoStack` all now live in `editorStore.ts` and are read/
    written from `P_Shapes.tsx` through it. Two decisions made while scaffolding (kept, still
    correct once wired in):
    - **No snapshot-based undo middleware** (e.g. `zundo`). The existing `UndoableAction` type
      (`types.ts`) already holds `undo`/`redo` closures per action — that's a manual, not a
      snapshot, undo model already, so switching the surrounding state to Zustand doesn't change
      how undo/redo works, and snapshot middleware on top would be redundant.
    - **`immer` middleware tried, then dropped** — this is the one real surprise from actually
      attempting it: `ShapeRecord` (`types.ts`) holds a live SVG.js instance wrapping a real DOM
      node, and immer's `Draft<T>` type tries to recursively make that whole live DOM object graph
      (`NamedNodeMap`, `HTMLElement`, `ShadowRoot`, ...) "writable" — TypeScript can't resolve
      this (a real type error, not a workaround-able one; see the `editorStore.ts` header comment
      for the full explanation). Matches how `setShapesPerLayer` already updates it today anyway:
      plain functional updates with a shallow top-level spread, never a deep in-place mutation —
      immer wasn't buying anything here. `zoom`/`tool` slices don't need it either (flat state).
    A second surprise surfaced while actually wiring rather than scaffolding: `redoStack` isn't a
    plain mirror-image of `undoStack` — it pushes/pops at the **front** (`[action, ...prev]`),
    while `undoStack` pushes/pops at the **end**, an asymmetry only visible by reading
    `undoLast`/`redoLast` directly. Rather than bake stack semantics into the store (which the
    original scaffold's `pushUndo`/`popUndo`/`popRedo` design had started to do, incorrectly), the
    store now just mirrors the old `useState` API exactly (raw state + a functional setter each),
    and the actual stack operations (`pushUndoableAction`, `undoLast`, `redoLast`,
    `cleanRedoStack`) stayed in `P_Shapes.tsx` untouched — a mechanical swap of the storage layer,
    not a logic rewrite. Also dropped `currentShape` from the slice: it turned out to hold the
    live in-progress SVG.js drawing instance (not a shape ID as assumed while scaffolding),
    already tightly ref-coupled for the same reason every canvas-interaction ref in this file is —
    wrong fit for a global store, left as local state. The `redoStackRef` mirror (existed to dodge
    stale closures in `cleanRedoStack`) was deleted the same way `viewBoxCenterRef` was in the
    view-slice migration — its one call site now reads `useEditorStore.getState().redoStack`
    directly. Verified: `tsc`/`eslint` clean (no new warnings after adding the one missing
    `setShapesPerLayer` dep to `setShapes`'s `useCallback`), all 3 committed Playwright specs pass,
    plus a throwaway probe (deleted after use) specifically exercising multi-step undo **and**
    redo across two shapes plus a new action after redo (front-push/front-pop `redoStack`
    semantics, and the "new action after redo clears an already-empty redo stack without
    erroring" edge case) — this was the highest-blast-radius change of the whole migration so far,
    so it got the most scrutiny.
    `shapesPerLayer`'s remaining smart-shape/chain-module/image-layer mutation call sites already
    flow through the same `setShapes`/`setShapesPerLayer` funnel, so no further call-site-by-
    call-site work is needed for this slice specifically.
  - **Component decomposition — superseded the original LeftToolbar/MainCanvas/LayerSidebar plan.**
    Discussed in chat: with more layer types coming (a font-generator layer sharing most of the
    shape layer's machinery was raised as a concrete example), a split by screen position would
    force premature guesses about what's shared between layer types before that's actually known.
    Landed on organizing `P_Shapes.tsx`'s internals by **resource category** instead (`VectorShape`,
    `PixelImage`, `SmartShape`, `ZoomTools`, `LayerList`, `CanvasGrid`, `ParamValueEditors`, ...,
    flat under `components/P_Shapes/<Category>/`, no shared/private split) — a layer type becomes a
    *composition* of categories assembled where it's used, not a folder of its own. Full category
    list, naming rationale (`ParamValueEditors` not `InputFields` — traced actual usage and found
    everything reusable today is still Randomizer/Reactive/Calculation-value-specific, not
    context-free), and the deliberately-still-open questions (where `ShapeFooter.tsx`/
    `ParameterRenderer.tsx`/`TextToolPanel.tsx`/`svg_points.tsx` belong) are documented in
    `react-with-flask/src/CLAUDE.md`.
    **Done**: `ParamValueEditors`, `ZoomTools`, `LayerList`, `PixelImage`, `CanvasGrid` categories
    extracted (10 files moved total), each move verified independently (`tsc` baseline unchanged,
    `eslint` problem counts on moved files cross-checked byte-identical to pre-move via `git stash`
    comparison, all 3 Playwright specs passing — a real runtime check of the import graph, since
    `P_Shapes.tsx` transitively imports every moved file). Along the way, corrected a stale
    `CLAUDE.md` claim that `UnifiedLayersPanel.tsx`/`useUnifiedLayers.ts`/`SvgImageLayers.tsx`/
    `useImageLayers.ts` were "reused across multiple pages" — grepped `P_Repetition.tsx`/
    `P_Stencil.tsx`/`P_ImageProcessing.tsx` and none of them actually import these; only
    `P_Shapes.tsx` does today.
    **Also done**: `ChainModule` (`ChainModulesPanel.tsx` — also fixed a real file/export name
    mismatch, `ShapeModulePanel` → `ChainModulesPanel`, that had been half-renamed and left
    inconsistent), `LatticePattern` (5 files, including `CurvatureHandleOverlay.tsx` which
    corrects an earlier category-planning guess — it's lattice-coupled, not smart-shape-coupled),
    and `SmartShape` (`SmartShapeForm.tsx`, `ParameterRenderer.tsx`, and the ring/cut/offset
    overlay files — `RandomizerConfigStore.tsx` was considered but turned out to be genuinely
    app-wide via `App.tsx`, so stayed shared). The `SmartShape` move touched a file
    (`ShapePropsPanel.tsx`) that has unrelated uncommitted work sitting on it from earlier this
    session — the required one-line import fix landed on the same lines as that other work and
    couldn't be cleanly isolated, so it's applied in the working tree but deliberately left
    uncommitted; see `CLAUDE.md` for the note to whoever picks that file up next.
    **Also done**: `VectorShape` (partial — `ShapesList.tsx`, `CombinationPanel.tsx`,
    `TextToolPanel.tsx`, `textToRings.ts`; resolves the earlier open `TextToolPanel` placement
    question, decided pragmatically as vector-path-producing today rather than waiting on
    font-generator design), `Transform` (`BoundingBoxOverlay.tsx`), a new `Selection` category
    (`svg_points.tsx`, resolving that open question), and `Toolbar` (`ShapeToolbar.tsx` +
    `ToolBtn.tsx` + `ShapeFooter.tsx`, resolving the `ShapeFooter.tsx` placement question —
    composition-heavy chrome files default to `Toolbar`).
    **Unblocked and finished**: turned out the uncommitted work on `svg_shape.ts`/
    `ShapePropsPanel.tsx` was mine from earlier in this session, not yours — committed it as its
    own logical piece (a complete per-shape Line Style editing UI, plus `ShapeStyleOverride`
    type/helper scaffolding that isn't wired to any UI yet — flagged as such, not claimed as a
    finished feature), then moved both files: `svg_shape.ts` completes `VectorShape`, and
    `ShapePropsPanel.tsx` becomes the first (only) file in a new `SidePanel` category. All 13
    category folders under `components/P_Shapes/` are now populated — the file-relocation phase
    of this restructure is done.
    **Net effect on `P_Shapes.tsx` itself**: still ~7,000 lines, unchanged — every category
    relocated already-separate sibling files rather than extracting inline code. Real size
    reduction requires pulling state/handlers/JSX *out of* `P_Shapes.tsx`, which is the next
    phase and hasn't started.

- the bbox helper effecively manipulate the svg object of a module but they dont chain the command to the module defintion. Or maybe i just cant reopen the module defintion - it should work when selecting its currently only openeing the props panel just as it would be a dump shape but it would be nice to open the module panel here again. Maybe its just the fact that i dont see the module chain that i dont see that it actually works.
- new | Reactive-input easing range hint — **`index` case done** (per your spec + follow-up: show it in `CreatePatternPanel` once a real lattice is picked, not earlier in `ReactivePicker` where lattice dims aren't knowable yet). See CHANGELOG. **Still open**: `coords` (coordinate-range hint, needs anchor + subtype) and `pixel` (rgb-distance min/max, possibly needs a cheap heuristic instead of a full-image scan) — you said Shape Layer/Shape Itself can stay unhelped for now.
- Improved handles for smart shapes — large multi-part request. Bbox-handle scale sync and
  rotation/skew data-sync are implemented (see CHANGELOG for the pivot-delta math and undo/redo
  details); both are code/type-verified but not live-verified in a real browser session — worth a
  manual check next time you're in the app: drag a bbox corner or the rotate handle, reselect the
  shape, confirm the Transform section's Scale/rotation value updated, then Ctrl+Z to confirm it
  reverts. Ring visualization (part 3) has its read-only ring display done, cut-line dragging
  (axis-shift + angle-change endpoints, with the cut_angles "explode" logic) is done, and this pass
  finished all three of the remaining pieces: draggable ring-radius handles (`RingHandleOverlay.tsx`
  + `RingMarker` in `SmartShapeForm.tsx`), read-only tick marks along the anchor→concentric_offset
  line in `OffsetPointsOverlay.tsx`, and "+" add-cut/add-ring buttons at the current largest gap
  (`AddMarker`, same overlay/component as the ring handles) — see roadmap item 0.3 and CHANGELOG for
  the full writeup. No longer any open piece of this item.
- new | Transform section position/indicator + live handle→panel sync — **mostly done**. The Transform section was already the last block after a shape's own params (confirmed by re-reading the render order), so "move to bottom" was already true; added the actually-missing piece — a small rotating ▶/▼ arrow instead of the bare +/− text, matching a more standard expand/collapse convention. **Root cause of "handle changes only show up after closing and reopening the panel" found and fixed**: `SmartShapeForm`'s `args` state was seeded from the `initialArgs` prop exactly once, in a mount-only effect — so a bbox/rotate/skew handle drag on the canvas *did* correctly write the new value into `shape.origin.args` (verified: all three already build proper new objects through `setShapes`, not in-place mutation), but the open edit panel never re-read it. Added a `useEffect` keyed on `initialArgs` (skipped on the initial mount, which already seeds correctly) that re-syncs `args` whenever `mode === 'update'` and the prop reference actually changes. Covers bbox-scale, rotate, and skew. **Still open**: buffer-handle drag doesn't write to `origin.args.buffer` at all (not just a stale-panel issue) — it goes through a generic ring-buffer backend endpoint (`/api/shapes/transform`, `operation: 'buffer'`) operating on raw geometry, not through `apply_geom_transforms`'s own `buffer` arg; wiring it into args risks double-buffering (once via the generic endpoint, again if the shape ever regenerates from args) unless the buffer-handle commit path is changed to regenerate via the smart-shape's own `buffer` arg instead — deliberately not attempted, since that's a different, riskier change than the scale/rotate/skew pattern. Also not attempted: consolidating the props panel's "top section intended for dumb shapes" into the Transform section for smart-shape edits — needs a closer look at what that top section actually contains before restructuring it. | Well currently when selecting a single smart shape we see the same top section we see when selecting a dumb-shape. infact we dont need any of this though - as its 100% duplication once the show more option is emebeded into the transform section. And because you havent done that yet: move the transform section to the bottom (so below concentric offset). |
- lets reorganize the image layer: lets have it follow the same layout as the shape layer with a task bar on the left and panels on the right with tabs. THe first item is the image item itself that has the functionality to load in an image, resize and the rotation and svg width functionality (that currently are in the layers tab). The second item in that list is the image filter tab which will contain: contrast, brightness, point wise, threshold, blur, pixel to discrete. then there shall be the services tab which should include pixel color score, detect pattern and extract stencil layers

| # | Item | Notes / what I need from you |
|---|---|---|
| **Smart shapes** | | |
| 0.3 | CircleSegment: drag to change the arc, keeping its two vertices fixed. Cut lines visible when smart shape is selected, endpoints adjustable (angle + cut position), full cut line draggable along the cut axis. — **cut-line dragging, angle-explode math, foreground z-order, auto-update, undo, and the "Update Dumb" removal are all done**, see CHANGELOG for the full writeup. In `ShapePropsPanel`'s "Edit Smart Shape" section (the panel that opens when a smart shape is selected): dragging a cut's midpoint/body shifts it along its own axis and "lights up" while shifting; dragging either outermost endpoint rotates that individual cut's angle, exploding `cut_angles` from a cycled/abbreviated value to one explicit entry per cut first so other cuts keep their previous effective angles; both write straight into `args` and ride a newly-generalized auto-update mechanism (any args change now auto-applies to the canvas shape once its debounced preview settles, in `mode==='update'`) rather than needing a manual "Update" click — Ctrl+Z undoes an unwanted result, reusing `updateSmartShape`'s existing single-undo-entry-per-call machinery unchanged. The "Update" button is gone in update mode (kept for insert mode); "Update Dumb" is removed outright. **This pass also finished the remaining three "improved handles" pieces**: draggable ring-radius handles (`RingMarker`/`RingHandleOverlay.tsx`, same anchor-relative math as the cut markers — drag distance from anchor / `rOuter` becomes the new `rings` fraction, funneled toward `concentric_offset` for rendering only), read-only tick marks along the anchor→concentric_offset line (`OffsetPointsOverlay.tsx`, always visible now, not just during an active drag like the existing full-circle ring preview), and "+" add-cut/add-ring buttons at the current largest gap (`AddMarker`, computed alongside the ring/cut markers in `SmartShapeForm.tsx`) — clicking bisects the largest gap between existing boundaries (including the 0/1 domain edges) and inserts a new one; for add-cut this re-explodes `cut_angles` by matching each existing cut back to its own previous angle *by value*, not by re-cycling the angle list over the new length, so a prior custom per-cut angle (set via the endpoint-drag) survives an insertion elsewhere in the array — the new cut itself defaults to the average of its two new neighbors' angles. **Still open**: the "drag to change the arc keeping its two vertices fixed" framing in this row's own first sentence (a distinct interaction — reshaping the enclosing arc/sector itself, not a linear cut) was not attempted, only the cuts/cut_angles interaction described in your own longer note was; cut-boundary reordering when a drag crosses a neighboring boundary isn't handled (no mid-drag re-sort) — same for ring-radius drags crossing a neighboring ring; the ring-drag and tick-mark math inherit the same documented approximation as the cut markers, for both a large `concentric_offset` (drag math is anchor-distance-based, ignoring the funnel, same as cuts) and a non-zero global rotation/scale/skew (real geometry always comes from the backend's own recompute on commit); not live-Playwright-verified (no browser-automation tool available in this session, confirmed via deferred-tool search) — code/math-reviewed only, a manual test of a ring drag and both "+" buttons on a real CircleSegment/circle_sectors shape is still worth doing. |
| **Chain modules & shape operations** | | |
| 2.34 | Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like ShapeModule's), but without Reactive Inputs allowed. | I dont understand what you mean here. |
| 2.46 | Nested shape groups for patterns — **merged-path-by-default done**. `SvgNestedGroupShape._buildDOM()` now builds ONE merged multi-subpath `<path>` (`fill-rule: evenodd`) at insert time instead of one `<g>`+`<path>` per cell — a large lattice pattern went from hundreds of DOM elements to one. `Ungroup` (`ungroupShape` in `P_Shapes.tsx`) already read `.cells` data directly rather than walking the DOM, so it explodes into real per-cell shapes unchanged regardless of which representation was rendered — verified by reading its implementation, no behavior change needed there. `tsc` clean; verified live that the app loads with zero console errors after the change; not verified via an actual pattern-insert-then-ungroup click-through (same recurring toolbar-navigation Playwright limitation). **Still open**: per-cell seed reuse (matching the live-preview element's seed for the `centered_index` cell) only becomes meaningful once a pattern is actually unlocked/ungrouped into addressable per-cell shapes — not attempted this pass. | Well implement that. |
| **Randomizer / Reactive / Calc inputs** | | |
| — | Random-seed propagation + the "reactive values always resolve to default" bug — **done**, see CHANGELOG for the per-cell `input_lookup` key fix. | — |
| **Drawing tools & canvas interaction** | | |
| new | **Vector Path / Split Path / Brush system** — the single largest item left. Vector Path tool (true 1D lines, renamed from an earlier "Cut Line" misnomer, drawn as an open `<polyline>` not an auto-closing `<polygon>`) is done and live-verified — see CHANGELOG. Splitting a polygon where a Vector Path crosses it is done (`/api/split-path` via `shapely.ops.split` + `performPathSplit()` in `P_Shapes.tsx`). "Draw Line" → "Brush" rename, the dedicated `splitPathMode` toggle (`tool-mode-split-path` in `ShapeToolbar.tsx`), and endpoint snapping were all built in an earlier pass (see CHANGELOG). **Latest pass: fixed the reported "split path tool does not seem to do anything" bug** — root cause was that the toggle's own class-assignment/highlighting logic already ORed `splitPathMode` in with `substractMode`, but the actual finalize handlers that call `performPathSplit()` (the click-mode right-click handler and the drag-mode mouseup handler, both in `P_Shapes.tsx`'s Vector Path drawing `useEffect`) only ever checked `substractMode`, never `splitPathMode` — so turning on Split Path alone (Substract off) silently fell through to the plain "finalize as a decorative line-shape" branch instead of splitting. Fixed both finalize checks to `(substractMode || splitPathMode)`. Also implemented the requested split-naming scheme (see CHANGELOG for `nextSplitLabel()`): splitting "Line 1" now yields "Line 1 Split 1"/"Line 1 Split 2", and splitting an already-split piece extends the chain ("Line 1 Split 2" → "Line 1 Split 2-1"/"Line 1 Split 2-2", etc.) instead of restarting it. Confirmed working via a direct `/api/split-path` curl against the running dev server (the bug was frontend-only, so this mainly re-confirms the backend half is sound) plus a full code trace of the corrected click-to-replace chain; no Playwright/browser-automation tool was available in this environment so no live canvas click-through was done — worth a manual pass. **Still open**: "Add Nodes" toggle (deferred, spec unclear); backend `LineString` serialization for `/api/process-shapes` (unrelated no-op stub, not touched); true vector (SVG/DXF) export (still PNG/JPG raster only, not touched). | — |
| new | Universal drag/click-mode toggle — **Vector Path drag mode done**, matching your feedback. Added a `vectorPathTool` state (`'draw-vector-path' | 'vector-path'`, mirroring `outlineTool`/`lineTool`) wired into the same global drag/click toggle, and a new mousedown/mousemove/mouseup handler branch for `'draw-vector-path'` in `P_Shapes.tsx`'s drawing effect — modeled directly on Outline/Brush's existing drag block, producing the same open, non-closing `<polyline>` (red dashed styling) the click variant already produces, minimum 2 points, ends on mouse-up. `tsc` baseline unchanged, `eslint` shows zero new errors on either touched file. Not fully live-verified — a Playwright drag simulation ran with zero console errors but I couldn't confirm a shape actually landed (0 matches on a `path.line-shape` selector after the simulated drag), which may be a real gap or just the same recurring canvas-mouse-simulation limitation noted elsewhere this session; worth a real manual drag-draw test. **Still open**: simple shapes (rectangle/circle/square/triangle — drag-only, no click-mode variant exists) and selection tools (freehand/rectangle-selection — same) still only support one interaction mode each. | Well i feel that for the vector path you kind of reinvented the wheel no? So functionally the drawing of the line is no different than the brush or draw outline tools - so it could easily adopt their eventlistener structure to listen to mousemove while mousedown or to listen to the mouse positions at clicks only with right click endeing the shape. |
| ❓ new | Axis ticks — took my own screenshot this time (`svg_grid.tsx`'s tick geometry, `index.css`'s `.axis-tick` rules) instead of guessing blind. Findings: (1) the "blurry square" at (0,0) isn't a position bug — it's the coordinate-axis line (1.5px stroke) plus the x-tick and y-tick major ("10th-level") strokes (3px each) all legitimately crossing exactly at true world origin, which reads as a dense blob at a glance; I did NOT find an actual coordinate offset in the tiling math (pattern tiles are phase-aligned to world 0 for every zoom level I checked, `-svg_units/2` divides evenly into `tileW`). (2) Per-level sizing (`10th`=3px, `5th`=2.25px, `normal`=1.5px stroke-width) IS present and did look differentiated in my screenshot (the origin tick reads visibly chunkier than its neighbors) — so "every 5th bigger" may already be working; possibly your report predates a fix, or you're seeing a specific zoom level I didn't check. Since `vector-effect: non-scaling-stroke` keeps stroke width in fixed screen-pixels per CSS level rather than continuously scaling with zoom, "size responsive to zoom" can only ever be steppy (3 discrete levels), not smooth — flagging in case that's the actual complaint rather than a bug. Didn't touch the geometry — the "move up/left by half" fix as literally described would shift the pattern's tile-internal line positions, but I couldn't confirm there's a real offset to correct without risking making it worse. | Can you send an actual screenshot (ideally zoomed on the origin) showing what looks wrong versus what I found? Without one I'd be guess-editing coordinates. |
| **Selection & editing** | | |
| 1.10 | Sync "hide all"/"show all" between the layers panel and the shapes list — per your answer, redesign as a single toggle button: "Hide all other layers" / "Show all other layers" (relative to whichever layer is currently active), replacing the old two-model hide-all behavior. | — |
| new | Edit Line (PROPS panel) further work: expose `lineStyle` (the dash-pattern editor) in the same panel — not done in this session's rework (bigger nested editor, not a simple slider). | Implement it. it is not that hard to copy the UI here. |
| **Lattice & pattern** | | |
| new | Double-check whether each lattice's helper functions are actually relied upon and up to date — possible cause of lattices not reprojecting to the same shape even in the home cell. | Check but relatively low priority to the more frontend oriented stuff |
| ❓ new | `transform_to_cell()`'s `mvc`/`radial` dispatch typo is fixed (`proj_meth == 'mvc'` now calls `get_uv_mvc()`, not `get_uv_radial()`, and vice versa — verified directly). One thing remains: the backward (UV→world) step for both uses `map_uv_to_world_generic()`, a linear bounding-box remap that isn't the true inverse of either method's nonlinear forward math — this doesn't visibly break the home cell (where the forward/backward mismatch happens not to matter for a rectangle) but would show up as distortion reprojecting into non-rectangular cells. | Should I write proper nonlinear inverse functions for `mvc`/`radial`'s backward step, or leave the linear approximation as-is? |
| ❓ new | Shading mechanism for quadrilateral lattice looks worse than it used to. Couldn't diagnose from the diff alone (shading math unchanged since the last commit), so it's either from further back than what's diffable, or a specific parameter combination that used to look different. | Which `shading_mode`/settings looked cooler before, or an old export/screenshot to compare against? |
| **Style & visuals** | | |
| 2.20 | Expandable "Style" section (lattice element config + ShapePropsPanel): cmap/color/edgecolor/linewidth/linestyle/opacity, apply-to-selected vs. apply-to-more (current/future/dumb/smart/module checkboxes), CSS override so specified colors win over defaults — cascade rule per your answer: wherever the user explicitly specifies a style value, it overwrites the default; unspecified fields keep falling through to the default/CSS-variable placeholder already in place. | — |
| new | `apply_geom_transforms`: custom pivot — **`SmartShapeForm` origin dropdowns done**. The backend already accepted a `(x, y)` tuple for `rotation_origin`/`scale_origin`/`skew_origin` (`Union[str, Tuple[float, float]]` in `apply_geom_transforms`), so this was a pure frontend gap. `renderOriginSelect()` gained a `custom` option; picking it shows a pair of number inputs storing `[x, y]` into `args[key]` directly. Not live-verified (same recurring toolbar/param-panel Playwright navigation limitation — couldn't script opening a smart shape's param form to reach the select), verified via `tsc`/`eslint` instead. **Still open**: no equivalent added to `ShapePropsPanel` for editing an already-placed shape's transform after the fact, and the rotate/skew handle data-sync still only writes `'centroid'` as its pivot, not a custom point. | Well it does not seem so hard to allow a custom tuple instead of these strings to implement that. so go ahead and omplement. If no equivalent is done - then do the equivalent. doesnt seem hard. |
| **Data model & architecture (large, deferred)** | | |
| — | Data-model/database planning lives in `DATABASE_ROADMAP.md` (15 data types mapped, relationships, persistence status). The two former ❓s (JS shape data rework / Pydantic-SQLite rewrite) are answered — SQLite persistence work started: `api/db/` (migrations runner, `pattern_modules`/`shape_modules`/`smart_shapes`/`dependencies` schema), `PatternModule` save/reload wired into `/api/create-pattern` + `GET /api/patterns/<id>`. Still multi-session — most types remain in-memory-only; see DATABASE_ROADMAP.md's "## 5. Implementation status" section for exact status and next steps. | — |
| ❓ 0.1 | New "Create Module" page: build/load/modify a module (shape exposing slider inputs). Two bundled proposals: (1) rename "Shape Module"/Chain Module → "Shape Chain" everywhere; (2) a new "Module" concept — a shape with named, semantically-typed input channels (e.g. a 0-100% progress channel controlling thickness). | You said you're not sure anymore — parked as-is, ping whenever it's clearer. |
| **Process / testing / infra** | | |
| 2.3 | Preview caching — **caching itself already implemented** in all 3 preview-generating panels (`SmartShapeForm.tsx`, `ChainModulesPanel.tsx`, `CreatePatternPanel.tsx`), each with its own cache-key-match short-circuit + in-flight-promise dedup (`CreatePatternPanel.tsx` additionally has an `AbortController`). **Stale-preview-after-unmount bug fixed**: `CreatePatternPanel.tsx` already cleared its preview (`onPreviewUpdate(null)`) in an unmount-only effect; `SmartShapeForm.tsx` and `ChainModulesPanel.tsx` didn't — both only cleared their debounce timer on unmount, never the visible ghost preview itself, so closing either panel (Escape, switching tools) left the last-fetched shape/chain preview rendered on the canvas indefinitely. Fixed both to match `CreatePatternPanel.tsx`'s pattern: an `onPreviewUpdateRef` synced via its own effect (so the unmount effect can call the latest callback without pulling `onPreviewUpdate` into its own deps) plus an unmount-only effect calling `onPreviewUpdateRef.current([])`. `tsc` baseline unchanged, `eslint` clean (no new warnings), live Playwright smoke test confirms zero console errors. **Still open, not attempted**: the 3 implementations remain independent hand-rolled copies (the code-quality-backlog item below) — this pass fixed the shared bug across all 3 without unifying them into one hook yet. | — |
| 2.21 | Extract allowed value-range per function arg via a helper (e.g. `val: float = {'min':0.0,'max':1.0,'default':0.1}['default']`). | — |
| 2.22 | Automated UI testing that exercises every option / shape-creation path. *(In progress — `react-with-flask/tests/`, Playwright, `npm run test:e2e`; foundation exists, not full coverage.)* | — |
| new | `api.py`'s own 22 route handlers still aren't covered by `backend_overview.md` (everything else in `py_patterns/` is) — would need a dedicated route-by-route pass. | — |
| LOW | Pattern-detection-from-image tool — first slice wired end-to-end (upload → ranked lattice-type candidates), see CHANGELOG. Target-layer picker and hover-to-preview-lattice UI are now **done** (see CHANGELOG's "Detect Pattern / Extract Stencil Layers: hover preview, one-tile button, seam quality, target colors, score tooltip" entry). **Still not done** (matches the item's own scope): auto-crop to the minimal repeating extent, `n_reps_vert`/`n_reps_hori` bounds + repetition-pattern checklist. | — |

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

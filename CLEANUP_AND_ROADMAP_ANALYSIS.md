# Cleanup & Roadmap Analysis — 2026-08-12

Written autonomously while the user was AFK. Everything below "Implemented this session" is
committed to `main` with tests/typecheck passing. Nothing risky was pushed without verification —
items with real design ambiguity or blast radius were left for a decision rather than guessed at.

## Implemented this session

| Change | Commit | Notes |
|---|---|---|
| Fixed undo not removing freshly-drawn shapes | `11bbf47` | Found while writing e2e tests, see prior session |
| Removed orphaned P_Shapes refactor split (hooks/handlers/services, ~2700 lines) | `ad5dbe0` | Dead since March/April, zero references |
| Removed 2 more orphaned files (`constants.ts`, `geometry-helpers.ts`) | `ecec9c0` | Found while tracing naming function usage |
| Installed missing `typescript-eslint` package | `52bf0bd` | `npm run lint` was hard-failing with `ERR_MODULE_NOT_FOUND` |
| Consolidated shape auto-naming into `utils/shapeLabels.ts` | `ecec9c0` | Fixes both the underscore bug ("Circular Sectors_1") and the missing "1" suffix on the first shape of a kind ("Freehand" → "Freehand 1"). Three divergent copies existed; now one. |
| Fixed pattern shapes rendering uncolored/unstyled | `be9b64d` | Root cause: patterns are the only shape type nested 3 levels deep (`shapes-layer → pattern.smart-shape → cell-group → path`); CSS coloring rules only reached 2 levels. Verified via computed-style check before/after. |
| Ctrl+A now selects all shapes instead of browser default | `f52a004` | Roadmap item, previously unimplemented |
| Fixed eraser & lattice toolbar submenus never auto-closing | `f52a004` | 3 of 5 toolbar menus already had a "close on outside click" effect; these two were missing it — copy-paste gap, not a design issue |
| "More" → "Show More"/"Show Less" toggle label | `659d608` | Roadmap item, single location |

## Investigated — already fine / stale roadmap notes (no action taken)

- **"Rectangle-selection tool lost, re-add"** — it's present and is in fact the *default* selection tool (`useState(...'rectangle-selection')`), with the `.selection` CSS class correctly applied via `toShapeClass()`. This note predates a fix that already landed.
- **"Multipolygon groups should wrap each path in a group"** — already implemented (`createSvgShapeGroup`, `createSvgNestedGroupShape` in `svg_shape.ts`). Found while debugging the pattern CSS bug above.
- **"api.py line 514: use function's own defaults instead of hardcoded fallback"** — the file has changed enough that line 514 no longer matches this description, and no "hardcoded param defaults" fallback pattern exists in `api.py` or `func_interface.py` today. Likely already resolved or refactored elsewhere; re-verify with the person who wrote the note if it's still observed as a bug.

## Found but deliberately not applied — needs your call

- **"Reactive Inputs abbreviated 'React' not 'Rx.'"** (`ChainModulesPanel.tsx:612`, `SmartShapeForm.tsx:397`) — the literal instruction is a 2-line change, but "React" as a UI badge in a React app risks reading as a reference to the framework, and the pill component may be sized for a 2-character label ("Rx"/"Calc"/"Rndm"). Wanted your eyes on it before landing a label that's easy to get wrong visually and semantically. Say the word and I'll do it + check the layout.
- **"Click empty canvas deselects unless Ctrl held"** — partially true today only for the `click-only-selection` tool variant. Extending it to all tools (pan, rectangle-selection, freehand-selection) touches drag-to-select interaction code I didn't want to guess at unsupervised — a wrong guess could break drag-select. Good candidate for a supervised pass.

## Small, well-scoped — good candidates for next session

Roughly ordered by how contained they looked on inspection:

- Right-click on a toolbar split-button = same as clicking its arrow
- Guard: don't build a shape-module preview when its shape input is empty
- When a Module is selected, auto-open the Shapes Properties panel
- Close the chain-module panel automatically if empty and another panel opens
- n-gon naming special case ("n-sided Polygon X" when n is a fixed, non-random value) — needs inspecting `ngon.py`'s param shape first
- Image layer: rotation slider (-180 to 180)
- "Fit to size" viewbox button for image layers (may partially exist — check `useImageLayers.ts` / `computeImageSvgLayout` first)
- "Hide all / show all" sync between the layers panel and the shapes list (two separate implementations currently, need to check if they already share state)
- Mirror-polygon function (`ext_mirror` in `shape_operations.py`, backend-only first cut)
- Shape-selector-by-index function (`f(default_shape, alt_shapes[], index) -> shape`) — spec in Roadmap is precise enough to implement directly

## Large — needs a product/design decision before any code

These aren't "hard to code" so much as under-specified or architecturally significant; implementing blind risks building the wrong thing:

- **Create Module page** (new page, slider-based interface generator)
- **Data-model rewrite** (the German Pydantic/SQLite prompt block in the Roadmap — a full backend persistence rearchitecture)
- **Custom .py script upload UI** (dynamic function import with namespace-safety, checkbox-based exposure to Smart Shape/Lattice/Chain Module)
- **Left side panel redesign** (bookmark-style tabs)
- **Style panel** (cmap/color/opacity with apply-to-selected-vs-future toggles)
- **Line dash/dotted custom pattern styles**
- **Lattice deformation math** (iterative point-adjustment function)
- **Polygon cutter tool**, **unit cell deform tool**
- **"add controls" matrix**: bound-box-to-scale / skew / rotate / curvature, each needed across dumb/smart/module/lattice shape types — this is really ~15 sub-features, not one
- Combine-layers-with-ordering-and-opacity feature
- Nested Randomizer/ReactiveInput support (params of a randomizer can themselves be reactive or random)
- Custom Randomizer/Reactive function editor with prepopulated math/numpy imports
- "Convert smart shape to dumb" with undo-aware UX

## Unclear / incomplete in the Roadmap itself

A few notes cut off mid-sentence or reference something I couldn't identify — flagging rather than guessing:
- *"run make_valid on any polygon that is received from ui shall be\nif not polygon.is_valid:\n    polygon."* — sentence is truncated in the source. Worth noting: most `api.py` routes already do call `.buffer(0)` when a polygon is invalid, so this may already be substantially handled — but I'd want the actual intent before doing a sweep.
- *"Would it improve the performance if the non-active layer elemens"* — truncated, unclear ask.
- *"under lattice type there shall be another expandable option called select pre-sets"* — this is scoped enough to build, just deferred here for time; not a decision-blocker, just not done yet.

## Testing infrastructure note

The Roadmap's *"Setup testing process that automates clicking all the options and creating shapes"*
item is now underway: `react-with-flask/tests/` (Playwright, `npm run test:e2e`) covers canvas load,
draw+undo, and multi-shape draw. It's a foundation, not full coverage — extending it to cover more
of the items above as they're implemented would keep this from regressing silently.

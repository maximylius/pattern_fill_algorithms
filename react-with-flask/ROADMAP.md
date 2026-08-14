# Roadmap

## ❓ Needs your input — read this first

Every open question in this doc, in one place, short form. Reply inline (after the item number is
fine) or just tell me in chat and I'll pick it back up. Rows marked ❓ in the main table below are
these same items — this section exists so you don't have to scan the whole table to find them.
Everything *not* listed here either has no open question or already has your answer.

| # | Question |
|---|---|
| **Quick / small decisions** | |
| 1.10 | "Sync hide-all/show-all between layers panel and shapes list" — what should "synced" mean *across* layers (today's per-layer vs. per-shape visibility models genuinely differ)? |
| 3.7 | Lattice click-to-modify width/height line — needs a concrete UX spec: which input does the click target, and what does the click do exactly? |
| 2.12 | `SHAPE_SCALE` is hardcoded to 1 — what should it actually be, and is it per-project or fixed? I think you mean the bottom input of the of smart shapes? There purpose is to allow  |
| 0.1 | "Create Module" page — your own note says you're not sure what you meant; what's the actual use case? |
| new | App sometimes gets slow/unresponsive — any specific action that reliably triggers it, to help pick where to instrument first? |
| **Needs a real design conversation, not a quick answer** | |
| 0.8 / 1.12 | Seed-propagation across pattern→module→shape→input, now with 4 concrete sub-questions from the reactive-value audit — see "Reactive-value / seed-hierarchy questions" below. |
| 2.46 | Face-element seed-reuse for the center cell — investigated (see CHANGELOG), not started. Still worth doing now, given it ties into the still-open 0.8 discussion? |
| 2.20 | "Style" section (colors/cmap/apply-to-selected-vs-more) — touches creation defaults, per-shape styling, and the CSS variable scheme. Worth mapping out together before I start? |
| 0.6 | Rework the JS shape data structure — tackle the backend rewrite (2.26) first, or the frontend types independently? |
| **Big / multi-session — confirm before I start** | |
| 2.26 | Full Pydantic/SQLite data-model rewrite — confirm you want this, and whether now or after other work lands. |
| **New from this session — see full context below** | |
| untracked | "Difference" combination op is implemented but **needs a Flask restart** to actually work — the dev server hasn't picked up the new `/api/shapes/difference` route yet. |
| untracked | Lattice cell row/col binding UI — real feature, needs a scoping conversation (see the untracked to-dos section for what's already been checked). |

### Reactive-value / seed-hierarchy questions (0.8 / 1.12)
From auditing `ReactiveInput`/`Randomizer`/`Calculation` in `inputs.py` (see CHANGELOG for the bugs
found and fixed along the way):
1. For `rel="index"`/`"coords"` with subtype `row_col_index`/`xy`, should the two components (row+col,
   or x+y) really share one `easing_fun`/`easing_kwargs`/`start_val`/`factor`, or does each axis need
   its own? Right now a tuple gets fed into a scalar-expecting easing function, which only works by
   accident for linear/identity-shaped configs.
2. Is `anchor`'s current behavior ("row/col/x/y minus anchor, then `start_val + factor * (that)`")
   what you actually want, or did you have something else in mind (e.g. anchor as the value at
   progress=0, normalized against lattice extent so easing's [0,1] range means something)?
3. On 1.12's "each hierarchy level needs a place to store a seed" idea — should that live on
   `ReactiveInput`/`Randomizer` themselves (a new field), or on the pattern/module/shape objects that
   *own* the inputs? The former is simpler; the latter is what'd let a cell's face element "reuse the
   current seed" (2.46) without the input itself needing to know about hierarchy.
4. `Calculation.resolve_randomizer`/`resolve_reactive` in `inputs.py` are still literal placeholders
   (`return 1`, `return context.get(str(rv), 0)`) — is wiring those up in scope for the seed-hierarchy
   work, or a separate follow-up?

## new untracked to-dos (dont delete this heading)

Raw inbox for things you type here directly — I triage these into the table above/below once
there's a clear question. Once the work is done, the line is removed here entirely (not trimmed to
a pointer) — `CHANGELOG.md` is the single place finished work is described, so there's no short-form
duplicate lingering in this file.

- Freehand-selection/rectangle-selection vertex conflict: when a shape's vertices are selectable and
  the shape is axis-aligned (so some/all vertices sit exactly on the bounding box edge), the bbox
  overlay currently intercepts clicks meant for those vertices. Fix: when this selection mode is
  active and vertices are selected, the bbox overlay should render *behind* the vertex handles so
  vertices take priority over the bbox for hit-testing.
- make a more extensive audit whether frontend follows best practice coding guidelines and sketch
  out what can be improved here.
- make the buffer handle on the bbox draggable and make the bounding box shrink and grow
  accordingly (i think a preview is not possible as we compute the buffer only in python. but maybe
  you can add this to the postpone feature that we want to receive a preview at some time intervals
  to see how it would look before releasing the buffer handle. If its easy you can also include
  that now already.)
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

Where I need a decision from you before I can act, the **What I need from you** column has a
question — reply inline after "Answer:" (or just tell me in chat) and I'll pick it back up.

| # | Item | What I need from you |
|---|---|---|
| **Smart shapes** | | |
| new | Is circle_segments still worth keeping now that circle_sectors has cuts too? | **Answered, postponed.** Keep it for now — still nice for the frontend since it gives users access to a "single sector circle" circle_sectors can't cleanly express. Backend goal: eventually remove circle_segments to keep the codebase smaller, but only after circle_segments can do a full 360° segment (it currently collapses to 0° instead) — that's the actual blocker, not a decision. |
| 0.3 | CircleSegment: drag to change the arc, keeping its two vertices fixed. | Answered — when out of tasks: Cut lines visible when smart shape is selected, endpoints adjustable (angle + cut position), full cut line draggable along the cut axis. Queued. |
| **Chain modules & shape operations** | | |
| 2.34 | Pixel Image / Shape Layer / self: collapsed-by-default nested-operations section at the end (like ShapeModule's), but without Reactive Inputs allowed. | — |
| ❓ 2.46 | Nested shape groups: pattern gets one wrapper group (`id=pattern_id`), each shape-module its own group, exploding only goes one level, multipolygon `unary_union` results stay grouped not flattened, shapemodule ids created in the pattern module too, center-cell face element reuses the current seed when eligible. | Answer received: do both, seed-reuse first, and fold it into the 0.8 (hierarchical randomness) discussion rather than treating it as separate. Investigated the seed-reuse part: `PatternModule.build()` (`pattern_module.py:444-455`) claims cell 0 "uses the element's natural seed" but neither half holds — `/api/create-pattern` rebuilds every face element fresh with no per-element seed sent from the frontend (so each rebuild draws a brand-new random seed, uncorrelated with the live SVG preview), and cell index 0 isn't even the lattice's geometric center (`create_pattern()` just takes Shapely's own iteration order — the real "center cell" concept, `centered_index` in `/api/load-interface/lattice-elements/generate`, is never consulted). A real fix needs (a) the frontend sending the live-preview element's actual seed through, and (b) `PatternModule` using the same `centered_index` logic. Still not started — is this still worth doing now, given it ties into the still-undiscussed 0.8 design question? |
| **Randomizer / Reactive / Calc inputs** | | |
| ❓ 0.8 | Random-seed propagation strategy across pattern → module → smart-shape → input levels, with a per-instance-vs-per-cell distinction for wiggle seeds. | Answer: this is a real architecture question — see "Reactive-value / seed-hierarchy questions" above for the 4 specific sub-questions you asked for. |
| ❓ 1.12 | Think through where randomness scaling should apply. | Same discussion as 0.8 above. Your idea ("maybe it's just that each hierarchy level needs a place to store a single or an array of seeds") is folded into sub-question 3 there. |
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
| ❓ 2.20 | Expandable "Style" section (lattice element config + ShapePropsPanel): cmap/color/edgecolor/linewidth/linestyle/opacity, apply-to-selected vs. apply-to-more (current/future/dumb/smart/module checkboxes), CSS override so specified colors win over defaults. | Answer: this touches creation defaults, per-shape styling, and the CSS variable scheme — worth mapping out together before I start, rather than guessing the cascade rules. |
| **Data model & architecture (large, deferred)** | | |
| ❓ 0.6 | Rework the JS shape data structure. | Answer: paired with 2.26 below — do you want to tackle the backend rewrite first, or the frontend types independently? |
| ❓ 2.26 | Full Pydantic/SQLite data-model rewrite (detailed German spec: `BaseShape`, dependency graph, SQLite `shapes`/`dependencies` tables, project management). | Answer: this replaces the current data model wholesale — confirm you want to start this (and whether now, or after other work lands), since it's a multi-session undertaking. |
| ❓ 2.12 | Choose a sensible py/svg scaling factor (`SHAPE_SCALE` is currently hardcoded to 1, with a commented-out 1000). | Answer: what should it be, and is this a per-project setting or a fixed constant? |
| ❓ 0.1 | New "Create Module" page: build/load/modify a module (an arrangement of shapes exposing slider inputs). | Answer: your own comment says "not quite sure what i meant here" — what's the actual use case this page should serve? |
| **Process / testing / infra** | | |
| ❓ new | App sometimes gets slow/unresponsive — investigate lightweight performance tracking to find bottlenecks. | Answer: any specific action that reliably triggers the slowdown, to help narrow down where to instrument first? |
| 2.3 | Preview caching: reuse the last preview instead of recomputing when nothing actually changed. | — |
| 2.21 | Extract allowed value-range per function arg via a helper (e.g. `val: float = {'min':0.0,'max':1.0,'default':0.1}['default']`). | — |
| 2.22 | Automated UI testing that exercises every option / shape-creation path. | *(In progress — `react-with-flask/tests/`, Playwright, `npm run test:e2e`; foundation exists, not full coverage.)* |

## Notes on scope decisions

**Not attempting without your explicit go-ahead** (real tradeoffs, not just missing detail): 2.26
(full data-model rewrite, multi-session undertaking).

**Genuinely large / multi-system** (design mapping needed before there's a concrete "the steps", not
just missing a decision): 2.20 (Style section touches creation defaults, per-shape styling, and the
CSS variable scheme); the lattice cell-binding UI (see untracked to-dos above).

See `CHANGELOG.md` for finished items (the only place they're described — this file drops a row once
it's done, rather than keeping a short-form duplicate), non-roadmap cleanup done along the way,
testing infrastructure status, and the temporary dev-only hexagon auto-insert. See
`ROADMAP_POSTPONED.md` for items explicitly postponed or shelved.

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
`CHANGELOG.md` is the single source for what happened and how, keyed by the same numbering.
Postponed/shelved items live in `ROADMAP_POSTPONED.md`, not here.

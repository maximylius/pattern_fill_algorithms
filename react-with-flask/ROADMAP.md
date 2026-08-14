# Roadmap

## new untracked to-dos (dont delete this heading)

Raw inbox for things you type here directly — I triage these into the table below once there's a
clear question. Once the work is done, the line is removed here entirely (not trimmed to a pointer)
— `CHANGELOG.md` is the single place finished work is described, so there's no short-form duplicate
lingering in this file.

- i want that the the modal inputs for randomizer, reactive, calc, and sequence that their inputs can be again randomizer, reactive or calc. And that in calc i can refer to the shapes seed (i.e. that i have a seed for some random field of a smart shape be the smart shapes random seed + row_col_index). When going to neste modals another modal would pop up infront slightly offest so that user knows we are in nested modal here.
- Found while fixing the n-gon items below, not yet fixed: `wiggle_args` on `create_ngon` (and
  likely other wiggle-capable shapes, since the crash is in the shared `cycle_list`/
  `make_wiggly_param_variants` helpers, not ngon-specific) can raise `ZeroDivisionError` or
  `IndexError` — logged live in `api/api_errors.log` today. `cycle_list(l, n)` divides by
  `len(l)` with no empty-list guard.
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
- Reminder: the "Difference" combination op (`/api/shapes/difference`) still needs a Flask restart
  to actually work live — the dev server hasn't picked up the route yet (404 until restarted).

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
| ❓ 2.46 | Nested shape groups: pattern gets one wrapper group (`id=pattern_id`), each shape-module its own group, exploding only goes one level, multipolygon `unary_union` results stay grouped not flattened, shapemodule ids created in the pattern module too, center-cell face element reuses the current seed when eligible. | Answer received: do both, seed-reuse first, and fold it into the 0.8 (hierarchical randomness) discussion rather than treating it as separate. Investigated the seed-reuse part: `PatternModule.build()` (`pattern_module.py:444-455`) claims cell 0 "uses the element's natural seed" but neither half holds — `/api/create-pattern` rebuilds every face element fresh with no per-element seed sent from the frontend (so each rebuild draws a brand-new random seed, uncorrelated with the live SVG preview), and cell index 0 isn't even the lattice's geometric center (`create_pattern()` just takes Shapely's own iteration order — the real "center cell" concept, `centered_index` in `/api/load-interface/lattice-elements/generate`, is never consulted). A real fix needs (a) the frontend sending the live-preview element's actual seed through, and (b) `PatternModule` using the same `centered_index` logic. Still not started — is this still worth doing now, given it ties into the still-undiscussed 0.8 design question? Yes still worth doing eventually.|
| **Randomizer / Reactive / Calc inputs** | | |
| ❓ 0.8 | Random-seed propagation strategy across pattern → module → smart-shape → input levels, with a per-instance-vs-per-cell distinction for wiggle seeds. | Answer: this is a real architecture question — see "Reactive-value / seed-hierarchy questions" below for the 4 specific sub-questions you asked for. |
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
| ❓ 2.20 | Expandable "Style" section (lattice element config + ShapePropsPanel): cmap/color/edgecolor/linewidth/linestyle/opacity, apply-to-selected vs. apply-to-more (current/future/dumb/smart/module checkboxes), CSS override so specified colors win over defaults. | Answer: this touches creation defaults, per-shape styling, and the CSS variable scheme — worth mapping out together before I start, rather than guessing the cascade rules. Genuinely large / multi-system — not starting without a design pass together first. |
| **Data model & architecture (large, deferred)** | | |
| ❓ 0.6 | Rework the JS shape data structure. | Answer: paired with 2.26 below — do you want to tackle the backend rewrite first, or the frontend types independently? |
| ❓ 2.26 | Full Pydantic/SQLite data-model rewrite (detailed German spec: `BaseShape`, dependency graph, SQLite `shapes`/`dependencies` tables, project management). | Answer: this replaces the current data model wholesale — confirm you want to start this (and whether now, or after other work lands), since it's a multi-session undertaking. Not attempting without your explicit go-ahead. |
| ❓ 2.12 | Choose a sensible py/svg scaling factor (`SHAPE_SCALE` is currently hardcoded to 1, with a commented-out 1000). | Answer: what should it be, and is this a per-project setting or a fixed constant? Your reply: "I think you mean the bottom input of the smart shapes? Their purpose is to allow different proportions here. Also this input group is somehow still old style with this dropdown to select between static and random etc." — still needs a real answer from me: `SHAPE_SCALE` is a single global px↔unit scaling constant shared by `api.py` and the frontend (not a per-shape input), so it's a different thing from whatever per-shape "proportions" input you're picturing — need to pin down which smart-shape input you mean and what's "old style" about its dropdown before I can act on either half of this. ANSWER: ah okay so this does not refer to the bottom input group for scale x and y? then move it to the postpone section.|
| ❓ 0.1 | New "Create Module" page: build/load/modify a module (an arrangement of shapes exposing slider inputs). | Answer: your own comment says "not quite sure what i meant here" — what's the actual use case this page should serve? Your follow-up: "I think i remember now. So what i think makes sense is to rename everything what we now call shape module to 'shape chain', as this is some shape with a series of chained commands. A module should then be a properly defined shape that has various input channels that can be used — say a shape that has a progress function built in from 0-100% defining how thick it will be." — two separate proposals bundled together: (1) rename the current "Shape Module"/Chain Module feature to "Shape Chain" everywhere (frontend + backend + docs); (2) a new, distinct "Module" concept — a shape with named, semantically-typed input channels (like a 0-100% progress channel controlling thickness), which is presumably what this roadmap item's "Create Module" page was originally meant to build/load/modify. Confirm: do the rename first, then scope the actual Module concept as its own follow-up? Hm i am not sure anymore. |
| **Process / testing / infra** | | |
| ❓ new | App sometimes gets slow/unresponsive — investigate lightweight performance tracking to find bottlenecks. | Answer: any specific action that reliably triggers the slowdown, to help narrow down where to instrument first? Your reply: "Maybe its the best if you manage to implement some performance profiling for both frontend and back-end interaction to see where performance bottle necks occur. E.g. by loading a Lattice, creating a pattern or drawing a line." — reasonable starting scope: instrument those 3 actions (lattice load, create-pattern, draw-a-line) first rather than trying to profile everything at once. Confirm that scope before I start, since "add profiling" can mean anything from a few `console.time`/`time.perf_counter` calls to a full instrumentation layer. |
| 2.3 | Preview caching: reuse the last preview instead of recomputing when nothing actually changed. | — |
| 2.21 | Extract allowed value-range per function arg via a helper (e.g. `val: float = {'min':0.0,'max':1.0,'default':0.1}['default']`). | — |
| 2.22 | Automated UI testing that exercises every option / shape-creation path. | *(In progress — `react-with-flask/tests/`, Playwright, `npm run test:e2e`; foundation exists, not full coverage.)* |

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

# Database Roadmap

## New ideas (processed — see decisions/status below for each)
- **Default storage folder**: `C:\Users\econometrics\Documents\Privat\pattern_fill_algorithms\test`, unless a caller specifies otherwise. Decided — see "Asset storage" below.
- **Store generation params, not baked coordinates** for smart shapes/modules/lattices/patterns, distinguishing user-set vs. representation seed. Not urgent to introduce yet (explicitly deferred by its own wording) — already the direction §1/§5 take (recipe JSON, not geometry) for everything except dumb shapes, which have no recipe by definition.
- **Dumb-shape coordinate storage format** — **decided and built**: JSON, same convention as every other table (`dumb_shapes.rings_json`, 0005_layers.sql). See §1.1 and "## 6" below.
- **Review the Python model implementations to inform DB storage** — this is what §1's data-type-by-data-type deep dive (below) already did; no further action needed here, it's the source §0's schema decisions were drawn from.
- **File menu + Quick-Action icons + New/Open/Save/Save-As project modals + Save-vs-Export distinction** — **built and live in the UI**, see "## 6. Frontend project UI" at the end of this file and CHANGELOG.md.


Planning/reference document for a future database/persistence rewrite. Today there is **no real
database anywhere in this app** — the frontend holds everything in React state (rebuilt from
scratch on page load, apart from a handful of `localStorage` keys), and the backend builds a fresh
Python object graph per HTTP request with nothing surviving between requests. This file enumerates
every distinct **backend** data type currently in play, what fields it has, how the types reference
each other, and what (if anything) persists today — the input needed before designing real tables/
schema.

Scope note: this file covers backend data structures only. Frontend state shapes (`types.ts`,
`ShapeRecord`, `ShapeModuleData`, `ChainNodeData`, the various `hooks/use*Layers.ts` types, etc.)
are a separate concern for whenever a save/load API is designed on top of this schema — noted only
where a frontend concept has no backend twin at all (a real gap, e.g. text shapes), not described
in full.

Related reading:
- `api/backend_overview.md` — function-level reference for `py_patterns/`, useful for tracing how a
  type gets built/consumed, not just what fields it has.
- `api/CLAUDE.md` — architectural orientation for the backend half.

## Data structures (short frontend+backend primer)

Moved here from `ROADMAP.md` (was its own "## Data structures" section) — general orientation on
the current, not-yet-rewritten shape data model, kept next to the persistence deep-dive below
rather than in the general roadmap. Frontend types live in `src/types.ts`; backend in
`api/py_patterns/models/`.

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

## Decided (previously "Open questions") — answered, and implementation status where applicable

1. **Frontend JS shape data structure rework** — **deferred, lower priority.** Several more
   iterations on the backend data structure are expected first; align the frontend once the
   backend settles. No action taken this session (correctly — nothing to build from this answer).
2. **When should a smart shape / shape module actually get saved?** — **unblocked and answered**:
   "opening a project should load all its shapes" is now real — the File menu's Save/Open flow
   (see "## 6. Frontend project UI" below and CHANGELOG.md) saves every shape (dumb/smart/lattice)
   on every layer whenever the user explicitly saves, and Open fully repopulates the canvas from
   a saved project. Smart shapes specifically save whenever their owning project/layer is saved,
   not on every keystroke or every Insert — same one-explicit-action-per-save principle §5's
   dedicated `/api/smart-shapes/save` route already established.
3. **`SHAPE_OPERATIONS`/smart-shape `func`/lattice generator keys: lookup table.** — **decided:
   yes**, a real lookup table, specifically because efficient interconnection between resource
   types (e.g. "a pattern depends on a lattice and a smart shape realization") needs it once the
   data model settles further. **Not built this session** — the `dependencies` table (0001_init.sql)
   already covers cross-*instance* references (this pattern depends on that shape module); a
   `SHAPE_OPERATIONS`/generator-key lookup table is a different, narrower thing (validating/
   enumerating the *vocabulary* itself, e.g. `operation='rotate'` is a real registered op and
   `func='create_ngon'` is a real registered smart-shape). Deferred until the "couple more
   iterations on the backend data structure" from item 1 above gives a stable set of keys worth
   locking into a table — building it now against a vocabulary still actively changing would mean
   re-syncing it every time a generator gets added/renamed.
4. **Should `delete_project` cascade?** — **decided and built this session.** "Multiple projects
   can point to the same resource; deleting a project should only delete resources not shared with
   another project; soft-delete with a daily sweep (a minute after startup, purge anything
   soft-deleted more than N days ago)" — implemented essentially verbatim:
   - `api/db/migrations/0004_project_resources.sql` — new `project_resources(project_id,
     resource_type, resource_id)` many-to-many join table (replaces the single nullable
     `project_id` column from 0002 as the *authoritative* scoping mechanism — that column is kept
     for backward compat/history but a resource can now be linked to any number of projects, which
     a single column can never represent). Also adds a `deleted_at` column to
     `smart_shapes`/`shape_modules`/`pattern_modules` for soft-delete.
   - `api/db/persistence.py` — `link_project_resource`/`unlink_project_resource`/
     `get_project_resources`/`get_resource_projects` (the many-to-many primitives);
     `delete_project()` rewritten to unlink the target project from everything it references, then
     soft-delete (not hard-delete) any resource that just lost its *last* remaining link — a
     resource still linked to another project survives untouched. `sweep_soft_deleted(conn,
     days=7)` hard-deletes anything soft-deleted more than `days` ago, plus its `dependencies`/
     `project_resources` leftovers. `save_smart_shape`/`save_shape_module`/`save_pattern_module`
     now call `link_project_resource` automatically when given a `project_id`.
   - `api.py` — a self-rescheduling `threading.Timer`-based sweep (daemonized, started at module
     import time so it runs under `flask run` too, not just `python api.py`): fires once 60s after
     app startup, then every 24h, calling `sweep_soft_deleted(days=7)` against the shared dev
     database. Deliberately simple (no new scheduler dependency) given the single-process/
     single-user dev-server scope.
   - 7 new tests in `api/db/tests/test_persistence.py` (suite now 38, all passing): a resource
     shared by two projects survives deleting one of them; a resource loses its last link and gets
     soft- (not hard-) deleted; re-linking a soft-deleted resource recovers it; unlinking one
     resource directly does NOT trigger the delete_project-only soft-delete cascade; the sweep
     purges only rows past the day cutoff, not recent ones; the sweep also cleans up
     `dependencies`/`project_resources` rows for what it purges. Verified live: restarted the Flask
     dev server, confirmed migration 0004 applies cleanly, confirmed the sweep runs without error
     against the real `api/db/app.sqlite` (currently a no-op there — no soft-deleted rows exist
     yet, which is correct, not a bug).
5. **Garbage-collection sweep** — the "I don't understand what you're asking" answer meant this
   question itself needed rephrasing, not that GC was rejected. Resolved implicitly by item 4:
   the *cascade* GC (mark resources unreachable when a project stops referencing them) is now
   built, scoped to what `project_resources` can see. The broader §0 design (a full mark-and-sweep
   from ALL project roots, e.g. catching a resource that was never linked to any project at all,
   or cleaning up orphans from other causes) is still not built — deferred, same status as before,
   just no longer confusingly worded.
6. **Asset storage (fonts, source images)** — **decided: a copied-into resource folder, not
   database BLOBs.** Images get copied into an app-managed resource folder (not left as
   user-filesystem pointers the user could move/break) under the default storage root (`C:\Users\
   econometrics\Documents\Privat\pattern_fill_algorithms\test`, from the "new ideas" section above)
   — collision avoidance via a per-day subfolder was floated as one option, not fully settled
   (e.g. `<root>/images/2026-08-18/<uuid-or-hash>.png` is a reasonable concrete scheme, but not yet
   picked over alternatives). Projects-as-real-folders-on-disk was floated as a related idea
   (each project owning its own subtree, mirroring §0's original "one SQLite file per project"
   instinct) but not decided. **Not built this session** — this needs the "projects as folders"
   question settled first (the image folder's own location depends on it: subfolder-of-project vs.
   a shared root both projects point into), and ties directly into the still-unbuilt File menu/
   Save/Open UI (§6) that would actually trigger a copy-on-import. Fonts: **explicitly deferred by
   design** — a proper font data type (comparable to a smart shape or pattern: stored as
   regeneratable attributes + seed, not baked glyph coordinates, so text stays a "recipe" instead
   of dumb geometry once inserted) is planned but intentionally scoped to land only *after* this
   database's first version is live. `FONT_PRESETS` stays hardcoded CDN URLs until then — noted so
   a future session doesn't need to rediscover this is deliberate, not an oversight.

---

## 0. Decisions

- **Engine: SQLite.** Confirmed — the app runs on local machines, single-user, no concurrent-write
  contention to design around. SQLite needs no separate server process, ships with Python's stdlib
  (`sqlite3`), and its file-per-project model maps naturally onto the "Projects" container floated
  in §4 (a project = one `.sqlite` file, trivially copyable/shareable).
- **Schema philosophy, given the app is in heavy active development** (fields on almost every type
  in §1 get added/renamed/removed as features land): don't fully normalize every generator-specific
  param into its own column. Split each table into:
  - **Structural columns** — `id`, FKs, `label`, timestamps, and anything actually queried/joined
    on (e.g. `layer_id`, `parent_path`, `operation`). These are the stable, slow-changing part of
    each type and belong as real typed columns with constraints.
  - **One JSON column for the volatile bag** — `args`, `kwargs`, generator-specific lattice/smart-
    shape params, `easing_kwargs`, etc. SQLite's `json_extract()`/generated columns let you index
    into specific JSON keys later if a particular field turns out to be hot enough to deserve a real
    column, without a migration that touches every row. This directly addresses "many fields will
    change" — a new smart-shape param is a code change, not a schema migration.
  - **Migrations**: even with the JSON-column split, structural columns will still change over time
    (new FK, new required field). Use a lightweight versioned-migration approach — a `schema_migrations`
    table + numbered `.sql` files applied in order at startup (the same pattern Alembic/Flask-Migrate
    formalize, but a hand-rolled version is enough at this scale and avoids a new dependency) rather
    than hand-editing the schema in place.
- **Dependency tracking / garbage collection** (per the user's note that many objects reference
  other objects as inputs, and unused ones should eventually be cleaned up):
  - Model every cross-object reference found in §2's relationship map as a row in one
    `dependencies(dependent_id, dependency_id, dependency_type)` table — e.g. a `ShapeModule` row
    that nests another `ShapeModule` as its `shape`, or a `SmartShape` row whose `args` JSON embeds a
    `ReactiveInput` referencing an `InputLayer` by id. `dependency_type` disambiguates same-id
    collisions across different tables (SQLite has no cross-table FK namespace) and doubles as
    context for why the edge exists (`"shape_module.shape"`, `"reactive_input.layer_id"`, ...).
  - **Fast nested-dependency loading**: a recursive query (SQLite supports `WITH RECURSIVE` CTEs)
    over `dependencies` starting from a project's root objects (its layers' top-level shapes)
    gives the full transitive closure of everything that needs to load with it in one query — no
    N+1 walk. If profiling ever shows this too slow for deeply nested trees, maintain a materialized
    **closure table** (`ancestor_id, descendant_id, depth`) updated incrementally on write instead of
    recomputing the closure on every load — standard technique for this exact problem, but only
    worth the write-side complexity if the plain recursive CTE actually proves too slow in practice.
  - **Garbage collection**: reference-count via `dependencies` (an object with zero incoming edges
    from any project root is unreachable) rather than a naive "unused after N days" timer — matches
    the user's framing ("track outgoing/ingoing links") and doesn't risk deleting something a user
    left untouched but still wants. Run as a periodic sweep (mark-and-sweep from project roots, not
    per-write reference counting, to avoid update-storm overhead on every edit) rather than
    synchronously on every delete.

---

**Status update (this session): the go-ahead was given and the SQLite rewrite has started.** The
three open items directly below are answered — persistence work is underway, not merely planned.
See "## 5. Implementation status" (end of this file) for exactly what's built, tested, and still
outstanding. Kept the original item text below verbatim for history/context.

**Open roadmap items now tracked here instead of as loose `ROADMAP.md` rows** (quoted verbatim as
they stood there; remove these rows from `ROADMAP.md` when this file is accepted as their new home):

- `❓ 0.6` — "Rework the JS shape data structure." (paired note: "Paired with 2.26 below — tackle
  the backend rewrite first, or the frontend types independently?")
- `❓ 2.26` — "Full Pydantic/SQLite data-model rewrite (`BaseShape`, dependency graph, SQLite
  `shapes`/`dependencies` tables, project management)." (paired note: "Confirm you want to start
  this, and whether now or after other work lands — it's a multi-session undertaking, not
  attempting without explicit go-ahead.")
- `new` (under "Data model & architecture (large, deferred)") — "Draft the pattern data
  infrastructure as far as possible: load a pattern by specifying rows/columns + distortion
  (similar to the lattice input group), with multiple channels for reactive-value input. Individual
  tile geometry saved as a unit cell (unit-square, unit-regular-hexagon, unit-regular-triangle, or
  unit-regular-cairo-tile). Also: try to store each data type in its own database, following best
  practice. LOW priority, related to 0.6/2.26."

---

## 1. Data types (backend)

Each entry: current backend representation, fields, relationships, persistence status, identity/id
scheme. A "no backend class" type still gets an entry when it has real backend-side behavior (e.g.
lattices are pure functions, not classes, but the function signatures ARE their schema).

### 1.1 Dumb shapes (freehand / simple shapes, no generation recipe)

- **Backend**: no dedicated class. Referenced only as a `shapeClass: 'dumb-shape'` leaf inside
  `ShapeModuleData`/`ShapeModule` when fed into a chain operation; otherwise never reaches the
  backend as a first-class object — pure geometry (`rings`) sent over the wire as raw coordinate
  arrays only when needed for an operation (buffer, union, etc. via `/api/shapes/transform`).
- **Fields**: none beyond raw ring coordinates — geometry is the *only* source of truth, no recipe
  to regenerate it from.
- **Relationships**: can be referenced by label from a `ShapeModuleData.shape`/`args` leaf input.
- **Persistence today**: none.
- **Identity**: none on the backend side.

### 1.2 Smart shapes (parametric — ngon / circle_rays / circle_sectors / circle_segments)

- **Backend**: `SmartShape` (`api/py_patterns/models/smart_shape.py`). `__init__(self, func: str,
  args: dict, scale_xy=None, path=None, seed: Union[int,None]=None)`. `func` looks up the generator
  in `get_smart_shapes_function_map()` (`func_interface.py`); the actual generator is a plain
  Python function in `api/py_patterns/smart_shapes/*.py` (`create_ngon`, `create_circle_rays`,
  `create_circle_sectors`, `create_circle_segments`), decorated with `@apply_geom_transforms`
  (adds rotation/scale/skew/buffer params) and (for rays/sectors) `@apply_linear_cuts` (adds
  cuts/cut_angles). Each generator's own signature (typed, `Annotated[...]`-decorated) *is* the
  schema — `func_interface.get_detailed_params` introspects it directly, no separate DB-style
  schema to keep in sync.
- **Fields**: `func`, `args`, `scale_xy`, `path` (position in a parent tree, if nested), `seed`, plus
  derived `is_random`/`is_dependent`/`inputs` (collected `ReactiveInput`s in `args`).
- **Relationships**: `args` values can themselves be `Randomizer`, `ReactiveInput`, or
  `Calculation` instances (1.6-1.8) — a smart shape is often the *leaf consumer* of those types, not
  just shapes. Can be wrapped by a `ShapeModule` (1.3) as its `shape`. Referenced from
  `PatternModule.face_elements` (1.5) by key when used as a pattern's face element.
- **Persistence today**: none — rebuilt fresh from `args` each request.
- **Identity**: none on the backend `SmartShape` itself.

### 1.3 Modules / ShapeModule (operation chains)

**Naming ambiguity found**: `ROADMAP.md` uses at least three names for this same type — "Shape
Module" (current class/UI name), "Chain Module" (`ChainModulesPanel.tsx`), and item `0.1`'s proposed
rename "Shape Chain." Worth resolving the name before it becomes a DB table name.

- **Backend**: `ShapeModule` (`api/py_patterns/models/shape_module.py`). `__init__(self, shape,
  operation='simplify', args=[], kwargs={}, skeleton=None, path=None, id=None, label=
  '_ShapeModule_', cell=None, seed=None)`. Fields: `id`, `label`, `cell` (bound lattice `Polygon`,
  for pattern placement), `seed`/`_seed_user_set`, `inputs`/`inputs_resolved` (collected
  `ReactiveInput`s), `is_dependent`/`is_random` (via `check_for_input_dependency`/
  `check_for_random_dependency`), `_build_cache` (per-instance build memoization), `prebuild` flag.
- **Relationships**: `shape` → nested `ShapeModule` or a leaf reference (dumb/smart shape by
  label/id); `args`/`kwargs` may hold nested `ShapeModule`s (binary ops), `Randomizer`s,
  `ReactiveInput`s, or `Calculation`s; `skeleton` → another `ShapeModule`/shape (not just geometry);
  `cell` → a lattice cell `Polygon` when bound via `bind_to_cell` (ties a `ShapeModule` to
  `PatternModule`/lattice data, 1.4/1.5). Operations dispatch through `SHAPE_OPERATIONS`
  (`shape_operations.py`, the `ext_*` functions) — a fixed vocabulary of allowed `operation` string
  values, not currently modeled as data anywhere (worth a controlled-vocabulary/FK column later).
- **Persistence today**: none on the backend side.
- **Identity**: caller-supplied `id` or `None`; `path` (assigned by `write_path`) is the closest
  thing to a stable per-node identity within one build, but is recomputed per build, not persisted.

### 1.4 Lattices

**Mental-model check**: a lattice is a bare geometric grid (no face-element content); a pattern
(`PatternModule`, 1.5) is "lattice + face elements + assignment rules." They are *not* the same
type, but a `PatternModule.lattice` is only ever a lattice's *output* (a raw nested list of
polygons) — there's no persisted "Lattice" object; each caller regenerates the polygon grid from
the same params dict independently.

- **Backend**: no `Lattice` class — each registered generator (`create_quad_lattice`,
  `create_hex_lattice`, `create_trgl_lattice`, `create_cairo_lattice`, `create_octa_sq_lattice`,
  `create_spiral_lattice`, `create_einstein_tile_lattice`, in `api/py_patterns/lattices/*.py`) is a
  plain function returning a `list[list[list[Polygon]]]` (row → col-group → cell) — the exact shape
  `PatternModule.lattice` expects. Registered via `func_interface.get_lattice_function_map()`.
  `spiral_hex_lattice.py` exists but is unregistered/dead (also currently broken — imports
  non-existent `warp_point`/`rotate_point`).
- **Fields**: entirely generator-specific kwargs (rows, cols, widths/heights, shear, jitter,
  curvature, rotation, shading params, etc.) — no shared base schema today.
- **Relationships**: consumed by `PatternModule.__init__(lattice=...)` (1.5); cell polygons are the
  targets `ShapeModule.bind_to_cell(cell)` (1.3) attaches to; `lattice_projections.py`'s
  `geom_to_uv`/`uv_to_geom` map face-element geometry into/out of individual lattice cells.
- **Persistence today**: none — a lattice is a pure function of its params, regenerated every time.
- **Identity**: none.

### 1.5 Patterns / PatternModule

- **Backend**: `PatternModule` (`api/py_patterns/models/pattern_module.py`). `__init__(self,
  lattice, face_elements: dict[str, ShapeModule|Polygon|MultiPolygon] = {},
  face_element_repetition: list = [], output_layer_assignment: dict = {}, input_layers: dict[str,
  InputLayer] = {}, proj_meth='auto', args=None, kwargs=None, id=None, label='_Pattern_',
  seed=None)`. Derived fields: `self.output_layers` (list of `(layerId, lab_color)` tuples parsed
  from `output_layer_assignment['layers']`), `self.assigning_rule`
  (`output_layer_assignment['rule']`, default `'none'`), `self.split_multipolygons`,
  `self.fit_colors_config`, `self._cells_flat` (flattened lattice), per-instance UV-projection
  caches, computed reactive-input resolution hierarchy (`group_paths_hierarchical_and_inputs`).
- **Relationships**: `lattice` → a lattice's raw cell-grid output (1.4, not a persisted lattice
  object); `face_elements` → dict of `ShapeModule`/`SmartShape`/raw `Polygon` (1.2/1.3) keyed by
  label, cycled per `face_element_repetition`; `input_layers` → dict of `InputLayer` (1.9) for
  pixel-reactive inputs; `output_layers` → shapes-layer ids it assigns built geometry into, each
  with an optional target LAB color for `fit_colors` mode.
- **Persistence today**: none — running a pattern build fires a one-shot action; the "recipe"
  (lattice+face elements+rules) that produced the output isn't attached to it afterward. This is a
  real gap: today a pattern is a one-shot action, not a saved, re-runnable object.
- **Identity**: `PatternModule.id` (caller-supplied UUID or auto-`uuid.uuid4()`) — the most
  "database-ready" id scheme found in this whole codebase, but it's assigned fresh per build request
  and never round-tripped anywhere as a stable "this pattern" identity. **Highest-value near-term
  change if moving toward persistence**: start actually storing/returning this id.

### 1.6 Randomizers

- **Backend**: `Randomizer` base + subclasses in `api/py_patterns/models/randomizer.py`:
  `RandomizerRandom(seed, size)`, `RandomizerUniform(low, high, seed, size)`,
  `RandomizerRandint(low, high, seed, size)`, `RandomizerIntStep(low, high, step, seed, size)`,
  `RandomizerNormal(loc, scale, seed, size)`, `RandomizerBool(odds, seed, size)`,
  `RandomizerChoice(choices, seed, size)`. Base fields: `fct` (closure), `args`, `seed`, `size`.
  `resolveRandomizer(val, context)` recursively unwraps these (including inside lists/dicts) —
  called via `@apply_on_params(resolveRandomizer)` pervasively across `smart_shapes/*.py`,
  `shape_operations.py`, `shape_module.py`, `smart_shape.py`.
- **Relationships**: not a shape — a *value* that can appear anywhere a smart-shape/module param
  accepts one, in place of a scalar. Not referenced by id from elsewhere; inlined at point of use.
  `Randomizer.seed` is one of two places seed lives (the other is the owning shape's own `seed`
  field — seed authority is meant to shift onto the owning shape as the primary mechanism).
- **Known bug** (relevant to future seed-persistence design): `Randomizer.run()` checks
  `hasattr(context, 'get_or_create_seed')`, but `Context` never defines that method — permanently
  dead code, always falls through to `set_seed()`.
- **Persistence today**: none — purely transient.
- **Identity**: none.

### 1.7 Calc / Calculation values

- **Backend**: `Calculation` (`api/py_patterns/models/inputs.py`) — `evaluate(context)` builds and
  safely `eval`s an expression from tokens against `SAFE_FUNCTIONS`. Internal helpers
  `resolve_token`/`build_expr`/`resolve_randomizer`/`resolve_reactive`/`resolve_sequence`/
  `resolve_nested` construct the expression string per token.
- **Relationships**: same "inline value, not a referenced object" pattern as `Randomizer` — appears
  wherever a param accepts one. Tokens can (per a `ROADMAP.md` "new" item) eventually reference other
  `Randomizer`/`ReactiveInput` values or "a shape's own seed."
- **Persistence today**: none.
- **Identity**: none stable for the calculation as a whole (only per-token ids on the frontend side).

### 1.8 Reactive inputs / ReactiveValue

- **Backend**: `ReactiveInput` (`api/py_patterns/models/inputs.py`). `__init__(self, rel='pixel',
  subtype='unit', geo_ref='cell', layer_id=None, color=None, progress=1.0, geo_mod=[], anchor=(0,0),
  default=0.5, res_order=1.0, kwargs={}, start_val=0, factor=1.0, easing_fun='linear',
  easing_kwargs={'lowerbound':0.0,'upperbound':1.0})`. Defines `__hash__`/`__eq__` via a
  JSON-serialized identity tuple (excludes `default`/`easing_fun`/`easing_kwargs` deliberately) so
  instances can be deduplicated/grouped as dict keys. `realize(input_path, context, func, kwarg)`
  looks up `context.input_lookup[input_path]` (populated by `PatternModule.resolve_all_inputs`),
  applies `start_val + factor * easing_fun(zonal_stat, **easing_kwargs)`. `OptimizingInput`
  (subclass) adds `optimize(full_key, pattern, context)` — samples candidate values and builds the
  face element per candidate to minimize a color-match score.
- **Relationships**: lives inside `args`/`kwargs` of a `SmartShape`/`ShapeModule` param, same
  slot-sharing pattern as `Randomizer`/`Calculation`. `layer_id` can reference an `InputLayer` (1.9)
  or a shapes-layer id (for `rel='shape'`). Resolution orchestrated by
  `PatternModule.group_paths_hierarchical_and_inputs()` → `resolve_all_inputs()`, now keyed by
  `(cell_index, path, input_index)` into `context.input_lookup` (fixed — this was the confirmed root
  cause of the "reactive values always resolve to default" bug, see CHANGELOG). Directly relevant to
  schema design: a future "resolved reactive value" table needs that same 3-part composite key.
- **Persistence today**: none.
- **Identity**: none stable — `__hash__`/`__eq__` give it *value* identity (two instances with the
  same config compare equal), not an assigned id.

### 1.9 InputLayer (named pixel/geometry data layer for reactive "pixel" inputs)

Backend-only, per-request wrapper around a source image used for reactive "pixel" resolution.

- **Backend**: `InputLayer` (`api/py_patterns/models/inputs.py`). `__init__(self, id: int,
  name: str, geometry: list[tuple[float,float]]=None, layer_type: str='pixel', func=lambda x: x,
  anchor: tuple=(0.0,0.0), resolution: tuple=(1.0,1.0), pixels=None)` — `pixels` is a numpy `(H, W,
  3)` array normalized 0-1.
- **Relationships**: instantiated ad hoc in `api.py`'s `/api/create-pattern` route; consumed by
  `PatternModule.input_layers` and `_resolve_pixel_input` for `ReactiveInput(rel='pixel')`.
- **Persistence today**: none — rebuilt from the frontend's in-memory image data on every request.
- **Identity**: `id: int`, caller-assigned per request, not stable across requests.

### 1.10 Layers

No `Layer` class on the backend — layers are a frontend/UI concept. The backend only ever sees
`output_layer_assignment` (a dict of `{layerId, color}` entries plus a `rule`) passed into
`PatternModule`, and raw pixel arrays for `InputLayer` (1.9). A future `layers` table's schema
depends on reconciling the frontend's two currently-drifted layer implementations first — noted here
only because it blocks designing this table, not detailed further (frontend-only concern).

- **Persistence today**: none directly on the backend.
- **Identity**: none backend-side (frontend-generated ids only).

### 1.11 Presets (smart shape presets)

Frontend-only today (`localStorage`), no backend class — flagged here because it's the closest thing
to real, deliberately-named, user-persisted data in the app, and a natural first candidate for an
actual `presets` table (`id`, `name`, `shape_name`, `args` JSON, `modes` JSON) once persistence
exists, mirroring `ShapeOriginData{type:'smart'}`'s shape.

### 1.12 Undo/redo actions

Frontend-only, explicitly **not** a persistence candidate — closures can't be serialized and undo
history isn't expected to survive a reload. No backend entry needed.

### 1.13 Text shapes

- **Backend**: no equivalent class — text shapes reach the backend, if at all, only as already-built
  `rings` (i.e. as an opaque dumb shape) once inserted. `origin.type === 'text'` isn't a recipe type
  any backend model knows how to rebuild from — **every other origin type has a Python counterpart
  that can regenerate geometry from its recipe; text shapes are the one exception**, built entirely
  client-side via `opentype.js`.
- **Persistence today**: none.
- **Identity**: none on the backend side.
- **Gap**: if text shapes need to be DB-persisted with their recipe intact (font/size/spacing, not
  just baked geometry), that's new backend surface (a Python font-rendering path), not just a new
  table. `FONT_PRESETS` (hardcoded CDN URLs today) would also need to become a real asset type if
  custom font upload is ever added.

### 1.14 Line shapes (`origin.type === 'line'`)

A fourth `ShapeOriginData` variant. Per an already-answered `ROADMAP.md` item ("well you are right in
py it needs to be a LineString. Go ahead and implement it."), true one-way lines are meant to become
real Shapely `LineString`s rather than closed rings — this type is mid-flight/about to change shape,
worth deferring schema commitment on it specifically until that migration lands (see the Vector Path
/ Split Path CHANGELOG entries for current status).

- **Persistence today**: none.
- **Identity**: none on the backend side.

### 1.15 Shape operations vocabulary (`SHAPE_OPERATIONS`)

Not an instance-level data type, but worth flagging as a *reference/lookup* type a DB schema would
need: `api/py_patterns/models/shape_operations.py`'s `SHAPE_OPERATIONS` dict is the fixed vocabulary
of valid `ShapeModule.operation` string values (`rotate`, `scale`, `skew`, `mirror`, `translate`,
`affine_transform`, `simplify`, `buffer`, `unary_union`, `convex_hull`, `envelope`, `intersection`,
`union`, `difference`, `symmetric_difference`, `buffer_steps`, `buffered_envelope_steps`,
`select_by_index`, `ext_MultiPolygon`, plus `interpolate_poly.py`'s `densify_polygon`/
`densify_smart`/`generate_skeleton_guess`/`interpolate_poly`/`remove_collinear_points`). Per §0's
decision, this is a good candidate for a real lookup/enum table (or a `CHECK` constraint) rather than
a free string column, since `ShapeModule.operation` is presently just `str`.

---

## 2. Relationship map

Prose/tree form — arrows read "references" / "contains." Backend-only; frontend origin-type mapping
omitted per §0's scope note (see `ROADMAP.md`'s "## Data structures" for that).

```
ShapeModuleData / ShapeModule (recursive tree)
  ├─ shape → nested ShapeModuleData | leaf shape label (dumb/smart shape)
  ├─ args / kwargs → scalars | nested ShapeModuleData (binary ops) | Randomizer | ReactiveInput | Calculation
  ├─ skeleton → another ShapeModuleData/shape (for interpolate_poly morphing)
  ├─ cell (backend only) → a lattice cell Polygon (via bind_to_cell), ties a module to a PatternModule
  └─ operation → string key into SHAPE_OPERATIONS (fixed vocabulary)

SmartShape
  ├─ func → registered smart-shape generator key
  ├─ args → scalars | Randomizer | ReactiveInput | Calculation
  └─ (nested inside a ShapeModule.shape, or standalone as a PatternModule face element)

Randomizer / ReactiveInput / Calculation
  └─ inline VALUES, not referenced-by-id objects — they live wherever a SmartShape/ShapeModule
     param accepts one. ReactiveInput additionally may reference:
       layer_id → InputLayer.id (pixel rel) | a shapes-layer id (shape rel)
     Calculation tokens may (once resolve_randomizer/resolve_reactive are implemented, see ❓0.8 in
     ROADMAP.md) reference Randomizer/ReactiveInput values by nesting them as token values.

Lattice (no persisted object — pure function output)
  └─ generator(params) → list[list[list[Polygon]]] (row → col-group → cell), consumed only by:

PatternModule
  ├─ lattice → raw cell-grid (see above; not a stored Lattice reference)
  ├─ face_elements: dict[label, ShapeModule | SmartShape | Polygon] ← cycled via face_element_repetition
  ├─ input_layers: dict[label, InputLayer]
  ├─ output_layers: [(shapes-layer id, LAB color)] ← output_layer_assignment
  └─ build() → per-cell built geometry → new shapes (origin recipe not currently reattached per-cell)

Context (backend, per-build-request only)
  ├─ input_lookup: dict[(cell_index, path, input_index) → resolved value]
  ├─ prebuild / inputs / input_groups / randomizer_id_to_seed
  └─ threaded through every SmartShape.build() / ShapeModule.build() / PatternModule.build() call

dependencies (proposed, §0) — dependent_id, dependency_id, dependency_type
  └─ one row per edge in this graph (ShapeModule→ShapeModule, SmartShape→ReactiveInput→InputLayer,
     PatternModule→ShapeModule (face_elements), etc.) — the substrate for fast recursive load +
     mark-and-sweep GC from project roots.
```

---

## 3. Gaps found

- **`PatternModule` has the best id scheme in the codebase (`uuid.uuid4()`-backed `id`) but it's
  thrown away** — never round-tripped to the frontend as a stable handle, so a "pattern" is
  currently a one-shot action, not a re-runnable/editable saved object, despite the backend class
  being structurally ready for that. **Single highest-value near-term change** if moving toward
  persistence: start returning and storing `PatternModule.id`.
- **`ReactiveInput` resolution keys were under-specified** (`(path, input_index)`, no cell index) —
  fixed (now `(cell_index, path, input_index)`, see CHANGELOG for the 0.8 fix), but this is also
  directly a schema question: any future "resolved reactive value" table needs that same 3-part
  composite key.
- **`Randomizer`/`ReactiveInput`/`Calculation` are values, not entities** — no id, live embedded
  wherever a param accepts one, and seed authority is meant to shift onto the *owning shape* rather
  than staying on these value types. Per §0, keep these as embedded JSON on the owning shape/module
  row rather than separate tables with foreign keys, unless nested-value referencing (calc
  referencing another shape's seed) ends up needing real cross-references.
- **Text shapes have no backend representation at all** — every other origin type has a Python
  counterpart that can rebuild geometry from its recipe; text shapes are baked to `rings`
  client-side via `opentype.js` and, once inserted, are indistinguishable from a dumb shape to the
  backend. DB-persisting the recipe (not just baked geometry) is new backend surface, not just a
  new table.
- **Line shapes are explicitly mid-migration** — currently closed-polygon-shaped `lineParams`,
  becoming true Shapely `LineString`s (in progress, see CHANGELOG's Vector Path/Split Path entries).
  Worth deferring persistence schema for this type until that migration fully lands.
- **`SHAPE_OPERATIONS`, smart-shape generator keys, and lattice generator keys are all
  free-string-keyed registries**, not enumerated/versioned anywhere machine-readable beyond the
  Python dict/function-map definitions themselves. Per §0, decide explicitly whether a schema
  referencing these (e.g. `shape_modules.operation`, `smart_shapes.func`) treats them as free text
  (accepting that a typo or a renamed/removed generator silently orphans rows) or introduces a real
  lookup table synced from the registries.

---

## 4. Future speculative types (NOT scoped for this data-structures deep dive)

Flagged for later, not investigated in depth here:

- **Projects** — the user's own suggestion: a top-level container owning everything else (layers,
  shapes, patterns, presets, saved chains). Nothing in the current code models this at all. Per §0,
  this maps naturally onto "one SQLite file per project" — the natural root table
  (`projects` 1—* `layers` 1—* `shapes`, etc.), and resolves the "everything lives in one global
  React state / one global localStorage namespace" problem this whole document keeps running into.
- **Users/accounts** — only relevant if this ever goes multi-user/multi-device; today there is
  exactly one implicit user (the browser's localStorage / the local SQLite file). Worth flagging
  only because a `projects` table's natural foreign key (`owner_id`) implies this eventually, not
  because there's any current code to anchor it to.
- **Asset storage (fonts, source images)** — currently fonts are hardcoded CDN URLs
  (`FONT_PRESETS`) and source images are transient in-memory blobs; if projects need to be
  portable/shareable, both become real "uploaded asset" persistence concerns (blob storage, or
  SQLite `BLOB` columns given the single-file-per-project model — not a new dependency), not just
  rows referencing existing in-memory data.

---

## 5. Implementation status

First real persistence pass, per §0's design decisions. This is genuinely a multi-session effort —
what follows is an honest accounting of what's done vs. still planned, not a claim of completeness.

### Built and tested this session

- **`api/db/` package** — new, follows `api/py_patterns/` module conventions:
  - `connection.py` — `get_connection(db_path)` (plain sqlite3 connection, `PRAGMA foreign_keys=ON`,
    `Row` factory) and `get_db(db_path)` (connection + migrations applied). `DEFAULT_DB_PATH` points
    at `api/db/app.sqlite` (gitignored) — there's still no "project" concept (see §4), so for now
    everything persisted lands in one shared dev database, not a per-project file. **This is the
    biggest scope cut vs. the eventual design** — flagged as the top follow-up below.
  - `migrations.py` — `run_migrations(conn)`: bootstraps `schema_migrations`, discovers
    `api/db/migrations/NNNN_*.sql` files, applies any not-yet-applied version in ascending order
    inside its own transaction, records it. Idempotent (safe to call on every request via `get_db`).
  - `migrations/0001_init.sql` — first migration. Tables: `smart_shapes`, `shape_modules`,
    `pattern_modules`, `dependencies` (+ their indexes), following §0's structural-columns / one-JSON-
    bag-per-table split exactly. `Randomizer`/`ReactiveInput`/`Calculation` were deliberately NOT
    given their own tables — they ride along embedded in whichever JSON param bag holds them
    (`args_json`/`kwargs_json`/`face_elements_json`), per §0/§3's explicit instruction. No deviation
    found that would justify breaking that decision.
  - `persistence.py` — typed helper functions for the one vertical slice actually wired up (see
    below): `save_pattern_module`/`get_pattern_module` (upsert + reload of a `pattern_modules` row),
    `save_pattern_dependencies`/`get_dependencies` (edges into the `dependencies` table).
  - `smart_shapes`/`shape_modules` read/write helpers — **done this session** (was priority-2 on the
    "next-session list" below; done ahead of the projects-container item since it didn't depend on
    it). `save_smart_shape`/`get_smart_shape` (mirrors `save_pattern_module`/`get_pattern_module`'s
    insert-or-replace + JSON-column round-trip pattern exactly) and
    `save_shape_module`/`get_shape_module` (same pattern, two ref columns —
    `shape_ref_json`/`skeleton_ref_json` — for `.shape`/`.skeleton`, stored as `{"type": ...,
    "id": ...}` per the 0001_init.sql column comments, NOT SQL foreign keys since a leaf can be a
    dumb shape with no row of its own). `save_shape_module_dependencies` records one `dependencies`
    edge per nested reference (`shape_module.shape`, `shape_module.skeleton`, extendable to
    `shape_module.args`/`shape_module.kwargs` for binary-op nesting once a caller actually needs
    those) — same idempotent delete-then-insert-edges pattern `save_pattern_dependencies` already
    uses, scoped via `dependency_type LIKE 'shape_module.%'` so it only clears this module's own
    edges, not a sibling module's.
  - **Route wiring — done as a follow-up in the same session**: `POST`/`GET /api/smart-shapes/...`
    and `POST`/`GET /api/shape-modules/...`, in `api/api.py`. Deliberately **dedicated routes**,
    not piggybacked onto `/api/load-interface/smart-shapes/generate` the way pattern persistence
    piggybacks onto `/api/create-pattern`'s build response — that generate route is shared between
    live preview (SmartShapeForm's debounced fetch, fires on every keystroke) and an actual insert,
    so auto-persisting there would write a DB row per keystroke; a pattern build, by contrast, is
    already a deliberate one-shot "create" action with no live-preview traffic sharing its route.
    A caller POSTs to the new save routes only when it actually wants a recipe persisted. Live-
    verified end-to-end against the running (restarted) Flask dev server: saved a smart shape and a
    shape module (with a `dependencies` edge between them via the module's `shape_ref`), reloaded
    both by id, confirmed a 404 for a missing id — then cleaned the test rows back out of the shared
    `api/db/app.sqlite` dev database afterward so no stray data was left behind. **No frontend
    caller wired in yet** — deliberately: unlike pattern persistence's clear "the build just
    happened" trigger, there's no equally obvious single moment to call these from (Insert? an
    explicit Save action? both?), so that's left as its own next-list item below rather than guessed
    at here.
  - Tests: `api/db/tests/test_persistence.py`, **16 tests** (was 7), run via
    `api/patterns/Scripts/python.exe api/db/tests/test_persistence.py -v` — all passing. Original 7
    cover: migrations apply cleanly to a fresh tempfile DB and create all 5 expected tables;
    migrations are idempotent (second run applies nothing new); `schema_migrations` row count
    matches migration file count; a full save→reload round trip for a `pattern_modules` row (every
    field, including JSON columns) comes back byte-identical to what was saved; a missing pattern id
    returns `None`, not an error; re-saving under the same id updates in place (no duplicate row) and
    replaces its `dependencies` edges rather than accumulating stale ones; a `WITH RECURSIVE` query
    over `dependencies` (the exact technique §0 specifies for fast nested-dependency loading)
    actually returns the correct transitive closure on this schema. The 9 new ones cover the same
    save/reload/update/missing-row shape for `smart_shapes` and `shape_modules`, plus
    `shape_module` dependency edges: recorded correctly (deduped), replaced (not accumulated) on
    re-save, and scoped so saving one module's edges never clobbers a different module's. Every test
    uses an isolated `tempfile` path, created and removed in `setUp`/`tearDown` — never touches
    `api/db/app.sqlite`.

- **Minimal projects container — done as a further follow-up in the same session** (was priority-1
  on the "next-session list" below, the biggest documented structural gap). `api/db/migrations/
  0002_projects.sql`: new `projects` table (`id`, `name`, timestamps) plus a nullable `project_id`
  column added to `smart_shapes`/`shape_modules`/`pattern_modules` (with an index each) — NOT the
  eventual one-file-per-project design from §0, but the smaller step that same roadmap item's own
  wording explicitly allowed ("a projects table (id, name, db path OR embedded)"). `project_id`
  nullable everywhere on purpose: every existing caller/test that doesn't pass one keeps working
  unchanged, confirmed by re-running the full suite after the migration landed. `persistence.py`
  gains `save_project`/`get_project`/`list_projects`/`delete_project` (the last deliberately does
  NOT cascade-delete a project's rows — they'd become orphaned/unscoped, not removed, since
  `project_id` has no `ON DELETE` clause; cascading is flagged as a real decision to make later, not
  implicit here), and `save_pattern_module`/`save_smart_shape`/`save_shape_module` each gained an
  optional `project_id` kwarg threaded straight into their `INSERT ... ON CONFLICT` statements.
  8 new tests (round-trip, missing-row, update-in-place, list, delete, and confirming a
  smart_shape/shape_module/pattern_module actually gets scoped when a project_id is passed and
  stays `None` when it isn't) — `test_persistence.py` is now 24 tests total, all passing. Also fixed
  the 3 `TestMigrations` tests, which hardcoded "exactly 1 migration" and would otherwise have
  false-failed the moment a second migration file existed — now assert `{1, 2}`/`[1, 2]`/count `2`
  instead of a magic `1`. Verified live: restarted the running Flask dev server, confirmed migration
  0002 applied cleanly to the existing shared `api/db/app.sqlite` (which already had rows from the
  prior session's route testing) without touching that existing data, and confirmed a fresh
  `POST /api/smart-shapes/save` / `GET /api/smart-shapes/<id>` round trip still works with the new
  column present (`project_id: null` for a caller that doesn't pass one, as expected) — then cleaned
  the verification row back out. **Deliberately NOT done**: `get_db()`/`get_connection()` still
  default to the one shared database file — they were NOT changed to resolve "which project" a
  request belongs to, since nothing in the app (no login, no session, no "current project" concept)
  exists yet to answer that question. Scoping is available (the `project_id` argument/column exists
  and works) but nothing calls it with a real value yet — same "capability exists, no caller wired
  in" state the smart_shapes/shape_modules save routes were in immediately after their own tables
  landed, one step further down the same chain now.

- **Vertical slice: `PatternModule` save + reload**, wired into `/api/api.py`:
  - `POST /api/create-pattern` — after a pattern successfully builds, best-effort-persists (a
    persistence exception is logged and swallowed, never breaks the actual build response) a
    `pattern_modules` row keyed by `PatternModule.id` (the uuid that was already being generated per
    §3's "highest-value near-term change" — now actually stored) plus `dependencies` edges (one per
    unique face-element id, `dependency_type='pattern_module.face_element'`). Response now includes
    `pattern_id` alongside the existing `geoms_by_layer`.
  - `GET /api/patterns/<pattern_id>` — new route, reloads the stored recipe JSON + its dependency
    edges. **Honest limitation, not hidden**: this returns the stored *request recipe* (lattice shape
    id, face-element definitions, repetition order, output-layer assignment, proj method, seed, etc.)
    for inspection/round-trip verification — it does NOT automatically re-run `PatternModule.build()`
    end-to-end into fresh geometry yet. Why: `/api/create-pattern` itself only ever receives
    already-built lattice cell geometry (a shape id pointing at pre-built polygons), never
    lattice-generator name + params (§1.4 — there is no persisted "Lattice" object anywhere in this
    codebase, backend or now-DB, today). Full geometry-from-scratch reload needs the frontend to also
    send (and this table to also store) which lattice generator + params produced those cells — real
    follow-up work, not a small gap.
  - Not live-route-verified against the running dev server: curled `GET /api/patterns/<id>` on the
    already-running dev Flask process (port 5000, not restarted, per standing instructions) and got
    Flask's own generic 404 HTML page (not this route's JSON 404) — confirming the route genuinely
    isn't loaded into the running process yet, i.e. needs a server restart to go live. Correctness was
    instead verified via the `api/db/tests/` suite calling the same `persistence.py` functions
    directly, plus a manual read of the route code against that suite's assertions.

- **Frontend**: untouched, as instructed. `pattern_id` is now present in `/api/create-pattern`'s JSON
  response but nothing in the frontend reads it yet — first genuinely trivial frontend hook (e.g.
  logging/displaying the returned id in `CreatePatternPanel.tsx`) is left for a future session rather
  than guessed at here.

- **`project_resources` many-to-many linking + soft-delete + daily sweep** — answers open question
  4 (now moved to "## Decided" above with full detail). New `api/db/migrations/
  0004_project_resources.sql`, `link_project_resource`/`unlink_project_resource`/
  `get_project_resources`/`get_resource_projects`/`sweep_soft_deleted` in `persistence.py`,
  `delete_project()` rewritten to cascade correctly (unlink, then soft-delete only
  now-fully-unreferenced resources), a self-rescheduling sweep timer in `api.py` (60s after
  startup, then every 24h). 7 new tests, suite now 38/38 passing. Live-verified: Flask restart
  applies migration 0004 cleanly, the sweep runs without error against the real dev database.

### Still in-memory-only (everything else from §1)

Dumb shapes (1.1), lattices (1.4 — no persisted object, by design, until generator params are
threaded through), `Randomizer`/`Calculation`/`ReactiveInput` (1.6-1.8 — intentionally embedded JSON,
never separate rows, per §0), `InputLayer` (1.9), Layers (1.10), Presets (1.11 — still `localStorage`
only), text shapes (1.13), line shapes (1.14 — deferred deliberately, mid-migration per §1.14). No
`projects` concept exists (§4) — see below. `SmartShape` (1.2) and `ShapeModule` (1.3) now have
save/load helpers (see above) but, like `pattern_modules` before its route landed, nothing calls them
from a live route yet — still effectively in-memory-only from the running app's point of view until
that wiring exists.

### Prioritized next-session list

1. ~~**Projects container**~~ — **done, minimal version**, see above. The eventual one-file-per-
   project design (§0) is NOT what landed — a `projects` table in the existing shared database plus
   a nullable `project_id` column on every top-level recipe table, per the roadmap item's own
   "or embedded" allowance. Splitting into real per-project files later doesn't need another schema
   change: `project_id` already scopes every row, so a file split becomes "copy the rows for one
   project_id into their own file," not a redesign. `get_db()`/`get_connection()` were deliberately
   NOT changed to take a project id — they still default to the one shared `api/db/app.sqlite`;
   scoping happens via the `project_id` column/argument on each save function instead, since no
   route resolves "which project is this request for" yet (no login/session/current-project
   concept exists anywhere in the app today) — wiring that resolution is real follow-up work, not
   done here.
2. ~~`smart_shapes`/`shape_modules` read/write helpers~~ — **done**, see above.
3. ~~Wire `smart_shapes`/`shape_modules` into a route~~ — **done**, see above (dedicated
   `POST`/`GET` routes, not auto-persisted on preview).
4. **Wire a frontend caller for the new save routes** — `POST /api/smart-shapes/save` /
   `POST /api/shape-modules/save` exist and are live-verified, but nothing in the frontend calls
   them yet (deliberately — see above: unlike pattern persistence, there's no single obvious
   "the user just committed this" moment to auto-persist a smart shape/module from, since
   `/api/load-interface/smart-shapes/generate` is shared between live preview and insert). Needs a
   decision on *when* to call it (on Insert? on an explicit "Save" action? both?) before wiring it
   in — a real product question, not a technical blocker.
5. **Thread lattice-generator params through `/api/create-pattern`** so `GET /api/patterns/<id>` can
   do a full automatic rebuild-to-geometry, not just recipe inspection.
6. ~~**Wire a frontend read of `pattern_id`**~~ — **done, smallest-hook version**: `useCreatePatternHandler.ts`
   now surfaces `data.pattern_id` with a dedicated console log (distinct from the pre-existing
   generic response dump) and persists the most recent one to `localStorage`
   (`lastCreatedPatternId`), so it's inspectable/usable without a broader frontend state rewrite.
   **Still open**: an actual "load this pattern back" UI (a button/panel that calls
   `GET /api/patterns/<id>` and does something with the result) — deliberately not built here,
   matches this item's own "smallest possible hook" framing.
7. ~~**Presets (1.11)**~~ — **done**: new migration `0003_presets.sql` (schema mirrors the
   frontend's own `Preset` type in `SmartShapeForm.tsx` field-for-field — `{id, name, shape_name,
   args_json, modes_json, project_id}` — so a future migration off `localStorage` is a straight
   mapping). `persistence.py` gains `save_preset`/`get_preset`/`list_presets` (filterable by
   `shape_name` and/or `project_id`) /`delete_preset`. Also wired into 4 dedicated routes this time
   (unlike `smart_shapes`/`shape_modules`, which only got helpers+routes as two separate steps) —
   `POST /api/presets/save`, `GET /api/presets` (list, `?shape_name=`/`?project_id=` filters),
   `GET`/`DELETE /api/presets/<id>` — since presets don't have the same "shared with live preview
   traffic" problem `/api/load-interface/smart-shapes/generate` does; a preset save is always a
   deliberate user action. 7 new tests (round-trip, optional `modes`, missing-row, update-in-place,
   list filtering by shape/project, delete) — suite is now 31 tests, all passing. Live-verified all
   4 routes end-to-end against the restarted dev server (save → get → list-filtered → delete →
   get-returns-404), then cleaned the test row back out. **Still open, matches this item's own
   "small, self-contained" scope**: no frontend caller yet — `SmartShapeForm.tsx`'s existing preset
   UI still reads/writes `localStorage` only; wiring it to these routes is a separate follow-up.
8. ~~**Garbage collection sweep**~~ — **cascade version done**, see "## Decided" item 4/5 above:
   `delete_project()` now soft-deletes any resource that loses its last project link, and a daily
   `sweep_soft_deleted()` timer purges anything soft-deleted past the cutoff. **Still open**: the
   broader §0 design (a full periodic mark-and-sweep from ALL project roots, catching e.g. a
   resource that was never linked to any project at all) — the cascade above only fires at
   `delete_project()` time, scoped to what that one project referenced.
9. **File menu + New/Open/Save/Save As project UI** (the "new ideas" File-menu spec) — real,
   substantial frontend feature, not started. See "## 6. Frontend project UI" below for the full
   scoped-out spec. This is also what item 2 above ("when should a smart shape get saved") is
   actually blocked on — "open a project → load its shapes" needs this UI to exist.

---

## 6. Frontend project UI — built

Was "not started" as of the previous session entry; built and live-verified in a follow-up
session after the user asked directly why it wasn't visible in the UI yet. Full write-up in
CHANGELOG.md's "File menu is live in the UI" entry — summary here for this file's own
at-a-glance status tracking:

1. **"File" menu** — done, `src/components/FileMenu.tsx`, rendered in `App.tsx`'s top nav left of
   "Editor" exactly as specified. New Project (Ctrl+N) / Open Project... (Ctrl+O) / Save Project
   (Ctrl+S) / Save Project As... (Shift+Ctrl+S), all wired to real routes, not stubs.
2. **Quick-action icons** — done, placed next to the File menu itself in the top nav (a
   pragmatic placement choice over the two alternatives floated — "empty gray space above the
   drawing toolbar" or "bottom toolbar next to undo/redo" — since those live deep inside
   `P_Shapes.tsx`'s own component tree while the top nav was the simplest place `FileMenu.tsx`
   could reach without new prop-drilling).
3. **New Project modal** — done: Project Name, Workspace Width/Height (mm), Base
   Material/Thickness (optional) — stored in the new `projects.props_json` bag (0005_layers.sql).
4. **Save vs. Export** — Save now genuinely persists full working state (layers, dumb shapes,
   smart shapes, lattices, image layers) as real DB rows via `POST /api/projects/save`; Export
   (pre-existing, bottom-right) is untouched, still the completely separate "convert to
   `.dxf`/`.svg` for the laser" path, no conflation.

**Answered along the way**: "what does Save/Save As actually write to" — resolved as writing into
the project's own row set (via `layers`/`dumb_shapes`/`smart_shapes`/`lattices` tables scoped by
`project_id`/`layer_id`), NOT a literal exported file. The "should projects be real folders on
disk" question from § Decided item 6 is still genuinely unresolved and doesn't block this — it
only matters once asset storage (images) moves off inline base64, a separate follow-up (see below).

**Not attempted, explicitly scoped out** (see CHANGELOG for the full reasoning on each):
- ~~`shape_modules` (operation-chain shapes) round-trip as baked geometry only~~ — **done**:
  `shape_modules` now save/open their full `ChainNodeData` recipe (0006_shape_module_recipe.sql),
  including chains that depend on other smart/dumb/module shapes across multiple input fields
  (the primary `.shape` and every op's `secondaryInput`, recursively) — see CHANGELOG's "Shape
  Module (operation-chain) shapes now save/open their full, still-editable recipe" entry. **Still
  scoped out**: text/line-origin shapes still round-trip as baked geometry only (separate work,
  see §1.13); a leaf that's itself a module shape isn't recursively re-expanded into its own
  chain (inlined as baked geometry instead — still faithful to the current build, just not
  independently re-editable through that leaf).
- Image layer data URLs are still saved inline as base64 in `layers.props_json`, not yet moved to
  the "copy into a managed resource folder" scheme decided earlier in this file (§ Decided item 6)
  — that decision exists, the migration to it doesn't yet.
- Save never deletes rows for content removed from the canvas since the last save (only
  inserts/updates what the current snapshot contains) — a real gap for a "delete a shape, then
  save" workflow, not yet hit by anything tested.
- Presets (§1.11) and `dependencies`-table edges for the new layer-scoped resources aren't wired
  into the save/load flow either — same "exists as a table, not yet a caller" state several other
  pieces of this schema have been in at various points this session.

---

## 7. 3D Scene persistence (sketch, not built)

The 3D editor (`react-with-flask/src/components/P_3DEditor/`, see `ROADMAP_R3F.md` for its full
feature history) is currently `localStorage`-only (`persistence.ts`'s
`saveSceneToLocalStorage`/`loadSceneFromLocalStorage`) — same starting position the 2D editor was
in before §6's File-menu work landed. This section sketches how to bring it into the SAME schema
this file already built for the 2D editor, rather than inventing a parallel persistence scheme.
Nothing here is built — it's the design pass §0-§3 did for the 2D data model, done now for the 3D
one, so a future session has a concrete plan instead of a blank page.

### 7.1 Why reuse the existing schema, not a separate one

Every design decision in §0 applies unchanged: SQLite, structural-columns-plus-one-JSON-bag per
table, versioned numbered migrations, `dependencies` edges for cross-references, soft-delete +
sweep for GC. The 3D editor is a second *kind* of content a project can own, not a reason to
re-litigate any of that. Concretely: a "scene" sits at the same level `layers` (0005) sits at — both
are "a root-under-project content container" — so the natural move is a new `scenes` table
alongside `layers`, both hanging off the existing `projects` table, not a second `projects`-like
concept invented for 3D specifically.

**Open question, worth deciding before the first migration**: is a "scene" 1:1 with a project (one
3D scene per project, like the 2D editor currently has one shape/layer set per project), or can one
project own several named/saved scenes (your own phrasing — "save and reload scenes," plural)?
Recommendation: **allow several per project** (`scenes.project_id` nullable + non-unique, exactly
like `layers.project_id`) — costs nothing extra structurally (it's the same shape as `layers`
already), and forecloses nothing if you only ever end up with one scene per project in practice.

### 7.2 Data types (mirrors `types.ts`'s `SceneObject`/`scene3DStore.ts` state 1:1)

Following §1's per-type format:

- **Scene** (new concept, no current backend/frontend-persisted twin) — the container: name,
  `project_id`, plus the handful of scene-WIDE settings that today live as flat fields on
  `scene3DStore.ts`'s state (`shadowQuality`, `shadowIntensity`, `environmentPreset`, `materialMode`,
  `globalMaterial`, `panMode`, `snapEnabled`/`snapSize`, `wireframe`). None of these are
  per-object — they belong on the scene row itself, in a `props_json` bag, exactly like
  `projects.props_json` (0005) holds workspace-wide fields today.
- **SceneObject** (`types.ts`) — the big one: `PrimitiveObject | MeshObject | GroupObject |
  CsgMeshObject | WaterObject | Image2DObject | BlanketObject`, discriminated by `kind`. Shared
  structural fields across every kind: `id`, `name`, `transform` (position/rotation/scale),
  `material`, `visible`, `parentId` (group nesting — the ONE genuinely relational field here, a
  real self-referential FK, not a JSON blob, since hierarchy is exactly the kind of thing worth
  being able to query/join on). Everything else is kind-specific: `primitiveType` (primitive);
  `url`/`fileName` (mesh — a real asset, see §7.4); `geometryData` (csg, blanket's `drapedGeometry`
  — baked vertex arrays); `wave`/`ripples` (water); `imageUrl`/`imageLayerId` (image2d — the second
  one a cross-editor reference, see §7.5); `config`/`drapedGeometry` (blanket). Same "one JSON bag
  for the volatile, per-kind part" call §0 already made for `smart_shapes.args_json` etc.
- **SceneLight** (`types.ts`) — small: `kind` ('ambient'|'directional'|'point'), `position`,
  `color`, `intensity`. Structural enough that this could plausibly be real columns rather than a
  JSON bag (only 4 fields, all always present, none kind-exclusive) — worth deciding against the
  "JSON bag for anything with more than a couple of optional/varying fields" instinct once actually
  building this, since a real-columns table would make e.g. "find all directional lights above
  intensity X" a plain `WHERE`, not a `json_extract`.
- **LightSetting / LightSchedule** (`types.ts`) — `LightSetting.overrides` is a
  `Record<lightId, LightSettingOverride>` map (inherently a JSON bag, keyed by another table's row
  ids — SQLite has no way to FK into a JSON map's keys, so this is exactly the kind of thing §0
  already flagged staying as embedded JSON rather than exploding into a join table).
  `LightSchedule.steps` (array of `{settingId, durationSec, transitionSec, attributeTransitions}`)
  same reasoning — `settingId` inside that JSON is a soft reference to a `LightSetting` row, worth a
  `dependencies` edge (`light_schedule.step.settingId`) so GC/recursive-load knows about it, same as
  `ShapeModule.shape` referencing another module today.
- **SceneProjector** (`types.ts`) — same shape as a `SceneObject` in spirit (position/rotation-ish
  fields, an image source that's either `imageUrl` or `imageLayerId`, an `excludedObjectIds` list —
  another array of soft references, same `dependencies`-edge treatment as above) but not itself a
  `SceneObject` (it's a light, not a mesh) — a sibling table, not a `kind` variant.
  `layerId` on the projector reuses the exact same cross-editor "stays connected to a live 2D layer"
  concept `image2d.imageLayerId` and the pre-existing `DecalConfig.layerId` (on primitive/csg
  objects' decal field, nested inside `SceneObject`'s own JSON bag) do — worth resolving §7.5's
  question once, not three times independently.
- **CameraBookmark** (`types.ts`) — trivial: `id`, `name`, `position`, `target`. Real columns, no
  JSON bag needed (same reasoning as `SceneLight` above).

### 7.3 Sketch schema (illustrative column lists, not a migration file)

Following 0005's exact style (`layers` under `projects`, then per-kind tables under `layers`):

```
scenes                    -- sibling to `layers`, hangs off `projects`
  id, project_id (FK projects, nullable), name,
  props_json,              -- shadowQuality/shadowIntensity/environmentPreset/materialMode/
                            -- globalMaterial/panMode/snapEnabled/snapSize/wireframe
  deleted_at, created_at, updated_at

scene_objects              -- one row per SceneObject, any kind
  id, scene_id (FK scenes), kind, parent_id (FK scene_objects, nullable -- group nesting),
  name, visible,
  transform_json,          -- {position, rotation, scale}
  material_json,           -- MaterialProps (color/roughness/metalness/textureUrl/bump*/uvProjection/decal)
  data_json,                -- kind-specific bag (see §7.2)
  deleted_at, created_at, updated_at

scene_lights               -- possibly real columns instead of a bag, see §7.2
  id, scene_id (FK scenes), kind, position_json, color, intensity,
  deleted_at, created_at, updated_at

scene_light_settings
  id, scene_id (FK scenes), name, overrides_json,
  deleted_at, created_at, updated_at

scene_light_schedules
  id, scene_id (FK scenes), name, repeat, steps_json,
  deleted_at, created_at, updated_at

scene_projectors
  id, scene_id (FK scenes), name, position_json, target_position_json, angle, penumbra,
  distance, intensity, color, image_url, image_layer_id, layer_resolution, enabled,
  excluded_object_ids_json,
  deleted_at, created_at, updated_at

scene_camera_bookmarks
  id, scene_id (FK scenes), name, position_json, target_json,
  created_at, updated_at
```

Indexes mirror 0005's pattern exactly: one on every `scene_id`/`parent_id` FK, one on every
`deleted_at`.

### 7.4 Asset storage (glTF imports, uploaded textures/images)

The 3D editor has its own genuine binary assets: imported glTF/GLB meshes (`MeshObject.url`),
uploaded material textures (`MaterialProps.textureUrl`), uploaded projector/decal images, uploaded
`image2d` pictures — today all `blob:` object URLs, converted to base64 `data:` URLs at save time
(`persistence.ts`'s `blobUrlToDataUrl`) purely so they survive a page reload via `localStorage`.
This is the EXACT SAME gap already flagged for the 2D editor's image layers (§6's "Not attempted"
list: "Image layer data URLs are still saved inline as base64... not yet moved to the 'copy into a
managed resource folder' scheme decided earlier"). Recommendation: don't invent a third interim
scheme for 3D specifically — store inline base64 in the relevant JSON bag for now (matching 2D's own
current, acknowledged-as-temporary choice), and migrate BOTH editors' assets to the real
"copied-into-a-resource-folder" design (§ Decided item 6) together, once that folder-location
question (project-scoped subfolder vs. shared root) is actually settled. A glTF mesh specifically is
likely to be the largest asset either editor stores — worth keeping in mind when that migration is
scoped, even though it's not a reason to solve it differently today.

### 7.5 Cross-editor references (the genuinely new wrinkle vs. the 2D-only schema so far)

Everything §0-§6 designed lives inside one editor's own data. The 3D editor introduces real
cross-editor references that don't exist anywhere else in this schema yet:

- `image2d.imageLayerId` / `SceneProjector.layerId` / a primitive-or-csg object's
  `DecalConfig.layerId` — all three mean "stays connected to a live 2D-editor layer" (image layers
  via `stores/imageLayerRegistry.ts`, shapes layers via `stores/layerNamesRegistry.ts`), but today
  those registries only bridge LIVE FRONTEND STATE — they hold whatever the 2D editor page currently
  has in memory, not a persisted, stable id guaranteed to still resolve after a reload. Persisting a
  3D scene that references a 2D layer by id is fine (the id itself is already stable — it's the
  SAME `layers.id` primary key from 0005); the real question is **load-time behavior**: if a saved
  3D scene references a `layers.id` that the CURRENT project's layers table no longer has (deleted,
  or the scene was exported/reused against a different project), does that projector/decal/image2d
  object load with an error, a placeholder, or silently show nothing? Needs an explicit answer before
  building the load path, not just the save path.
- Recommendation: model this as a real `dependencies` edge (`scene_object.image_layer_id` /
  `projector.layer_id`, `dependency_type` disambiguating which), pointing at the EXISTING `layers`
  table's row — this is exactly what `dependencies` was designed for (§0: "one row per edge in this
  graph"), and gets 3D scenes the same recursive-load/GC substrate the 2D editor's own recipe types
  already have, for free, rather than a bespoke resolution path.
- This also means: **a 3D scene now has a real dependency on 2D-editor data surviving.** Deleting a
  2D layer that a saved 3D scene references needs to interact with §0/§ Decided item 4's cascade
  logic (soft-delete a layer only if nothing still references it) — today that logic only considers
  `project_resources` links between whole projects and whole resources; a `layers`-row-level
  reference from a 3D scene is a new, more granular case that logic doesn't cover yet.

### 7.6 Suggested migration sequence (illustrative, not committed)

Following the existing numbering (`api/db/migrations/`, next free number is `0009`):

1. `0009_scenes.sql` — `scenes` + `scene_objects` (with `parent_id` self-FK) + indexes. The
   highest-value slice alone: objects/hierarchy/materials round-tripping is most of what "save and
   reload a scene" means day to day.
2. `0010_scene_lighting.sql` — `scene_lights` + `scene_light_settings` + `scene_light_schedules`.
3. `0011_scene_projectors_and_bookmarks.sql` — `scene_projectors` + `scene_camera_bookmarks`.

Splitting it this way mirrors how 0005 (`layers`+`dumb_shapes`+`lattices`) landed as one migration
but the SUBSEQUENT `shape_modules` recipe upgrade (0006) and channels (0007) landed separately once
scoped — object/hierarchy persistence is valuable on its own before lighting/projectors are wired
up, not a reason to block the first migration on designing all three at once.

### 7.7 Frontend side (sketch only, mirrors `useProjectPersistence.ts`)

The 2D editor's `Project/useProjectPersistence.ts` (per `react-with-flask/src/CLAUDE.md`) is the
existing precedent for "what a Save/Open flow against this backend actually looks like" —
`buildProjectSnapshot`/`saveProjectToBackend`/`openProjectFromBackend`/`restoreShapesIntoLayer`. A
3D equivalent (`useScene3DPersistence.ts`, alongside the existing `store/scene3DStore.ts`) would
follow the same shape: snapshot the store's `objects`/`lights`/`lightSettings`/`lightSchedules`/
`projectors`/`cameraBookmarks`/scene-wide settings into the wire format above, `POST` to a new
`/api/scenes/save` route, and `loadSceneData` (the store action already used by the localStorage
load path today) becomes the landing point for a `GET /api/scenes/<id>` response instead of (or
alongside — no reason to remove the localStorage path immediately) `loadSceneFromLocalStorage`'s
result. `blobUrlToDataUrl`'s conversion step in the existing `persistence.ts` ports over verbatim
per §7.4's "same interim scheme" call.

**Not decided, needs a product answer before building**: does the 3D editor gain its own File menu
entry point (a second "Save/Open," scoped to scenes), or does saving a project's 3D scene happen
automatically as part of the EXISTING 2D-editor File menu's Save (i.e. one "Save" saves both editors'
state for a project at once)? The two pages being deliberately independent stores (per
`ROADMAP_R3F.md`'s "Decisions made so far") argues for keeping their save ACTIONS independent too
—but a user thinking of "my project" as one thing, not two separately-saved halves, argues the other
way. Flagging rather than guessing.

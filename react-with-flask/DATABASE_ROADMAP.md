# Database Roadmap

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
- `ROADMAP.md`'s "## Data structures" section — a short frontend+backend primer, kept there for
  general orientation; this file is the deep-dive specifically aimed at persistence, backend-only.
- `api/backend_overview.md` — function-level reference for `py_patterns/`, useful for tracing how a
  type gets built/consumed, not just what fields it has.
- `api/CLAUDE.md` — architectural orientation for the backend half.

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
  - `smart_shapes`/`shape_modules` tables exist (schema-ready, per the priority-2 ask to cover them in
    the first migration) but have **no read/write helper functions yet** — no code path constructs a
    standalone `smart_shapes`/`shape_modules` row this session. Only `pattern_modules` +
    `dependencies` have working save/load code. This is real, not hidden: the tables are there so the
    next session doesn't need a schema migration to start using them, but "PatternModule persistence"
    is the only genuinely complete vertical slice today.
  - Tests: `api/db/tests/test_persistence.py`, 7 tests, run via
    `api/patterns/Scripts/python.exe api/db/tests/test_persistence.py -v` — all passing. Covers:
    migrations apply cleanly to a fresh tempfile DB and create all 5 expected tables; migrations are
    idempotent (second run applies nothing new); `schema_migrations` row count matches migration file
    count; a full save→reload round trip for a `pattern_modules` row (every field, including JSON
    columns) comes back byte-identical to what was saved; a missing pattern id returns `None`, not an
    error; re-saving under the same id updates in place (no duplicate row) and replaces its
    `dependencies` edges rather than accumulating stale ones; a `WITH RECURSIVE` query over
    `dependencies` (the exact technique §0 specifies for fast nested-dependency loading) actually
    returns the correct transitive closure on this schema. Every test uses an isolated `tempfile`
    path, created and removed in `setUp`/`tearDown` — never touches `api/db/app.sqlite`.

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

### Still in-memory-only (everything else from §1)

Dumb shapes (1.1), `SmartShape` standalone (1.2 — schema exists, no save/load code yet), `ShapeModule`
standalone (1.3 — same), lattices (1.4 — no persisted object, by design, until generator params are
threaded through), `Randomizer`/`Calculation`/`ReactiveInput` (1.6-1.8 — intentionally embedded JSON,
never separate rows, per §0), `InputLayer` (1.9), Layers (1.10), Presets (1.11 — still `localStorage`
only), text shapes (1.13), line shapes (1.14 — deferred deliberately, mid-migration per §1.14). No
`projects` concept exists (§4) — see below.

### Prioritized next-session list

1. **Projects container** (§4) — the biggest structural gap vs. the documented design: right now
   everything lands in one shared `api/db/app.sqlite`, not "one file per project." Introducing even a
   minimal `projects` table (id, name, db path or embedded) and switching `get_db()`/`get_connection()`
   to take a project id instead of defaulting to one shared file is the highest-leverage next step —
   every other table's design already assumes this exists.
2. **`smart_shapes`/`shape_modules` read/write helpers** — the schema is ready; add
   `save_smart_shape`/`get_smart_shape` and `save_shape_module`/`get_shape_module` (mirroring
   `persistence.py`'s existing `pattern_modules` functions) plus dependency-edge recording for nested
   `shape.shape`/`shape.skeleton`/`args`/`kwargs` references, so a `ShapeModule` tree can actually be
   saved/reloaded independent of a pattern.
3. **Thread lattice-generator params through `/api/create-pattern`** so `GET /api/patterns/<id>` can
   do a full automatic rebuild-to-geometry, not just recipe inspection.
4. **Wire a frontend read of `pattern_id`** — smallest possible hook (e.g. `CreatePatternPanel.tsx`
   logging/storing the id from the response) to start actually exercising the reload route from the
   UI, still without a broader frontend state rewrite.
5. **Presets (1.11)** — flagged in §1 as the most natural "first candidate" `presets` table
   (`id`, `name`, `shape_name`, `args_json`) once `smart_shapes` persistence helpers exist (item 2
   above) — small, self-contained, currently `localStorage`-only.
6. **Garbage collection sweep** (§0's mark-and-sweep from project roots) — not attempted this session;
   meaningless before a real `projects` table exists to define "roots."

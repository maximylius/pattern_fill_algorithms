# user comments:
- many objects can be inputs to other shapes and objects. So our data base should have some automated garbage collection to delete unused objects after a period of time. for this it needs to be tracked what the outgoing and/or ingoing links of an object are. This is also relevant for loading a project - we need to to load our dependency objects aswell. And all of this should go rather quickly even if we deal with deeply nested structures.
- question: what type of database is the best - given that this app is and will stay in heavy development meaning that for many data types some fields will change, added or be removed.  

# Database Roadmap

Planning/reference document for a future database/persistence rewrite. Today there is **no real
database anywhere in this app** — the frontend holds everything in React state (rebuilt from
scratch on page load, apart from a handful of `localStorage` keys), and the backend builds a fresh
Python object graph per HTTP request with nothing surviving between requests. This file enumerates
every distinct data "type" currently in play, what fields it has, how the types reference each
other, and what (if anything) persists today — the input needed before designing real tables/schema.

Related reading:
- `ROADMAP.md`'s "## Data structures" section — the existing short summary this file supersedes/
  expands on for the purpose of DB design. Kept there for now as a general data-model primer; this
  file is the deep-dive specifically aimed at persistence.
- `api/backend_overview.md` — function-level reference for `py_patterns/`, useful for tracing how a
  type gets built/consumed, not just what fields it has.
- `api/CLAUDE.md` / `react-with-flask/src/CLAUDE.md` — architectural orientation for the two halves.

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

## 1. Data types

Each entry: current representation (frontend + backend), fields, relationships, persistence status,
identity/id scheme.

### 1.1 Dumb shapes (freehand / simple shapes, no generation recipe)

- **Frontend**: a `ShapeRecord` (`src/types.ts`) with **no `origin` field**. `shapeClass` is one of
  `DumbShapeKind` values used at creation time (`'rectangle' | 'circle' | 'ellipse' | 'square' |
  'triangle-eq' | 'triangle-right'`) or `'dumb-shape'` generically once drawn freehand — the class
  string itself isn't strongly typed on `ShapeRecord`, it's just `string`.
- **Backend**: no dedicated class. Referenced only as a `shapeClass: 'dumb-shape'` leaf inside
  `ShapeModuleData`/`ShapeModule` when a dumb shape is fed into a chain operation; otherwise dumb
  shapes never reach the backend as first-class objects — they're pure client-side SVG geometry
  (`rings`) sent over the wire as raw coordinate arrays only when needed for an operation (buffer,
  union, etc. via `/api/shapes/transform` and friends).
- **Fields**: `id`, `shapeClass`, `shapeInstance` (`SvgPathShape` wrapping `rings: ShapeRings`),
  `label?`, `layerId?`, `skeleton?` (`{ path: Point[]; timestamps: number[] }` for laser-cut
  skeleton morphing). Geometry (`rings`) is the *only* source of truth — there is no recipe to
  regenerate it from.
- **Relationships**: belongs to a shapes layer via `layerId` → `ShapesLayerMeta.id`. Can be
  referenced by label (string) from a `ShapeModuleData.shape`/`args` when used as a chain-module
  leaf input. Can carry a `skeleton` (its own geometry, not a reference to another shape).
- **Persistence today**: none. Lives only in `shapesPerLayer` React state in `P_Shapes.tsx`, gone
  on reload.
- **Identity**: `id: ShapeId` (`string`) — generated client-side per shape at creation time (not
  content-addressed, not sequential in any guaranteed way); stable only for the life of the tab.

### 1.2 Smart shapes (parametric — ngon / circle_rays / circle_sectors / circle_segments)

- **Frontend**: a `ShapeRecord` whose `origin` is `{ type: 'smart', shapeName, args }`
  (`ShapeOriginData` in `types.ts`). `shapeName` is the registered key (e.g. `'N-Sided Polygon'`,
  `'Circle Rays'`); `args` is the raw parameter dict as filled in `SmartShapeForm.tsx`, which may
  contain `RandomizerValue`/`ReactiveValue`/`CalculationValue` objects in place of scalars for any
  param.
- **Backend**: `SmartShape` (`api/py_patterns/models/smart_shape.py`). `__init__(self, func: str,
  args: dict, scale_xy=None, path=None, seed: Union[int,None]=None)`. `func` looks up the generator
  in `get_smart_shapes_function_map()` (`func_interface.py`); the actual generator is a plain
  Python function in `api/py_patterns/smart_shapes/*.py` (`create_ngon`, `create_circle_rays`,
  `create_circle_sectors`, `create_circle_segments`), decorated with `@apply_geom_transforms`
  (adds rotation/scale/skew/buffer params) and (for rays/sectors) `@apply_linear_cuts` (adds
  cuts/cut_angles). Each generator's own signature (typed, `Annotated[...]`-decorated) *is* the
  schema — there's no separate DB-style schema to keep in sync, `func_interface.get_detailed_params`
  introspects it directly for the frontend form.
- **Fields on `SmartShape`**: `func`, `args`, `scale_xy`, `path` (position in a parent tree, if
  nested), `seed`, plus derived `is_random`/`is_dependent`/`inputs` (collected `ReactiveInput`s in
  `args`).
- **Relationships**: `args` values can themselves be `Randomizer`, `ReactiveInput`, or
  `Calculation` instances (see 1.6-1.8) — a smart shape is often the *leaf consumer* of those types,
  not just shapes. Can be wrapped by a `ShapeModule` (1.3) as its `shape`. Referenced from
  `PatternModule.face_elements` (1.5) by key when used as a pattern's face element.
- **Persistence today**: `origin` on the frontend `ShapeRecord` is the only thing letting a smart
  shape be "re-edited" — but that only lives in React state. The one exception:
  `SmartShapeForm.tsx`'s **presets** (see 1.11) persist `shapeName`+`args` to `localStorage`, and
  `SSF_KEY` ('smart-shape-form-last') persists the *last-used* form state (not a named preset) the
  same way.
- **Identity**: no stable id on the backend `SmartShape` itself (rebuilt fresh from `args` each
  request); the frontend `ShapeRecord.id` is the only identity, ephemeral per session.

### 1.3 Modules / ShapeModule (operation chains)

**Naming ambiguity found**: the roadmap and UI use at least three names for overlapping concepts —
"Shape Module" (current class/UI name), "Chain Module" (`ChainModulesPanel.tsx` file name, "Chain
modules & shape operations" roadmap section header), and "Shape Chain" (roadmap item `0.1`'s
proposed rename: *"rename 'Shape Module'/Chain Module → 'Shape Chain' everywhere"*). Today these
all refer to the same `ShapeModule`/`ShapeModuleData` type — worth resolving the name before it
becomes a DB table name.

- **Frontend**: `ShapeModuleData` (`types.ts`) — `{ shape: ShapeModuleData | string, operation:
  string | null, args: (ShapeModuleData | string | unknown)[], kwargs: Record<string, unknown>,
  skeleton: ShapeModuleData | string | null, shapeClass: 'ShapeModule' | 'dumb-shape' |
  'smart-shape', shapeInstance?: number[][][][] }`. Recursive: `shape` nests, `args` can hold nested
  `ShapeModuleData` for binary ops (union of two chains, etc). `shapeInstance` (built geometry) only
  populated at the outermost level after a successful `/api/chain/execute` build. Helper functions
  in `shapeModule.ts` (`createLeafModule`, `applyOperation`, `applyBinaryOperation`, `withSkeleton`,
  `getLeafLabels`, `shapeModuleLabel`) construct/inspect the tree; `chainNodeToShapeModule`/
  `shapeModuleToChainNode` convert to/from the separate **editor-only** `ChainNodeData` shape (see
  below) — that conversion is explicitly lossy in the reverse direction (comment: *"The full
  round-trip is lossy; the canonical editor state is the ChainNodeData"*).
- **Editor-only shadow type**: `ChainNodeData = { id, shapes: string[], ops: ChainNodeOpData[] }`,
  `ChainNodeOpData = { id, operation, params, paramModes, secondaryInput: ChainNodeData, collapsed
  }` — this is what `ChainModulesPanel.tsx` actually edits (supports multiple input shapes grouped
  via an implicit `'group'` operation, per-param `paramModes` for random/reactive/calc modes not
  present on `ShapeModuleData` itself). **This is a real drift point**: two parallel
  representations of "a chain," one canonical for execution (`ShapeModuleData`), one canonical for
  editing (`ChainNodeData`), joined by a lossy converter.
- **Backend**: `ShapeModule` (`api/py_patterns/models/shape_module.py`). `__init__(self, shape,
  operation='simplify', args=[], kwargs={}, skeleton=None, path=None, id=None, label=
  '_ShapeModule_', cell=None, seed=None)`. Extra fields not mirrored on the frontend type: `id`,
  `label`, `cell` (bound lattice `Polygon`, for pattern placement), `seed`/`_seed_user_set`,
  `inputs`/`inputs_resolved` (collected `ReactiveInput`s), `is_dependent`/`is_random` (computed via
  `check_for_input_dependency`/`check_for_random_dependency`), `_build_cache` (per-instance build
  memoization), `prebuild` flag.
- **Relationships**: `shape` → nested `ShapeModule` or a leaf reference (dumb/smart shape by
  label/id); `args`/`kwargs` may hold nested `ShapeModule`s (binary ops), `Randomizer`s,
  `ReactiveInput`s, or `Calculation`s; `skeleton` → another `ShapeModule`/shape (not just geometry);
  `cell` → a lattice cell `Polygon` when bound via the `bind_to_cell` operation (tying a
  `ShapeModule` to `PatternModule`/lattice data, 1.4/1.5). Operations dispatch through
  `SHAPE_OPERATIONS` (`shape_operations.py`, the `ext_*` functions) — that dispatch table is itself
  effectively a type (a fixed vocabulary of allowed `operation` string values), not currently
  modeled as data anywhere (no DB-worthy fields, but worth listing as a controlled-vocabulary
  concern for a future `operation` column/FK).
- **Persistence today**: `origin: { type: 'module', module: ShapeModuleData, chainNode:
  ChainNodeData }` on a `ShapeRecord` lets a built module shape be re-edited, but only in React
  state. Separately, **`ChainModulesPanel.tsx` persists two `localStorage` keys**: `'shape-modules-
  saved'` (`SavedModule[] = { id, name, chain: ChainNode }[]` — named, reusable saved chains, the
  closest thing to a real "module library" today) and `'shape-module-chain-last'` (last-used chain,
  restored on reopen, not named).
- **Identity**: frontend `ShapeModuleData` has no `id` field at all (identity is structural/nested);
  `SavedModule.id` is `Date.now().toString()` (collision-prone, not content-addressed). Backend
  `ShapeModule.id` is caller-supplied or `None`; `path` (a tuple assigned by `write_path`) is the
  closest thing to a stable per-node identity within one build, but is recomputed per build, not
  persisted.

### 1.4 Lattices

**Mental-model check**: the user's own list treats lattices and patterns as separate items, and the
code agrees they're structurally distinct — a lattice is a bare geometric grid (no face-element
content), a pattern (`PatternModule`, 1.5) is "lattice + face elements + assignment rules." They are
*not* the same type, but a `PatternModule.lattice` is only ever a lattice's *output* (a raw nested
list of polygons) — there's no persisted "Lattice" object that both a preview and a pattern draw
from; each caller regenerates the polygon grid from the same params dict independently.

- **Frontend**: no dedicated TS type for "a lattice" as an object — `LatticeElementForm.tsx` holds
  a `selectedLattice: string` (registered name, e.g. `'Hexagon Lattice'`) + `args: Record<string,
  unknown>` (the generator's params, same introspection mechanism as smart shapes) as local
  component state, persisted only to `localStorage` (`'lattice-element-form-last'`) as `{
  selectedLattice, args, rowIndex, colIndex, elIndex }` — row/col/element index into the generated
  grid, for picking a single cell to preview/use, not a lattice property itself.
- **Backend**: no `Lattice` class either — each registered generator (`create_quad_lattice`,
  `create_hex_lattice`, `create_trgl_lattice`, `create_cairo_lattice`, `create_octa_sq_lattice`,
  `create_spiral_lattice`, in `api/py_patterns/lattices/*.py`) is a plain function returning a
  `list[list[list[Polygon]]]` (row → col-group → cell) — the exact shape `PatternModule.lattice`
  expects. Registered via `func_interface.get_lattice_function_map()`. Two lattices exist as code
  but are **unregistered/dead**: `spiral_hex_lattice.py` (also currently broken — imports
  non-existent `warp_point`/`rotate_point`, would `ImportError` if loaded) and `einstein_tile.py`
  (tracked in `ROADMAP.md` as `LOW` priority to wire in).
- **Fields**: entirely generator-specific kwargs (rows, cols, widths/heights, shear, jitter,
  curvature, rotation, shading params, etc.) — no shared base schema today. `2.15`'s lattice preset
  dropdown (Square/Rhombus for Quadrilateral, per recent CHANGELOG) is the closest thing to a named,
  reusable lattice *configuration*, but it's a hardcoded frontend dropdown, not persisted user data.
- **Relationships**: consumed by `PatternModule.__init__(lattice=...)` (1.5); cell polygons are the
  targets `ShapeModule.bind_to_cell(cell)` (1.3) attaches to; `lattice_projections.py`'s
  `geom_to_uv`/`uv_to_geom` map face-element geometry into/out of individual lattice cells.
- **Persistence today**: only the last-used generator name + args, via `localStorage`.
- **Identity**: none — a lattice is a pure function of its params, regenerated every time, no id.

### 1.5 Patterns / PatternModule

- **Frontend**: no single TS type either — `CreatePatternPanel.tsx` assembles the `/api/create-
  pattern` request body from several independent pieces of local state: `lattice` (string, a
  lattice name or the special `'Background Lattice'` sentinel), `repetition: string[]` (face-
  element key cycle — `face_element_repetition`), `proj_meth`, `outputLayers:
  OutputLayerEntry[]` (`{ layerId, color }[]`), `splitMultipolygons`, `assigningRule`, `fitBgColor`,
  `fitImageLayerId`, `tileSize`, `colorAggregation`, `penaltyExponent`, `seed`. All persisted
  together to `localStorage` under `'create-pattern-panel-last'` (`CP_KEY`) — this is the single
  richest localStorage-persisted config blob in the app today, and a strong hint at what a
  `patterns` table's columns should look like.
- **Backend**: `PatternModule` (`api/py_patterns/models/pattern_module.py`). `__init__(self,
  lattice, face_elements: dict[str, ShapeModule|Polygon|MultiPolygon] = {},
  face_element_repetition: list = [], output_layer_assignment: dict = {}, input_layers: dict[str,
  InputLayer] = {}, proj_meth='auto', args=None, kwargs=None, id=None, label='_Pattern_',
  seed=None)`. Derived/parsed fields: `self.output_layers` (list of `(layerId, lab_color)` tuples
  parsed from `output_layer_assignment['layers']`), `self.assigning_rule`
  (`output_layer_assignment['rule']`, default `'none'`), `self.split_multipolygons`,
  `self.fit_colors_config`, `self._cells_flat` (flattened lattice), plus per-instance UV-projection
  caches and a computed reactive-input resolution hierarchy (`group_paths_hierarchical_and_inputs`).
- **Relationships**: `lattice` → a lattice's raw cell-grid output (1.4, not a persisted lattice
  object); `face_elements` → dict of `ShapeModule`/`SmartShape`/raw `Polygon` (1.2/1.3) keyed by
  label, cycled per `face_element_repetition`; `input_layers` → dict of `InputLayer` (1.9) for
  pixel-reactive inputs; `output_layers` → shapes-layer ids (from the frontend's `ShapesLayerMeta`,
  1.10) it assigns built geometry into, each with an optional target LAB color for `fit_colors`
  mode. A built pattern's output shapes land back in a `ShapesDict` (1.1) as ordinary
  `ShapeRecord`s (with `origin` presumably not re-attached per-cell today — worth double-checking
  when this is actually rebuilt, since `2.46` in `ROADMAP.md` is about exactly this: giving pattern
  output shapes proper grouping/ids).
- **Persistence today**: only the panel's last-used config (`CP_KEY`), not any specific *produced*
  pattern — running "Create Pattern" fires a build and inserts plain shapes into a layer; the
  pattern "recipe" (lattice+face elements+rules) that produced them isn't attached to the output.
  This is a real gap: today a pattern is a one-shot action, not a saved, re-runnable object.
  Confirms the roadmap's own new/LOW item about "drafting the pattern data infrastructure ... store
  each data type in its own database" is unaddressed.
- **Identity**: `PatternModule.id` (caller-supplied UUID or auto-`uuid.uuid4()`) — the most
  "database-ready" id scheme found in this whole codebase, but it's assigned fresh per build
  request and never round-tripped back to the frontend as a stable "this pattern" identity.

### 1.6 Randomizers

- **Frontend**: `RandomizerValue = { __type__, ...paramsForThatType }` (per `ROADMAP.md`'s existing
  summary; concrete shape defined per-randomizer-type in the picker UI, not in `types.ts`
  directly — travels inside `args`/`kwargs` of any smart shape / `ShapeModule` param).
- **Backend**: `Randomizer` base + subclasses in `api/py_patterns/models/randomizer.py`:
  `RandomizerRandom(seed, size)`, `RandomizerUniform(low, high, seed, size)`,
  `RandomizerRandint(low, high, seed, size)`, `RandomizerIntStep(low, high, step, seed, size)`,
  `RandomizerNormal(loc, scale, seed, size)`, `RandomizerBool(odds, seed, size)`,
  `RandomizerChoice(choices, seed, size)`. Base fields: `fct` (closure), `args`, `seed`, `size`.
  `resolveRandomizer(val, context)` recursively unwraps these (including inside lists/dicts) —
  called via `@apply_on_params(resolveRandomizer)` pervasively across `smart_shapes/*.py`,
  `shape_operations.py`, `shape_module.py`, `smart_shape.py`.
- **Relationships**: not a shape — a *value* that can appear anywhere a smart-shape/module param
  accepts one, in place of a scalar. Not referenced by id from elsewhere; it's inlined/nested at
  the point of use. `Randomizer.seed` is one of two places seed lives (the other is the owning
  shape's own `seed` field — per the roadmap's answered sub-question 3, "seed lives on the shape"
  is meant to become the primary mechanism, with per-`Randomizer`/`ReactiveInput` seeds
  de-emphasized going forward).
- **Known bug** (relevant to future seed-persistence design): `Randomizer.run()` checks
  `hasattr(context, 'get_or_create_seed')`, but `Context` never defines that method — this branch
  is permanently dead code, always falling through to `set_seed()`.
- **Persistence today**: none — purely transient, part of a shape's `args` in-memory or (if that
  shape is a saved preset/chain) inside the JSON blob persisted to `localStorage`.
- **Identity**: none.

### 1.7 Calc / Calculation values

- **Frontend**: `CalculationValue = { __calculation__: true, tokens: CalcToken[], expr?: string }`
  (`CalcPicker.tsx`). `CalcToken = { id, type: 'number'|'operator'|'function'|'bracket'|'variable',
  mode: 'static'|'random'|'reactive', value: string | number }` — a token-list expression builder
  (`FUNCTIONS = [sin, cos, tan, log, exp, round, abs, sqrt, floor, ceil]`, `OPERATORS = [+,-,*,/,^]`).
  Each token's `mode` lets an individual operand itself be a randomizer/reactive placeholder
  (nested inputs) — this is the "nested modal randomizer/reactive/calc inputs" feature flagged as
  not-yet-wired in `ROADMAP.md`.
- **Backend**: `Calculation` (`api/py_patterns/models/inputs.py`) — `evaluate(context)` builds and
  safely `eval`s an expression from tokens against `SAFE_FUNCTIONS`. Internal helpers
  `resolve_token`/`build_expr`/`resolve_randomizer`/`resolve_reactive`/`resolve_sequence`/
  `resolve_nested` construct the expression string per token; **`resolve_randomizer`/
  `resolve_reactive` are still literal stub placeholders** (`return 1`, `return
  context.get(str(rv), 0)`) — this is the known-open `❓ 0.8` sub-question #4 in `ROADMAP.md`, i.e.
  a `Calculation` token that's itself a randomizer or reactive value doesn't actually resolve yet.
- **Relationships**: same "inline value, not a referenced object" pattern as `Randomizer` — appears
  wherever a param accepts one. Its own tokens can (once #4 above lands) reference other
  `Randomizer`/`ReactiveInput` values, and per a `ROADMAP.md` "new" item, should eventually be able
  to reference "a shape's own seed."
- **Persistence today**: none, same as `Randomizer` — only survives inside a persisted preset/chain
  JSON blob.
- **Identity**: `CalcToken.id` is per-token (uid), not a stable identity for the calculation as a
  whole.

### 1.8 Reactive inputs / ReactiveValue

- **Frontend**: `ReactiveValue = { __reactive__: true, rel: string, easing_kwargs?:
  Record<string, unknown>, [key: string]: unknown }` (`ReactivePicker.tsx`). `rel` (`ReactiveOp`) is
  one of `pixel | index | coords | shape | self` (`REACTIVE_REL_LABELS`), each with its own
  `SUBTYPE_LABELS` (e.g. `index` → `row_col_index|row_index|col_index|cell_index`). Shared easing
  config: `EASING_FUNCTIONS` (`linear, ease_in_quad, ease_out_quad, ease_in_out_sine, exponential,
  step, power, bias, elastic, bell`), each with an `EASING_EXTRA_PARAMS` entry (e.g. `step` needs
  `steps:int`, `bias` needs `bias:float`). `defaultReactiveValue(op)` seeds `progress`, `start_val`,
  etc.
- **Backend**: `ReactiveInput` (`api/py_patterns/models/inputs.py`). `__init__(self, rel='pixel',
  subtype='unit', geo_ref='cell', layer_id=None, color=None, progress=1.0, geo_mod=[], anchor=(0,0),
  default=0.5, res_order=1.0, kwargs={}, start_val=0, factor=1.0, easing_fun='linear',
  easing_kwargs={'lowerbound':0.0,'upperbound':1.0})`. Defines `__hash__`/`__eq__` via a
  JSON-serialized identity tuple (excludes `default`/`easing_fun`/`easing_kwargs` deliberately) so
  instances can be deduplicated/grouped as dict keys. `realize(input_path, context, func, kwarg)`
  looks up `context.input_lookup[input_path]` (populated by `PatternModule.resolve_all_inputs`),
  applies `start_val + factor * easing_fun(zonal_stat, **easing_kwargs)`. `OptimizingInput`
  (subclass, same file) adds `optimize(full_key, pattern, context)` — samples candidate values and
  builds the face element per candidate to minimize a color-match score (`_evaluate_color_score`,
  which currently calls `get_pixel_color_score` with a **mismatched signature** — a live but
  probably-unexercised bug).
- **Relationships**: lives inside `args`/`kwargs` of a `SmartShape`/`ShapeModule` param, same
  slot-sharing pattern as `Randomizer`/`Calculation`. `layer_id` can reference an `InputLayer`
  (1.9) or a shapes-layer id (for `rel='shape'`). Resolution is orchestrated by
  `PatternModule.group_paths_hierarchical_and_inputs()` → `resolve_all_inputs()`, keyed by
  `(path, input_index)` into `context.input_lookup` — **this is the confirmed root cause of the
  "reactive values always resolve to default" bug** tracked as `❓ 0.8` in `ROADMAP.md`: no cell
  index is threaded through, so multiple lattice cells sharing one face-element template collide on
  the same lookup key and only the last-written cell's value sticks. Directly relevant to future
  schema design: per-cell reactive resolution needs a `(shape_module_path, input_index, cell_index)`
  composite key, not just the two components used today.
- **Persistence today**: none, same pattern as `Randomizer`/`Calculation`.
- **Identity**: none stable — `ReactiveInput.__hash__`/`__eq__` give it *value* identity (two
  instances with the same config compare equal), not an assigned id.

### 1.9 InputLayer (named pixel/geometry data layer for reactive "pixel" inputs)

Distinct from `ImageLayer`/`ShapesLayerMeta` (1.10) — this is a backend-only, per-request wrapper
around a source image used for reactive "pixel" resolution.

- **Backend only**: `InputLayer` (`api/py_patterns/models/inputs.py`). `__init__(self, id: int,
  name: str, geometry: list[tuple[float,float]]=None, layer_type: str='pixel', func=lambda x: x,
  anchor: tuple=(0.0,0.0), resolution: tuple=(1.0,1.0), pixels=None)` — `pixels` is a numpy `(H, W,
  3)` array normalized 0-1.
- **Relationships**: instantiated ad hoc in `api.py`'s `/api/create-pattern` route
  (`input_layers_py['main_image'] = InputLayer(...)`), sourced from the frontend's active
  `ImageLayerEntry.pixels`/`dataUrl`; consumed by `PatternModule.input_layers` and
  `_resolve_pixel_input` for `ReactiveInput(rel='pixel')`.
- **Persistence today**: none — rebuilt from the frontend's in-memory image data on every pattern
  build request.
- **Identity**: `id: int`, caller-assigned per request, not stable across requests.

### 1.10 Layers (shapes layers vs. image layers)

- **Frontend**: `UnifiedLayer = ShapesLayerMeta | ImageLayerEntry` (`hooks/useUnifiedLayers.ts`).
  - `ShapesLayerMeta = { kind: 'shapes', id, name, visible, collapsed, color: string|null
    ("r g b" 0-255, null = no color), opacity: number (0-1) }` — the layer's own shapes live
    separately, in `shapesPerLayer[layer.id]` (a `ShapesDict`, 1.1) inside `P_Shapes.tsx`, not on
    the layer object itself. This is a real structural gap for a relational model: layer↔shapes is
    a foreign key relationship maintained by convention (`ShapeRecord.layerId`) plus a *second*,
    separately-keyed dict (`shapesPerLayer`), not a single source of truth.
  - `ImageLayerEntry extends ImageLayer` (see 1.10a) `& { kind: 'image', autoNameBase?: string }`.
  - Undo/redo for layer add/remove/update/filter-apply is a `LayerAction` union (`ADD | REMOVE |
    UPDATE | APPLY_FILTER`), stored as an undo/redo stack of *actions*, separate from `P_Shapes.tsx`'s
    own per-shape `UndoableAction` closures (1.13) — **two independent undo systems** in the same
    page.
- **1.10a Image layer**: `ImageLayer` (`hooks/useImageLayers.ts`) — `{ id, name, type: 'rgb'|'1d',
  pixels: ImageData|null, dataUrl: string|null, svgX, svgY, svgW, svgH, opacity, rotation
  (degrees, -180..180), visible, collapsed }`. **Note**: `hooks/useImageLayers.ts` is a second,
  independent implementation of layer CRUD/undo (used by `P_ImageProcessing.tsx`) that has
  **drifted** from `hooks/useUnifiedLayers.ts` (used by `P_Shapes.tsx`/`SvgImageLayers.tsx`) — both
  define `ImageLayer`-shaped state, their own `LayerAction`/`ImgAction` unions, and near-duplicate
  undo/redo logic (flagged in `ROADMAP.md`'s code-quality backlog as unmerged, `Layer` shapes
  differ: `anchor`/`zoom` vs `svgX/svgY/svgW/svgH`). A future DB schema for "layers" needs to
  decide which of these two field sets is canonical, since right now there are two.
  Also defines `Category = { id, name, color: [r,g,b] }` for pixel-to-discrete-color
  classification (`applyPixelToDiscrete`) — a small, easily-missed data type of its own, currently
  only ever transient component state, not connected to anything persisted.
- **Backend**: no `Layer` class — layers are a frontend/UI concept only; the backend only ever sees
  `output_layer_assignment` (a dict of `{layerId, color}` entries plus a `rule`) passed into
  `PatternModule`, and raw pixel arrays for `InputLayer` (1.9).
- **Relationships**: `ShapesLayerMeta.id` ← `ShapeRecord.layerId` (1.1); `ShapesLayerMeta` ← (via
  `PatternModule.output_layers`) a pattern's write target(s); `ImageLayerEntry`/`ImageLayer` ←
  `InputLayer.pixels` (1.9), source-of-truth for reactive pixel inputs and for `SvgImageLayers.tsx`'s
  rendering.
- **Persistence today**: none directly, though `'shapesBackground'`/`'imageProcessingBackground'`
  localStorage keys cache a rendered PNG snapshot (not the layer data itself) so the Image
  Processing page can overlay the Shapes page's current canvas as a background reference image.
- **Identity**: `id: string` via the shared `uid()` helper (`` `il_${++_uid}_${Date.now()}` `` in
  `useImageLayers.ts`) — monotonic within a session, not globally stable, resets on reload.

### 1.11 Presets (smart shape presets — `localStorage`)

- **Frontend only**: `Preset = { id: string, name: string, shapeName: string, args: Record<string,
  unknown>, modes?: Record<string, ParamMode> }` (`SmartShapeForm.tsx`), persisted as an array under
  `localStorage['smart-shape-presets']` (`PRESETS_KEY`). This — along with `ChainModulesPanel.tsx`'s
  `SavedModule[]` (1.3) — is the closest thing to real, deliberately-named, user-persisted data in
  the entire app today, and should map directly onto a future `presets` table (`id`, `name`,
  `shape_name` FK/enum, `args` JSON, `modes` JSON).
- **Relationships**: `shapeName` → a registered smart-shape key (1.2); `args`/`modes` mirror what a
  `ShapeOriginData{type:'smart'}` would hold.
- **Identity**: `id` — generation scheme not confirmed from this read (worth checking
  `SmartShapeForm.tsx`'s preset-save call site if this becomes a real migration target); likely
  timestamp/random like `SavedModule.id`.

### 1.12 Undo/redo actions (`UndoableAction`)

- **Frontend only**: `UndoableAction = { label, undo(): void, redo(): void, discard?(): void }`
  (`types.ts`) — used by `P_Shapes.tsx`'s main undo stack. Deliberately **not** a `{type, data}`
  record but a pair of closures built at the moment the action happens (explicitly chosen, per the
  type's own doc comment, to avoid the drift bugs a central replay dispatcher had before). A second,
  structurally different action-union exists per layer-hook (`LayerAction` in
  `useUnifiedLayers.ts`, `ImgAction` in `useImageLayers.ts`) — three independent undo systems in
  total across the app (main shape undo, unified-layers undo, image-layers undo).
- **Not a persistence candidate**: closures can't be serialized (JS functions aren't data), and
  undo history isn't something users expect to survive a reload/across devices — this is the one
  entry in this document that should explicitly **not** get a DB table. Worth noting only because a
  future rewrite to a `{type, data}`-based undo model (which *could* be made serializable) would be
  a prerequisite if "persist undo history" is ever wanted — not needed otherwise.

### 1.13 Text shapes

- **Frontend**: a distinct `ShapeOriginData` variant: `{ type: 'text', textParams: TextShapeParams
  }`. `TextShapeParams = { text: string, fontUrl: string, fontSize: number, letterSpacing: number
  }` (`types.ts`). Built client-side only, via `opentype.js` (`TextToolPanel.tsx`,
  `textToPathD`/`svgPathDToRings` converting a font's vector outline into `ShapeRings`) — **no
  backend involvement at all**, unlike every other origin type. `FONT_PRESETS` (label+URL pairs
  pointing at jsDelivr-hosted WOFF fonts) is a small, hardcoded (not user-editable/persisted) data
  set worth flagging — if custom font uploads are ever added, that's a new persisted-asset type.
- **Backend**: no equivalent class — text shapes reach the backend, if at all, only as already-
  built `rings` (i.e. as an opaque dumb shape) once inserted, since `origin.type === 'text'` isn't
  one of the recipe types any backend model knows how to rebuild from.
- **Relationships**: none beyond being a `ShapeRecord.origin` variant like smart/module/line.
- **Persistence today**: none.
- **Identity**: none beyond the owning `ShapeRecord.id`.

### 1.14 Line shapes (`origin.type === 'line'`)

Called out because it's a fourth `ShapeOriginData` variant, not covered by the user's original
list. `{ type: 'line', lineParams: Record<string, unknown> }` — `lineParams` is really
`LinePenOptions` (defined in `components/P_Shapes/utils/line-polygon.ts`) but kept as an untyped
`Record` in `types.ts` specifically to avoid a circular import (documented inline in `types.ts`).
Per a `ROADMAP.md` "new" item, true one-way lines (laser-cutting paths, not closed polygons) are
meant to become real Shapely `LineString`s rather than closed rings — flagged there as "a real
data-model addition (new shape kind, new SVG rendering, new backend serialization)," i.e. this type
is mid-flight/about to change shape, worth deferring schema commitment on it specifically.

- **Persistence today**: none.
- **Identity**: none beyond the owning `ShapeRecord.id`.

### 1.15 Shape operations vocabulary (`SHAPE_OPERATIONS`)

Not an instance-level data type, but worth flagging as a *reference/lookup* type a DB schema would
need: `api/py_patterns/models/shape_operations.py`'s `SHAPE_OPERATIONS` dict is the fixed
vocabulary of valid `ShapeModule.operation` string values (`rotate`, `scale`, `skew`, `mirror`,
`translate`, `affine_transform`, `simplify`, `buffer`, `unary_union`, `convex_hull`, `envelope`,
`intersection`, `union`, `difference`, `symmetric_difference`, `buffer_steps`,
`buffered_envelope_steps`, `select_by_index`, `ext_MultiPolygon`, plus `interpolate_poly.py`'s
`densify_polygon`/`densify_smart`/`generate_skeleton_guess`/`interpolate_poly`/
`remove_collinear_points`). A relational schema would likely want this as a lookup/enum table (or a
CHECK constraint) rather than a free string column, given `ShapeModule.operation` is presently just
`str`.

---

## 2. Relationship map

Prose/tree form — arrows read "references" / "contains."

```
ShapesLayerMeta (layer) ──┬─→ ShapeRecord[] (shapesPerLayer[layer.id])   [convention-based FK, not a real one]
                           └─→ (as PatternModule output target, via output_layer_assignment)

ImageLayerEntry (layer) ──→ InputLayer.pixels (per-request snapshot, for reactive "pixel" inputs)

ShapeRecord
  ├─ id, layerId → ShapesLayerMeta.id
  ├─ shapeInstance → ShapeRings (the only always-present geometry)
  └─ origin (optional recipe) ─┬─ {type:'smart'}  → shapeName (SmartShape registry key) + args
                                 ├─ {type:'module'} → ShapeModuleData (recursive) + ChainNodeData (editor shadow)
                                 ├─ {type:'text'}   → TextShapeParams (opentype.js-only, no backend twin)
                                 └─ {type:'line'}   → LinePenOptions (about to become a true LineString)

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
     Calculation tokens may (once the 0.8/#4 stub is implemented) reference Randomizer/ReactiveInput
     values by nesting them as token values.

Lattice (no persisted object — pure function output)
  └─ generator(params) → list[list[list[Polygon]]] (row → col-group → cell), consumed only by:

PatternModule
  ├─ lattice → raw cell-grid (see above; not a stored Lattice reference)
  ├─ face_elements: dict[label, ShapeModule | SmartShape | Polygon] ← cycled via face_element_repetition
  ├─ input_layers: dict[label, InputLayer]
  ├─ output_layers: [(shapes-layer id, LAB color)] ← output_layer_assignment (from frontend outputLayers[])
  └─ build() → per-cell built geometry → re-inserted into a ShapesLayerMeta's ShapesDict as new
      ShapeRecord objects (today: apparently without origin re-attached — see 1.5's note on 2.46)

Context (backend, per-build-request only)
  ├─ input_lookup: dict[(path, input_index) → resolved value]   ← the ❓0.8 collision bug lives here
  ├─ prebuild / inputs / input_groups / randomizer_id_to_seed
  └─ threaded through every SmartShape.build() / ShapeModule.build() / PatternModule.build() call

Presets (localStorage 'smart-shape-presets')
  └─ shapeName → SmartShape registry key; args/modes mirror ShapeOriginData{type:'smart'}

SavedModule (localStorage 'shape-modules-saved')
  └─ chain: ChainNodeData → convertible to ShapeModuleData via chainNodeToShapeModule()

UndoableAction / LayerAction / ImgAction — three independent, non-persisted closure/record stacks,
  scoped to P_Shapes.tsx's main shape state, useUnifiedLayers.ts, and useImageLayers.ts respectively.
```

---

## 3. Gaps found

- **Layer↔shapes isn't a real relationship, it's a convention.** `ShapeRecord.layerId` and the
  separate `shapesPerLayer` dict (keyed independently in `P_Shapes.tsx`) both have to agree; nothing
  enforces it. A relational schema should make `shapes.layer_id` an actual FK and drop the second
  keyed structure.
- **Two independent chain-editing representations** (`ShapeModuleData` for execution,
  `ChainNodeData` for editing) joined by an explicitly lossy converter
  (`shapeModuleToChainNode`/`chainNodeToShapeModule` in `shapeModule.ts`). A DB-backed model should
  pick one canonical shape (probably closer to `ChainNodeData`, since it's richer — has
  `paramModes` — and is what the UI actually edits) and derive the other on demand instead of
  storing both.
- **Two independent image-layer implementations that have drifted** (`hooks/useImageLayers.ts` vs
  `hooks/useUnifiedLayers.ts`) — different field sets (`anchor`/`zoom` vs
  `svgX/svgY/svgW/svgH` per the existing `ROADMAP.md` note), different undo systems. Needs
  reconciling before either becomes a DB-backed `image_layers` table, or the schema will inherit the
  drift.
- **`PatternModule` has the best id scheme in the codebase (`uuid.uuid4()`-backed `id`) but it's
  thrown away** — never round-tripped to the frontend as a stable handle, so a "pattern" is
  currently a one-shot action, not a re-runnable/editable saved object, despite the backend class
  being structurally ready for that. This is probably the single highest-value near-term change if
  moving toward persistence: start returning and storing `PatternModule.id` so a created pattern is
  addressable.
- **`ReactiveInput` resolution keys are under-specified** (`(path, input_index)`, no cell index) —
  this is a live, already-diagnosed bug (`❓0.8` in `ROADMAP.md`), but it's also directly a schema
  question: any future "resolved reactive value" table needs a `(shape_module_path, input_index,
  cell_index)` composite key, not the two-part key used in-memory today.
- **`Randomizer`/`ReactiveInput`/`Calculation` are values, not entities** — they have no id, live
  embedded wherever a param accepts one, and (per the roadmap's answered sub-question 3) seed
  authority is meant to shift onto the *owning shape* rather than staying on these value types. A
  relational design should probably keep them as embedded JSON on the owning shape/module row
  rather than as separate tables with foreign keys, unless nested-value referencing (the "new"
  roadmap item about calc referencing another shape's seed) ends up needing real cross-references.
- **Text shapes have no backend representation at all** — every other origin type has a Python
  counterpart that can rebuild geometry from the recipe; text shapes are baked to `rings` client-
  side via `opentype.js` and, once inserted, are indistinguishable from a dumb shape to the backend.
  If text shapes need to be DB-persisted with their recipe intact (font/size/spacing, not just
  baked geometry), that's new backend surface, not just a new table.
  `FONT_PRESETS` is currently a hardcoded array — if custom font upload/hosting is ever added,
  that's a new asset type with its own storage concerns (font file blobs).
- **Line shapes are explicitly mid-migration** — currently closed-polygon-shaped `lineParams`,
  slated to become true Shapely `LineString`s per an already-answered roadmap item ("well you are
  right in py it needs to be a LineString. Go ahead and implement it."). Worth deferring persistence
  schema for this type until that migration lands, or the schema will need a second migration
  immediately after.
- **Three independent undo/redo stacks** (main shape undo in `P_Shapes.tsx`, `useUnifiedLayers.ts`,
  `useImageLayers.ts`) — confirmed not persistence candidates (1.12), but flagging that any future
  "projects" container (see below) will need to decide whether it resets/discards all three on
  project load, since none of them are designed to be portable across a save/load boundary today.
- **`InputLayer` and `ShapesLayerMeta`/`ImageLayerEntry` overlap in purpose but don't share a type**
  — both represent "a layer of data used by pattern generation," but `InputLayer` is backend-only,
  rebuilt fresh per request from whatever `ImageLayerEntry.pixels` currently holds, with its own
  `id`/`anchor`/`resolution` fields not present on the frontend type. Not necessarily wrong (they
  serve different points in the pipeline) but worth deciding whether a persisted `input_layers`
  table should exist at all, or whether it's always derived on-demand from a persisted
  `image_layers` row.
- **`SHAPE_OPERATIONS`, smart-shape generator keys, and lattice generator keys are all
  free-string-keyed registries**, not enumerated/versioned anywhere machine-readable beyond the
  Python dict/function-map definitions themselves. A DB schema referencing these (e.g.
  `shape_modules.operation`, `smart_shapes.func`) needs to either treat them as free text (accepting
  that a typo or a renamed/removed generator silently orphans rows) or introduce an actual lookup
  table synced from the registries — worth an explicit decision rather than defaulting to free text.
- **`Preset.id` and `SavedModule.id` generation isn't collision-safe** (`Date.now().toString()` for
  `SavedModule`, unconfirmed but likely similar for `Preset`) — fine for single-user localStorage,
  not fine as a DB primary key once multiple saves can race (e.g. multi-tab).

---

## 4. Future speculative types (NOT scoped for this data-structures deep dive)

Flagged for later, not investigated in depth here:

- **Projects** — the user's own suggestion: a top-level container owning everything else (layers,
  shapes, patterns, presets, saved chains). Nothing in the current code models this at all — no
  "project" concept, ID, or save/load boundary exists anywhere in frontend or backend today. This
  would be the natural root table in a real schema (`projects` 1—* `layers` 1—* `shapes`, etc.),
  and resolves the "everything lives in one global React state / one global localStorage namespace"
  problem this whole document keeps running into (no scoping unit for "which project do these
  presets/chains/patterns belong to").
- **Users/accounts** — only relevant if this ever goes multi-user/multi-device; today there is
  exactly one implicit user (the browser's localStorage). Worth flagging only because a `projects`
  table's natural foreign key (`owner_id`) implies this eventually, not because there's any current
  code to anchor it to.
- **Asset storage (fonts, source images)** — currently fonts are hardcoded CDN URLs
  (`FONT_PRESETS`) and source images are transient `ImageData`/data-URL blobs in React state; if
  projects need to be portable/shareable, both become real "uploaded asset" persistence concerns
  (blob storage + a `project_assets` table), not just rows referencing existing in-memory data.

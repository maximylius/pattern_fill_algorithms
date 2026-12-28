# Backend (api/)

Flask app in `api.py`, run via `npm run api` (or `npm run start`) from `react-with-flask/`. Uses Shapely for all geometry; polygons cross the wire as nested coordinate lists (`geom_to_coords` / `rings_to_polygon` in `api.py`), scaled by `SHAPE_SCALE`.

## api.py + routes/ — thin route layer
`api.py` is only the app/CORS setup, Blueprint registration, soft-delete sweep, 5xx log hook, lattice warm-up and `__main__`. Routes live in `routes/` as Blueprints: `image.py`, `height_layers.py`, `mesh.py` (mesh-wrap + `/api/mesh-boolean`), `shapes.py`, `smart_shapes_lattice.py`, `chain_pattern.py`, `persistence.py`. Shared helpers (`apply_classes`, `geom_to_coords`, channel/penalty/reference registries, chain-node conversion, log helpers) live in `routes/_shared.py` — route modules import from there, never from `api.api` (import cycle). `api.py` re-exports the names `channels.py` and tests import via `api.api`. The channel registry (`_current_channels_registry`) is module state in `_shared.py`: read it as `_shared._current_channels_registry`, never `from ... import` it (stale binding).

`/api/mesh-boolean` = exact union/subtract/intersect via `mesh_prep.boolean_op` (trimesh + manifold3d); the 3D editor's Union/Subtract/Intersect use it, falling back to client-side `three-bvh-csg` only if it fails.

Routes mostly: parse request JSON → build Shapely geometry / call into `py_patterns` → serialize back with `geom_to_coords`/`scale_coords`. Business logic belongs in `py_patterns`, not in route bodies — if a route is doing real geometry work inline, that's a sign it should move.

Key routes: `/api/load-interface/smart-shapes/generate` (build one smart shape), `/api/reroll` (batch re-roll randomizers), `/api/load-interface/lattice-elements/generate` (single lattice cell), `/api/chain/execute` (evaluate a shape-module operation chain — see `_chain_node_to_module_data`, mirrors the frontend's `chainNodeToShapeModule()` in `shapeModule.ts`), `/api/create-pattern` (project face elements into lattice cells via `PatternModule`; `lattice` is a RECIPE `{name, args, row_index, col_index, el_index}` built by `smart_shapes_lattice.py::build_lattice_geometry`, shared with the lattice-generate route — `args.anchor_x/anchor_y/scale` are the placement, cell positions are derived; no lattice shape is inserted), `/api/resolve-color-binding` (Color Fill's Dynamic mode — resolve ONE `ChannelBinding`-or-hex to a single hex color, no shape/grouping context at all; reuses `channels.py::_resolve_color_binding_spec`, the same per-binding resolution `resolve_group_color_rule` already does per group key — see that section below for the shared gradient/easing logic), `/api/project-2d-layer/prepare` (Phase A of the 3D editor's 3D<->2D vector-projection round-trip — see `vector_3d_projection.py` below).

## py_patterns/ — the actual pattern-generation library
- `models/` — core data model: `SmartShape`, `ShapeModule` (operation chains), `PatternModule` (lattice projection), `Context`, `Randomizer`, `ReactiveInput`, `channels.py` (Channel/ChannelBinding — see ROADMAP #41), `shape_operations.py` (Shapely op wrappers, `ext_*` functions — always go through these, not raw Shapely, so behavior stays consistent with the frontend contract). `seed_plan.py` — pure, deterministic per-cell seed pre-assignment (`random.Random(pattern.seed)`, never mutates global `np.random` state); `PatternModule.build()` computes this once up front instead of drawing per-cell seeds sequentially off the shared global RNG stream, and `channels.resolve_optimizing_channel`/`inputs.OptimizingInput.optimize` both reseed to the SAME pre-assigned value before every trial build so trials within one optimizing resolve are comparable. A face element's own explicit seed (`_seed_user_set`) always wins over anything derived here; an unseeded face element reuses its own natural seed only on its resolved "home" cell (`PatternModule._ref_cell_index[fe_id]` — NOT assumed to be flat index 0).
- **Structural grouping (Phase 3 of the color/optimization architecture; design-corrected after
  Phase 5 to fix a real usability bug -- see below):** `circle_rays.py`/`circle_sectors.py`
  (the shapes with their own `meld` param -- `circle_segments.py` used to be a third but was
  deleted as a redundant special case of `circle_sectors(n=1, ...)`; a compat shim in
  `func_interface.py` keeps old persisted `'Circle Segments'` shapes resolving) ALWAYS return
  `smart_shapes/smart_shape_helpers.py::GroupedGeom(geom, group_by, group_keys)` from their
  assembly loop now, never a bare `MultiPolygon` — `group_keys` is index-aligned with
  `geom.geoms`, one tuple per polygon (e.g. `(ring_idx, element_idx)`). `meld` is NOT a gate on
  whether grouping exists any more (it used to be: `meld=False` was a precondition for a
  `GroupedGeom` to come back at all, which meant meld=True builds had no per-part group info and
  the frontend could offer no Explode/per-group-color UI on the common meld=True default).
  `meld` now purely controls FUSION: `smart_shape_helpers.py::assemble_grouped(parts, group_by,
  group_keys, meld)` is the single place every one of these three shapes' final assembly line goes
  through. It's a union-find/connected-components pass over the structural parts: two parts are
  "adjacent" (`_shares_seam`) when they overlap in area or share a positive-length boundary
  segment -- NOT merely a single touching point, which matters concretely here because every
  sector/ray in circle_sectors/circle_rays shares the same center apex vertex, so naive
  `.intersects()`/`.touches()` would wrongly fuse almost every part the moment `meld=True`. Each
  connected component with >1 member gets `unary_union`'d into one polygon under a *compound* key
  (a tuple of the fused parts' original keys, e.g. `((0,0), (0,1))`); a singleton component (touches
  nothing) keeps its exact original geometry object and singleton key. Consequence: whenever no two
  parts in a build actually touch/overlap (the common case for a shape with real gaps between
  parts), `meld=True` and `meld=False` produce IDENTICAL output -- same parts, same order, same
  keys -- exactly the design correction's goal ("meld should not be a gate... I want the melt
  result and the non melt result to be exactly the same" when there's nothing to actually fuse).
  `return_groups` (the old opt-in flag) is kept on all three signatures and on `SmartShape.build()`
  only as an accepted-but-ignored legacy no-op param -- grep found exactly one caller passing it
  explicitly (the test file), so removing the plumbing was low-risk, but the param itself stays so
  no old caller hits a `TypeError`. `GroupedGeom` also gained a `__getattr__` that proxies to
  `.geom` (so old `.area`/`.bounds`-style call sites keep working) -- this does NOT make
  `isinstance(x, (Polygon, MultiPolygon))` checks pass; the only such checks in the repo
  (`api.py`'s split_result filter, `geom_validate.py`, `lattice_projections.py`) don't sit
  downstream of these three shapes, so this was judged safe, but any NEW isinstance dispatch
  against their output must handle `GroupedGeom` explicitly. `apply_geom_transforms`/
  `apply_linear_cuts` in `smart_shape_helpers.py` are grouping-aware (affine ops map over the whole
  `.geom` via `_grouped_map_geom`; buffer goes through a SEPARATE `_buffer_grouped` instead, since
  buffer is not affine and can change part topology -- it buffers each structural part
  independently first to keep `group_keys` aligned, then re-runs `assemble_grouped` over the
  buffered parts so a buffer growing two originally-separate parts until they touch gets fused
  exactly like two parts that already touched; `geom_helpers/meld.py::buffer_respecting_meld` is
  still used verbatim for plain, non-grouped geometry). `shape_operations.py::ext_select_group`
  (registered as `SHAPE_OPERATIONS['select_group']`) selects a `MultiPolygon`'s parts by flat
  0-based `.geoms` position; `resolve_group_selection` (below) is what maps a semantic key to
  those positions, including matching a compound/fused key by ANY of its constituents. Also: a
  chain node's multi-shape input now folds into `group` (unmelded `MultiPolygon`) instead of
  `union` by default (`api.py::_chain_node_to_module_data`).
- **Semantic group selection (Phase 4, additive on top of Phase 3):** `models/shape_operations.py
  ::resolve_group_selection(group_keys, group_by, selection)` (right after `ext_select_group`) is
  the pure function that resolves a semantic wire-format selection —
  `{"groupBy": [...], "keys": [[...], ...]}`, `groupBy` a subset/order of the shape's own
  `group_by`, `keys` a list of (partial) tuples OR'd together — to the flat `indices` list
  `ext_select_group` expects. Tests: `tests/test_group_selection.py`. `SmartShape.build()` gained a
  `return_groups: bool = False` param (introspects the target generator's signature for a
  `return_groups` param rather than hardcoding shape names); when honored, it stashes
  `self.group_by`/`self.group_keys` off the `GroupedGeom` and still returns plain geometry, so every
  pre-existing caller is unaffected. `/api/load-interface/smart-shapes/generate` passes
  `return_groups=True` whenever the shape's own `meld` arg is `False`, and includes a `"grouping":
  {"groupBy": [...], "groupKeys": [...]}` field in the JSON response when the generator supports it.
  `api.py::_shape_module_data_to_py` resolves a `select_group` chain node's `groupSelection` kwarg
  (alternative to raw `indices`) the same way, when its primary input is a bare (unbuilt)
  `SmartShape` — KNOWN LIMITATION: it builds that SmartShape eagerly, with a throwaway `Context`,
  purely to read `.group_keys`, before reusing the resulting concrete geometry — fine for a
  deterministic/concrete shape, but a Randomizer/ReactiveInput-bearing grouped input resolves
  independently of the real chain Context this way (flagged in ROADMAP.md for whoever needs grouped
  shapes to stay reactive upstream of `select_group`).
- **Color as a channel-driven per-group value (Phase 5, additive on top of Phase 3/4):**
  `models/channels.py` gained `ManualColorChannel` (kind `'manual_color'` — a color-typed sibling
  of `ManualChannel`, kept separate since `ManualChannel.value`/min/max stay explicitly
  float-typed) and `resolve_group_color_rule(rule, group_by, group_keys, channels_by_id,
  context=None, previous=None) -> dict[tuple, str]`. `rule` is a wire dict `{"groupBy": [...],
  "perKeyBindings": {jsonkey: bindingSpec}, "defaultBinding": bindingSpec}` — each `bindingSpec`
  either a plain hex string (Static, no channel) or a `ChannelBinding` wire dict (reused via
  `channel_binding_from_dict`); a group key with no entry of its own falls back to
  `defaultBinding`. Any resolution failure (dangling `channelId`, etc) falls back to `previous`'s
  last-known color for that key, then to flat gray `#808080` — never blank/error. Every
  non-Static/non-`manual_color` channel kind resolves its float via a two-color GRADIENT
  (`_resolve_color_binding_spec`'s `gradientFrom`/`gradientTo` hex fields on the binding wire dict,
  default black->white, `t` normalized against the binding's own `easing_kwargs.lowerbound`/
  `upperbound`, plain RGB lerp via `_lerp_hex_color`) — this REPLACED an earlier hue-wheel
  placeholder (arbitrary HLS hue rotation, no user control over which colors resulted); see the
  Group-color UI phase entry below for the frontend side. Wired into
  `/api/load-interface/smart-shapes/generate`: a request body carrying `group_color_rule` (plus
  optional `previous_resolved_colors`) gets a `resolvedColors` field (`{json.dumps(list(key)):
  hex}`) in the response, resolved against the SAME `_current_channels_registry` the request's own
  `channels` dict already populates. Persistence: `smart_shapes` table gained
  `group_color_rule_json`/`resolved_colors_json` (`db/migrations/0008_smart_shape_group_colors.sql`)
  — `save_smart_shape`/`get_smart_shape` (`db/persistence.py`) thread both through; this also
  surfaced that `smart_shapes` rows never persisted `grouping`/`styleOverride` at all before this
  pass (frontend-side gap, not touched here). Tests:
  `py_patterns/tests/test_group_color_rule.py`.
- **Optimizer engine (upgrade on top of Phase 5/ROADMAP #41):** `models/channels.py`'s
  `resolve_optimizing_channel` and `models/inputs.py`'s `OptimizingInput.optimize` both now use
  `scipy.optimize.differential_evolution` instead of a blind `max_iter`-draws bounded random
  search — `channel.max_iter` is converted to DE's own `maxiter` (`max(1, max_iter // (popsize *
  dim))`, `popsize=15`) and DE's own `seed` is set from the same per-cell deterministic seed plan
  (`pattern.trial_reseed_for_cell`) already used to reseed the ambient RNG before every trial
  build — that reseeding is untouched. A new `OptimizerRange.wall_clock_budget` (seconds,
  optional) is honored via a DE `callback` that returns `True` (graceful early stop, keeps the
  best-found-so-far result) once elapsed time exceeds it — DE has no native timeout param. `mode`
  (`minimize`/`maximize`/`min_abs_diff`) handling is unchanged, just applied as the function DE
  itself calls. `OptimizingChannel` split into `OptimizerRange` (search domain: `bounds` —
  `tuple[float,float]` today, schema also accepts `list[tuple[float,float]]` for a future joint
  multi-param search with no real caller yet — plus `max_iter`/`wall_clock_budget`/`mode`) and
  `PenaltyFun` (a reusable, ID-referenceable scoring term: a Calc-style SAFE_FUNCTIONS-sandboxed
  `expr` over `_measure_quantities`'s named quantities, a `weight`, and `uses: {local_name:
  other_penalty_fun_id}` letting several PenaltyFuns combine into one composite score by
  referencing each other's own weighted value as an ordinary variable — the same safe-eval idea
  `Calculation`/`SeqCalc` already use, generalized to sibling PenaltyFuns). Plain
  `objective_expr` strings still work exactly as before (a `PenaltyFun` with empty `uses` is
  precisely that mechanism) — additive, not a breaking rewrite. `OptimizerRange.penalty_fun_id`
  (new, optional) references a `PenaltyFun` by id through a new module-level registry in
  channels.py (`_current_penalty_funs_registry`/`set_current_penalty_funs_registry`, mirroring
  `api.py`'s existing `_current_channels_registry` pattern), populated per-request from a new
  `penalty_funs` dict alongside `channels` (wired into the same 4 route call sites that already
  call `set_current_channels_registry`, via `api.py::set_current_penalty_funs_registry_from_request`).
  `OptimizingChannel` is kept as a plain alias of `OptimizerRange` (`kind='optimizing'` is what
  every dispatch path keys off, not the Python class name) and `resolve_optimizing_channel`'s
  external signature is byte-for-byte unchanged, so `ChannelBinding.resolve()` and
  `pattern_module.py::_resolve_input_group` needed zero changes. Also new: a SEPARATE, pure entry
  point `resolve_discrete_assignment(cost_matrix) -> list[int]` (Hungarian algorithm via
  `scipy.optimize.linear_sum_assignment`) for exact N-slot/N-candidate assignment (e.g.
  distinct-color group assignment). Tests: `py_patterns/tests/test_optimizer_engine.py`.
- **`exact_assignment` group-color mode (wires `resolve_discrete_assignment` into
  `resolve_group_color_rule`, follow-on to Phase 5/optimizer-engine above):** a `GroupColorRule`
  wire dict now has a second shape, selected by `rule.get('mode') == 'exact_assignment'`:
  `{"mode": "exact_assignment", "groupBy": [...], "candidateColors": ["#...", ...],
  "targetColors": {jsonkey: hex} (optional)}` — no `perKeyBindings`/`defaultBinding` in this mode.
  `resolve_group_color_rule` projects `group_keys` onto `groupBy` (same convention as the default
  mode), collects the DISTINCT projected sub-keys (first-seen order) as assignment "slots", and
  calls `resolve_discrete_assignment` on an NxM cost matrix (N slots x M `candidateColors`) built by
  `_exact_assignment_cost`:
  - **Real cost** when `targetColors` gives a slot's own target hex: LAB perceptual distance
    (`pixel_transformer.hex_to_lab`, the same LAB machinery `PatternModule.fit_colors_to_layers`
    already uses for "which output color best matches this image area") between that target and
    each candidate.
  - **Placeholder cost** otherwise (which is EVERY caller today — `/api/load-interface/
    smart-shapes/generate`'s `group_color_rule` request field carries no `targetColors`, and
    nothing upstream samples a reference image per group key to produce one): a deterministic
    index-distance (`|i - j| mod M`) that just spreads candidates across slots in order, with no
    real "how well does this color fit this group" signal behind it. Making this real end-to-end
    needs a caller that samples a reference image (or some other per-key target-color signal) and
    passes it in as `targetColors` — nothing in `api.py` does that yet.
  N > M (more slots than candidates) cycles `candidateColors` up to N via
  `param_preparation.cycle_list` before building the cost matrix (same "not enough values, repeat"
  convention `cycle_list` is used for elsewhere); N < M leaves the unused candidates alone
  (`linear_sum_assignment` handles the rectangular matrix natively). Empty `candidateColors` (or no
  slots) falls back through the same `previous` / flat-gray chain as the default mode. Tests:
  `test_group_color_rule.py::TestExactAssignmentMode` (N==M exact match against known targets, N>M
  cycling, no-candidates fallback, placeholder-cost-only case).
- `smart_shapes/` — individual parametric shape generators (circle_rays, ngon, circle_sectors, ...). Each is registered via `func_interface.get_smart_shapes_function_map()` — a new shape module must be added there to be reachable from the frontend. (`circle_segments` was deleted — redundant with `circle_sectors(n=1, ...)`; see the Structural grouping note above and `func_interface.py`'s `_create_circle_segments_compat` for the backward-compat shim keeping old persisted shapes resolvable.)
- `lattices/` — lattice/grid generators (hex, quad, triangle, cairo, octa_sq, spiral variants). Registered via `func_interface.get_lattice_function_map()`.
- Smart-shape conventions: curve families are one generator each in `smart_shapes/curves.py` (shared sampling/cleanup helpers at its top; a family/mode switch inside ONE generator is only used for `Circle Cluster`'s `mode`). A parameter that only matters for some value of another is tagged `AppliesWhen('mode', (...))` from `smart_shape_helpers.py` inside its `Annotated[...]`; the form (`SmartShapeForm.tsx`, `appliesWhenOf`) hides it otherwise. A numeric `seed` kwarg seeds numpy's global stream in `apply_on_params` BEFORE randomizers resolve, so unseeded randomizers are reproducible from the shape seed. Frontend counterpart: `react-with-flask/src/components/P_Shapes/SmartShape/shapePresets.ts` (presets, generalization graph, browse aliases).
- `geom_helpers/` — shared geometry utilities (smoothing, scaling, validation, curve mods) used across smart_shapes/lattices — check for an existing helper before writing new geometry math.
- `pixel_transformer.py`, `interpolate_poly.py`, `progress_easing.py`, `pattern_fill_value.py`, `pattern_3d_projection_pipeline.py` — standalone, mostly independent pipelines (image scoring, polygon resampling, easing curves). `pattern_3d_projection_pipeline.py` specifically is the user's own early idea sketch for 2D-pattern-onto-3D-mesh projection (pyrender/trimesh, ID-color-render-then-vectorize) — not wired into any route, has a known syntax error, deliberately left untouched.
- `vector_3d_projection.py` — the REAL, from-scratch implementation of the 3D<->2D vector-projection round-trip for the react-with-flask 3D editor (see `react-with-flask/ROADMAP_R3F.md`'s "3D→2D round-trip" section for full phasing). Borrows the ID-color-render-then-vectorize idea from `pattern_3d_projection_pipeline.py` above but works against this app's actual mesh/camera data (a glTF exported client-side from the 3D editor's Three.js scene, decoded via `trimesh`) rather than that sketch's synthetic test data. `OrthoDecalCamera` replicates the 3D editor's `<Decal>` orthographic box projection exactly (position/rotation/scale in the target mesh's local space). Phase A (mesh+camera bridge) is done and wired to `/api/project-2d-layer/prepare` in `api.py`; later phases (multi-pass ID rendering for occlusion handling, contour extraction, coordinate remapping) are not started yet.

## func_interface.py
Introspects the above modules (via signature/docstring parsing) to auto-generate the parameter interfaces the frontend renders (`ParameterRenderer.tsx`). New functions in `smart_shapes`/`lattices` become editable in the UI automatically as long as they're registered in the relevant `*_function_map()` and use typed, documented params.

## Conventions
- Any new smart shape / lattice generator: add the function, register it in the matching `func_interface.py` map, and it's live — no route changes needed.
- Keep `SHAPE_SCALE` and coordinate scaling consistent between `api.py` and the frontend's equivalent constant (noted in `api.py`'s comment) if either changes.
- `oldcode/` at repo root holds superseded lattice/shape implementations — reference only, not imported anywhere live.

- **Shape extras (`db/migrations/0010_shape_extras.sql`)**: every shape table (`dumb_shapes`, `smart_shapes`, `lattices`, `shape_modules`) has an `extras_json` bag the frontend owns (style override, background flag, timestamps, group-colour rule levels, skeleton, hide/unlock state); `save_*` take `extras=`, `get_*`/`list_*` return it parsed as `extras`, `save_project_snapshot` threads it through. Project-level state (view, active layer, Color Fill setup, 3D scene, palette) rides in `projects.props_json`.

- **Autosave (`db/migrations/0011_project_autosaves.sql`)**: `project_autosaves(project_id PK, snapshot_json, saved_at)` holds the project's latest autosave as the raw `/api/projects/save` payload (a JSON blob, no per-shape tables, so it can never overwrite the manual version's rows, which are keyed by shape id). `save_autosave`/`get_autosave_info`/`get_autosave_snapshot` (re-keyed to the shape `get_project_snapshot` returns)/`delete_autosave`; `save_project_snapshot` (manual save) and `delete_project` delete it. Routes: `POST/GET /api/projects/<id>/autosave`; `GET /api/projects/<id>` adds `autosave: {saved_at}`. `saved_at` and `projects.updated_at` are UTC text in the same format, so the frontend compares them as strings.
- **Global library (`db/migrations/0012_library_items.sql`)**: `library_items` (id, kind 'shape'|'pattern', name, payload_json — payload owned by the frontend); `save/get/list/delete_library_item` in `db/persistence.py`, routes `/api/library` (GET ?kind=), `/api/library/save`, `/api/library/<id>` (GET/DELETE) in `routes/persistence.py`. No FK to projects: items are the user's, not a project's.
- **Image layers in a request (`input_layers`)**: `{layer_id: {anchor, resolution, dataUrl}}` (+ `image_transform` as 'main_image'), decoded by `routes/_shared.py` `build_input_layers` into `InputLayer`s (decoded pixels cached by data-URL hash) and kept as request state: `set_current_input_layers[_from_request]`, `get_input_layer(id)`, `current_input_layers()` (the from-request setter also clears the request warnings). Read by the pattern's reactive pixel inputs (`PatternModule.input_layers`) and by generators that follow an image: the Voronoi lattice's and the Vein Network shape's `image_layer` param (resolved through each module's `IMAGE_RESOLVER` hook, warnings through `WARN`, both assigned in `func_interface.py` because of the dual module trees). `build_pattern_from_data` keeps the request's layers when its own data carries none (a saved pattern built inside a generate request). Brightness / colour distance of an image come from ONE function, `pixel_transformer.pixel_channel`, and laying an image over a generator's domain is `pixel_transformer.sample_image_channel`: use them for anything new that reads an image. The lattice and smart-shape generate routes return `warnings` (e.g. `missing_image_layer`). Tests: `py_patterns/tests/test_voronoi_lattice.py`.
- **Colour fitting (image under the shape) and colour sources**: a group colour rule may carry `imageFit: {layerId, palette: [hex | {image_layer: id}]}`; `/api/resolve-group-color-rule` then also takes `group_geoms` (one `{exterior, holes}` per group key, in the image layers' coordinates = the shape AS PLACED) and `input_layers`, and `routes/shapes.py::_apply_image_fit` replaces the piece colours: the mean colour of the pixels under each piece (`pixel_transformer.fit_polygon_colors_to_image`) or, with a palette, the entry that fits best (`fit_polygon_colors_to_palette`; fixed colours go through `fit_colors_to_layers`, colour IMAGES are compared per piece in LAB). The generate route ignores `imageFit` (no placement there). A *colour source* is a '#rrggbb' string or `{image_layer: id}`: `pixel_transformer.image_prominence_map(source='brightness'|'color_distance'|'palette_fit', color, palette, background)` turns an image into 'what to respond to' for the Voronoi lattice / pattern and the vein network; the `Voronoi Pattern` shape returns colour groups (`grouped_by_part`; with `background` the area between the cells is part 1).

# Backend (api/)

Flask app in `api.py`, run via `npm run api` (or `npm run start`) from `react-with-flask/`. Uses Shapely for all geometry; polygons cross the wire as nested coordinate lists (`geom_to_coords` / `rings_to_polygon` in `api.py`), scaled by `SHAPE_SCALE`.

## api.py — thin route layer
Routes mostly: parse request JSON → build Shapely geometry / call into `py_patterns` → serialize back with `geom_to_coords`/`scale_coords`. Business logic belongs in `py_patterns`, not in route bodies — if a route is doing real geometry work inline, that's a sign it should move.

Key routes: `/api/load-interface/smart-shapes/generate` (build one smart shape), `/api/reroll` (batch re-roll randomizers), `/api/load-interface/lattice-elements/generate` (single lattice cell), `/api/chain/execute` (evaluate a shape-module operation chain — see `_chain_node_to_module_data`, mirrors the frontend's `chainNodeToShapeModule()` in `shapeModule.ts`), `/api/create-pattern` (project face elements into lattice cells via `PatternModule`).

## py_patterns/ — the actual pattern-generation library
- `models/` — core data model: `SmartShape`, `ShapeModule` (operation chains), `PatternModule` (lattice projection), `Context`, `Randomizer`, `ReactiveInput`, `shape_operations.py` (Shapely op wrappers, `ext_*` functions — always go through these, not raw Shapely, so behavior stays consistent with the frontend contract).
- `smart_shapes/` — individual parametric shape generators (circle_rays, ngon, circle_sectors, circle_segments, ...). Each is registered via `func_interface.get_smart_shapes_function_map()` — a new shape module must be added there to be reachable from the frontend.
- `lattices/` — lattice/grid generators (hex, quad, triangle, cairo, octa_sq, spiral variants). Registered via `func_interface.get_lattice_function_map()`.
- `geom_helpers/` — shared geometry utilities (smoothing, scaling, validation, curve mods) used across smart_shapes/lattices — check for an existing helper before writing new geometry math.
- `pixel_transformer.py`, `interpolate_poly.py`, `progress_easing.py`, `pattern_fill_value.py`, `pattern_3d_projection_pipeline.py` — standalone, mostly independent pipelines (image scoring, polygon resampling, easing curves).

## func_interface.py
Introspects the above modules (via signature/docstring parsing) to auto-generate the parameter interfaces the frontend renders (`ParameterRenderer.tsx`). New functions in `smart_shapes`/`lattices` become editable in the UI automatically as long as they're registered in the relevant `*_function_map()` and use typed, documented params.

## Conventions
- Any new smart shape / lattice generator: add the function, register it in the matching `func_interface.py` map, and it's live — no route changes needed.
- Keep `SHAPE_SCALE` and coordinate scaling consistent between `api.py` and the frontend's equivalent constant (noted in `api.py`'s comment) if either changes.
- `oldcode/` at repo root holds superseded lattice/shape implementations — reference only, not imported anywhere live.

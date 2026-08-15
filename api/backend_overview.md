# Backend function overview

Reference table of backend functions/methods: what they do, and where they're used. For the
architectural picture (how `api.py`, `py_patterns/models/`, `smart_shapes/`, `lattices/` fit
together, and the general conventions), see `api/CLAUDE.md` first — this file doesn't repeat that,
it's the function-level index underneath it.

"No call sites found" means a codebase-wide search (both `api/` and `react-with-flask/src/`) found
only the function's own definition — worth a look before assuming it's load-bearing.

## `py_patterns/geom_helpers/`

### `__init__.py`
Empty (package marker only).

### `thickness.py`
Enforces laser-cutting geometric constraints (minimum wall width / minimum gap) via morphological buffer open/close.

| Function | What it does | Used by |
|---|---|---|
| `enforce_laser_constraints(geometry, min_width, min_clearance, priority_width, join_style)` | Applies buffer-based "closing" (widen-then-shrink) to guarantee minimum wall thickness and/or "opening" (shrink-then-widen) to guarantee minimum clearance, in the chosen priority order. Accepts a single geometry or list. | No call sites found. |

### `geom_validate.py`
Repairs invalid Shapely geometries via a scale-up/precision-snap/`make_valid`/scale-down pipeline.

| Function | What it does | Used by |
|---|---|---|
| `repair_geometries_robust(input_data, scale_factor=10000, grid_size=0.001)` | Scales geometry up from the origin, snaps to a precision grid, runs `make_valid`, scales back down — reduces false invalid-geometry failures from floating-point noise. | No call sites found. |

### `scale.py`
| Function | What it does | Used by |
|---|---|---|
| `scale_rotated(geom, width=1.0, height=1.0, angle=0.0, origin='center')` | Rotates geometry so `angle` aligns with the x-axis, scales `xfact=width, yfact=height`, rotates back — scales along an arbitrary axis instead of only x/y. | No call sites found. |

### `smooth.py`
| Function | What it does | Used by |
|---|---|---|
| `smooth_geom(polygon, simplify_tolerance=0.5, buffer_distance=1.0)` | Repairs invalid input, does a buffer(+d)/buffer(-d) morphological close to smooth zigzags/small gaps, then Douglas-Peucker simplifies. | `api.py` route `POST /api/line/post-process` — final step of the freehand-line cleanup pipeline (after `buffer(0)` + `unary_union`). |

### `curve_modifications.py`
Procedural "wiggly"/hand-drawn line generation and taming; used by the circle-family and `ngon` smart shapes for organic edges.

| Function | What it does | Used by |
|---|---|---|
| `make_wiggly(coords, max_angle=30, step_constrain=15, noise_points=20, smoothing=True, seed=None, max_dist=None)` | Turns a polyline into a jittery/organic version via bounded per-segment random noise (sine-envelope shaped) plus optional B-spline smoothing. | `circle_rays.py`, `circle_sectors.py`, `ngon.py` (wiggly edges); `func_interface.py` (param introspection for the wiggle-params UI). |
| `make_wiggly_param_variants(max_angle=[30], step_constrain=[15], noise_points=[20], smoothing=[True], seed=[None], max_dist=[None])` | Returns a closure `lambda size: [...]` cycling each param list to `size` and zipping into per-edge variant tuples. | `circle_rays.py`, `circle_sectors.py`, `ngon.py`; `func_interface.py` for `GET /api/load-interface/wiggle-params`. |
| `tame_curve(coords, taming_factor=0.5, max_angle_limit=None)` | Blends a jittery curve back toward its straight chord, with optional slope clamping and endpoint-exact error correction. | `circle_rays.py`, `circle_sectors.py`, `ngon.py` — progressive straightening of wiggly edges during self-intersection avoidance. |

## `py_patterns/lattices/`

### `__init__.py`
Empty (package marker only).

### `lattice_projections.py`
Shared geometry-projection library: maps geometries between lattice cells (world↔UV, cell↔cell) via cartesian/homography/radial/mean-value-coordinate/bounds methods. Used by every lattice generator and by `PatternModule` for face-element placement.

| Function | What it does | Used by |
|---|---|---|
| `warp_points(pts, curvature)` | Bends flat (x,y) points onto a circular arc (x=arc-length, y=radial offset). | `quad_lattice.py`, `hex_lattice.py`, `trgl_lattice.py`, `kairo_lattice.py`, `octa_sq_lattice.py` — the shared curvature-warp step in every lattice generator's "global projection curvature" stage (fixed this session to actually be used instead of a duplicated, wrong, spiraling inline formula — see CHANGELOG). |
| `rotate_points(pts, angle_rad, center=(0,0))` | Rotates points about a center. | `quad_lattice.py`, `trgl_lattice.py`, `hex_lattice.py`, `kairo_lattice.py`, `octa_sq_lattice.py` — per-cell rotation in shading/loop code paths. |
| `invert_warp(pts_world, curvature)` | Inverse of `warp_points`. | Internal to `transform_to_cell`. |
| `_normalize_order`, `get_uv_homography`, `get_uv_radial`, `get_uv_mvc`, `get_safe_bounds`, `get_uv_bounds`, `map_uv_to_world_homography`, `map_uv_to_world_generic`, `map_uv_to_bounds` | Internal building blocks for the world↔UV projection methods (homography for quads, radial/MVC for n-gons, bounds fallback). | Internal to `_transform_pts`/`transform_to_cell`. |
| `map_uv_to_world(uv, vertices, proj_meth='auto')` | Dispatcher routing to homography or generic UV→world mapping. | No call sites found — superseded by `_transform_pts`'s own dispatch table. |
| `transform_to_cell(points, target_params, origin_params=None, preserve_rot=False, clip=False, proj_meth='auto')` | Core cell-to-cell transform: normalizes points into UV space (optionally reprojecting from an origin cell), maps into the target cell, applies curvature warp. | `quad_lattice.py`'s shading path. |
| `get_lattice_centroids(params)` | Centroid (UV `(0.5,0.5)` transform) for every cell. | No call sites found. |
| `permute_lattice_vertices(grid_nodes, iterations, weight_range, nrows, ncols)` | Randomly displaces interior mesh vertices via iterative weighted-neighbor averaging (vertex jitter), vectorized. | `quad_lattice.py`, `trgl_lattice.py` directly; `hex_lattice.py`/`kairo_lattice.py`/`octa_sq_lattice.py` implement their own inline jitter loops instead. |
| `get_shading_progress(r, c, nrows, ncols, stype, origin, repeat)` | 0-1 periodic shading value per cell (linear-directional or radial). | `trgl_lattice.py`, `octa_sq_lattice.py` directly; `quad_lattice.py` has its own near-duplicate `get_global_shading_progress` instead (which itself has no call sites — dead code, see below). |
| `_exterior_coords(poly)` | Exterior ring as an (N+1,2) array; falls back to the largest-area part for a `MultiPolygon` (fixed this session — see CHANGELOG, cairo/hex lattice crash). | Internal to `geom_to_uv`/`uv_to_geom`. |
| `_collect_coords`, `_rebuild`, `_flatten`, `_transform_pts`, `_remove_duplicate_coords`, `_apply_to_geom` | Internal helpers for `geom_to_uv`/`uv_to_geom`. | Internal only. |
| `geom_to_uv(geom, cell, proj_meth='auto', preserve_rot=True, clip=False)` | Maps geometry from a lattice cell's world space into `[0,1]^2`. | `models/pattern_module.py` (`self.geom_to_uv`) — normalizes face elements before re-projecting onto lattice cells; reached via `POST /api/create-pattern`. |
| `uv_to_geom(geom_uv, cell, proj_meth='auto')` | Maps geometry from `[0,1]^2` back onto a target cell polygon. | `models/pattern_module.py` (`self.uv_to_geom`) — final step projecting a face element onto each lattice cell; reached via `POST /api/create-pattern`. |

### `quad_lattice.py` — registered as **"Quadrilateral Lattice"**, the flagship/most-used generator
| Function | What it does | Used by |
|---|---|---|
| `create_quad_lattice(...)` | Builds a shared node mesh from per-row/column widths/heights/shear/shift, applies vertex jitter, then either a fast vectorized path or a per-cell shading-gradient path (bilinear width/height via `transform_to_cell`), rotation, curvature warp. | `func_interface.py` → `get_smart_shapes_function_map()`/`get_lattice_function_map()`; reachable via `POST /api/load-interface/smart-shapes/generate` and `POST /api/load-interface/lattice-elements/generate`. |
| `get_global_shading_progress(...)` | Near-duplicate of `lattice_projections.get_shading_progress`. | No call sites found — dead code, superseded by the shared version. |
| `create_uv_stripes`, `periodic_progress`, `cosine_loop`, `triangle_wave`, `map_width` | Internal helpers for the shading-gradient path. | Internal to `create_quad_lattice`, except `create_uv_stripes` (no call sites found). |

### `hex_lattice.py` — registered as **"Hexagon Lattice"**
| Function | What it does | Used by |
|---|---|---|
| `create_hex_lattice(...)` | Vectorized hex-grid generator: hex centers/corners, shared-vertex jitter, per-cell progress scaling, rotation, curvature warp. | Same registration/route pattern as `quad_lattice`. |
| `transform_to_hex_cell_vec`, `extract_hex_corners` | Vectorized UV→world mapping / mesh-corner extraction helpers. | No call sites found (dead). |

### `trgl_lattice.py` — registered as **"Triangle Lattice"**
| Function | What it does | Used by |
|---|---|---|
| `create_trgl_lattice(...)` | Triangular-grid generator with shading stripes (fast vectorized path, or per-cell loop when shading is on), vertex jitter, shear/rotation, curvature warp. | Same registration/route pattern. |
| `transform_to_triangle_cell_vec`, `create_triangle_shading_uv` | UV→world triangle mapping / inset shading-ring UV generation. | Called by `create_trgl_lattice`'s shading loop only. |

### `kairo_lattice.py` — registered as **"Kairo-Pentagon Lattice"**
| Function | What it does | Used by |
|---|---|---|
| `create_kairo_lattice(...)` | Cairo-pentagon tiling: 4 rotated pentagon templates tiled, shared-vertex jitter, apex deformation, per-cell progress, row shear, rotation, curvature warp. | Same registration/route pattern. |
| `transform_to_pentagon_cell`, `create_pentagon_uv` | Per-point pentagon UV→world mapping / pentagon UV boundary generator. | No call sites found (dead). `transform_to_pentagon_cell` also references an undefined `warp_point` (singular) name in a `globals()` check — harmless (always falls through) but worth cleaning up. |

### `octa_sq_lattice.py` — registered as **"Octagon Square Lattice"**
| Function | What it does | Used by |
|---|---|---|
| `create_octa_sq_lattice(...)` | Fully vectorized interleaved octagon+square generator with combinable (add/mul/max/min/mean) linear or radial shading, rotation, curvature warp. | Same registration/route pattern. |
| `make_flow_stripe`, `create_octa_sq_flow_uv`, `create_octa_sq_border_uv`, `make_straight_stripe`, `transform_to_octosquare_cell_vec`, `create_polygon_uv` | Flow-shading / border / straight-stripe UV generators, alternate cell-transform helper. | `create_octa_sq_flow_uv` calls `make_flow_stripe` and `create_polygon_uv` internally; none of these are actually called by `create_octa_sq_lattice` itself or anywhere else — **all dead code**, an unused alternate shading approach. |

### `spiral_quad_lattice.py` — registered as **"Spiral Lattice"**
| Function | What it does | Used by |
|---|---|---|
| `create_spiral_lattice(...)` | Conformal spiral quad-cell lattice: maps (u,v) rectangles through `exp(beta*(u+iv))`. | `func_interface.py` registration; reachable via the same two routes. |
| `make_beta`, `make_breakpoints`, `_tile_weights`, `create_spiral_params`, `transform_spiral_cell` | Internal spiral-grid-layout and cell-mapping helpers. | Internal to `create_spiral_lattice` only. |

### `spiral_hex_lattice.py` — **not registered, dead code**
Not imported by `func_interface.py` at all. Its `create_spiral_hex_lattice(...)` (spiral counterpart to `hex_lattice.py`) and all its helpers (`make_beta`, `make_breakpoints`, `_tile_weights`, `_apply_beta`, `_build_uv_grid`, `create_spiral_hex_lattice_params`, `_hex_cell_to_polygon`) have no call sites anywhere. **This file is also currently broken**: it imports `warp_point`/`rotate_point` (singular) from `lattice_projections.py`, which only defines the plural `warp_points`/`rotate_points` — importing this module would raise `ImportError`.

### `einstein_tile.py` — **not registered, dead code**
`create_einstein_hat_tiling(...)` (aperiodic Einstein "Hat" monotile placement over a hex grid) is not imported by `func_interface.py` and has no call sites. Matches the roadmap's own "lower priority: incorporate einstein_tile.py as a lattice" note — it exists but isn't wired in yet.

---

## Remaining sections (not yet covered — `api.py`, `py_patterns/models/`, `py_patterns/smart_shapes/`, and the top-level `py_patterns/*.py` pipelines)

Left for a follow-up pass — flagging honestly rather than guessing. The sections above
(`geom_helpers/`, `lattices/`) are complete and verified against the actual codebase.

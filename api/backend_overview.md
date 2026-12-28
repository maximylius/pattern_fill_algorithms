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
Procedural "wiggly"/hand-drawn line generation and taming; used by all four circle/ngon smart shapes for organic edges.

| Function | What it does | Used by |
|---|---|---|
| `make_artistic_curve(coords, amplitude=0.05, frequency=0.2, noise_style='organic', smoothness=0.1, anchor_strictness=0.5, seed=None)` | Distorts a polyline into an organic/hand-drawn curve (controlled per-segment noise + smoothing), replacing the older `make_wiggly`. | `circle_rays.py`, `circle_sectors.py`, `ngon.py`, `smart_shape_helpers.py`'s `apply_linear_cuts` (all `edge_wiggle`/`ring_wiggle`/`cut_wiggle` distortion + their `avoid_touch` wild/straight taming loops); `func_interface.py` (param introspection for the wiggle-params UI). |
| `make_artistic_curve_param_variants(amplitude=[0.05], frequency=[0.2], noise_style=['organic'], smoothness=[0.1], anchor_strictness=[0.5], seed=[None])` | Returns a closure `lambda size: [...]` cycling each param list to `size` and zipping into per-edge/per-ring variant dicts (one variant per edge/ring — `cut_wiggle` uses `make_artistic_curve` directly instead, since it's one flat dict applied uniformly, not cycled). | `circle_rays.py`, `circle_sectors.py`, `ngon.py` (`edge_wiggle`/`ring_wiggle` only); `func_interface.py` for `GET /api/load-interface/wiggle-params`. |
| `make_wiggly(coords, max_angle=30, step_constrain=15, noise_points=20, smoothing=True, seed=None, max_dist=None)` / `make_wiggly_param_variants(...)` / `tame_curve(coords, taming_factor=0.5, max_angle_limit=None)` | The legacy wiggle system `make_artistic_curve` replaced. | **No call sites** — dead code, kept in the module but no longer imported anywhere in `smart_shapes/`. |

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

### `kairo_lattice.py` — registered as **"Cairo-Pentagon Lattice"**
| Function | What it does | Used by |
|---|---|---|
| `create_cairo_lattice(...)` | Cairo-pentagon tiling: 4 rotated pentagon templates tiled, shared-vertex jitter, apex deformation, per-cell progress, row shear, rotation, curvature warp. | Same registration/route pattern. |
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

## `py_patterns/` top-level pipeline modules

### `__init__.py`
Empty (package marker only).

### `pattern_fill_value.py`
Converts RGB color-distance into a 0-1 "pattern fill value" (perceptual color-distance → fill-density mapping). Standalone/experimental.

| Function | What it does | Used by |
|---|---|---|
| `calc_color_distance(rgb1, rgb2)` | Approximates perceptual color distance between two RGB tuples (weighted-Euclidean approximation). | No call sites found outside this file (internal to `rgb_to_pattern_fill_value`). |
| `color_distance_to_pattern_fill_value(color_distance, transform, fill_val_floor, fill_val_ceil, plot)` | Maps a color distance to a 0-1 fill value via a sigmoid transform, clamped outside floor/ceiling. References `math.exp` but `math` is never imported (only `numpy.exp`) — a latent bug on some code paths. | No call sites found outside this file. |
| `rgb_to_pattern_fill_value(rgb_pixel, rgb_compare, transform, fill_val_floor, fill_val_ceil, plot)` | Convenience wrapper combining the two functions above. | No call sites found. |

### `create_pixel_fields.py`
Experimental distance-field grid generator (from points/lines) for procedural pixel-art-style fields.

| Function | What it does | Used by |
|---|---|---|
| `dist_to_lines(px, py, p1, p2, segment=True)` | Vectorized point-to-line-segment (or infinite line) distance. | Internal to `create_distance_fields` only. |
| `create_distance_fields(width, height, pixel_size, points, lines, line_segment_dist, default_value, lowerbound, upperbound, dist_metric, dist_decay, plot)` | Builds a 2D/3D pixel grid from distance-to-nearest-point/line, with decay + optional plot. | No call sites found. |
| `add_noise_to_field(field, noise_function)` | Applies a noise function to a field array. | No call sites found. |

### `test_physical_stress.py`
Standalone script demonstrating `sectionproperties`-based structural stress analysis of a Shapely polygon — unrelated to the pattern-fill pipeline (imports a package not used elsewhere in the codebase).

| Function | What it does | Used by |
|---|---|---|
| `shapely_to_section(polygon)` | Converts a Shapely `Polygon` (with holes) into a `sectionproperties` mesh-analysis `Geometry`. | Only called at module level in the same script. |

### `pattern_3d_projection_pipeline.py`
Standalone experimental pipeline (`pyrender`/`trimesh`/`cv2` — unused elsewhere) projecting a 2D pattern onto a 3D mesh via UV mapping and vectorizing the render back to 2D. Entirely self-contained CLI demo (`if __name__ == "__main__"` → `run_demo()`).

All 16 functions here (`make_intrinsic`, `make_extrinsic`, `extrinsic_to_pyrender_pose`, `tag_faces_by_uv`, `tag_faces_by_color`, `apply_id_colors_to_mesh`, `render_id_image`, `render_with_ssaa`, `extract_mask_for_tag`, `mask_to_shapely`, `rescale_to_output_space`, `project_pattern_to_2d`, `make_demo_pattern`, `make_demo_face_tags`, `run_demo`, `export_to_svg`, `export_to_geojson`) have **no call sites outside this file** — the whole module is a self-contained demo, not wired into `api.py` or the frontend.

### `geometry_avoidance.py`
Standalone module (own `AvoidanceConfig` dataclass + demo `__main__`) that nudges a set of "g1" geometries to maintain a minimum gap from fixed "g2" repellers (erode/translate/disappear cost-minimization, optional convex decomposition). **Not imported anywhere else in the codebase.**

| Function | What it does | Used by |
|---|---|---|
| `_is_convex`, `_hertel_mehlhorn`, `_decompose`, `_auto_search_bound`, `_needs_work`, `_erode`, `_translate_away`, `_gap_cost`, `_process_one` | Internal building blocks for the avoidance algorithm (convex decomposition, per-shape cost evaluation). | Internal to `avoid_geometries` only. |
| `avoid_geometries(g1, g2, cfg)` | Public entry point: modifies each `g1` shape to satisfy clearance from `g2` (and optionally other `g1` shapes). | **No call sites anywhere** in `api/` or `react-with-flask/src/` — only self-referenced in its own `__main__` demo. |

### `helpers.py`
| Function | What it does | Used by |
|---|---|---|
| `flatten_n_times(nested_list, n)` | Flattens a nested list by exactly `n` levels. | No call sites found anywhere. |

### `progress_easing.py`
Library of progress/easing transformers (linear, quad, sine, exponential, step, power, bias, elastic, bell) mapping 0-1 progress into a range, collected in `PROGRESS_EASING_FUNCTIONS`. Powers `ReactiveInput` easing and the `/api/load-interface/progress-easing/*`/`/api/progress-easing/values` routes.

| Function | What it does | Used by |
|---|---|---|
| `linear_transformer`, `ease_in_quad`, `ease_out_quad`, `ease_in_out_sine`, `exponential_transformer`, `step_transformer`, `power_transformer`, `bias_transformer`, `elastic_transformer`, `bell_transformer` | Each maps `(progress, lowerbound, upperbound, ...)` to an eased value via its own curve shape. | Each registered in `PROGRESS_EASING_FUNCTIONS`; used by `ReactiveInput.realize()` (`models/inputs.py`) as the selectable `easing_fun`, and exposed via `api.py`'s progress-easing routes (see the per-function tooltip work done this session, `ReactivePicker.tsx`/`EasingPicker.tsx`). |
| `relative_cumsum(vals, weights)` | Relative cumulative sum of `vals`, scaled by cycled `weights`. | No call sites found. |
| `apply_rolling_weights(vals, weights)` | Element-wise multiply by a cycled `weights` array. | No call sites found. |

### `pixel_transformer.py`
Image/pixel-scoring utilities: RGB↔LAB, per-pixel color-distance scoring, zonal statistics (raster-mask aggregation over a Shapely geometry), average cell color, and `fit_colors`-style layer assignment. Central to reactive "pixel" inputs and pattern output-layer color fitting.

| Function | What it does | Used by |
|---|---|---|
| `resize_image`, `pixel_to_np_array` | Image loading/upscaling utilities. | No call sites found (likely interactive/notebook use). |
| `rgb_to_lab(rgb_array)` | sRGB (0-1) → CIELAB. | `PatternModule.__init__`/`build()` (background & layer color conversion), `hex_to_lab`/`fit_colors_to_layers` internally; imported in `api.py` and `models/pattern_module.py`. |
| `hex_to_lab(h)` | Hex color string → LAB. | Internal to `get_pixel_color_score`. |
| `rgb_to_luminance(r, g, b)` | ITU BT.601 luminance (mirrors the frontend's `rgbToGray`). | `PatternModule._resolve_pixel_input()` for reactive pixel inputs. |
| `get_pixel_color_score(img_np, colors, weights, default_sigma, add_noise)` | Per-pixel 0-1 match score against target colors via LAB distance (Gaussian decay). | Referenced by `PatternModule._evaluate_color_score()` — **but called there with an incompatible signature** (`geom`/`pixels=...` vs. the real `img_np`/`colors`/`weights`) — a real bug, only reachable via `OptimizingInput.optimize()`, likely unexercised in practice. |
| `save_score_as_image`, `plot_comparison` | Debug/visualization helpers for the score map. | No call sites found. |
| `_aggregate(vals, statistic)` | mean/sum/max/min/mode over an array. | Internal to `zonal_stats` only. |
| `zonal_stats(geometries, pixels, anchor, resolution, statistic, strategy)` | Statistics of a pixel array within Shapely geometries via rasterio masking (any/all/majority/weighted sub-pixel strategies). | `PatternModule._resolve_pixel_input()`; imported in `api.py`. |
| `calculate_cell_color(polygons, colors)` | Perceptually-correct (gamma-aware) area-weighted average color. | No call sites found. |
| `fit_colors_to_layers(polygons, layer_colors_lab, background_lab, pixels_rgb, anchor, resolution, tile_size, aggregation, penalty_exponent)` | Assigns each polygon to the output layer whose LAB color best matches the underlying image region. | `PatternModule.build()` when `assigning_rule == 'fit_colors'`. |

### `interpolate_poly.py`
Polygon refinement/interpolation: collinear-point removal, densification, corner-preserving smoothing, skeleton-guess generation, and skeleton↔body morphing.

| Function | What it does | Used by |
|---|---|---|
| `remove_collinear_points_np` / `remove_collinear_points` | Vectorized / Shapely-polygon collinear-point cleanup. | `SHAPE_OPERATIONS['remove_collinear_points']`; internal to `densify_polygon`/`densify_smart`. |
| `densify_polygon(poly, points_per_segment, sparse_bias, remove_collinear_first)` | Inserts interpolated points along each edge. | `SHAPE_OPERATIONS['densify_polygon']`; internal fallback for `generate_skeleton_guess`. |
| `densify_smart(poly, iterations, curvature_influence, sharp_corner_threshold, sparse_bias, remove_collinear_first)` | Chaikin-style corner-rounding that preserves sharp corners below a threshold. | `SHAPE_OPERATIONS['densify_smart']`. |
| `generate_skeleton_guess(body, progress, hole_bias, join_style, mitre_limit, resolution, simplify_tolerance, dist_factor)` | Erodes a body polygon inward to guess a "skeleton", with densification fallback if erosion breaks topology. | `SHAPE_OPERATIONS['generate_skeleton_guess']`/`'skeleton_of'`; `ShapeModule.bind_skeleton_guess()`; exposed via `/api/shapes/skeleton`. |
| `interpolate_poly(body, skeleton, progress, join_style, ext_easing, int_easing, ext_max, int_max, silent)` | Morphs a skeleton toward a body polygon at a given progress (separate exterior-growth/interior-shrink handling). | `SHAPE_OPERATIONS['interpolate_poly']`; `ShapeModule.interpolate()`; exposed via `/api/line/post-process`. |

### `param_preparation.py`
Shared parameter-handling decorators used throughout `smart_shapes`/`models` — list cycling, arg coercion/validation, "map over all args" decorator, generic flattener.

| Function | What it does | Used by |
|---|---|---|
| `cycle_list(l, n, t)` | Extends/repeats a list (or wraps a scalar) cyclically to length `n`. | Used across all `smart_shapes/*.py`, `models/pattern_module.py` (`face_element_repetition`), `models/shape_operations.py`. |
| `stretch_list(l, n)` | Extends a list to length `n`, distributing remainder across earlier items instead of pure cycling. | Imported in `smart_shapes/*.py` but **no direct call sites found in current logic** — imported but unused. |
| `validate_input(func)` | Decorator validating/coercing args against type hints. | Imported in `smart_shapes/*.py` but only ever applied as a commented-out `# @validate_input` — currently disabled everywhere. |
| `apply_on_params(func_to_apply)` | Decorator factory applying `func_to_apply` (typically `resolveRandomizer`) to every arg before the wrapped function runs. | `@apply_on_params(resolveRandomizer)` used extensively across `smart_shapes/*.py`, `models/shape_operations.py` (`ext_*`), `models/shape_module.py`, `models/smart_shape.py`, `interpolate_poly.py`. |
| `flatten_input(items, is_leaf)` | Recursively flattens nested iterables to leaves (strings/bytes are leaves by default). | No call sites found. |

### `detect_pattern_new.py`
Standalone image-analysis pipeline (`cv2`/`scipy`/`skimage`) detecting a wallpaper/pattern image's repeating lattice via normalized 2D autocorrelation + per-candidate multi-location reconstruction validation (`robust_translation_error`/`validate_lattice`, not just a single peak-correlation score) + lattice-type classification. Wired into `api.py`'s `/api/image/detect-pattern` (+ `/api/image/detect-pattern/crop-tile`) routes, which the frontend's `ImageServicesPanel.tsx` ("Detect Pattern" button, Services tab) calls — this is the roadmap's low-priority "pattern-detection-from-image tool" item, now live. `crop_to_tile`/`candidates_to_json` were ported into this file (unchanged/adapted respectively) from the original draft below so `api.py` only needs one module.

| Function | What it does | Used by |
|---|---|---|
| `load_image`, `preprocess_image`, `normalized_autocorrelation` (+ `_sliding_full_overlap_sum` helper), `subpixel_peak`, `extract_translation_candidates`, `deduplicate_translation_candidates`, `lattice_geometry`, `classify_lattice`, `validate_lattice`, `robust_translation_error` (+ `_stratified_unit_square_samples`/`default_patch_size` helpers), `boundary_discontinuity` (+ `_boundary_discontinuity_single`), `candidate_evidence_score`, `lattice_preference`, `rank_candidates` (+ `_assign_confidence_scores`), `generate_lattice_candidates` (+ `_build_candidate`/`_quick_reject`/`reduce_to_primitive` helpers), `bases_equivalent` (+ `_bases_equivalent_geometry`) | Pipeline stages: high-pass structural representation → autocorrelation peak extraction (via an integral-image energy computation, not 3x FFT) → translation-candidate pairing into lattice bases, cheaply pre-filtered before the expensive per-basis multi-location reconstruction validation (all four directional checks sharing one patch size, stratified-jittered sample positions) → primitive-vector reduction (bias toward the minimal tile, not an arbitrary harmonic of it) → seam/boundary-aware ranking with a within-batch-relative confidence score. | All internal to `run_lattice_pipeline` only. |
| `run_lattice_pipeline(image_path_or_array, max_translation_peaks=50, max_results=10, full_verify_top_n=3)` | Orchestrates the full detection pipeline; the top `full_verify_top_n` ranked candidates get an extra-dense confirmation resample before the final sort. Returns ranked candidate dicts. | `api.py`'s `detect_pattern_route`. |
| `candidates_to_json(candidates, max_candidates=5)` | Flattens candidate dicts (and their nested `geometry`) into the JSON shape `ImageServicesPanel.tsx`'s `DetectCandidate` type expects. | `api.py`'s `detect_pattern_route`. |
| `crop_to_tile(image, v1, v2, origin=None)` | Crops an image to one tile's bounding box given a chosen candidate's v1/v2 vectors. | `api.py`'s `detect_pattern_crop_tile_route`. |

Tests: `api/py_patterns/tests/test_detect_pattern_new.py` (11 tests — primitive-tile detection,
hexagonal classification, the box-filter/FFT numerical equivalence, confidence-score scaling,
`crop_to_tile`, the `candidates_to_json` frontend contract, and an explicit "known limitation"
test for small-tile detection, which is not yet reliable — see `ROADMAP.md`).

### `detect_pattern.py`
The original draft pipeline `detect_pattern_new.py` replaced — kept alongside for reference/history, **not imported anywhere live**. Same general approach (FFT autocorrelation + harmonic filtering + lattice-type classification) but scored candidates via single-point peak correlation rather than the newer file's multi-location reconstruction validation.

## `py_patterns/models/`

### `__init__.py`
Empty (package marker only).

### `context.py`
Defines `Context` — the mutable build-time state container (input lookups, prebuild cache, inputs, input groups, per-randomizer seed map) threaded through every `ShapeModule`/`SmartShape`/`PatternModule` build.

| Function | What it does | Used by |
|---|---|---|
| `Context.__init__` | Initializes the dict-like data attributes (`input_lookup`, `prebuild`, `inputs`, `input_groups`, `randomizer_id_to_seed`). | Instantiated in `PatternModule.__init__`, as the default in `ShapeModule.build()`/`SmartShape.build()`, and directly in `api.py`'s `/api/chain/execute`. |
| `__getitem__`/`__setitem__`/`get`/`keys` | Dict-like accessors for backward compatibility with plain-dict-style code. | Used wherever `context[...]`/`context.get(...)` appears (`models/inputs.py`, `models/pattern_module.py`). |
| `Context.copy()` | Shallow-copies each internal dict into a new `Context`. | `OptimizingInput.optimize()` actually uses stdlib `copy.copy(context)` instead — this method itself has no direct call sites. |

### `inputs.py`
Defines `InputLayer` (named pixel/geometry data layer), `ReactiveInput`/`OptimizingInput` (parameters computed from geometry/pixel/index context at build time, with easing), and `Calculation` (token-based expression evaluator), plus `SAFE_FUNCTIONS`.

| Function | What it does | Used by |
|---|---|---|
| `InputLayer.__init__` | Stores a named data layer (pixel array/geometry/function) with anchor/resolution. | Instantiated in `api.py`'s `/api/create-pattern` (`input_layers_py['main_image'] = InputLayer(...)`); consumed by `PatternModule.input_layers`. |
| `ReactiveInput.__init__` | Configures a reactive param: relation type (pixel/index/coords/shape), subtype, easing, `start_val`/`factor` scaling. | Instantiated in `api.py` wherever a frontend param is marked reactive. |
| `_get_identity_tuple`/`__hash__`/`__eq__`/`__repr__` | Serializable identity/equality so instances can be dict keys/deduplicated. | Used implicitly by `ShapeModule.build()`'s cache-key logic. |
| `ReactiveInput.realize(input_path, context, func, kwarg)` | Looks up the pre-resolved zonal-stat value, applies `start_val + factor*easing_fun(...)`, coerces to the target param's type. | Called by `realize_stat` (below). |
| `ReactiveInput.realize_stat(input_path, context, func, kwarg)` (staticmethod) | Safe wrapper passing non-`ReactiveInput` values through unchanged. | `ShapeModule.build()`, `SmartShape.build()`/`SelectShape.build()`. |
| `ReactiveInput.use(realized_inputs)` (staticmethod) | Pops the next realized value from a list. | No call sites found. |
| `OptimizingInput.optimize(full_key, pattern, context)` | Randomly samples candidate values within bounds, builds the face element per candidate, picks the one minimizing color-match score. | `PatternModule._resolve_input_group()` when a `ReactiveInput` is actually an `OptimizingInput`. |
| `Calculation.evaluate(context)` | Builds and safely `eval`s an arithmetic expression from tokens, using only `SAFE_FUNCTIONS`. | `_resolve_value()` in `models/smart_shape.py` when a param is a `Calculation`. |
| `resolve_token`/`build_expr`/`resolve_randomizer`/`resolve_reactive`/`resolve_sequence`/`resolve_nested` | Internal token-resolution helpers building the expression string; **`resolve_randomizer`/`resolve_reactive` are still literal placeholders** (`return 1`, `return context.get(str(rv), 0)`) — the open ❓ 0.8 sub-question #4 in ROADMAP.md. | Internal to `Calculation.evaluate` via `build_expr`. |

### `randomizer.py`
Defines `Randomizer` + subclasses (uniform/randint/normal/bool/choice/int-step) wrapping numpy RNG with optional deterministic seeding, plus `resolveRandomizer` — the recursive unwrapper used everywhere a param might be a `Randomizer`.

| Function | What it does | Used by |
|---|---|---|
| `handle_seed(seed)` | Normalizes/advances a seed (int, auto-incrementing `{'val':...,'bump':...}` dict, or cycling list). | `Randomizer.set_seed()`. |
| `controlled_random_seed(seed)` | Sets the global numpy random seed directly. | No call sites found. |
| `Randomizer.set_seed()` | Applies `self.seed` to numpy's global RNG. | `Randomizer.run()` fallback. |
| `Randomizer.run(size, context)` | Seeds numpy then executes `self.fct`. Checks `hasattr(context, 'get_or_create_seed')` — **that method doesn't exist on `Context`**, so that branch is dead code, always falling through to `set_seed()`. | `resolveRandomizer()`. |
| `Randomizer.subclass_creator()` | Empty stub. | No call sites found. |
| `resolveRandomizer(val, context)` | Recursively unwraps `Randomizer` instances (running them) inside scalars/lists/tuples/dicts. | Used pervasively via `@apply_on_params(resolveRandomizer)`; also called directly in `models/smart_shape.py`'s `_resolve_value()`. |

### `shape_operations.py`
The `ext_*` wrapper functions around Shapely's affine/boolean ops (the sanctioned way to call Shapely per `api/CLAUDE.md`), plus `SHAPE_OPERATIONS` — the dispatch dict used by `ShapeModule.build()` and the frontend chain-op system.

| Function | What it does | Used by |
|---|---|---|
| `handle_origin(geom, origin)` | Resolves a named origin string (`'bl'`, `'tr'`, `'center'`, ...) to `(x,y)` relative to `geom`'s bounds. | Internal to `ext_rotate`/`ext_scale`/`ext_skew`/`ext_mirror`. |
| `ext_rotate`/`ext_scale`/`ext_skew`/`ext_mirror` | Rotate/scale/skew/mirror a geometry around a resolved origin. | `SHAPE_OPERATIONS['rotate'/'scale'/'skew'/'mirror']`; `ext_rotate`/`ext_scale` also called directly in `api.py`'s `/api/shapes/transform`. |
| `ext_translate(geom, xoff, yoff, zoff)` | Translates a geometry. | `SHAPE_OPERATIONS['translate']`; called directly in `/api/shapes/transform`. |
| `ext_affine_transform(geom, matrix)` | Applies an arbitrary affine matrix. | Called directly in `api.py` (line-post-process pen-scale-y transform, and elsewhere). |
| `ext_simplify`/`ext_buffer` | Simplify / buffer a geometry. | `SHAPE_OPERATIONS['simplify'/'buffer']`; called directly in `/api/shapes/transform`. |
| `ext_unary_union(geoms, grid_size, axis, **kwargs)` (defined twice in the file — second definition wins) | Unions a list of geometries. | `SHAPE_OPERATIONS['unary_union']`; called extensively and directly throughout `api.py`. |
| `ext_convex_hull`/`ext_envelope` | Convex hull / bbox envelope. | `SHAPE_OPERATIONS['convex_hull'/'envelope']`. |
| `ext_intersection`/`ext_union`/`ext_difference`/`ext_symmetric_difference` | Pairwise boolean ops. | `SHAPE_OPERATIONS[...]`; `ext_difference` also called directly in `/api/subtract-hole`. |
| `ext_buffer_steps`/`ext_buffered_envelope_steps` | Buffer (or buffer+envelope) at multiple distances, returning a list. | `SHAPE_OPERATIONS[...]`; imported in `api.py`. |
| `ext_select_by_index(default_shape, alternative_shapes, index)` | Selects one of `[default, *alternatives]` by index (modulo-wrapped, index may be a `Randomizer`/`ReactiveInput`). | `SHAPE_OPERATIONS['select_by_index']`. |
| `ext_select_group(geom, indices, invert)` | Structural grouping: selects parts of a `MultiPolygon` by flat 0-based `.geoms` position (NOT semantic ring/element index — that resolution happens one layer up, wherever a shape's `group_keys`, see `smart_shapes/smart_shape_helpers.py::GroupedGeom`, is available; grouping is ALWAYS present for group-capable shapes now, regardless of `meld`). `indices` is an int (modulo-wrapped like `ext_select_by_index`), a list of ints, and/or `{"from","to","step"}` stride-range dicts mixed in; `invert=True` selects the complement. Pure filter — never runs through `unary_union`, so order/count are preserved exactly. | `SHAPE_OPERATIONS['select_group']`. |
| `ext_MultiPolygon(geoms)` | Builds a flattened `MultiPolygon` (expanding nested `MultiPolygon`s). | `SHAPE_OPERATIONS['ext_MultiPolygon']`; called extensively and directly throughout `api.py`. |

### `pattern_module.py`
Defines `PatternModule` — the top-level orchestrator projecting face-element shapes into a lattice grid, resolving reactive inputs, per-cell random seeding, and (optionally) fitting output-layer colors to a source image.

| Function | What it does | Used by |
|---|---|---|
| `__init__(lattice, face_elements, face_element_repetition, output_layer_assignment, input_layers, proj_meth, args, kwargs, id, label, seed)` | Parses output-layer color config, flattens the lattice into `_cells_flat`, cycles face-element repetition, pre-builds static face elements + caches UV projections, computes the reactive-input hierarchy. Also records, per face element, the FLAT CELL INDEX its resolved reference/"home" cell corresponds to (`self._ref_cell_index[fe_id]`, via `_flat_index_for_cell()`) — not just the cell polygon itself — so `build()` can tell whether the current cell IS that home cell without assuming it's always flat index 0. | Instantiated in `api.py`'s `/api/create-pattern`. |
| `_assign_face_element_paths()` | Writes a unique tree "path" onto each face element (for `exhibit_inputs`/`open_path`). | `__init__`; `group_paths_hierarchical_and_inputs()`. |
| `_find_ref_cell(geom)` | Finds the lattice cell that best matches a geometry's "home" position via a tie-break cascade: unique centroid-containment → nearest-centroid (keeping ties) → largest overlap area with the geometry → first cell in iteration order. | `__init__` for static/prebuilt face elements. |
| `_flat_index_for_cell(cell)` | Best-effort flat index of a cell polygon into `_cells_flat` (identity match, falling back to geometric `.equals()`). | `__init__`, to populate `_ref_cell_index`. |
| `_ensure_seed_plan()` / `trial_reseed_for_cell(n)` | Lazily builds/caches the deterministic per-cell seed plan (`seed_plan.build_seed_plan`) and looks up the pre-assigned seed for cell `n`. | `build()` (step 1); `channels.resolve_optimizing_channel` and `inputs.OptimizingInput.optimize`, so every optimizing-trial build reseeds to the SAME value regardless of how many trials ran before it. |
| `_cell_position_for_index(idx)` | (row, col-group, within-group) tuple for a flat cell index. | `_resolve_input_value()` for `rel == 'index'` inputs. |
| `_input_group_fingerprint(inp)` | Dedup key for grouping same-config `ReactiveInput`s. | `group_paths_hierarchical_and_inputs()`. |
| `group_paths_hierarchical_and_inputs()` | Scans all face elements for `ReactiveInput`s, groups into a resolution hierarchy ordered by `res_order`. | `__init__`; result consumed by `resolve_all_inputs()`. |
| `_resolve_pixel_input(react_input, geom)` | Resolves a "pixel" input from an explicit color or `zonal_stats` against an input pixel layer. | `_resolve_input_value()`. |
| `_resolve_input_value(react_input, geom, cell, cell_index, context)` | Dispatches reactive-input resolution by `rel` type. | `_resolve_input_group()`. |
| `_resolve_input_group(react_input, keys, context)` | Resolves a batch of keys sharing one `ReactiveInput` config, handling `OptimizingInput` specially. | `resolve_all_inputs()`. |
| `_evaluate_color_score(cell, geom, react_input)` | Scores a candidate geometry's color match for `OptimizingInput.optimize`. **Calls `get_pixel_color_score` with a mismatched signature** — see the note under `pixel_transformer.py` above; likely a real, currently-unexercised bug. | `OptimizingInput.optimize()`. |
| `resolve_all_inputs(context)` | Iterates the input hierarchy, populates `context.input_lookup`. **This is the confirmed root cause (see ROADMAP ❓0.8) of "reactive values fall back to defaults"** — keys only by `(path, input_index)`, no cell index, so cells sharing a face-element template collide. | `build()`, at the start of every pattern build. |
| `build(format, by_layer)` | Main build: computes the deterministic per-cell seed plan (`self._seed_plan`, via `seed_plan.build_seed_plan` — a pure `random.Random(pattern.seed)` pass, NOT sequential draws off the shared global `np.random` stream), resolves inputs, builds every cell's face element (reusing the face element's own natural seed on its resolved home cell — `self._ref_cell_index[fe_id]` — and the plan's seed on every other cell, unless the face element has an explicit user-set seed, which always wins), projects into cell coords, assembles flat or by-layer (with optional `fit_colors`). | `api.py`'s `/api/create-pattern`. |

### `shape_module.py`
Defines `ShapeModule` — the recursive operation-chain node (shape/sub-module + operation + args/kwargs), with path-addressing, cell binding, skeleton binding/interpolation, and the core `build()` dispatcher.

| Function | What it does | Used by |
|---|---|---|
| `__init__(shape, operation, args, kwargs, skeleton, path, id, label, cell, seed)` | Collects `ReactiveInput`s from args/kwargs, determines `is_dependent`/`is_random`, sets up a seed. | Instantiated in `api.py`'s chain-execution logic (`/api/chain/execute`); recursively by itself (`copy`, `return_as_shape_module`). |
| `write_path(path, door)` | Recursively assigns a unique tuple path through the tree, for input addressing. | `PatternModule._assign_face_element_paths()`; recurses into nested modules. |
| `open_path(path)` | Resolves a path tuple back to the sub-node it addresses. | `PatternModule._resolve_input_group()`. |
| `exhibit_inputs(collected_inputs)` | Recursively collects all `ReactiveInput`s, keyed by path. | `PatternModule.group_paths_hierarchical_and_inputs()`. |
| `check_for_random_dependency`/`check_for_input_dependency` | Recursively determine whether this node or descendants depend on a `Randomizer`/`ReactiveInput`. | `__init__` (sets `is_random`/`is_dependent`); recurse into nested modules. |
| `random_shape(alternative_shape_list, rndmzr)` | Returns one of `[self, *alternatives]` by randomizer value. | No call sites found. |
| `bind_to_cell(cell)` | Sets `self.cell`. | `resolve_cell()`; `PatternModule.__init__`; chain-op dispatch (`self.operation == 'bind_to_cell'`). |
| `resolve_cell(context)` | Depth-first resolves any `bind_to_cell` op nodes without a full build. | `PatternModule.__init__`. |
| `bind_skeleton(skeleton)` | Binds a skeleton shape for later interpolation. | Chain-op dispatch target. |
| `bind_skeleton_guess(progress, hole_bias, join_style, mitre_limit, resolution, simplify_tolerance, dist_factor)` | Builds the input geometry and generates+binds a skeleton via `generate_skeleton_guess`. | `interpolate()` when no skeleton is bound yet; chain-op dispatch target. |
| `interpolate(progress, join_style, ext_easing, int_easing, ext_max, int_max, context, silent)` | Builds the input geometry and morphs it from/to the bound skeleton. | Chain-op dispatch target. |
| `to_uv(cell, context, proj_meth)` | Builds the shape and computes its UV representation relative to `cell`. | `PatternModule.build()` for random/reactive-per-cell face elements. |
| `return_as_shape_module(obj)` | Wraps a raw geometry result in a passthrough `ShapeModule`. | `build()`; `SmartShape.build()`/`SelectShape.build()` when `return_type is ShapeModule`. |
| `build(context, return_type)` | Core recursive build: resolves inputs, checks a build cache, resolves the inner shape, dispatches the operation, auto-fixes invalid geometry via `buffer(0)`. | `PatternModule.build()`/`__init__`/`_resolve_input_group()`; `SelectShape.build()`; `api.py`'s `/api/chain/execute`; recursively by itself. |
| `build_components(context)` | Alternate partial-build path (pre-builds the inner shape/first arg once reactive inputs resolve). | No call sites found. |
| `build_static(contex_dict)` | Builds the non-random/non-reactive parts immediately. | `PatternModule.__init__` for face-element pre-build. |

### `smart_shape.py`
Defines `SmartShape` (lazy wrapper around a registered smart-shape generator, mirrors `ShapeModule`'s interface) and `SelectShape` (selects one of N+1 shapes by index/selector without building the rest), plus module-level `Randomizer`/`ReactiveInput` detection helpers.

| Function | What it does | Used by |
|---|---|---|
| `_flatten_lattice_result(result)` | Flattens a nested-list lattice-function result into a flat polygon list. | `SmartShape.build()` when the generator returns a lattice-style result. |
| `_contains_randomizer(v)`/`_contains_reactive(v)` | Recursively check for a `Randomizer`/`ReactiveInput` in a nested value. | `SmartShape.__init__`/`SelectShape.__init__`; `ShapeModule.check_for_random_dependency()`/`check_for_input_dependency()`. |
| `_collect_reactive(v)` | Recursively collects all `ReactiveInput`s from a nested value. | `SmartShape.__init__`/`SelectShape.__init__`. |
| `_resolve_value(v, context, inputs_iter)` | Resolves one arg value at build time: pops pre-resolved reactive values, runs randomizers, evaluates calculations, recurses into lists/dicts. | `SmartShape.build()`; `SelectShape._selected_index()`. |
| `SmartShape.__init__(func, args, scale_xy, path, seed)` | Stores the generator key + args, detects random/reactive dependency, sets up a seed. | Instantiated in `api.py`'s smart-shapes generate/reroll/chain/create-pattern routes. |
| `write_path`/`open_path` | Leaf-node path assignment/resolution (no sub-nodes). | `ShapeModule`/`PatternModule` path machinery. |
| `exhibit_inputs(collected_inputs)` | Records this node's `ReactiveInput`s by path. | `PatternModule.group_paths_hierarchical_and_inputs()`/`ShapeModule.exhibit_inputs()`. |
| `build(context, return_type)` | Looks up the generator via `get_smart_shapes_function_map()`, resolves inputs/randomizers/calculations, calls the function, flattens lattice-style results, applies optional post-scale, auto-fixes invalid geometry, optionally wraps in `ShapeModule`. | `ShapeModule.build()`; `PatternModule.__init__`/`build()`; `SelectShape.build()`; `api.py` routes directly. |
| `build_static(context)` | Builds immediately if not random/reactive, else returns `self`. | `PatternModule.__init__`. |
| `resolve_cell(context)` | No-op (no `bind_to_cell` chain ops on a leaf). | `PatternModule.__init__` (effectively only reached for `ShapeModule` per that call site's `isinstance` check). |
| `split_to_output_layer(context, key)` | **Unfinished stub** — references undefined `layer_id`/`context.output_layers`, would raise `NameError` if called. | No call sites found. |
| `SelectShape.__init__(default_shape, alternative_shapes, selector, seed)` | Stores shape options + selector, computes combined `is_random`/`is_dependent`. | Instantiated wherever a select-by-index face element is constructed (no direct instantiation confirmed by grep in currently-read `api.py` routes). |
| `_selected_index(context, inputs_iter)` | Resolves the selector, returns `n % len(all_shapes)`. | `SelectShape.build()`. |
| `build(context, return_type)` | Resolves the selector, builds only the selected shape. | `ShapeModule.build()`/`PatternModule` wherever a `SelectShape` is built. |
| `build_static`/`write_path`/`open_path`/`exhibit_inputs`/`resolve_cell`/`bind_to_cell` | Same interface as `ShapeModule`, propagated across all option shapes. | Same call sites as the `ShapeModule`/`PatternModule` equivalents. |

## `py_patterns/smart_shapes/`

### `__init__.py`
Empty (package marker only).

### `circle_rays.py`
| Function | What it does | Used by |
|---|---|---|
| `create_circle_rays(n, radius, rings, width, regularity, anchor_x, anchor_y, vanishing_point_x, vanishing_point_y, concentric_offset_x, concentric_offset_y, clip, wiggle_args, avoid_touch, n_segments, meld, seed, plot, return_groups)` | Builds a radial-ray polygon/multipolygon: vectorized ray-corner geometry, optional wiggly-edge distortion with iterative anti-overlap "taming", ring-level clipping. Decorated `@apply_on_params(resolveRandomizer)`, `@apply_geom_transforms`, `@apply_linear_cuts`. Design correction (post-Phase-4): ALWAYS returns `GroupedGeom(geom, ['ring','element'], group_keys)` (see `smart_shape_helpers.py::assemble_grouped`) now — `meld` only controls whether touching/overlapping parts fuse (compound key), it no longer gates whether grouping exists. `return_groups` is kept only as an accepted-but-ignored legacy no-op param. | Registered as `'Circle Rays'` in `func_interface.get_smart_shapes_function_map()`; instantiated via `SmartShape('Circle Rays', ...)` from `api.py`'s smart-shape generate/reroll/chain/create-pattern routes. |

### `circle_sectors.py`
| Function | What it does | Used by |
|---|---|---|
| `create_circle_sectors(n, radius, rings, every_nth, keep_nth, regularity, anchor_x, anchor_y, vanishing_point_x, vanishing_point_y, concentric_offset_x, concentric_offset_y, clip, wiggle_args, avoid_touch, n_segments, center_sector, meld, seed, plot, return_groups)` | Pie-slice sectors with every-nth filtering, ring levels, wiggle distortion, and an explicit `n==1` full-circle edge case. Same decorator stack as `circle_rays`. Same always-on grouping as `circle_rays` — `group_by=['ring','element']`; adjacency for meld's fusion pass deliberately excludes the shared center-apex vertex (see `assemble_grouped`'s `_shares_seam`), since every sector/ray shares that one point regardless of angular distance. | Registered as `'Circle Sectors'`; same instantiation pattern as above. |

### `circle_segments.py` (deleted — consolidated into `circle_sectors.py`)
`create_circle_segments` was functionally redundant with `create_circle_sectors(n=1, ...)`: at
`n=1` (a single sector spanning the full 360°), `circle_sectors`' own sector-specific params
(`every_nth`/`keep_nth`/`regularity`/`vanishing_point_x`/`y`) become moot, leaving it a strict
superset of `circle_segments` (shared `apply_linear_cuts` cuts/cut_angles/cut_axis/cut_wiggle
PLUS its own `edge_wiggle` PLUS `rings`, vs. `circle_segments`' hand-rolled cuts logic with no
`edge_wiggle` equivalent). Deleted; `func_interface.py` keeps a `_create_circle_segments_compat`
shim (declares the old signature verbatim, forces `n=1`, forwards into `create_circle_sectors`)
registered under the `'Circle Segments'` key in `get_smart_shapes_function_map()` only (not in
`_SMART_SHAPE_FUNCS`/`_SMART_SHAPE_DISPLAY_NAMES`, so it no longer appears as a choosable shape),
so real persisted rows in `db/app.sqlite`'s `smart_shapes` table saved under that name keep
resolving instead of 404ing.

### `ngon.py`
| Function | What it does | Used by |
|---|---|---|
| `create_ngon(n, scale, rings, equiangular, angles, equilateral, side_lengths, parallel, cuts, cut_angles, keep_first, wiggle_args, avoid_touch, concentric_offset_x, concentric_offset_y, clip, anchor_x, anchor_y, scale_x, scale_y, seed, plot)` | Solves vertex angles/side-lengths per constraints (equiangular/equilateral/parallel), generates vertices (vectorized, optional wiggle+taming), ring-band cutouts, linear-cut slicing (own inline logic). Decorated `@apply_on_params(resolveRandomizer)`, `@apply_geom_transforms` (its own `scale_x`/`scale_y` collide with the decorator's — decorator skips injecting those, per the collision-avoidance logic in `apply_geom_transforms`). | Registered as `'N-Sided Polygon'`; same instantiation pattern. |

### `smart_shape_helpers.py`
Shared decorators used by every smart-shape generator.

| Function | What it does | Used by |
|---|---|---|
| `apply_geom_transforms(func)` | Adds `rotation`, `scale_x`/`scale_y`, `skew_x`/`skew_y`, `buffer`, per-transform origin params; applies skew→scale→rotate→buffer after the wrapped generator runs, skipping any param name already owned by the wrapped function. Grouping-aware: affine ops (skew/scale/rotate) go through `_grouped_map_geom` — if the wrapped function returned a `GroupedGeom`, each op is mapped over its `.geom` (never reordering/merging a `MultiPolygon`'s parts) and `group_keys` passes through untouched. `buffer` is NOT affine (can change part topology) and goes through the separate `_buffer_grouped` instead — see `GroupedGeom` row below. | Applied to `create_circle_rays`, `create_circle_sectors`, `create_ngon`. |
| `apply_linear_cuts(func)` | Adds `cuts`/`cut_angles`/`cut_wiggle`; intersects the wrapped function's geometry with alternating solid/gap stripes using the shape's own bbox half-extent as the radius reference. `cut_wiggle` (a flat scalar dict, fed straight to `make_artistic_curve`) organically distorts the stripe boundary lines, with `avoid_touch` wild/straight collision-blend taming between the two boundary lines of the same stripe. Grouping-aware — for a `GroupedGeom` input (always the case for these shapes now), the cut intersection is applied per-part (not once across the whole geometry) so `group_keys` stays aligned, including compound (fused) keys, which just get copied across whichever sub-pieces a cut splits them into. | Applied to `create_circle_rays`, `create_circle_sectors` (not `ngon`, which implements cuts — and its own `cut_wiggle` — inline; the deleted `circle_segments` used to be the other exception before it was consolidated into `circle_sectors(n=1)`). |
| `GroupedGeom(geom, group_by, group_keys)` (namedtuple, `__getattr__` proxies to `.geom`) | Structural-grouping return type: `geom` is the assembled `MultiPolygon`; `group_by` names the iterated axes (`['ring','element']`); `group_keys` is index-aligned with `geom.geoms` — a singleton key (plain tuple, e.g. `(0,1)`) for an unfused part, or a compound key (tuple of the constituents' original keys, e.g. `((0,0),(0,1))`) for a part `assemble_grouped` fused under `meld=True`. ALWAYS the return type of `create_circle_rays`/`create_circle_sectors` now (design correction, post-Phase-4) — `return_groups` is kept only as a no-op legacy param, `meld` only controls fusion. `assemble_grouped(parts, group_by, group_keys, meld)` is the single function that builds this: union-find over `_shares_seam` adjacency (area overlap or a positive-length shared boundary — deliberately NOT a single shared point, since circle_sectors/circle_rays parts all share one apex vertex), `unary_union` per >1-member component under a compound key, singleton components pass through byte-identical. `_buffer_grouped` is the buffer-specific analog: buffers each part independently first (keeps `group_keys` aligned regardless of `meld`), then re-runs `assemble_grouped` over the buffered parts so newly-touching buffered parts fuse under `meld=True` the same way originally-touching ones do. | Produced by `create_circle_rays`/`create_circle_sectors`; consumed by `models/shape_operations.py::resolve_group_selection` (semantic key → flat `.geoms` positions, matching compound keys by any constituent) then fed as plain int positions into `SHAPE_OPERATIONS['select_group']`. |

## `py_patterns/utils/__init__.py`
Empty (package marker only).

---

## `api.py` — route handlers

All 41 `@app.route` handlers (confirmed via `grep -n "^@app.route" api/api.py`), grouped by area.
Per `api/CLAUDE.md`, routes should be thin (parse → call into `py_patterns` → serialize); most
genuinely are — the module-level tables earlier in this file already cover what each route
ultimately calls into (e.g. `PatternModule.build()`, `create_quad_lattice`, `ext_*` ops), so this
section doesn't re-describe that logic, just what each route does and where it hands off.

### Image processing

| Route | What it does | Calls into |
|---|---|---|
| `GET /api/image/local-file` | Serves a local image file as a base64 data URL, for the frontend to display images referenced by filesystem path. Resolves and checks the path against the project root before opening — an unauthenticated arbitrary-path read would otherwise be reachable by anything on the local network. | Local filesystem only, no `py_patterns`. |
| `POST /api/image/detect-pattern` | Wallpaper/pattern-image lattice detection: decodes an uploaded/data-URL image and returns ranked repeating-lattice candidates. Roadmap LOW item; still missing `n_reps_vert`/`hori` bounds and the full repetition-pattern checklist. | `detect_pattern_new.py`'s `run_lattice_pipeline`/`candidates_to_json` (documented under that module above). |
| `POST /api/image/detect-pattern/crop-tile` | Second slice of Detect Pattern: crops the uploaded image down to one tile's bounding box for a chosen candidate's `v1`/`v2` lattice vectors. Request `{image, v1, v2, origin?}` → response `{image: dataURL}` (PNG) or `{error}` if the crop region is degenerate/off-image. | `detect_pattern_new.py`'s `crop_to_tile`. |
| `POST /api/image/infer-stencil-layers` | K-means-based multi-layer stencil/color-layer extraction from an uploaded image. Writes the decoded upload to a `NamedTemporaryFile` (the pipeline only takes a path) and removes it in a `finally` either way. `mode='jigsaw'` is rejected with a 400 — its coverage-repair pass doesn't reliably fill the canvas yet, so it's disabled server-side (not just hidden in the frontend dropdown) until `repair_coverage()` is fixed. Converts `min_area_pixels` (absolute pixel count from the frontend) into the new pipeline's `min_region_area_fraction` by dividing by the *original* pre-downscale image area — an approximation, since the pipeline's own internal `max_dimension` downscale changes the resolution the fraction actually applies at. | `infer_stencil_layers_new.py`'s `process_stencil_pipeline`/`PipelineConfig` (the rewritten pipeline that replaced the older `infer_stencil_layers.py`, which is kept on disk but no longer imported live). |
| `POST /api/image/infer-stencil-palette-preview` | Lightweight companion to the route above: runs only image load + preprocessing + palette-candidate scoring at the pipeline's smaller preview resolution, without generating production geometry, so the frontend can show selectable palette-candidate cards before committing to the slower full extraction. The frontend passes the chosen `candidate_id` back to the main route as `selected_candidate_id`. | `infer_stencil_layers_new.py`'s `generate_palette_preview`. |
| `POST /api/image/pixel-color-score` | Per-pixel color-distance score map against a weighted list of target colors, rendered through a matplotlib colormap and returned as a PNG data URL. | `pixel_transformer.py`'s `get_pixel_color_score`. |

### Dead/stub routes

| Route | What it does | Calls into |
|---|---|---|
| `POST /api/process-shapes` | **Dead/stub** — `CREATE_SHAPES` operation only prints a message and returns success; doesn't build or store anything. Real shape creation happens client-side plus the geometry routes below. | None. |
| `POST /api/delete-shapes` | **Dead/stub** — same as above, `DELETE_SHAPES` only prints; deletion is handled entirely client-side. | None. |

### Progress-easing / wiggle / randomizer param interfaces

| Route | What it does | Calls into |
|---|---|---|
| `GET /api/load-interface/progress-easing/defaults` | Default param values for every `progress_easing.py` function, for the easing-picker UI. | `func_interface.get_default_params_for_funcs_from_progress_easing`. |
| `GET /api/load-interface/progress-easing/descriptions` | One-line docstring-derived description per easing function, shown as `EasingPicker.tsx` tooltips. | `func_interface.get_progress_easing_descriptions`. |
| `POST /api/progress-easing/values` | Evaluates one named easing function's output curve for the given kwargs (for previewing the curve shape in the UI). | `func_interface.get_vals_non_default_params` over `progress_easing.py`. |
| `GET /api/load-interface/wiggle-params` | Introspects `make_artistic_curve`/`make_artistic_curve_param_variants`'s params for the `edge_wiggle`/`ring_wiggle`/`cut_wiggle` editor UI. | `func_interface.get_make_wiggly_interface`. |
| `GET /api/load-interface/randomizers` | Param interface for every `Randomizer` subclass, for the randomizer-picker UI. | `func_interface.get_randomizers`. |

### Smart shapes & lattices generation

| Route | What it does | Calls into |
|---|---|---|
| `GET /api/load-interface/smart-shapes` | Full param interface (types, constraints, defaults) for every registered smart shape — what `SmartShapeForm.tsx` renders its param form from. | `func_interface.get_smart_shapes`. |
| `GET /api/load-interface/lattice-elements` | Same, for every registered lattice generator. | `func_interface.get_lattice_interface`. |
| `POST /api/load-interface/smart-shapes/generate` | Builds one smart shape from `{shape_name, args, scale}` and returns its coordinate rings — the core "generate a smart shape" endpoint `SmartShapeForm.tsx`'s live preview hits on every debounced edit. Eagerly runs any top-level `Randomizer` args (including inside lists) so it can both build with concrete values and return the realized values (`realizations`) to the frontend for storage/display. | `func_interface.get_smart_shapes_function_map`; `SmartShape.build()`. |
| `POST /api/reroll` | Batch re-roll: re-runs randomizer resolution for a list of smart-shape instances in one request (body `{shapes: [{id, shape_name, args, scale?}, ...]}`), returning new realizations + polygons per shape — keeps linked randomizers (same `__config_id__`) in sync and re-rolls all of a shape module's input shapes together. Per-item errors are caught and returned inline rather than failing the whole batch. | Same `SmartShape.build()` path as the single-shape generate route above, looped. |
| `POST /api/load-interface/lattice-elements/generate` | Builds one lattice-element preview cell from `{name, args, scale, row_index, col_index, el_index}`, centers it at the origin, and returns it plus `cell_positions`/`ncols`/`nrows` so the frontend can place the preview without redoing empty-cell-skipping arithmetic itself. Decorated `@_log_perf('lattice-load')` plus its own internal setup/generate/normalize/serialize timing breakdown (investigating a reported "first lattice load is slow" pattern — traced to concurrent CPU-bound requests thrashing under the GIL, not per-function warm-up cost). The heavy generate+normalize+scale section runs under a module-level `_LATTICE_GENERATE_LOCK` so concurrent requests queue instead of fighting each other. | `func_interface.get_lattice_function_map`; the relevant `create_*_lattice` function; `ext_scale`/`ext_translate`/`ext_MultiPolygon`. |

### Shape geometry operations

| Route | What it does | Calls into |
|---|---|---|
| `POST /api/shapes/transform` | Dispatch table for `buffer`/`simplify`/`remove_collinear_points`/`densify_polygon`/`densify_smart` on one or more raw shapes (rings or points, not smart-shape args) — the generic "props panel" geometry ops used by dumb-shape and multi-selection editing. | `ext_buffer`/`ext_simplify`; `interpolate_poly.py`'s `remove_collinear_points`/`densify_polygon`/`densify_smart`. |
| `POST /api/line/post-process` | Freehand-line cleanup: `buffer(0)` self-intersection fix → `unary_union` merge → optional pen-tip-rotation-aware smoothing. The pen-tip effect is modeled as a rotated non-uniform scale (`pen_scale_y`/`tip_rotation`) applied before smoothing and inverted after, via an explicit rotation-matrix composition. Decorated `@_log_perf('line-post-process')`. | `ext_unary_union`, `ext_affine_transform`; `geom_helpers/smooth.py`'s `smooth_geom`. |
| `POST /api/shapes/skeleton` | Runs a medial-axis-ish erosion "skeleton guess" on one or more shapes. **Bug**: the route imports `generate_skeleton_guess` from `shape_operations` but calls an undefined name `skeleton_guess(...)` instead — this route raises `NameError` on every request (would need `traceback.print_exc()`-visible confirmation via an actual call to be 100% sure it's never monkeypatched in, but no such name is defined or imported anywhere else in `api.py`). | Intended: `interpolate_poly.py`'s `generate_skeleton_guess` (per that function's own docstring/existing table entry above); actual: none, crashes first. |
| `POST /api/shapes/union` | Unions a list of raw shapes (rings or points) into one geometry. | `ext_unary_union`. |
| `POST /api/shapes/difference` | `pos - union(subtract)` — a single primary shape minus the union of a list of shapes to remove from it (subtracting several overlapping shapes in one call behaves the same as subtracting them one at a time). | `ext_unary_union`, `ext_difference`. |
| `POST /api/subtract-hole` | Cuts a single hand-drawn hole polygon out of a list of shapes independently (each shape's own difference against the same hole), unlike `/api/shapes/difference`'s single-primary-vs-many model. Calls Shapely's `.difference()` directly rather than going through `ext_difference`. | Raw Shapely `Polygon.difference`. |
| `POST /api/split-path` | AREA split: cuts each given shape's polygon(s) along an open `LineString` (a finalized Vector Path) via `shapely.ops.split`, producing separate closed polygon pieces — used by Substract-mode + Vector Path when the target being cut is a CLOSED dumb/smart-shape polygon. A shape whose polygon(s) the path never actually crosses comes back with `split: false`. Multi-part shapes fan out untouched parts into their own pieces too (documented tradeoff, not silent). Cutting a LINE-shape target instead goes through a separate, client-side line-crossing split (`usePerformLineSplit.ts`) with no backend round-trip at all. | `shapely.ops.split`. |
| ~~`POST /api/open-along-path`~~ | **Removed (this pass).** Used to be the standalone snap-to-nearest-vertex "Split Path" tool's backend (`_open_ring`/`_bracketing_vertex_distances_along_ring` helpers) — retired once "Split Path == Vector Path + Substract" became the only Split Path behavior, and left unreachable-but-undeleted for a while as a low-risk choice; confirmed fully unreferenced (frontend, tests, other backend code) and deleted outright, including its two helper functions and the now-unused `LinearRing`/`substring`/`linemerge` imports. | n/a |

### Chain modules / patterns

| Route | What it does | Calls into |
|---|---|---|
| `POST /api/chain/execute` | Evaluates a `ShapeModule` operation chain sent from the frontend's ChainModulesPanel preview/insert flow. A chain resolving to `None` (e.g. a leaf shape id no longer on canvas — a stale live-preview request racing a canvas reset) returns an empty-polygons response rather than a 500. | Module-level `_chain_node_to_module_data` (Python port of the frontend's `chainNodeToShapeModule()`), `_shape_module_data_to_py`, `_eval_chain_node` (this file); `ShapeModule.build()`/`SmartShape.build()`. |
| `_chain_node_to_module_data`'s multi-`shapes` fold (Phase 3) | When a chain node's `shapes: list[str]` has more than one entry, they fold into binary ops left-to-right — **changed from `union` to `group`** (`SHAPE_OPERATIONS['group']`, an unmelded `ext_MultiPolygon([g1, g2])`), so multiple shapes wired into one input slot now default to an ordered, unmelded `MultiPolygon` instead of being silently unioned together. Explicit `union` remains available as an op the user adds on purpose. No migration path — only test/throwaway projects existed at the time of the change. | Same call sites as `_chain_node_to_module_data` above. |
| `POST /api/create-pattern` | Builds a `PatternModule` (face elements — simple shapes, `SmartShape`s, or full `ShapeModule` chains — projected into every lattice cell) and returns the full pattern geometry grouped by output layer. Also assembles an optional `main_image` `InputLayer` from a base64 data URL for `fit_colors` color-layer assignment, and best-effort persists the recipe (`pm.id`, face elements, repetition, output-layer assignment, etc.) to SQLite — a persistence failure is logged but never breaks the actual build response. Decorated `@_log_perf('create-pattern')`. Rejects `lattice == 'Background Lattice'` (not yet supported) and empty `face_element_repetition` with 400s. | `PatternModule.__init__`/`build()`; `_chain_node_to_module_data`/`_shape_module_data_to_py` (for `module`-origin face elements); `func_interface.get_smart_shapes_function_map` (for `smart`-origin face elements); `api/db/persistence.py`'s `save_pattern_module`/`save_pattern_dependencies`. |
| `GET /api/patterns/<pattern_id>` | Reloads a previously-saved `PatternModule` *recipe* (lattice shape id, face elements, repetition, output-layer assignment, etc.) plus its dependency edges — not a rebuilt geometry. Full automatic rebuild-to-geometry is a documented follow-up (needs lattice-generator params threaded through from the frontend, which this route's save side doesn't receive today). | `api/db/persistence.py`'s `get_pattern_module`/`get_dependencies`. |

### Smart shapes / shape modules / presets / projects persistence

All twelve routes below are thin CRUD wrappers around `api/db/persistence.py` (SQLite, `api/db/`) — parse request → call one persistence function → serialize. None do their own geometry work; the "recipe inspection, not server-side rebuild" contract matches `GET /api/patterns/<pattern_id>` above.

| Route | What it does | Calls into |
|---|---|---|
| `POST /api/smart-shapes/save` | Explicit save of a `SmartShape` recipe (`{shape_id, shape_name, args, label?, seed?, path?}`). Deliberately a separate route from the live-preview `generate` endpoint (which fires on every keystroke) so persistence only happens on an explicit save action. | `save_smart_shape`. |
| `GET /api/smart-shapes/<shape_id>` | Reload a previously-saved `SmartShape` recipe by id. | `get_smart_shape`. |
| `POST /api/shape-modules/save` | Explicit save of a `ShapeModule` recipe, plus optional `dependencies` edges ({id, type} list) for nested references. | `save_shape_module`, `save_shape_module_dependencies`. |
| `GET /api/shape-modules/<module_id>` | Reload a previously-saved `ShapeModule` recipe by id, plus its dependency edges. | `get_shape_module`, `get_dependencies`. |
| `POST /api/presets/save` | Explicit save of a smart-shape preset; schema mirrors the frontend's `Preset` type (`SmartShapeForm.tsx`) field-for-field. | `save_preset`. |
| `GET /api/presets` | List presets, optionally filtered by `?shape_name=...&project_id=...`. | `list_presets`. |
| `GET /api/presets/<preset_id>` | Reload a single saved preset by id. | `get_preset`. |
| `DELETE /api/presets/<preset_id>` | Delete a single preset by id; 404 if it didn't exist. | `delete_preset`. |
| `GET /api/projects` | List all saved projects. | `list_projects`. |
| `GET /api/projects/<project_id>` | "Open Project" — the full canvas snapshot for one project: every layer and every dumb_shape/lattice/smart_shape/shape_module on it, in z-order. | `get_project`, `get_project_snapshot`. |
| `POST /api/projects/save` | "Save Project"/"Save Project As" — persists project meta plus every layer and its contents in one request; "Save As" is the same route with a fresh `project_id`. Requires at minimum `{project_id, name}`; an empty project is a valid save. | `save_project_snapshot`. |
| `DELETE /api/projects/<project_id>` | Delete a project: shared resource tables (`smart_shapes`/`shape_modules`/`pattern_modules`) are unlinked via `project_resources` and only soft-deleted if that was their last remaining link (see the module-level soft-delete sweep below this section, which later hard-purges those after a recovery window); `layers` (+ everything on them) and `channels` are NOT shareable across projects (owned by exactly one project by construction) so both are hard-deleted directly instead of going through that cascade — a project's `channels` rows were missed from this cleanup entirely until the FK-constraint-failed fix below, since `channels.project_id` is `NOT NULL REFERENCES projects(id)` with no `ON DELETE CASCADE`. | `delete_project`. |

## Notable findings from this pass (worth a look, not acted on here)

- **Dead/unwired modules**: `test_physical_stress.py`, `pattern_3d_projection_pipeline.py`,
  `geometry_avoidance.py`, `create_pixel_fields.py`, `pattern_fill_value.py`,
  `helpers.py`, and now `detect_pattern.py` (the original draft pipeline, superseded by
  `detect_pattern_new.py` — kept for reference only) — none imported by `api.py` or anything under
  `models/`/`smart_shapes/`; standalone experiments parked in the package. `spiral_hex_lattice.py`/
  `einstein_tile.py` (lattices) likewise unregistered — the latter matches the roadmap's own
  "lower priority" note. (`detect_pattern_new.py`/`infer_stencil_layers.py` were both dead/unwired
  as of an earlier pass, but are now wired up via `POST /api/image/detect-pattern`/
  `POST /api/image/infer-stencil-layers` respectively — see the route table above, not dead anymore.)
- **Dead/stub routes**: `POST /api/process-shapes` and `POST /api/delete-shapes` — both only accept
  a `CREATE_SHAPES`/`DELETE_SHAPES` operation, print a message, and return success without building,
  storing, or deleting anything. Real shape creation/deletion happens entirely client-side (and via
  the other routes above for server-side geometry ops); these two appear to predate that and were
  never removed.
- **Real bugs found while documenting** (not yet fixed):
  - `spiral_hex_lattice.py` imports `warp_point`/`rotate_point` (singular) from
    `lattice_projections.py`, which only defines the plural forms — this module would raise
    `ImportError` if ever loaded. Moot while it stays unregistered/dead.
  - `PatternModule._evaluate_color_score()` calls `get_pixel_color_score(geom, pixels=...,
    anchor=..., resolution=...)`, but that function's real signature is `(img_np, colors, weights,
    default_sigma, add_noise)` — a signature mismatch that would raise `TypeError`, only reachable
    via `OptimizingInput.optimize()`.
  - `Randomizer.run()` checks `hasattr(context, 'get_or_create_seed')` — no such method exists on
    `Context`, so that branch is dead code.
  - `SmartShape.split_to_output_layer()` references undefined names (`layer_id`,
    `context.output_layers`) — an unfinished stub, would raise `NameError` if called.
  - `param_preparation.py`'s `stretch_list`/`validate_input` are imported across `smart_shapes/*.py`
    but never actually used (`validate_input` only ever applied as a commented-out decorator).
  - `quad_lattice.py`'s `get_global_shading_progress` and `lattice_projections.py`'s
    `map_uv_to_world` have no call sites — dead code, each apparently superseded by a sibling
    function (`get_shading_progress`, `_transform_pts`'s own dispatch).
  - `octa_sq_lattice.py`'s entire "flow shading" helper family (`make_flow_stripe`,
    `create_octa_sq_flow_uv`, `create_octa_sq_border_uv`, `make_straight_stripe`,
    `transform_to_octosquare_cell_vec`, `create_polygon_uv`) has no call sites — an unused
    alternate shading approach.
  - `Calculation.resolve_randomizer`/`resolve_reactive` (`models/inputs.py`) are still literal
    placeholders — this is the known, already-tracked open ❓ 0.8 sub-question #4 in ROADMAP.md.
  - `api.py`'s `POST /api/shapes/skeleton` imports `generate_skeleton_guess` from
    `shape_operations` but calls an undefined name `skeleton_guess(...)` instead — every request
    to this route raises `NameError`. Found while documenting the route table below.
  - `api.py` defines two unused module-level helpers, `svg_path_to_shapely`/`shapely_to_svg_path`
    (German docstrings/comments, SVG-path↔Shapely conversion) — not called by any route or
    anything else in the file; look like leftover scaffolding from before the rings-based
    coordinate contract was settled on.
- **A route not previously listed here**: `POST /api/image/detect-pattern/crop-tile` and
  `POST /api/image/infer-stencil-palette-preview` (both companions to already-documented image
  routes), and `POST /api/open-along-path` (the real "Split Path" tool backend, distinct from the
  area-split `/api/split-path` it used to be wired to) were missing from the previous pass of this
  table — all three are now covered in the `api.py` route section below, which also expanded from
  25 to the current 41 routes (the difference is mostly the smart-shapes/shape-modules/presets/
  projects persistence CRUD routes, added since the last time this section was written).
- **`models/channels.py` (not previously covered by this doc — added since the last pass):** the
  shared-channel rearchitecture (ROADMAP #41) — `Channel`/`ChannelBinding` with kinds
  random/reactive/optimizing/manual/calc, plus a Phase-5 addition, `manual_color`
  (`ManualColorChannel`), for a literal-hex-color channel distinct from the numeric
  `ManualChannel`. `resolve_group_color_rule(rule, group_by, group_keys, channels_by_id,
  context=None, previous=None)` resolves a per-group-key `GroupColorRule` (a default color plus
  optional per-key overrides, each a plain hex string or a `ChannelBinding`) against a shape's
  `group_keys` — see `api/CLAUDE.md`'s own entry for the full contract (dangling-reference
  fallback chain, the hue-wheel placeholder for non-color channel kinds). Wired into
  `POST /api/load-interface/smart-shapes/generate` (an optional `group_color_rule`/
  `previous_resolved_colors` in the request body produces a `resolvedColors` field in the
  response) and persisted via two new `smart_shapes` columns
  (`db/migrations/0008_smart_shape_group_colors.sql`).
- **Optimizer-engine upgrade (on top of the above):** `resolve_optimizing_channel` (channels.py)
  and `OptimizingInput.optimize` (inputs.py) no longer do a blind bounded random search — both now
  call `scipy.optimize.differential_evolution`, with `max_iter` converted to DE's own `maxiter`
  and DE's own `seed` set from the same per-cell deterministic seed plan used to reseed the
  ambient RNG per trial (that reseeding logic is untouched). `OptimizingChannel` was split into
  `OptimizerRange` (search domain/budget — `bounds`, `max_iter`, a new `wall_clock_budget` seconds
  option honored via a DE callback that stops gracefully once the deadline passes, `mode`) and
  `PenaltyFun` (a reusable, ID-referenceable scoring term combined via the same safe-eval
  mechanism `Calculation` uses — several PenaltyFuns can reference each other's own weighted value
  by name in an `expr`). Old plain `objective_expr` strings still work unchanged; `OptimizingChannel`
  is kept as an alias of `OptimizerRange` and `resolve_optimizing_channel`'s external signature is
  unchanged, so no caller needed touching. Also new: `resolve_discrete_assignment(cost_matrix)`
  (Hungarian algorithm via `scipy.optimize.linear_sum_assignment`), a separate pure entry point for
  exact N-slot/N-candidate assignment. Tests: `py_patterns/tests/test_optimizer_engine.py`.
- **`exact_assignment` group-color mode (wires `resolve_discrete_assignment` into
  `resolve_group_color_rule`):** a `GroupColorRule` with `mode: 'exact_assignment'` carries
  `candidateColors: list[str]` (hex) and optional `targetColors: {jsonkey: hex}` instead of
  `perKeyBindings`/`defaultBinding`. The distinct projected sub-keys (per `groupBy`) are the
  assignment "slots"; `_exact_assignment_cost` builds the NxM cost matrix — real LAB distance
  (`pixel_transformer.hex_to_lab`) per slot when `targetColors` supplies that slot's target color,
  else a placeholder index-distance cost (no image/pixel signal reaches this function today, only
  the rule dict + channel registry — see `api/CLAUDE.md` for exactly what's missing to make this
  real everywhere). N > M is handled by cycling `candidateColors` (`param_preparation.cycle_list`)
  up to N before assignment; N < M leaves extra candidates unused (Hungarian handles the
  rectangular case natively). Tests: `test_group_color_rule.py::TestExactAssignmentMode`.

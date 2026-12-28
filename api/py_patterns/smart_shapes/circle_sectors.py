from geopandas import GeoSeries
from math import pi, sin, cos, ceil
from ..models.randomizer import Randomizer, resolveRandomizer
from ..geom_helpers.curve_modifications import make_artistic_curve_param_variants, make_artistic_curve
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts, GroupedGeom, assemble_grouped
import numpy as np

import shapely
from shapely.geometry import Polygon, MultiPolygon, LineString
from shapely.ops import unary_union
from shapely.validation import make_valid
from typing import Annotated, List, Tuple, Union
from annotated_types import Gt, Ge, Interval, Len

@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts
def create_circle_sectors(
    n: Annotated[int, Ge(1), "Total number of sectors to generate incl. empty"] = 16,
    radius: Annotated[float, Gt(0), "Absolute external radius"] = 650,
    rings: Annotated[Union[
        Annotated[float, Interval(ge=0, le=1)],
        List[Annotated[float, Interval(ge=0, le=1)]]
        ], "Radial steps (0.0 to 1.0). Alternates between solid and gap from radius downwards. Add 1.0 twice to invert the outer ring (a single 1.0 is redundant with the implicit outer boundary and has no effect)"] = [],
    ring_keep_first: Annotated[bool, "Whether the ring sequence starts with a solid band (True, default) or a gap (False)"] = True,
    every_nth: Annotated[List[Annotated[int, Ge(1)]], "Step size for filtering sectors"] = [2],
    keep_nth: Annotated[bool, "Whether to keep or discard every nth sector"] = False,regularity: Annotated[List[Annotated[float, Interval(ge=0, le=1)]], "Relative segment size (cycling)"] = [1.0],
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius) — moves the sector apex and every ring together, always reaching the true outer edge"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    vanishing_point_x: Annotated[float, "Sector-apex-only offset x (factor of radius) — moves where the sectors originate while rings stay on the true outer circle; sectors can undershoot the edge when this is far from 0, kept as a deliberate look"] = 0.,
    vanishing_point_y: Annotated[float, "Sector-apex-only offset y (factor of radius)"] = 0.,
    concentric_offset_x: Annotated[float, "Inner-ring funnel offset x (factor of radius) — the outer ring always stays on the true circle; inner rings funnel toward this point as radius shrinks"] = 0.,
    concentric_offset_y: Annotated[float, "Inner-ring funnel offset y (factor of radius)"] = 0.,
    clip: Annotated[bool, "Clip sectors to the true outer circle. When False, sectors can extend beyond it (e.g. with a large vanishing_point offset)"] = True,
    edge_wiggle: Annotated[dict, "Parameters for organic edge distortion"] = {},
    ring_wiggle: Annotated[dict, "Parameters for wiggly concentric rings"] = {},
    avoid_touch: Annotated[bool, "Prevents overlapping during wiggle/taming"] = True,
    n_segments: Annotated[int, Ge(3), "Resolution of arcs"] = 360,
    center_sector: Annotated[bool, "Centers geometry on angular steps"] = True,
    meld: Annotated[bool, "Whether to merge geometries"] = True,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show preview plot"] = False,
    return_groups: Annotated[bool, "Deprecated / no-op: grouping is now always computed and returned regardless of this flag (see assemble_grouped in smart_shape_helpers.py). Kept only so old callers passing it explicitly don't hit a TypeError."] = False,
) -> "Polygon | MultiPolygon":
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))
    # Frontend/legacy callers may still pass a stale non-dict (e.g. an old-schema list) for these
    # -- normalize once here so every len(...)>0 check downstream can't crash on `**a_list`.
    edge_wiggle = edge_wiggle if isinstance(edge_wiggle, dict) else {}
    ring_wiggle = ring_wiggle if isinstance(ring_wiggle, dict) else {}

    # 1. Angles and Filtering (Vectorized)
    reg_arr = np.array(cycle_list(regularity, n=n))
    steps = np.concatenate([[0], np.cumsum(reg_arr) / np.sum(reg_arr) * 2 * pi])
    if center_sector: steps -= (steps[1] / 2)
    
    indices = np.arange(n)
    mask = np.any([ (indices % nth) == 0 for nth in every_nth ], axis=0) if every_nth else np.ones(n, bool)
    if not keep_nth and every_nth: mask = ~mask
    
    # If there is only one sector, ignore filters to span full circle
    if n == 1:
        active_steps = np.array([[0.0, 2 * pi]])
    else:
        active_steps = np.column_stack([steps[:-1][mask], steps[1:][mask]])
        
    # 2. Radial Levels Logic
    lvls = sorted([rings] if isinstance(rings, (int, float)) else rings, reverse=True)
    # ROADMAP: outer ring is included by default; only suppressed when the caller explicitly
    # includes 1.0 in `rings` (an explicit check here, not the old accidental parity-drift from
    # a duplicate leading 1.0 -- that produced a degenerate 1.0-to-1.0 ring AND silently shifted
    # every other ring's solid/gap classification by one).
    if lvls and lvls[0] == 1.0:
        lvls = lvls[1:]
    pts = [1.0] + lvls
    if pts[-1] > 0: pts.append(0.0)
    
    r_inner_actual = pts[1] * radius if len(pts) > 1 else 0.0
    
    sx, sy = anchor_x * radius, anchor_y * radius
    apx, apy = vanishing_point_x * radius + sx, vanishing_point_y * radius + sy
    dx, dy = concentric_offset_x * radius, concentric_offset_y * radius
    ext = 2 * radius

    # 3. Geometry Generation (Wiggle & Taming)
    if len(edge_wiggle) > 0:
        w_params = make_artistic_curve_param_variants(**edge_wiggle)(2 * len(active_steps))
        
        wild_edges = []
        straight_edges = []
        edges = [None] * len(active_steps)

        # Step 1: Generate base geometries with appropriate seeding overrides
        for i, (s, e) in enumerate(active_steps):
            l_seg = [(apx, apy), (apx + ext * np.sin(s), apy + ext * np.cos(s))]
            r_seg = [(apx, apy), (apx + ext * np.sin(e), apy + ext * np.cos(e))]
            
            l_pars = w_params[2*i].copy()
            r_pars = w_params[2*i+1].copy()
            
            if r_pars.get("seed") is not None:
                r_pars["seed"] = r_pars["seed"] + 1337

            # Calculate distorted and reference geometries
            l_w = np.array(make_artistic_curve(l_seg, **l_pars))
            r_w = np.array(make_artistic_curve(r_seg, **r_pars))
            
            l_s = np.array(make_artistic_curve(l_seg, **{**l_pars, "amplitude": 0.0, "anchor_strictness": 1.0}))
            r_s = np.array(make_artistic_curve(r_seg, **{**r_pars, "amplitude": 0.0, "anchor_strictness": 1.0}))
            
            wild_edges.append((l_w, r_w))
            straight_edges.append((l_s, r_s))
            
            # Initial state (fully deformed, t=0.0)
            edges[i] = [l_w, r_w, active_steps[i, 0], active_steps[i, 1]]

        t_factors = np.zeros(len(active_steps))

        # Step 2: Reactive Collision Blending Loop (Internal edge self-intersection check)
        max_iter = 20 if avoid_touch else 0
        for it in range(max_iter):
            colliding_indices = []
            
            # Skip vertex index 0 to avoid false positives at the sector origin apex
            for idx, (l_f, r_f, _, _) in enumerate(edges):
                if LineString(l_f[1:]).intersects(LineString(r_f[1:])):
                    colliding_indices.append(idx)
            
            if not colliding_indices:
                break 
                
            current_tame_value = (it + 1) / max_iter
            
            # Linear interpolation for affected conflicting sectors to preserve avoid_touch
            for idx in colliding_indices:
                t_factors[idx] = current_tame_value
                t = current_tame_value
                l_w, r_w = wild_edges[idx]
                l_s, r_s = straight_edges[idx]
                
                l_final = (1.0 - t) * l_w + t * l_s
                r_final = (1.0 - t) * r_w + t * r_s
                
                edges[idx] = [l_final, r_final, active_steps[idx, 0], active_steps[idx, 1]]

        # Step 3: Build Final Polygons
        geoms = []
        for l_e, r_e, s, e in edges:
            if abs(e - s - 2 * pi) < 1e-6:
                geoms.append(Polygon([
                    (apx - ext, apy - ext), (apx + ext, apy - ext),
                    (apx + ext, apy + ext), (apx - ext, apy + ext)
                ]))
            else:
                n_arc = max(3, ceil(abs(e - s) / (2 * pi) * n_segments))
                arc_angles = np.linspace(s, e, n_arc + 1)
                outer_arc = np.column_stack([apx + ext * np.sin(arc_angles), apy + ext * np.cos(arc_angles)])
                
                all_coords = np.concatenate([l_e, outer_arc, r_e[::-1]])
                geoms.append(make_valid(Polygon(all_coords)))

    else:
        # Check if we have a single full 360-degree sector
        if len(active_steps) == 1 and abs(active_steps[0, 1] - active_steps[0, 0] - 2*pi) < 1e-6:
            geoms = [Polygon([
                (apx - ext, apy - ext), (apx + ext, apy - ext),
                (apx + ext, apy + ext), (apx - ext, apy + ext)
            ])]
        else:
            # Bulk vectorized polygon engine
            s_angles, e_angles = active_steps[:, 0], active_steps[:, 1]
            span = np.abs(e_angles - s_angles)
            n_arc = max(2, ceil(float(span.max()) / (2 * pi) * n_segments))
            arc_t = np.linspace(0.0, 1.0, n_arc + 1)
            arc_angles = s_angles[:, None] + (e_angles - s_angles)[:, None] * arc_t[None, :]
            arc_pts = np.stack([apx + ext * np.sin(arc_angles), apy + ext * np.cos(arc_angles)], axis=-1)
            apex_pts = np.broadcast_to([apx, apy], (len(active_steps), 1, 2))
            coords = np.concatenate([apex_pts, arc_pts], axis=1)
            geoms = shapely.polygons(coords).tolist()

    # 4. Final Clipping (The "Ring-Shredder" logic with Seamless Wiggle)
    total_result = []
    group_keys = []  # parallel to total_result: (ring_idx, element_idx)
    boundary_angles = np.linspace(0, 2 * pi, n_segments)
    sin_b, cos_b = np.sin(boundary_angles), np.cos(boundary_angles)

    if len(ring_wiggle) > 0:
        w_params_rings = make_artistic_curve_param_variants(**ring_wiggle)(len(pts))

    # Pre-calculate base wild and straight coordinate shapes for all ring levels
    wild_ring_coords = []
    straight_ring_coords = []
    for i, s in enumerate(pts):
        base_coords = np.column_stack([
            s * radius * sin_b + (1 - s) * dx + sx,
            s * radius * cos_b + (1 - s) * dy + sy
        ])
        if len(ring_wiggle) > 0 and s < 1.0:
            pars = w_params_rings[i].copy()
            if pars.get("seed") is not None:
                pars["seed"] = pars["seed"] + (i * 100)
            w_coords = np.array(make_artistic_curve(base_coords, **pars))
            s_coords = np.array(make_artistic_curve(base_coords, **{**pars, "amplitude": 0.0, "anchor_strictness": 1.0}))
        else:
            w_coords = base_coords.copy()
            s_coords = base_coords.copy()
        wild_ring_coords.append(w_coords)
        straight_ring_coords.append(s_coords)

    # Reactive Ring Taming Loop (prevents inner ring levels from escaping outer levels)
    t_factors_rings = np.zeros(len(pts))
    max_iter = 20 if (avoid_touch and len(ring_wiggle) > 0) else 0
    for it in range(max_iter):
        intersections_found = False
        for i in range(len(pts) - 1):
            poly_hi = Polygon(wild_ring_coords[i])
            poly_lo = Polygon(wild_ring_coords[i + 1])
            if not poly_hi.contains(poly_lo) or poly_hi.boundary.intersects(poly_lo.boundary):
                intersections_found = True
                current_tame_value = (it + 1) / max_iter
                t_factors_rings[i + 1] = max(t_factors_rings[i + 1], current_tame_value)
                t = t_factors_rings[i + 1]
                wild_ring_coords[i + 1] = (1.0 - t) * wild_ring_coords[i + 1] + t * straight_ring_coords[i + 1]
        if not intersections_found:
            break

    def _ring_poly(level_idx):
        return make_valid(Polygon(wild_ring_coords[level_idx]))

    # Outer boundary (s = 1.0, index 0 remains un-deformed)
    outer_boundary = _ring_poly(0)

    for element_idx, seg in enumerate(geoms):
        seg_clipped = shapely.intersection(seg, outer_boundary) if clip else seg
        for i in range(len(pts) - 1):
            if (i % 2 == 0) == ring_keep_first: # Solid rings processing
                ring_idx = i // 2
                ring = _ring_poly(i)
                if pts[i + 1] > 0:
                    ring = ring.difference(_ring_poly(i + 1))

                final_part = shapely.intersection(seg_clipped, ring)
                if not final_part.is_empty:
                    if hasattr(final_part, 'geoms'):
                        for sub in final_part.geoms:
                            if not sub.is_empty:
                                total_result.append(sub)
                                group_keys.append((ring_idx, element_idx))
                    else:
                        total_result.append(final_part)
                        group_keys.append((ring_idx, element_idx))

    # 5. Output -- grouping is always computed; `meld` only controls whether touching/overlapping
    # parts get fused (see assemble_grouped's docstring).
    kept = [(g, k) for g, k in zip(total_result, group_keys) if not g.is_empty]
    res = assemble_grouped([g for g, _ in kept], ['ring', 'element'], [k for _, k in kept], meld)
    if plot:
        GeoSeries([res if not isinstance(res, GroupedGeom) else res.geom]).plot(cmap='viridis', alpha=.5)
    return res

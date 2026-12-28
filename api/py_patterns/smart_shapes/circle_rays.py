from typing import Annotated, List, Tuple, Literal
from annotated_types import Gt, Ge, Interval, Len
from shapely.geometry import Polygon, MultiPolygon, LineString
from shapely.affinity import translate, rotate
from shapely.ops import unary_union
from shapely.validation import make_valid
import shapely
from geopandas import GeoSeries
from math import pi, sin, cos, ceil
import numpy as np
from ..models.randomizer import Randomizer, resolveRandomizer
from ..geom_helpers.curve_modifications import make_artistic_curve_param_variants, make_artistic_curve
from ..param_preparation import validate_input, apply_on_params, cycle_list, stretch_list
from typing import Annotated, List, Tuple, Union, Literal
from annotated_types import Gt, Ge, Interval, Len
import shapely
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts, GroupedGeom, assemble_grouped

@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts
def create_circle_rays(
    n: Annotated[int, Ge(1), "Number of circular rays"] = 16,
    radius: Annotated[float, Gt(0), "Radius of the circle"] = 650,
    rings: Annotated[Union[float, List[float]], Interval(ge=0, le=1), "Radial steps (0.0 to 1.0). Alternates between solid and gap from radius downwards. Add 1.0 twice to invert the outer ring (a single 1.0 is redundant with the implicit outer boundary and has no effect)"] = [],
    ring_keep_first: Annotated[bool, "Whether the ring sequence starts with a solid band (True, default) or a gap (False)"] = True,
    width: Annotated[List[float], Ge(0), "Width of the rays, as a fraction of radius"] = [0.05],
    regularity: Annotated[List[float], Interval(ge=0, le=1), "Regularity of the rays"] = [1.0],
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius) — moves the ray origin and outer boundary/rings together, always reaching the true outer edge"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    vanishing_point_x: Annotated[float, "Ray-origin-only offset x (factor of radius) — moves where rays originate while the outer boundary/rings stay on the true circle; rays can undershoot the edge when this is far from 0"] = 0.,
    vanishing_point_y: Annotated[float, "Ray-origin-only offset y (factor of radius)"] = 0.,
    concentric_offset_x: Annotated[float, "Inner-ring funnel offset x (factor of radius) — the outer boundary always stays on the true circle; inner rings funnel toward this point as radius shrinks"] = 0.,
    concentric_offset_y: Annotated[float, "Inner-ring funnel offset y (factor of radius)"] = 0.,
    clip: Annotated[bool, "Clip rays to the true outer circle. When False, rays can extend beyond it (e.g. with a large vanishing_point offset)"] = True,
    edge_wiggle: Annotated[dict, "Parameters for organic edge distortion"] = {},
    ring_wiggle: Annotated[dict, "Wiggly-edge parameter overrides for the inner ring boundaries, passed to make_artistic_curve_param_variants"] = {},
    flat_ends: Annotated[bool, "Rays are exactly one radius long with flat (square) ends instead of long rays clipped to the circle, so their tips are not circular arcs. Ignores clip at the outer edge"] = False,
    avoid_touch: Annotated[bool, "Shrink rays slightly so neighboring rays don't touch"] = True,
    n_segments: Annotated[int, Ge(3), "Number of segments used to approximate each ray's curved edges"] = 360,
    meld: Annotated[bool, "Merge all rays into a single unioned shape instead of a MultiPolygon"] = True,
    seed: Annotated[int, "Random seed for wiggle/regularity randomization"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
    return_groups: Annotated[bool, "Deprecated / no-op: grouping is now always computed and returned regardless of this flag (see assemble_grouped in smart_shape_helpers.py). Kept only so old callers passing it explicitly don't hit a TypeError."] = False,
) -> "Polygon | MultiPolygon":
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    # Frontend/legacy callers may still pass a stale non-dict (e.g. an old-schema list) for these
    # -- normalize once here so every len(...)>0 check downstream can't crash on `**a_list`.
    edge_wiggle = edge_wiggle if isinstance(edge_wiggle, dict) else {}
    ring_wiggle = ring_wiggle if isinstance(ring_wiggle, dict) else {}

    # 1. Regularity & Steps
    step_sizes = cycle_list(regularity, n=n, t=np.array)
    absolute_steps = np.cumsum([0] + (step_sizes / np.sum(step_sizes) * 2 * pi).tolist())
    n_segments = max(n, n_segments)

    # 2. Width Vectorization -- width is a fraction of radius, converted to absolute units here so
    # every downstream use (ray corners, avoid_touch's r_min) stays in the same coordinate space as
    # radius/apx/apy without needing to know about the fraction convention itself.
    width_arr = np.array(cycle_list(width, n=n)) * radius

    # 3. Center Logic & Outer Boundary
    sx, sy = anchor_x * radius, anchor_y * radius
    apx, apy = vanishing_point_x * radius + sx, vanishing_point_y * radius + sy
    dx, dy = concentric_offset_x * radius, concentric_offset_y * radius
    seg_angles = np.linspace(0, 2 * pi, n_segments, endpoint=False)
    sin_seg, cos_seg = np.sin(seg_angles), np.cos(seg_angles)

    def _ring_poly(s, current_level_idx=None):
        """Ring boundary at normalized radius s (0=center, 1=outer edge). Funnels toward the
        concentric offset as s shrinks, then rigidly translated by anchor."""
        x = s * radius * sin_seg + (1 - s) * dx + sx
        y = s * radius * cos_seg + (1 - s) * dy + sy
        coords = np.column_stack([x, y])
        
        # Apply seamless ring wiggle matching the logic from create_circle_sectors
        if len(ring_wiggle) > 0 and s < 1.0 and current_level_idx is not None:
            # Generate parameter variants based on the number of ring cuts
            w_params_rings = make_artistic_curve_param_variants(**ring_wiggle)(len(pts))
            pars_ring = w_params_rings[current_level_idx].copy()
            if pars_ring.get("seed") is not None:
                pars_ring["seed"] = pars_ring["seed"] + (current_level_idx * 100)
            # `coords` is an open loop (seg_angles uses endpoint=False, so the last point doesn't
            # repeat the first) -- make_artistic_curve only wiggles the segments it's given, so
            # the implicit wrap-around segment Polygon() draws from the last point back to the
            # first would otherwise stay a straight, un-wiggled line while every other segment on
            # the ring is organic (looks like a sudden perpendicular jump at one spot). Close the
            # loop explicitly before wiggling, then drop the duplicate closing point since
            # Polygon() re-closes the ring on its own.
            closed_coords = np.vstack([coords, coords[0]])
            coords = np.array(make_artistic_curve(closed_coords, **pars_ring))[:-1]

        return make_valid(Polygon(coords))

    # Determine ring levels beforehand to handle ring_wiggle indices properly
    lvls = sorted([rings] if isinstance(rings, (int, float)) else rings, reverse=True)
    # ROADMAP: outer ring is included by default; only suppressed when the caller explicitly
    # includes 1.0 in `rings` (an explicit check here, not the old accidental parity-drift from
    # a duplicate leading 1.0 -- that produced a degenerate 1.0-to-1.0 ring AND silently shifted
    # every other ring's solid/gap classification by one).
    if lvls and lvls[0] == 1.0:
        lvls = lvls[1:]
    pts = [1.0] + lvls
    if pts[-1] > 0:
        pts.append(0.0)

    # Outer boundary remains pristine (s = 1.0, index 0)
    crcl_outer = _ring_poly(1.0, current_level_idx=0)

    # 4. Raw Ray Corners — rays always originate at the apex point (apx, apy)
    ext = radius if flat_ends else 2 * radius # flat_ends: rays stop at the radius instead of being clipped later
    abs_steps_arr = np.array(absolute_steps[:n])
    sin_a, cos_a = np.sin(abs_steps_arr), np.cos(abs_steps_arr)
    sin_off, cos_off = cos_a, -sin_a

    half_w = width_arr * 0.5
    il_x, il_y = apx - half_w * sin_off, apy - half_w * cos_off
    ir_x, ir_y = apx + half_w * sin_off, apy + half_w * cos_off
    or_x, or_y = apx + ext * sin_a + half_w * sin_off, apy + ext * cos_a + half_w * cos_off
    ol_x, ol_y = apx + ext * sin_a - half_w * sin_off, apy + ext * cos_a - half_w * cos_off
    raw_corners = list(zip(zip(il_x, il_y), zip(ir_x, ir_y), zip(or_x, or_y), zip(ol_x, ol_y)))
    
    def build_ray_from_edges(left_line, right_line):
        return make_valid(Polygon(np.concatenate([left_line, right_line[::-1]])))
        
    # 5. Wiggle & Taming Logic
    if len(edge_wiggle) > 0:
        w_params = make_artistic_curve_param_variants(**edge_wiggle)(2 * n)
        
        wild_edges = []
        straight_edges = []
        ray_edge_coords = [None] * n

        # Step 1: Generate base geometries with custom seed offsets to prevent touch artifacts
        for i, (il, ir, or_, ol) in enumerate(raw_corners):
            l_seg = [il, ol]
            r_seg = [ir, or_]
            
            l_pars = w_params[2*i].copy()
            r_pars = w_params[2*i+1].copy()
            
            if r_pars.get("seed") is not None:
                r_pars["seed"] = r_pars["seed"] + 1337

            # Compute wild distorted and reference straight edges
            l_w = np.array(make_artistic_curve(l_seg, **l_pars))
            r_w = np.array(make_artistic_curve(r_seg, **r_pars))
            
            l_s = np.array(make_artistic_curve(l_seg, **{**l_pars, "amplitude": 0.0, "anchor_strictness": 1.0}))
            r_s = np.array(make_artistic_curve(r_seg, **{**r_pars, "amplitude": 0.0, "anchor_strictness": 1.0}))
            
            wild_edges.append((l_w, r_w))
            straight_edges.append((l_s, r_s))
            
            # Initial state (fully deformed, t=0.0)
            ray_edge_coords[i] = [l_w, r_w]

        # Manage individual t-factors for left and right edges per ray to protect avoid_touch
        # Format: (n, 2) -> Column 0 = Left, Column 1 = Right
        t_factors = np.zeros((n, 2))
        rays = [build_ray_from_edges(*ec) for ec in ray_edge_coords]

        # Step 2: First Taming Loop (Internal edge self-intersection handling per ray)
        max_iter = 20 if avoid_touch else 0
        for it in range(max_iter):
            # Check if left and right edge coordinates of the same ray cross each other
            # Skip vertex index 0 to avoid false positives at the ray apex point
            crossing = [i for i in range(n) if LineString(ray_edge_coords[i][0][1:]).intersects(LineString(ray_edge_coords[i][1][1:]))]
            if not crossing: 
                break
                
            current_tame_value = (it + 1) / max_iter
            
            # Smooth out affected rays through linear interpolation
            for idx in crossing:
                t_factors[idx, :] = current_tame_value # Tame both edges of this specific ray
                l_w, r_w = wild_edges[idx]
                l_s, r_s = straight_edges[idx]
                
                l_final = (1.0 - current_tame_value) * l_w + current_tame_value * l_s
                r_final = (1.0 - current_tame_value) * r_w + current_tame_value * r_s
                
                ray_edge_coords[idx] = [l_final, r_final]
                rays[idx] = build_ray_from_edges(l_final, r_final)
                
        # Step 3: Second Taming Loop (Neighborhood collision protection matching avoid_touch)
        if avoid_touch and n > 1:
            angular_gaps = np.diff(absolute_steps)
            r_min = np.max((width_arr / 2 + np.roll(width_arr, -1) / 2) / (angular_gaps + 1e-9)) * 1.01
            crcl_inner_check = Polygon(np.column_stack([
                apx + r_min * np.sin(seg_angles),
                apy + r_min * np.cos(seg_angles)
            ]))
            max_iter = 20 if avoid_touch else 0
            for it in range(max_iter):
                rays_outside = [shapely.difference(r, crcl_inner_check) for r in rays]
                tame_map = {}
                
                # Check if ray i intersects its direct neighbor ray j
                for i in range(n):
                    j = (i + 1) % n
                    if not rays_outside[i].is_empty and not rays_outside[j].is_empty:
                        if rays_outside[i].intersects(rays_outside[j]):
                            tame_map.setdefault(i, set()).add(1) # Tame right edge of ray i
                            tame_map.setdefault(j, set()).add(0) # Tame left edge of ray j
                            
                if not tame_map: 
                    break
                    
                current_tame_value = (it + 1) / max_iter
                
                # Exclusively adjust conflicting neighboring edges
                for idx, edges_to_tame in tame_map.items():
                    l_w, r_w = wild_edges[idx]
                    l_s, r_s = straight_edges[idx]
                    
                    # Update local t-factors
                    for ei in edges_to_tame:
                        t_factors[idx, ei] = max(t_factors[idx, ei], current_tame_value)
                        
                    # Re-blend geometry using separate left/right t-factors
                    tl, tr = t_factors[idx, 0], t_factors[idx, 1]
                    l_final = (1.0 - tl) * l_w + tl * l_s
                    r_final = (1.0 - tr) * r_w + tr * r_s
                    
                    ray_edge_coords[idx] = [l_final, r_final]
                    rays[idx] = build_ray_from_edges(l_final, r_final)
    else:
        if n == 1:
            # 360-degree boundary condition: create a giant box fallback covering all space
            rays = [Polygon([
                (apx - ext, apy - ext), (apx + ext, apy - ext), 
                (apx + ext, apy + ext), (apx - ext, apy + ext)
            ])]
        else:
            coords = np.stack([il_x, il_y, ir_x, ir_y, or_x, or_y, ol_x, ol_y], axis=1).reshape(-1, 4, 2)
            rays = shapely.polygons(coords).tolist()

    # 6. Radial Levels (Centered Slicing with Seamless Wiggle applied to levels)
    rings_list = []
    for i in range(len(pts) - 1):
        if (i % 2 == 0) == ring_keep_first:
            # flat_ends: widen the outermost ring so the square ray tips aren't re-clipped to the circle
            ring = _ring_poly(1.5 if (flat_ends and i == 0) else pts[i], current_level_idx=i)
            if pts[i + 1] > 0:
                ring = ring.difference(_ring_poly(pts[i + 1], current_level_idx=i+1))
            rings_list.append(ring)

    # 7. Final Assembly (Optimized via Vectorized Array Broadcasting)
    rays_arr = np.array(rays, dtype=object)
    
    # Fast bulk intersection with outer boundary if clip is True
    if clip and not flat_ends:
        rays_arr = shapely.intersection(rays_arr, crcl_outer)
        
    # Broadcast intersection of all rays against all rings down at the C++ GEOS layer
    grid_intersections = shapely.intersection(rays_arr[:, np.newaxis], np.array(rings_list, dtype=object))

    # Flatten the grid result array (row-major: ray/element_idx varies slowest, ring_idx
    # fastest -- matches grid_intersections' (n_rays, n_rings) shape) and build the parallel
    # (ring_idx, element_idx) key list in the same pass so it never drifts from the geometry list.
    n_rings = len(rings_list)
    flat = grid_intersections.ravel()
    keep_mask = ~shapely.is_empty(flat)
    final_parts = []
    group_keys = []
    for flat_idx in np.nonzero(keep_mask)[0]:
        element_idx, ring_idx = divmod(int(flat_idx), n_rings)
        part = flat[flat_idx]
        if hasattr(part, 'geoms'):
            for sub in part.geoms:
                if not sub.is_empty:
                    final_parts.append(sub)
                    group_keys.append((ring_idx, element_idx))
        else:
            final_parts.append(part)
            group_keys.append((ring_idx, element_idx))

    # 8. Output -- grouping is always computed; `meld` only controls whether touching/overlapping
    # parts get fused (see assemble_grouped's docstring).
    res = assemble_grouped(final_parts, ['ring', 'element'], group_keys, meld)
    if plot:
        GeoSeries([res if not isinstance(res, GroupedGeom) else res.geom]).plot(cmap='viridis', alpha=.5, aspect='equal')
    return res
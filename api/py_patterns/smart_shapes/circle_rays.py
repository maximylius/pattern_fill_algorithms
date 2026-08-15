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
from ..geom_helpers.curve_modifications import make_wiggly, make_wiggly_param_variants, tame_curve
from ..param_preparation import validate_input, apply_on_params, cycle_list, stretch_list
from typing import Annotated, List, Tuple, Union, Literal
from annotated_types import Gt, Ge, Interval, Len
import shapely
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts

@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts
def create_circle_rays(
    n: Annotated[int, Ge(1), "Number of circular rays"] = 16,
    radius: Annotated[float, Gt(0), "Radius of the circle"] = 650,
    rings: Annotated[Union[float, List[float]], Interval(ge=0, le=1), "Radial steps. Alternates between solid and gap from radius downwards"] = 0.1,
    width: Annotated[List[float], Ge(0), "Width of the rays"] = [30.0],
    regularity: Annotated[List[float], Interval(ge=0, le=1), "Regularity of the rays"] = [1.0],
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius) — moves the ray origin and outer boundary/rings together, always reaching the true outer edge"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    vanishing_point_x: Annotated[float, "Ray-origin-only offset x (factor of radius) — moves where rays originate while the outer boundary/rings stay on the true circle; rays can undershoot the edge when this is far from 0"] = 0.,
    vanishing_point_y: Annotated[float, "Ray-origin-only offset y (factor of radius)"] = 0.,
    concentric_offset_x: Annotated[float, "Inner-ring funnel offset x (factor of radius) — the outer boundary always stays on the true circle; inner rings funnel toward this point as radius shrinks"] = 0.,
    concentric_offset_y: Annotated[float, "Inner-ring funnel offset y (factor of radius)"] = 0.,
    clip: Annotated[bool, "Clip rays to the true outer circle. When False, rays can extend beyond it (e.g. with a large vanishing_point offset)"] = True,
    wiggle_args: Annotated[list, "Wiggly-edge parameter overrides, passed to make_wiggly_param_variants"] = [],
    avoid_touch: Annotated[bool, "Shrink rays slightly so neighboring rays don't touch"] = True,
    n_segements: Annotated[int, Ge(3), "Number of segments used to approximate each ray's curved edges"] = 360,
    meld: Annotated[bool, "Merge all rays into a single unioned shape instead of a MultiPolygon"] = True,
    seed: Annotated[int, "Random seed for wiggle/regularity randomization"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon | MultiPolygon":
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    
    # 1. Regularity & Steps
    step_sizes = cycle_list(regularity, n=n, t=np.array)
    absolute_steps = np.cumsum([0] + (step_sizes / np.sum(step_sizes) * 2 * pi).tolist())
    n_segements = max(n, n_segements)

    # 2. Width Vectorization
    width_arr = np.array(cycle_list(width, n=n))

    # 3. Center Logic & Outer Boundary
    sx, sy = anchor_x * radius, anchor_y * radius
    apx, apy = vanishing_point_x * radius + sx, vanishing_point_y * radius + sy
    dx, dy = concentric_offset_x * radius, concentric_offset_y * radius
    seg_angles = np.linspace(0, 2 * pi, n_segements, endpoint=False)
    sin_seg, cos_seg = np.sin(seg_angles), np.cos(seg_angles)

    def _ring_poly(s):
        """Ring boundary at normalized radius s (0=center, 1=outer edge). Funnels toward the
        concentric offset as s shrinks, then rigidly translated by anchor."""
        x, y = s * radius * sin_seg + (1 - s) * dx + sx, s * radius * cos_seg + (1 - s) * dy + sy
        return Polygon(np.column_stack([x, y]))

    crcl_outer = _ring_poly(1.0)

    # 4. Raw Ray Corners — rays always originate at the apex point (apx, apy)
    ext = 2 * radius # Extension beyond outer for clipping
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
    if len(wiggle_args) > 0:
        ray_edge_coords = []
        w_params = make_wiggly_param_variants(**wiggle_args)(2 * n)
        for i, (il, ir, or_, ol) in enumerate(raw_corners):
            l_e = make_wiggly([il, ol], *w_params[2*i])
            r_e = make_wiggly([ir, or_], *w_params[2*i+1])
            ray_edge_coords.append([l_e, r_e])

        rays = [build_ray_from_edges(*ec) for ec in ray_edge_coords]
        
        # Taming iterations
        for it in range(20):
            crossing = [i for i in range(n) if LineString(ray_edge_coords[i][0]).crosses(LineString(ray_edge_coords[i][1]))]
            if not crossing: break
            tf = 0.96**it - 0.01
            for idx in crossing:
                for ei in range(2):
                    ray_edge_coords[idx][ei] = tame_curve(ray_edge_coords[idx][ei], tf, 0.98**it * w_params[2*idx+ei][0])
                rays[idx] = build_ray_from_edges(*ray_edge_coords[idx])
                
        if avoid_touch and n > 1:
            angular_gaps = np.diff(absolute_steps)
            r_min = np.max((width_arr / 2 + np.roll(width_arr, -1) / 2) / (angular_gaps + 1e-9)) * 1.01
            crcl_inner_check = Polygon(np.column_stack([
                apx + r_min * np.sin(seg_angles),
                apy + r_min * np.cos(seg_angles)
            ]))
            
            for it in range(20):
                rays_outside = [shapely.difference(r, crcl_inner_check) for r in rays]
                tame_map = {}
                for i in range(n):
                    j = (i + 1) % n
                    if not rays_outside[i].is_empty and not rays_outside[j].is_empty:
                        if rays_outside[i].intersects(rays_outside[j]):
                            tame_map.setdefault(i, set()).add(1)
                            tame_map.setdefault(j, set()).add(0)
                if not tame_map: break
                tf = 0.96**it - 0.01
                for idx, edges in tame_map.items():
                    for ei in edges:
                        ray_edge_coords[idx][ei] = tame_curve(ray_edge_coords[idx][ei], tf, 0.98**it * w_params[2*idx+ei][0])
                    rays[idx] = build_ray_from_edges(*ray_edge_coords[idx])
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

    # 6. Radial Levels (Centered Slicing)
    lvls = sorted([rings] if isinstance(rings, (int, float)) else rings, reverse=True)
    pts = [1.0] + lvls
    if pts[-1] > 0: pts.append(0.0)
    
    rings_list = []
    for i in range(len(pts) - 1):
        if i % 2 == 0: 
            ring = _ring_poly(pts[i])
            if pts[i + 1] > 0:
                ring = ring.difference(_ring_poly(pts[i + 1]))
            rings_list.append(ring)
            
    # 7. Final Assembly (Optimized via Vectorized Array Broadcasting)
    rays_arr = np.array(rays, dtype=object)
    
    # Fast bulk intersection with outer boundary if clip is True
    if clip:
        rays_arr = shapely.intersection(rays_arr, crcl_outer)
        
    # Broadcast intersection of all rays against all rings down at the C++ GEOS layer
    # Grid shape result: (len(rays), len(rings_list))
    grid_intersections = shapely.intersection(rays_arr[:, np.newaxis], np.array(rings_list, dtype=object))
    
    # Flatten the grid result array and strip empty geometries instantly
    final_parts = grid_intersections.ravel()
    final_parts = final_parts[~shapely.is_empty(final_parts)].tolist()

    # 8. Output
    res = unary_union(final_parts) if meld else MultiPolygon([p for p in final_parts if not p.is_empty])
    if plot:
        GeoSeries([res]).plot(cmap='viridis', alpha=.5, aspect='equal')
    return res


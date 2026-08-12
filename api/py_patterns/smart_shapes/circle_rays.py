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
from .smart_shape_helpers import apply_geom_transforms

@apply_on_params(resolveRandomizer)
@apply_geom_transforms
def create_circle_rays(
    n_rays: Annotated[int, Ge(1)] = 16,
    r_outer: Annotated[float, Gt(0)] = 650,
    r_levels: Annotated[Union[float, List[float]], Interval(ge=0, le=1)] = 0.1,
    width: Annotated[List[float], Ge(0)] = [30.0],
    regularity: Annotated[List[float], Interval(ge=0, le=1)] = [1.0],
    c_rel_x: float = 0.,
    c_rel_y: float = 0.,
    center_mode: Annotated[Literal['shift', 'apex_shift', 'distort'], "How c_rel_x/c_rel_y affects the outer boundary and radial levels: 'shift' (default) rigidly translates the ray origin and outer circle together, always reaching the true edge; 'apex_shift' moves only the ray origin while the outer circle/rings stay on the true, unshifted circle — rays can undershoot the edge when the center is far off, same look circle_sectors defaults to; 'distort' keeps the outer ring on the true circle but funnels inner rings toward the offset center, same interpolation circle_segments uses"] = 'shift',
    wiggle_args: list = [],
    avoid_touch: bool = True,
    n_segements: Annotated[int, Ge(3)] = 360,
    meld: bool = True,
    seed: int = None,
    plot: bool = False,
) -> "Polygon | MultiPolygon":
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    
    # 1. Regularity & Steps
    step_sizes = cycle_list(regularity, n=n_rays, t=np.array)
    absolute_steps = np.cumsum([0] + (step_sizes / np.sum(step_sizes) * 2 * pi).tolist())
    n_segements = max(n_rays, n_segements)

    # 2. Width Vectorization
    width_arr = np.array(cycle_list(width, n=n_rays))

    # 3. Center Logic & Outer Boundary (Now synced to relative center)
    cx, cy = c_rel_x * r_outer, c_rel_y * r_outer
    seg_angles = np.linspace(0, 2 * pi, n_segements, endpoint=False)
    sin_seg, cos_seg = np.sin(seg_angles), np.cos(seg_angles)

    def _ring_poly(s):
        """Ring boundary at normalized radius s (0=center, 1=outer edge), per center_mode.
        Rays themselves always originate at (cx, cy) regardless of mode — only the outer
        boundary / radial levels vary."""
        if center_mode == 'apex_shift':
            x, y = s * r_outer * sin_seg, s * r_outer * cos_seg
        elif center_mode == 'distort':
            x, y = s * r_outer * sin_seg + (1 - s) * cx, s * r_outer * cos_seg + (1 - s) * cy
        else:  # 'shift' (default) — outer boundary/rings rigidly follow the ray origin
            x, y = cx + s * r_outer * sin_seg, cy + s * r_outer * cos_seg
        return Polygon(np.column_stack([x, y]))

    crcl_outer = _ring_poly(1.0)

    # 4. Raw Ray Corners
    ext = 2 * r_outer # Extension beyond outer for clipping
    abs_steps_arr = np.array(absolute_steps[:n_rays])
    sin_a, cos_a = np.sin(abs_steps_arr), np.cos(abs_steps_arr)
    sin_off, cos_off = cos_a, -sin_a
    
    half_w = width_arr * 0.5
    il_x, il_y = cx - half_w * sin_off, cy - half_w * cos_off
    ir_x, ir_y = cx + half_w * sin_off, cy + half_w * cos_off
    or_x, or_y = cx + ext * sin_a + half_w * sin_off, cy + ext * cos_a + half_w * cos_off
    ol_x, ol_y = cx + ext * sin_a - half_w * sin_off, cy + ext * cos_a - half_w * cos_off
    raw_corners = list(zip(zip(il_x, il_y), zip(ir_x, ir_y), zip(or_x, or_y), zip(ol_x, ol_y)))

    def build_ray_from_edges(left_line, right_line):
        return make_valid(Polygon(np.concatenate([left_line, right_line[::-1]])))

    # 5. Wiggle & Taming Logic (Preserved)
    if len(wiggle_args) > 0:
        ray_edge_coords = []
        w_params = make_wiggly_param_variants(**wiggle_args)(2 * n_rays)
        for i, (il, ir, or_, ol) in enumerate(raw_corners):
            l_e = make_wiggly([il, ol], *w_params[2*i])
            r_e = make_wiggly([ir, or_], *w_params[2*i+1])
            ray_edge_coords.append([l_e, r_e])

        rays = [build_ray_from_edges(*ec) for ec in ray_edge_coords]

        # Taming iterations
        for it in range(20):
            crossing = [i for i in range(n_rays) if LineString(ray_edge_coords[i][0]).crosses(LineString(ray_edge_coords[i][1]))]
            if not crossing: break
            tf = 0.96**it - 0.01
            for idx in crossing:
                for ei in [0, 1]:
                    ray_edge_coords[idx][ei] = tame_curve(ray_edge_coords[idx][ei], tf, 0.98**it * w_params[2*idx+ei][0])
                rays[idx] = build_ray_from_edges(*ray_edge_coords[idx])

        if avoid_touch:
            angular_gaps = np.diff(absolute_steps)
            r_min = np.max((width_arr / 2 + np.roll(width_arr, -1) / 2) / (angular_gaps + 1e-9)) * 1.01
            # Inner check circle must also be centered at cx, cy
            crcl_inner_check = Polygon(np.column_stack([
                cx + r_min * np.sin(seg_angles), 
                cy + r_min * np.cos(seg_angles)
            ]))
            
            for it in range(20):
                rays_outside = [shapely.difference(r, crcl_inner_check) for r in rays]
                tame_map = {}
                for i in range(n_rays):
                    j = (i + 1) % n_rays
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
        rays = [Polygon([il, ir, or_, ol]) for il, ir, or_, ol in raw_corners]

    # 6. Radial Levels (Centered Slicing)
    lvls = sorted([r_levels] if isinstance(r_levels, (int, float)) else r_levels, reverse=True)
    pts = [1.0] + lvls
    if pts[-1] > 0: pts.append(0.0)

    # Pre-calculate rings, positioned per center_mode (see _ring_poly above)
    rings = []
    for i in range(len(pts) - 1):
        if i % 2 == 0: # Alternating solid/gap logic preserved
            ring = _ring_poly(pts[i])
            if pts[i + 1] > 0:
                ring = ring.difference(_ring_poly(pts[i + 1]))
            rings.append(ring)

    # 7. Final Assembly
    final_parts = []
    for ray in rays:
        clipped_ray = shapely.intersection(ray, crcl_outer)
        for ring in rings:
            part = shapely.intersection(clipped_ray, ring)
            if not part.is_empty: 
                final_parts.append(part)

    # 8. Output
    res = unary_union(final_parts) if meld else MultiPolygon([p for p in final_parts if not p.is_empty])
    if plot:
        from geopandas import GeoSeries
        GeoSeries([res]).plot(cmap='viridis', alpha=.5, aspect='equal')
    return res

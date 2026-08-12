from geopandas import GeoSeries
from math import pi, sin, cos, ceil
from ..models.randomizer import Randomizer, resolveRandomizer
from ..geom_helpers.curve_modifications import make_wiggly, make_wiggly_param_variants, tame_curve
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .smart_shape_helpers import apply_geom_transforms
import numpy as np
import shapely
from shapely.geometry import Polygon, MultiPolygon, LineString
from shapely.ops import unary_union
from shapely.validation import make_valid
from typing import Annotated, List, Tuple, Union, Literal
from annotated_types import Gt, Ge, Interval, Len

@apply_on_params(resolveRandomizer)
@apply_geom_transforms
# @validate_input
def create_circle_sectors(
    n_sectors: Annotated[int, Ge(1), "Total number of sectors to generate"] = 16,
    r_outer: Annotated[float, Gt(0), "Absolute external radius"] = 650,
    r_levels: Annotated[Union[Annotated[float, Interval(ge=0, le=1)], 
                              List[Annotated[float, Interval(ge=0, le=1)]]], 
                        "Radial steps. Alternates between solid and gap from r_outer downwards"] = 0.1,
    every_nth: Annotated[List[Annotated[int, Ge(1)]], "Step size for filtering sectors"] = [2],
    keep_nth: Annotated[bool, "If True, keeps only selected sectors"] = False,
    regularity: Annotated[List[Annotated[float, Interval(ge=0, le=1)]], "Distribution regularity"] = [1.0],
    c_rel_x: Annotated[float, "Relative center offset x"] = 0.,
    c_rel_y: Annotated[float, "Relative center offset y"] = 0.,
    center_mode: Annotated[Literal['apex_shift', 'shift', 'distort'], "How c_rel_x/c_rel_y affects the radial rings: 'apex_shift' (default) moves only the sector apex while rings stay on the true outer circle — sectors can undershoot the edge when the center is far off, kept as-is since it's a deliberate look; 'shift' rigidly translates the apex and rings together, always reaching the true edge; 'distort' keeps the outer ring on the true circle but funnels inner rings toward the offset center, same interpolation circle_segments uses"] = 'apex_shift',
    wiggle_args: Annotated[list, "Parameters for organic edge distortion"] = [],
    avoid_touch: Annotated[bool, "Prevents overlapping during wiggle/taming"] = True,
    n_segements: Annotated[int, Ge(3), "Resolution of arcs"] = 360,
    center_segment: Annotated[bool, "Centers geometry on angular steps"] = True,
    meld: Annotated[bool, "Whether to merge geometries"] = True,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show preview plot"] = False,
) -> "Polygon | MultiPolygon":
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))
    
    # 1. Angles and Filtering (Vectorized)
    reg_arr = np.array(cycle_list(regularity, n=n_sectors))
    steps = np.concatenate([[0], np.cumsum(reg_arr) / np.sum(reg_arr) * 2 * pi])
    if center_segment: steps -= (steps[1] / 2)
    
    indices = np.arange(n_sectors)
    mask = np.any([ (indices % nth) == 0 for nth in every_nth ], axis=0) if every_nth else np.ones(n_sectors, bool)
    if not keep_nth and every_nth: mask = ~mask
    active_steps = np.column_stack([steps[:-1][mask], steps[1:][mask]])

    # 2. Radial Levels Logic
    lvls = sorted([r_levels] if isinstance(r_levels, (int, float)) else r_levels, reverse=True)
    pts = [1.0] + lvls
    if pts[-1] > 0: pts.append(0.0)
    
    # We use the innermost r_level (the last "solid" one) for the inner hole clipping
    # This maintains your original avoid_touch logic
    r_inner_actual = pts[1] * r_outer if len(pts) > 1 else 0.0
    cx, cy = c_rel_x * r_outer, c_rel_y * r_outer
    ext = 2 * r_outer

    # 3. Geometry Generation (Wiggle & Taming)
    if len(wiggle_args) > 0:
        def build_seg(left_line, right_line, ngl_start, ngl_stop):
            n_arc = max(3, ceil(abs(ngl_stop - ngl_start) / (2 * pi) * n_segements))
            arc_angles = np.linspace(ngl_start, ngl_stop, n_arc + 1)
            outer_arc = np.column_stack([cx + ext * np.sin(arc_angles), cy + ext * np.cos(arc_angles)])
            return make_valid(Polygon(np.concatenate([left_line, outer_arc, right_line[::-1]])))

        w_params = make_wiggly_param_variants(**wiggle_args)(2 * len(active_steps))
        edges, segments = [], []
        
        for i, (s, e) in enumerate(active_steps):
            l_e = make_wiggly([(cx, cy), (cx + ext * np.sin(s), cy + ext * np.cos(s))], *w_params[2*i])
            r_e = make_wiggly([(cx, cy), (cx + ext * np.sin(e), cy + ext * np.cos(e))], *w_params[2*i+1])
            edges.append([l_e, r_e, s, e])
            segments.append(build_seg(l_e, r_e, s, e))

        # Iterative Taming
        for it in range(20):
            crossing = [i for i, seg in enumerate(segments) if LineString(edges[i][0]).crosses(LineString(edges[i][1]))]
            if not crossing: break
            for idx in crossing:
                for ei in [0, 1]:
                    edges[idx][ei] = tame_curve(edges[idx][ei], 0.96**it - 0.01, 0.98**it * w_params[2*idx+ei][0])
                segments[idx] = build_seg(*edges[idx][:4])
        geoms = segments
    else:
        geoms = [Polygon([(cx, cy), (cx+ext*np.sin(s), cy+ext*np.cos(s)), (cx+ext*np.sin(e), cy+ext*np.cos(e))]) for s, e in active_steps]

    # 4. Final Clipping (The "Ring-Shredder" logic)
    # This replaces the simple sector with the actual radial levels
    total_result = []
    boundary_angles = np.linspace(0, 2 * pi, n_segements)
    sin_b, cos_b = np.sin(boundary_angles), np.cos(boundary_angles)

    def _ring_poly(s):
        """Ring boundary at normalized radius s (0=center, 1=outer edge), per center_mode."""
        if center_mode == 'shift':
            x, y = cx + s * r_outer * sin_b, cy + s * r_outer * cos_b
        elif center_mode == 'distort':
            x, y = s * r_outer * sin_b + (1 - s) * cx, s * r_outer * cos_b + (1 - s) * cy
        else:  # 'apex_shift' (default) — rings stay on the true, unshifted circle
            x, y = s * r_outer * sin_b, s * r_outer * cos_b
        return Polygon(np.column_stack([x, y]))

    outer_boundary = _ring_poly(1.0)

    for seg in geoms:
        seg_clipped = shapely.intersection(seg, outer_boundary)
        for i in range(len(pts) - 1):
            if i % 2 == 0: # Solid rings
                ring = _ring_poly(pts[i])
                if pts[i + 1] > 0:
                    ring = ring.difference(_ring_poly(pts[i + 1]))

                final_part = shapely.intersection(seg_clipped, ring)
                if not final_part.is_empty: total_result.append(final_part)

    # 5. Output
    res = unary_union(total_result) if meld else MultiPolygon([g for g in total_result if not g.is_empty])
    if plot: GeoSeries([res]).plot(cmap='viridis', alpha=.5)
    return res


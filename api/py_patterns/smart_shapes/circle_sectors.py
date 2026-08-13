from geopandas import GeoSeries
from math import pi, sin, cos, ceil
from ..models.randomizer import Randomizer, resolveRandomizer
from ..geom_helpers.curve_modifications import make_wiggly, make_wiggly_param_variants, tame_curve
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts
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
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of r_outer) — moves the sector apex and every ring together, always reaching the true outer edge"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of r_outer)"] = 0.,
    vanishing_point_x: Annotated[float, "Sector-apex-only offset x (factor of r_outer) — moves where the sectors originate while rings stay on the true outer circle; sectors can undershoot the edge when this is far from 0, kept as a deliberate look"] = 0.,
    vanishing_point_y: Annotated[float, "Sector-apex-only offset y (factor of r_outer)"] = 0.,
    concentric_offset_x: Annotated[float, "Inner-ring funnel offset x (factor of r_outer) — the outer ring always stays on the true circle; inner rings funnel toward this point as radius shrinks"] = 0.,
    concentric_offset_y: Annotated[float, "Inner-ring funnel offset y (factor of r_outer)"] = 0.,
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
    # Three independent, always-active offsets (each a factor of r_outer): anchor rigidly
    # translates everything (apex + every ring); vanishing_point only moves where the sectors
    # originate, leaving rings on the true circle; concentric_offset funnels inner rings toward its
    # point while the outer ring always stays on the true circle. All three combine, so e.g.
    # vanishing_point and concentric_offset can be used together to shape both the origin and the
    # inner rings independently.
    sx, sy = anchor_x * r_outer, anchor_y * r_outer
    apx, apy = vanishing_point_x * r_outer + sx, vanishing_point_y * r_outer + sy
    dx, dy = concentric_offset_x * r_outer, concentric_offset_y * r_outer
    ext = 2 * r_outer

    # 3. Geometry Generation (Wiggle & Taming)
    if len(wiggle_args) > 0:
        def build_seg(left_line, right_line, ngl_start, ngl_stop):
            n_arc = max(3, ceil(abs(ngl_stop - ngl_start) / (2 * pi) * n_segements))
            arc_angles = np.linspace(ngl_start, ngl_stop, n_arc + 1)
            outer_arc = np.column_stack([apx + ext * np.sin(arc_angles), apy + ext * np.cos(arc_angles)])
            return make_valid(Polygon(np.concatenate([left_line, outer_arc, right_line[::-1]])))

        w_params = make_wiggly_param_variants(**wiggle_args)(2 * len(active_steps))
        edges, segments = [], []

        for i, (s, e) in enumerate(active_steps):
            l_e = make_wiggly([(apx, apy), (apx + ext * np.sin(s), apy + ext * np.cos(s))], *w_params[2*i])
            r_e = make_wiggly([(apx, apy), (apx + ext * np.sin(e), apy + ext * np.cos(e))], *w_params[2*i+1])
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
        geoms = [Polygon([(apx, apy), (apx+ext*np.sin(s), apy+ext*np.cos(s)), (apx+ext*np.sin(e), apy+ext*np.cos(e))]) for s, e in active_steps]

    # 4. Final Clipping (The "Ring-Shredder" logic)
    # This replaces the simple sector with the actual radial levels
    total_result = []
    boundary_angles = np.linspace(0, 2 * pi, n_segements)
    sin_b, cos_b = np.sin(boundary_angles), np.cos(boundary_angles)

    def _ring_poly(s):
        """Ring boundary at normalized radius s (0=center, 1=outer edge). Funnels toward the
        concentric offset as s shrinks (0 at s=1, full concentric offset at s=0), then rigidly
        translated by anchor."""
        x, y = s * r_outer * sin_b + (1 - s) * dx + sx, s * r_outer * cos_b + (1 - s) * dy + sy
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


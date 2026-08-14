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
    n_sectors: Annotated[int, Ge(1), "Total number of sectors to generate incl. empty"] = 16,
    radius: Annotated[float, Gt(0), "Absolute external radius"] = 650,
    rings: Annotated[Union[Annotated[float, Interval(ge=0, le=1)], 
                              List[Annotated[float, Interval(ge=0, le=1)]]], 
                        "Radial steps. Alternates between solid and gap from radius downwards"] = 0.1,
    every_nth: Annotated[List[Annotated[int, Ge(1)]], "Step size for filtering sectors"] = [2],
    keep_nth: Annotated[bool, "Whether to keep or discard every nth sector"] = False,
    regularity: Annotated[List[Annotated[float, Interval(ge=0, le=1)]], "Relative segment size (cycling)"] = [1.0],
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius) — moves the sector apex and every ring together, always reaching the true outer edge"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    vanishing_point_x: Annotated[float, "Sector-apex-only offset x (factor of radius) — moves where the sectors originate while rings stay on the true outer circle; sectors can undershoot the edge when this is far from 0, kept as a deliberate look"] = 0.,
    vanishing_point_y: Annotated[float, "Sector-apex-only offset y (factor of radius)"] = 0.,
    concentric_offset_x: Annotated[float, "Inner-ring funnel offset x (factor of radius) — the outer ring always stays on the true circle; inner rings funnel toward this point as radius shrinks"] = 0.,
    concentric_offset_y: Annotated[float, "Inner-ring funnel offset y (factor of radius)"] = 0.,
    clip: Annotated[bool, "Clip sectors to the true outer circle. When False, sectors can extend beyond it (e.g. with a large vanishing_point offset)"] = True,
    wiggle_args: Annotated[list, "Parameters for organic edge distortion"] = [],
    avoid_touch: Annotated[bool, "Prevents overlapping during wiggle/taming"] = True,
    n_segements: Annotated[int, Ge(3), "Resolution of arcs"] = 360,
    center_sector: Annotated[bool, "Centers geometry on angular steps"] = True,
    meld: Annotated[bool, "Whether to merge geometries"] = True,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show preview plot"] = False,
) -> "Polygon | MultiPolygon":
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))
    
    # 1. Angles and Filtering (Vectorized)
    reg_arr = np.array(cycle_list(regularity, n=n_sectors))
    steps = np.concatenate([[0], np.cumsum(reg_arr) / np.sum(reg_arr) * 2 * pi])
    if center_sector: steps -= (steps[1] / 2)
    
    indices = np.arange(n_sectors)
    mask = np.any([ (indices % nth) == 0 for nth in every_nth ], axis=0) if every_nth else np.ones(n_sectors, bool)
    if not keep_nth and every_nth: mask = ~mask
    # With only one sector, every_nth/keep_nth filtering doesn't meaningfully apply — the default
    # every_nth=[2], keep_nth=False actually EXCLUDES the lone sector (0 % 2 == 0 passes the "is a
    # multiple" check, then keep_nth=False inverts it), leaving active_steps empty and the whole
    # shape silently zero-area. A single sector should always span the full circle regardless.
    if n_sectors == 1:
        active_steps = np.array([[0.0, 2 * pi]])
    else:
        active_steps = np.column_stack([steps[:-1][mask], steps[1:][mask]])
    # 2. Radial Levels Logic
    lvls = sorted([rings] if isinstance(rings, (int, float)) else rings, reverse=True)
    pts = [1.0] + lvls
    if pts[-1] > 0: pts.append(0.0)
    
    # We use the innermost r_level (the last "solid" one) for the inner hole clipping
    # This maintains your original avoid_touch logic
    r_inner_actual = pts[1] * radius if len(pts) > 1 else 0.0
    # Three independent, always-active offsets (each a factor of radius): anchor rigidly
    # translates everything (apex + every ring); vanishing_point only moves where the sectors
    # originate, leaving rings on the true circle; concentric_offset funnels inner rings toward its
    # point while the outer ring always stays on the true circle. All three combine, so e.g.
    # vanishing_point and concentric_offset can be used together to shape both the origin and the
    # inner rings independently.
    sx, sy = anchor_x * radius, anchor_y * radius
    apx, apy = vanishing_point_x * radius + sx, vanishing_point_y * radius + sy
    dx, dy = concentric_offset_x * radius, concentric_offset_y * radius
    ext = 2 * radius

    # 3. Geometry Generation (Wiggle & Taming)
    if len(wiggle_args) > 0:
        w_params = make_wiggly_param_variants(**wiggle_args)(2 * len(active_steps))
        edges = []

        # Generate initial wiggly coordinate tracks
        for i, (s, e) in enumerate(active_steps):
            l_e = make_wiggly([(apx, apy), (apx + ext * np.sin(s), apy + ext * np.cos(s))], *w_params[2*i])
            r_e = make_wiggly([(apx, apy), (apx + ext * np.sin(e), apy + ext * np.cos(e))], *w_params[2*i+1])
            edges.append([l_e, r_e, s, e])

        # Iterative Taming — Keeps your exact mathematical fallback thresholds
        for it in range(20):
            crossing = [i for i, edg in enumerate(edges) if LineString(edg[0]).crosses(LineString(edg[1]))]
            if not crossing: break
            for idx in crossing:
                for ei in range(2):
                    edges[idx][ei] = tame_curve(edges[idx][ei], 0.96**it - 0.01, 0.98**it * w_params[2*idx+ei][0])

        # Build final Polygons exactly once after taming finishes
        geoms = []
        for l_e, r_e, s, e in edges:
            if abs(e - s - 2 * pi) < 1e-6:
                # 360-degree sector safety box — 4 distinct corners, not 3 (the 4th point had
                # been a duplicate of the 1st, closing the ring early into a triangle covering
                # only half the intended area instead of the full box).
                geoms.append(Polygon([
                    (apx - ext, apy - ext), (apx + ext, apy - ext),
                    (apx + ext, apy + ext), (apx - ext, apy + ext)
                ]))
            else:
                n_arc = max(3, ceil(abs(e - s) / (2 * pi) * n_segements))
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
            # Bulk vectorized polygon engine. Each sector is apex + an ARC along the outer
            # boundary, not just apex + the two edge points as a flat-chord triangle — a chord
            # only approximates the arc well for narrow spans; at exactly 180° the two edge
            # points sit diametrically opposite through the apex and the "triangle" degenerates
            # to a zero-area line, and even short of that it visibly cuts the corners off wide
            # sectors. n_arc is sized off the widest span in this batch (same density
            # n_segements implies elsewhere) and shared across all sectors so the whole batch
            # stays one fixed-shape array — still fully vectorized, no per-sector Python loop.
            s_angles, e_angles = active_steps[:, 0], active_steps[:, 1]
            span = np.abs(e_angles - s_angles)
            n_arc = max(2, ceil(float(span.max()) / (2 * pi) * n_segements))
            arc_t = np.linspace(0.0, 1.0, n_arc + 1)
            arc_angles = s_angles[:, None] + (e_angles - s_angles)[:, None] * arc_t[None, :]
            arc_pts = np.stack([apx + ext * np.sin(arc_angles), apy + ext * np.cos(arc_angles)], axis=-1)
            apex_pts = np.broadcast_to([apx, apy], (len(active_steps), 1, 2))
            coords = np.concatenate([apex_pts, arc_pts], axis=1)
            geoms = shapely.polygons(coords).tolist()

    # 4. Final Clipping (The "Ring-Shredder" logic)
    # This replaces the simple sector with the actual radial levels
    total_result = []
    boundary_angles = np.linspace(0, 2 * pi, n_segements)
    sin_b, cos_b = np.sin(boundary_angles), np.cos(boundary_angles)

    def _ring_poly(s):
        """Ring boundary at normalized radius s (0=center, 1=outer edge). Funnels toward the
        concentric offset as s shrinks (0 at s=1, full concentric offset at s=0), then rigidly
        translated by anchor."""
        x, y = s * radius * sin_b + (1 - s) * dx + sx, s * radius * cos_b + (1 - s) * dy + sy
        return Polygon(np.column_stack([x, y]))

    outer_boundary = _ring_poly(1.0)

    for seg in geoms:
        seg_clipped = shapely.intersection(seg, outer_boundary) if clip else seg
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


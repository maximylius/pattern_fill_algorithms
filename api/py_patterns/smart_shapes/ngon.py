from math import sin, cos, radians, sqrt, atan2, pi
from shapely.affinity import translate
from geopandas import GeoSeries
import math
from ..models.randomizer import Randomizer, resolveRandomizer
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from ..geom_helpers.curve_modifications import make_wiggly, make_wiggly_param_variants, tame_curve
from .smart_shape_helpers import apply_geom_transforms
from typing import Annotated, List, Union
from annotated_types import Gt, Ge, Interval
from shapely.geometry import Polygon, LineString
from shapely.affinity import rotate
from shapely.ops import unary_union
import numpy as np

@apply_on_params(resolveRandomizer)
@apply_geom_transforms
# @validate_input
def create_ngon(
    n: Annotated[int, Ge(3), "Number of vertices"] = 4,
    scale: Annotated[float, Gt(0), "Global scaling factor"] = 1000.0,
    rings: Annotated[Union[float, List[float]], "Radial steps (0.0 to 1.0)"] = 0.3,
    equiangular: Annotated[bool, "Force equal interior angles"] = False,
    angles: Annotated[List[float], "Custom interior angles"] = [],
    equilateral: Annotated[bool, "Force equal side lengths"] = False,
    side_lengths: Annotated[List[float], "Custom side lengths"] = [],
    parallel: Annotated[bool, "Force opposite sides to be parallel (even n only)"] = False,
    # Slicing logic (New)
    cuts: Annotated[Union[float, List[float]], "Linear cuts from 1.0 to 0.0 along the slicing axis"] = [],
    cut_angles: Annotated[Union[float, List[float]], "Individual angles for each cut axis"] = 0.0,
    keep_first: Annotated[bool, "Start with solid segment"] = True,
    # Geometry variations
    wiggle_args: Annotated[list, "Parameters for organic distortion"] = [],
    avoid_touch: Annotated[bool, "Prevent edge self-intersection"] = True,
    concentric_offset_x: Annotated[float, "Relative center offset x (factor of scale)"] = 0.,
    concentric_offset_y: Annotated[float, "Relative center offset y (factor of scale)"] = 0.,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of scale), applied on top of everything else"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of scale)"] = 0.,
    scale_x: float = 1.0,
    scale_y: float = 1.0,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: bool = False,
) -> Polygon:
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))

    center = (anchor_x * scale, anchor_y * scale)
    levels = sorted(np.atleast_1d(rings).flatten().tolist(), reverse=True)
    r_points = [1.0] + levels + ([0.0] if not levels or levels[-1] > 0 else [])
    # 1. Resolve Angles and Side Lengths (Full logic from original)
    target_sum = (n - 2) * 180
    angles = (angles + [None] * n)[:n]
    side_lengths = (side_lengths + [None] * n)[:n]

    if equiangular:
        angles = [target_sum / n] * n
    else:
        known_sum = sum(a for a in angles if a is not None)
        undef_a = [i for i, a in enumerate(angles) if a is None]
        fill = (target_sum - known_sum) / len(undef_a) if undef_a else 0
        for i in undef_a: angles[i] = max(1.0, fill)
        s_total = sum(angles)
        angles = [a * target_sum / s_total for a in angles]

    if parallel and n % 2 == 0:
        half = n // 2
        for i in range(half):
            angles[i + half] = angles[i]
            if side_lengths[i] is not None: 
                side_lengths[i + half] = side_lengths[i]
            elif side_lengths[i + half] is not None: 
                side_lengths[i] = side_lengths[i + half]

    # 2. Solve Directions and Missing Sides
    world_dirs = [0.0]
    for i in range(n - 1):
        world_dirs.append(world_dirs[-1] + (180 - angles[(i + 1) % n]))

    undef_s = [i for i, s in enumerate(side_lengths) if s is None]
    if equilateral:
        base = next((x for x in side_lengths if x is not None), sin(pi/n))
        side_lengths = [base] * n
    elif undef_s:
        tx, ty = 0.0, 0.0
        for i in range(n):
            if i not in undef_s:
                tx += math.cos(math.radians(world_dirs[i])) * side_lengths[i]
                ty += math.sin(math.radians(world_dirs[i])) * side_lengths[i]
        ux, uy = 0.0, 0.0
        for i in undef_s:
            ux += math.cos(math.radians(world_dirs[i]))
            uy += math.sin(math.radians(world_dirs[i]))
        gap, combined = math.sqrt(tx**2 + ty**2), math.sqrt(ux**2 + uy**2)
        fill_val = gap / combined if combined > 1e-5 else 1.0
        for i in undef_s: side_lengths[i] = max(0.1, fill_val)

    # 3. Generate Vertices & Wiggle Logic
    temp_x, temp_y = 0.0, 0.0
    pts_raw = []
    for i in range(n):
        pts_raw.append((temp_x, temp_y))
        d = side_lengths[i] * scale
        temp_x += math.cos(math.radians(world_dirs[i])) * d * scale_x
        temp_y += math.sin(math.radians(world_dirs[i])) * d * scale_y
    
    # Berechne die Mitte der Form und verschiebe sie auf 'center'
    pts_arr = np.array(pts_raw)
    curr_center = (pts_arr.min(axis=0) + pts_arr.max(axis=0)) / 2
    pts = (pts_arr - curr_center) + np.array(center)


    if len(wiggle_args) > 0:
        w_params = make_wiggly_param_variants(**wiggle_args)(n)
        # pts[(i+1) % n], not pts[i+1] — the last edge closes the polygon back to vertex 0,
        # and pts only has n entries (indices 0..n-1), so the unwrapped index went out of bounds.
        edges = [make_wiggly((pts[i], pts[(i+1) % n]), *w_params[i]) for i in range(n)]
        
        if avoid_touch:
            for it in range(20):
                crossing = [i for i in range(n) if any(LineString(edges[i]).crosses(LineString(edges[j])) for j in range(n) if i != j)]
                if not crossing: break
                for i in crossing:
                    edges[i] = tame_curve(edges[i], 0.96**it - 0.01, 0.98**it * w_params[i][0])
        pts = [p for e in edges for p in e[:-1]]
    
    pts = np.array(pts) #+ curr_center
    if len(levels)==0 or len(levels)==1 and (1<=levels[0] or levels[0]<=0):
        poly = Polygon(pts)
    else:
        (xmin, ymin), (xmax, ymax) = pts.min(axis=0), pts.max(axis=0)
        # Fokuspunkt startet in der Mitte und wird durch c_rel verschoben
        cpx = center[0] + (xmax - xmin) * concentric_offset_x
        cpy = center[1] + (ymax - ymin) * concentric_offset_y
        
        ring_geoms = []
        for i in range(len(r_points) - 1):
            if i % 2 == 0:
                s_hi, s_lo = r_points[i], r_points[i+1]
                # Skalierung erfolgt vom Fokuspunkt (cpx, cpy) aus
                shell = s_hi * (pts - [cpx, cpy]) + [cpx, cpy]
                band = Polygon(shell)
                if s_lo > 0:
                    hole = s_lo * (pts - [cpx, cpy]) + [cpx, cpy]
                    # .difference(), not a raw Polygon(shell, [hole]) — a duplicate (or
                    # near-duplicate) boundary value then collapses to a safe empty band
                    # instead of an invalid self-touching ring (shell == hole exactly).
                    band = band.difference(Polygon(hole))
                if not band.is_empty:
                    ring_geoms.append(band)

        poly = unary_union(ring_geoms) if ring_geoms else Polygon()
    # 4. Slicing Logic (Applied to the final polygon)
    if cuts:
        cuts_list = sorted([cuts] if isinstance(cuts, (int, float)) else cuts, reverse=True)
        angles_list = cycle_list([cut_angles] if isinstance(cut_angles, (int, float)) else cut_angles, n=len(cuts_list))
        
        # Calculate bounding box to ensure slices cover the whole shape
        minx, miny, maxx, maxy = poly.bounds
        diag = math.sqrt((maxx-minx)**2 + (maxy-miny)**2) * 2
        
        sliced_geoms = []
        # Add 1.0 and 0.0 boundaries
        if cuts_list[0] < 1.0: cuts_list.insert(0, 1.0)
        if cuts_list[-1] > 0.0: cuts_list.append(0.0)

        for i in range(len(cuts_list) - 1):
            if (i % 2 == 0) == keep_first:
                # Map 1.0 -> maxy, 0.0 -> miny
                h_top = miny + cuts_list[i] * (maxy - miny)
                h_bottom = miny + cuts_list[i+1] * (maxy - miny)

                # Two independently-rotated half-planes, intersected, instead of one rotated
                # box — lets each stripe's two boundary lines take different angles (wedge/fan
                # cuts), not just parallel bands. Ported from circle_segments' cut logic.
                angle_top = angles_list[min(i, len(angles_list) - 1)]
                angle_bottom = angles_list[min(i + 1, len(angles_list) - 1)]
                half_top = rotate(Polygon([(-diag, h_top), (diag, h_top), (diag, -diag), (-diag, -diag)]),
                                   angle_top, origin=poly.centroid)
                half_bottom = rotate(Polygon([(-diag, diag), (diag, diag), (diag, h_bottom), (-diag, h_bottom)]),
                                      angle_bottom, origin=poly.centroid)
                part = poly.intersection(half_top).intersection(half_bottom)
                if not part.is_empty: sliced_geoms.append(part)
        poly = unary_union(sliced_geoms)

    if plot: GeoSeries([poly]).plot(cmap="viridis", alpha=0.6)
    return poly

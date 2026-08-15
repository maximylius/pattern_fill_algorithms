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
    clip: Annotated[bool, "Clip the result to the true outer polygon (the undistorted n-gon). When False, inner rings can extend beyond it if concentric_offset pushes their funnel point outside it -- same meaning as the circle-family shapes' clip argument"] = True,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of scale), applied on top of everything else"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of scale)"] = 0.,
    scale_x: Annotated[float, "Per-vertex step scaling along x, applied while building the vertex list (distinct from the whole-shape scale_x added by apply_geom_transforms)"] = 1.0,
    scale_y: Annotated[float, "Per-vertex step scaling along y (see scale_x)"] = 1.0,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> Polygon:
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    center = (anchor_x * scale, anchor_y * scale)
    levels = sorted(np.atleast_1d(rings).flatten().tolist(), reverse=True)
    r_points = [1.0] + levels + ([0.0] if not levels or levels[-1] > 0 else [])
    
    # 1. Resolve Angles and Side Lengths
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
        
    # 3. Generate Vertices & Wiggle Logic (Vectorized Vertex Creation)
    s_arr = np.array(side_lengths) * scale
    w_rad = np.radians(world_dirs)
    
    dx_steps = np.cos(w_rad) * s_arr * scale_x
    dy_steps = np.sin(w_rad) * s_arr * scale_y
    
    pts_raw = np.zeros((n, 2))
    pts_raw[1:, 0] = np.cumsum(dx_steps[:-1])
    pts_raw[1:, 1] = np.cumsum(dy_steps[:-1])
    
    curr_center = (pts_raw.min(axis=0) + pts_raw.max(axis=0)) / 2
    pts = (pts_raw - curr_center) + np.array(center)
    
    if len(wiggle_args) > 0:
        w_params = make_wiggly_param_variants(**wiggle_args)(n)
        edges = [make_wiggly((pts[i], pts[(i+1) % n]), *w_params[i]) for i in range(n)]
        
        if avoid_touch:
            for it in range(20):
                crossing = [i for i in range(n) if any(LineString(edges[i]).crosses(LineString(edges[j])) for j in range(n) if i != j)]
                if not crossing: break
                for i in crossing:
                    edges[i] = tame_curve(edges[i], 0.96**it - 0.01, 0.98**it * w_params[i])
        pts = np.array([p for e in edges for p in e[:-1]])
        
    true_outer = Polygon(pts)
    if len(levels) == 0 or (len(levels) == 1 and (1 <= levels[0] or levels[0] <= 0)):
        poly = true_outer
    else:
        (xmin, ymin), (xmax, ymax) = pts.min(axis=0), pts.max(axis=0)
        # center is the (x, y) tuple -- adding a scalar to the whole tuple broadcasts across BOTH
        # coordinates (numpy treats it as a length-2 array), making cpx/cpy each come out as a
        # 2-element array instead of a scalar, and focus a (2,2) array instead of (2,). Use each
        # axis's own component so cpx/cpy stay scalars.
        cpx = center[0] + (xmax - xmin) * concentric_offset_x
        cpy = center[1] + (ymax - ymin) * concentric_offset_y
        focus = np.array([cpx, cpy])
        
        ring_geoms = []
        for i in range(len(r_points) - 1):
            if i % 2 == 0:
                s_hi, s_lo = r_points[i], r_points[i+1]
                shell = s_hi * (pts - focus) + focus
                band = Polygon(shell)
                if s_lo > 0:
                    hole = s_lo * (pts - focus) + focus
                    band = band.difference(Polygon(hole))
                if not band.is_empty:
                    ring_geoms.append(band)
        poly = unary_union(ring_geoms) if ring_geoms else Polygon()
        if clip:
            poly = poly.intersection(true_outer)

    # 4. Slicing Logic (Applied via Vectorized Bulk Unary Union Intersections)
    if cuts:
        cuts_list = sorted([cuts] if isinstance(cuts, (int, float)) else cuts, reverse=True)
        angles_list = cycle_list([cut_angles] if isinstance(cut_angles, (int, float)) else cut_angles, n=len(cuts_list))
        
        minx, miny, maxx, maxy = poly.bounds
        diag = math.sqrt((maxx-minx)**2 + (maxy-miny)**2) * 2
        
        if cuts_list < 1.0: cuts_list.insert(0, 1.0)
        if cuts_list[-1] > 0.0: cuts_list.append(0.0)

        stripes = []
        poly_centroid = poly.centroid

        for i in range(len(cuts_list) - 1):
            if (i % 2 == 0) == keep_first:
                h_top = miny + cuts_list[i] * (maxy - miny)
                h_bottom = miny + cuts_list[i+1] * (maxy - miny)

                angle_top = angles_list[min(i, len(angles_list) - 1)]
                angle_bottom = angles_list[min(i + 1, len(angles_list) - 1)]
                
                half_top = rotate(Polygon([(-diag, h_top), (diag, h_top), (diag, -diag), (-diag, -diag)]),
                                   angle_top, origin=poly_centroid)
                half_bottom = rotate(Polygon([(-diag, diag), (diag, diag), (diag, h_bottom), (-diag, h_bottom)]),
                                      angle_bottom, origin=poly_centroid)
                
                # Erstelle den Streifen unabhängig von der komplexen 'poly' Geometrie
                stripe = half_top.intersection(half_bottom)
                if not stripe.is_empty:
                    stripes.append(stripe)
                    
        # Führe alle Schnitte gesammelt in C++ aus, anstatt iterativ in Python
        if stripes:
            poly = poly.intersection(unary_union(stripes))
        else:
            poly = Polygon() # Wenn kein Streifen aktiv ist, bleibt nichts übrig

    if plot: 
        GeoSeries([poly]).plot(cmap="viridis", alpha=0.6)
    return poly


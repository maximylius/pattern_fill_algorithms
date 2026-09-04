from geopandas import GeoSeries
from math import pi, sin, cos, ceil
from ..models.randomizer import Randomizer, resolveRandomizer
from ..geom_helpers.curve_modifications import make_artistic_curve_param_variants, make_artistic_curve
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .smart_shape_helpers import apply_geom_transforms, GroupedGeom, assemble_grouped
import numpy as np
import shapely
from shapely import make_valid
from shapely.geometry import Polygon, MultiPolygon, LineString
from shapely.ops import unary_union
from shapely.affinity import rotate, translate
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval, Len

# Note: apply_on_params, cycle_list, and apply_geom_transforms 
# are assumed to be part of your project environment.

@apply_on_params(resolveRandomizer)
@apply_geom_transforms
def create_circle_segments(
    radius: Annotated[float, Gt(0), "Absolute external radius"] = 650.0,
    rings: Annotated[Union[float, List[float]], "Radial steps (0.0 to 1.0). Alternates between solid and gap from radius downwards. Add 1.0 twice to invert the outer ring (a single 1.0 is redundant with the implicit outer boundary and has no effect)"] = [],
    cuts: Annotated[Union[float, List[float]], "Linear cut positions (0.0 to 1.0)"] = [],
    cut_angles: Annotated[Union[float, List[float]], "Rotation angle for each linear cut"] = [0.0],
    cut_axis: Annotated[float, "Global rotation around the calculated center"] = 0.0,
    n_segments: Annotated[int, Ge(3), "Resolution of arcs/circles"] = 360,
    concentric_offset_x: Annotated[float, "Funnel offset x (factor of radius) — inner rings interpolate toward this point; the outer ring always stays on the true circle"] = 0.5,
    concentric_offset_y: Annotated[float, "Funnel offset y (factor of radius)"] = 0.5,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius), applied on top of everything else"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    clip: Annotated[bool, "Clip the result to the true circle of radius. When False, inner rings can extend beyond the true circle if concentric_offset pushes their funnel point outside it"] = True,
    ring_wiggle: Annotated[dict, "Parameters for wiggly concentric rings"] = {},
    cut_wiggle: Annotated[dict, "Parameters for wiggly linear cuts"] = {}, 
    avoid_touch: Annotated[bool, "Prevents overlapping during wiggle/taming"] = True,
    meld: Annotated[bool, "Whether to merge overlapping geometries into one"] = True,
    seed: Annotated[Optional[int], "Random seed for reproducibility"] = None,
    plot: Annotated[bool, "If True, renders a preview plot immediately"] = False,
    return_groups: Annotated[bool, "Deprecated / no-op: grouping is now always computed and returned regardless of this flag (see assemble_grouped in smart_shape_helpers.py). Kept only so old callers passing it explicitly don't hit a TypeError."] = False,
) -> Union[Polygon, MultiPolygon]:
    
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    # Frontend/legacy callers may still pass a stale non-dict (e.g. an old-schema list) for these
    # -- normalize once here so every len(...)>0 check downstream can't crash on `**a_list`.
    ring_wiggle = ring_wiggle if isinstance(ring_wiggle, dict) else {}
    cut_wiggle = cut_wiggle if isinstance(cut_wiggle, dict) else {}
    cx, cy = concentric_offset_x * radius, concentric_offset_y * radius
    
    # endpoint=True ensures the circle closes mathematically seamless
    angles = np.linspace(0, 2 * pi, n_segments, endpoint=True)
    outer_boundary = make_valid(Polygon(np.column_stack([radius * np.sin(angles), radius * np.cos(angles)])))

    # --- 1. RADIAL RINGS (Interpolation Logic with Seamless Wiggle) ---
    rings = [rings] if isinstance(rings, (int, float)) else rings
    levels = sorted(rings, reverse=True)
    # ROADMAP: outer ring is included by default; only suppressed when the caller explicitly
    # includes 1.0 in `rings` (an explicit check here, not the old accidental parity-drift from
    # a duplicate leading 1.0 -- that produced a degenerate 1.0-to-1.0 ring AND silently shifted
    # every other ring's solid/gap classification by one).
    if levels and levels[0] == 1.0:
        levels = levels[1:]
    r_points = [1.0] + levels + ([0.0] if not levels or levels[-1] > 0 else [])
    
    if len(ring_wiggle) > 0:
        w_params_rings = make_artistic_curve_param_variants(**ring_wiggle)(len(r_points))
    
    # Pre-calculate base wild and straight coordinate shapes for all rings
    wild_ring_coords = []
    straight_ring_coords = []
    for i, s in enumerate(r_points):
        base_coords = np.column_stack([
            s * (radius * np.sin(angles)) + (1 - s) * cx,
            s * (radius * np.cos(angles)) + (1 - s) * cy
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

    # Reactive Ring Taming Loop (Prevents inner ring layers from intersecting outer layers)
    t_factors_rings = np.zeros(len(r_points))
    max_iter = 20 if (avoid_touch and len(ring_wiggle) > 0) else 0
    for it in range(max_iter):
        intersections_found = False
        for i in range(len(r_points) - 1):
            poly_hi = Polygon(wild_ring_coords[i])
            poly_lo = Polygon(wild_ring_coords[i+1])
            
            # Check if inner ring escapes the boundary of the upper outer ring
            if not poly_hi.contains(poly_lo) or poly_hi.boundary.intersects(poly_lo.boundary):
                intersections_found = True
                current_tame_value = (it + 1) / max_iter
                
                # Tame the inner ring level towards its straight circle form
                t_factors_rings[i+1] = max(t_factors_rings[i+1], current_tame_value)
                t = t_factors_rings[i+1]
                wild_ring_coords[i+1] = (1.0 - t) * wild_ring_coords[i+1] + t * straight_ring_coords[i+1]
                
        if not intersections_found:
            break

    # Build final stabilized ring geometries. `ring_idx_list` (parallel, one entry per
    # `ring_geoms` element) is the structural "which solid ring" index for grouping.
    ring_geoms = []
    ring_idx_list = []
    for i in range(len(r_points) - 1):
        if i % 2 == 0:
            poly_hi = make_valid(Polygon(wild_ring_coords[i]))
            if r_points[i+1] > 0:
                poly_lo = make_valid(Polygon(wild_ring_coords[i+1]))
                ring_geoms.append(make_valid(poly_hi.difference(poly_lo)))
            else:
                ring_geoms.append(poly_hi)
            ring_idx_list.append(i // 2)

    # --- 2. LINEAR CUTS (Slices with Seamless Cut Wiggle) ---
    cuts_list = [cuts] if isinstance(cuts, (int, float)) else cuts
    if len(cuts_list) > 1:
        c_sorted = sorted(cuts_list, reverse=True)
        angles_list = cycle_list(cut_angles, len(c_sorted))
        slice_geoms = []
        slice_idx_list = []  # parallel to slice_geoms: "which cut stripe" index
        bound_size = radius * 5
        
        for i in range(len(c_sorted) - 1):
            if i % 2 == 0:
                p1 = (c_sorted[i] * 2 - 1) * radius
                p2 = (c_sorted[i+1] * 2 - 1) * radius
                
                if len(cut_wiggle) > 0:
                    seg_top = [(-bound_size, p1), (bound_size, p1)]
                    seg_bot = [(-bound_size, p2), (bound_size, p2)]
                    
                    pars_top = cut_wiggle.copy()
                    pars_bot = cut_wiggle.copy()
                    if pars_top.get("seed") is not None:
                        pars_top["seed"] = pars_top["seed"] + (i * 50)
                        pars_bot["seed"] = pars_bot["seed"] + (i * 50) + 25
                        
                    # Generate base wild and straight curves for the cuts
                    top_w = np.array(make_artistic_curve(seg_top, **pars_top))
                    bot_w = np.array(make_artistic_curve(seg_bot, **pars_bot))
                    
                    top_s = np.array(make_artistic_curve(seg_top, **{**pars_top, "amplitude": 0.0, "anchor_strictness": 1.0}))
                    bot_s = np.array(make_artistic_curve(seg_bot, **{**pars_bot, "amplitude": 0.0, "anchor_strictness": 1.0}))
                    
                    current_top = top_w.copy()
                    current_bot = bot_w.copy()
                    
                    # Reactive Slice Taming Loop (Prevents top and bottom cut lines from intersecting)
                    max_iter = 20 if avoid_touch else 0
                    for it in range(max_iter):
                        if LineString(current_top).intersects(LineString(current_bot)):
                            current_tame_value = (it + 1) / max_iter
                            current_top = (1.0 - current_tame_value) * top_w + current_tame_value * top_s
                            current_bot = (1.0 - current_tame_value) * bot_w + current_tame_value * bot_s
                        else:
                            break
                    
                    h1_poly = make_valid(Polygon(list(current_top) + [(bound_size, -bound_size), (-bound_size, -bound_size)]))
                    h2_poly = make_valid(Polygon([(-bound_size, bound_size), (bound_size, bound_size)] + list(current_bot)[::-1]))
                else:
                    h1_poly = make_valid(Polygon([(-bound_size, p1), (bound_size, p1), (bound_size, -bound_size), (-bound_size, -bound_size)]))
                    h2_poly = make_valid(Polygon([(-bound_size, bound_size), (bound_size, bound_size)] + [(-bound_size, p2), (bound_size, p2)]))
                
                h1 = rotate(h1_poly, angles_list[i], origin=(0, 0))
                h2 = rotate(h2_poly, angles_list[i+1], origin=(0, 0))
                
                slice_seg = make_valid(h1.intersection(h2))
                if not slice_seg.is_empty:
                    slice_geoms.append(slice_seg)
                    slice_idx_list.append(i // 2)

    # --- 3. STRUCTURAL ASSEMBLY (ring x cut, kept apart until the very end) ---
    # Build per-(ring[, cut]) parts directly instead of unioning rings together and unioning
    # cuts together before one big intersection -- both formulations are set-theoretically
    # identical ((A1∪A2)∩(B1∪B2) == union of every Ai∩Bj pairwise intersection), but building it
    # this way lets meld=False keep each piece's structural provenance instead of destroying it
    # in an early unary_union.
    parts, keys = [], []
    if len(cuts_list) > 1 and slice_geoms:
        group_by = ['ring', 'cut']
        for ring_geom, r_idx in zip(ring_geoms, ring_idx_list):
            for slice_geom, s_idx in zip(slice_geoms, slice_idx_list):
                piece = make_valid(ring_geom.intersection(slice_geom))
                if piece.is_empty:
                    continue
                sub_geoms = piece.geoms if hasattr(piece, 'geoms') else [piece]
                for sub in sub_geoms:
                    if not sub.is_empty:
                        parts.append(sub)
                        keys.append((r_idx, s_idx))
    else:
        group_by = ['ring']
        for ring_geom, r_idx in zip(ring_geoms, ring_idx_list):
            piece = make_valid(ring_geom)
            if piece.is_empty:
                continue
            sub_geoms = piece.geoms if hasattr(piece, 'geoms') else [piece]
            for sub in sub_geoms:
                if not sub.is_empty:
                    parts.append(sub)
                    keys.append((r_idx,))

    if clip:
        clipped_parts, clipped_keys = [], []
        for part, key in zip(parts, keys):
            piece = make_valid(part.intersection(outer_boundary))
            if piece.is_empty:
                continue
            sub_geoms = piece.geoms if hasattr(piece, 'geoms') else [piece]
            for sub in sub_geoms:
                if not sub.is_empty:
                    clipped_parts.append(sub)
                    clipped_keys.append(key)
        parts, keys = clipped_parts, clipped_keys

    # --- 4. FINAL TRANSFORMATION ---
    # ROADMAP fix: this rotated around (cx, cy) -- the concentric_offset funnel point -- instead
    # of the shape's own anchor point. Every per-cut angle rotation above already correctly uses
    # origin=(0, 0) (the local origin anchor_x/anchor_y translates from, at the bottom of this
    # function); cut_axis is the same "whole cut assembly" rotation and must share that pivot.
    # Rotate/translate are affine and act uniformly per-part, so applying them individually here
    # (instead of to one combined geometry) preserves both order and part count.
    if abs(cut_axis) > 1e-6:
        parts = [rotate(p, cut_axis, origin=(0, 0)) for p in parts]
    if anchor_x != 0. or anchor_y != 0.:
        parts = [translate(p, xoff=anchor_x * radius, yoff=anchor_y * radius) for p in parts]

    # Grouping is always computed; `meld` only controls whether touching/overlapping parts get
    # fused (see assemble_grouped's docstring). Empty-parts edge case (no rings survived) still
    # needs an explicit empty Polygon, same as the old `meld=True` branch did.
    res = assemble_grouped(parts, group_by, keys, meld) if parts else GroupedGeom(Polygon(), group_by, [])

    if plot:
        GeoSeries([res if not isinstance(res, GroupedGeom) else res.geom]).plot(cmap='viridis', edgecolor='white', lw=0.5)

    return res

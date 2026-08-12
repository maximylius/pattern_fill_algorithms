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
from shapely.affinity import rotate
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval, Len

# Note: apply_on_params, cycle_list, and apply_geom_transforms 
# are assumed to be part of your project environment.

def apply_easing(t: float, mode: str) -> float:
    """Transforms linear progress based on the selected easing mode."""
    if mode == "cosine":
        return 0.5 * (1 - np.cos(t * pi))
    elif mode == "quad_in":
        return t**2
    elif mode == "quad_out":
        return 1 - (1 - t)**2
    elif mode == "exp":
        return (np.exp(3 * t) - 1) / (np.exp(3) - 1)
    return t  # "linear" default

@apply_on_params(resolveRandomizer)
@apply_geom_transforms
def create_circle_segments(
    r_outer: Annotated[float, Gt(0), "Absolute external radius"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Resolution of arcs/circles"] = 360,
    r_levels: Annotated[Union[float, List[float]], "Radial steps (0.0 to 1.0)"] = 0.3,
    cuts: Annotated[Union[float, List[float]], "Linear cut positions (0.0 to 1.0)"] = [],
    cut_angles: Annotated[Union[float, List[float]], "Rotation angle for each linear cut"] = 0.0,
    slice_angle: Annotated[float, "Global rotation around the calculated center"] = 0.0,
    c_rel_x: Annotated[float, "Relative center offset x (factor of r_outer)"] = 0.5,
    c_rel_y: Annotated[float, "Relative center offset y (factor of r_outer)"] = 0.5,
    easing_mode: Annotated[Literal["linear", "cosine", "quad_in", "quad_out", "exp"], "Type of interpolation"] = "linear", # TODO should that not be wrapped around r_levels?
    meld: Annotated[bool, "Whether to merge overlapping geometries into one"] = True,
    seed: Annotated[Optional[int], "Random seed for reproducibility"] = None,
    plot: Annotated[bool, "If True, renders a preview plot immediately"] = False,
) -> Union[Polygon, MultiPolygon]:
    """
    Generates distorted circle segments by interpolating between center (cx, cy) and edge (0, 0).
    Supports intersections of radial rings and linear slices with customizable easing.

    The outermost ring/stripe (from the edge inward) is always solid; bands alternate
    solid/gap from there. There is no keep_first flag — to hide a specific band, insert a
    duplicate (or very close) boundary value into r_levels/cuts at that point to create a
    zero-width band there, which shifts which side of it is solid/gap. r_levels/cuts are not
    deduplicated, so an extra value always has an effect, however small.
    """
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))

    # Calculate absolute center offsets based on r_outer
    cx, cy = c_rel_x * r_outer, c_rel_y * r_outer
    angles = np.linspace(0, 2 * pi, n_segments, endpoint=False)
    
    # --- 1. RADIAL RINGS (Interpolation Logic) ---
    r_levels = [r_levels] if isinstance(r_levels, (int, float)) else r_levels
    levels = sorted(r_levels, reverse=True)
    # Define points from edge (1.0) to center (0.0)
    r_points = [1.0] + levels + ([0.0] if not levels or levels[-1] > 0 else [])
    
    ring_geoms = []
    for i in range(len(r_points) - 1):
        if i % 2 == 0:
            # Apply chosen easing to the steps
            s_hi = apply_easing(r_points[i], easing_mode)
            s_lo = apply_easing(r_points[i+1], easing_mode)
            
            # Point logic: s * (fixed_outer) + (1-s) * center_offset
            coords_hi = np.column_stack([
                s_hi * (r_outer * np.sin(angles)) + (1 - s_hi) * cx,
                s_hi * (r_outer * np.cos(angles)) + (1 - s_hi) * cy
            ])
            poly_hi = Polygon(coords_hi)
            
            if s_lo > 0:
                coords_lo = np.column_stack([
                    s_lo * (r_outer * np.sin(angles)) + (1 - s_lo) * cx,
                    s_lo * (r_outer * np.cos(angles)) + (1 - s_lo) * cy
                ])
                ring_geoms.append(poly_hi.difference(Polygon(coords_lo)))
            else:
                ring_geoms.append(poly_hi)
    
    combined_rings = unary_union(ring_geoms) if ring_geoms else Polygon()

    # --- 2. LINEAR CUTS (Slices) ---
    cuts_list = [cuts] if isinstance(cuts, (int, float)) else cuts
    if len(cuts_list) > 1:
        # Sort cuts to define stripes
        c_sorted = sorted(cuts_list, reverse=True)
        angles_list = cycle_list(cut_angles, len(c_sorted))
        slice_geoms = []

        # Large bounding area for infinite-like cuts
        bound_size = r_outer * 5
        
        for i in range(len(c_sorted) - 1):
            if i % 2 == 0:
                p1 = (c_sorted[i] * 2 - 1) * r_outer
                p2 = (c_sorted[i+1] * 2 - 1) * r_outer
                
                # Half-spaces fixed at origin (0,0)
                h1 = rotate(Polygon([(-bound_size, p1), (bound_size, p1), 
                                     (bound_size, -bound_size), (-bound_size, -bound_size)]), 
                            angles_list[i], origin=(0, 0))
                h2 = rotate(Polygon([(-bound_size, bound_size), (bound_size, bound_size), 
                                     (bound_size, p2), (-bound_size, p2)]), 
                            angles_list[i+1], origin=(0, 0))
                
                slice_seg = h1.intersection(h2)
                if not slice_seg.is_empty:
                    slice_geoms.append(slice_seg)
        
        combined_slices = unary_union(slice_geoms)
        # Intersection: Keep areas present in BOTH systems
        result_geom = combined_rings.intersection(combined_slices)
    else:
        result_geom = combined_rings

    # --- 3. FINAL TRANSFORMATION ---
    # Rotate the entire result around the shifted center (cx, cy)
    if abs(slice_angle) > 1e-6:
        result_geom = rotate(result_geom, slice_angle, origin=(cx, cy))

    if plot:
        GeoSeries([result_geom]).plot(cmap='viridis', edgecolor='white', lw=0.5)
    # clean non Polygons 
    if isinstance(result_geom, (MultiPolygon, Polygon)):
        result = result_geom
    else:
        result = [g for g in result_geom.geoms if isinstance(g,(MultiPolygon, Polygon))] 
     
    return unary_union(result) if meld else MultiPolygon(result)

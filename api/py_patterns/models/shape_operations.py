
from shapely.geometry import Polygon, MultiPolygon
from shapely.affinity import rotate, scale, skew, translate, affine_transform
from shapely import (
    simplify, buffer, unary_union,
    convex_hull, envelope,
    intersection, union, difference, symmetric_difference
    )
from ..interpolate_poly import (
    remove_collinear_points, densify_polygon, densify_smart, 
    interpolate_poly, generate_skeleton_guess
)
from py_patterns.geom_helpers.smooth import smooth_geom
from ..param_preparation import apply_on_params
from .randomizer import resolveRandomizer, Randomizer
from typing import Union, List, Any, Callable, Literal

def handle_origin(geom, origin) -> tuple[float, float]:
    if origin in ['bl', 'bottom-left']:
        return (geom.bounds[0], geom.bounds[1])
    elif origin in ['br', 'bottom-right']: 
        return (geom.bounds[2], geom.bounds[1])
    elif origin in ['tl', 'top-left']:
        return (geom.bounds[0], geom.bounds[3])
    elif origin in ['tr', 'top-right']:
        return (geom.bounds[2], geom.bounds[3])
    else:
        return origin

@apply_on_params(resolveRandomizer)
def ext_rotate(geom, angle:float, origin:Union[str, tuple[float]]='center', use_radians:bool=False)->Union[Polygon, MultiPolygon]:
    origin = handle_origin(geom, origin)
    return rotate(geom, angle, origin=origin, use_radians=use_radians)

@apply_on_params(resolveRandomizer)
def ext_scale(geom, xfact:float=1.0, yfact:float=1.0, origin:Union[str, tuple[float]]='center')->Union[Polygon, MultiPolygon]:
    origin = handle_origin(geom, origin)
    return scale(geom, xfact=xfact, yfact=yfact, origin=origin)

@apply_on_params(resolveRandomizer)
def ext_skew(geom, xs:float=0.0, ys:float=0.0, origin:Union[str, tuple[float]]='center', use_radians:bool=False)->Union[Polygon, MultiPolygon]:
    origin = handle_origin(geom, origin)
    return skew(geom, xs=xs, ys=ys, origin=origin, use_radians=use_radians)

@apply_on_params(resolveRandomizer)
def ext_mirror(geom, mode:Literal['axis','point']='axis', angle:float=90.0, origin:Union[str, tuple[float]]='center', use_radians:bool=False)->Union[Polygon, MultiPolygon]:
    """Mirror geom either across a line through `origin` (mode='axis', at `angle` degrees from
    the x-axis — 90 = vertical line/left-right flip, 0 = horizontal line/up-down flip), or
    through `origin` as a point (mode='point', 180-degree point reflection)."""
    import math
    ox, oy = handle_origin(geom, origin)
    if mode == 'point':
        return scale(geom, xfact=-1.0, yfact=-1.0, origin=(ox, oy))
    theta = angle if use_radians else math.radians(angle)
    a = math.cos(2 * theta)
    b = math.sin(2 * theta)
    d = b
    e = -a
    # Reflection matrix through the origin, re-centered on (ox, oy):
    # p' = M @ (p - o) + o
    xoff = ox - (a * ox + b * oy)
    yoff = oy - (d * ox + e * oy)
    return affine_transform(geom, [a, b, d, e, xoff, yoff])

@apply_on_params(resolveRandomizer)
def ext_translate(geom, xoff:float=0.0, yoff:float=0.0, zoff:float=0.0):
    return translate(geom=geom, xoff=xoff, yoff=yoff, zoff=zoff)

@apply_on_params(resolveRandomizer)
def ext_affine_transform(geom, matrix:list[float]):
    return affine_transform(geom, matrix)

@apply_on_params(resolveRandomizer)
def ext_simplify(geom, tolerance:float, preserve_topology:bool=True)->Union[Polygon, MultiPolygon]:
    return simplify(geom, tolerance=tolerance, preserve_topology=preserve_topology)

@apply_on_params(resolveRandomizer)
def ext_buffer(geom, distance, quad_segs:int=16, cap_style:Union[int,str]=1, join_style:Union[int,str]=1, mitre_limit:float=5.0)->Union[Polygon, MultiPolygon]:
    return buffer(geom, distance, quad_segs=quad_segs, cap_style=cap_style, join_style=join_style, mitre_limit=mitre_limit)

@apply_on_params(resolveRandomizer)
def ext_unary_union(geoms,grid_size=None, axis:int=None, **kwargs)->Union[Polygon, MultiPolygon]:
    return unary_union(geoms, grid_size=grid_size, axis=axis, **kwargs)

@apply_on_params(resolveRandomizer)
def ext_convex_hull(geom)->Union[Polygon, MultiPolygon]:
    return convex_hull(geom)

@apply_on_params(resolveRandomizer)
def ext_envelope(geom)->Union[Polygon, MultiPolygon]    :
    return envelope(geom)

@apply_on_params(resolveRandomizer)
def ext_intersection(geom1, geom2, grid_size=None, **kwargs)->Union[Polygon, MultiPolygon]:
    return intersection(geom1, geom2, grid_size=grid_size, **kwargs)

@apply_on_params(resolveRandomizer)
def ext_union(geom1, geom2, grid_size=None, **kwargs)->Union[Polygon, MultiPolygon]:
    return union(geom1, geom2, grid_size=grid_size, **kwargs)

@apply_on_params(resolveRandomizer)
def ext_difference(geom1, geom2, grid_size=None, **kwargs)->Union[Polygon, MultiPolygon]:
    return difference(geom1, geom2, grid_size=grid_size, **kwargs)

@apply_on_params(resolveRandomizer)
def ext_symmetric_difference(geom1, geom2, grid_size=None, **kwargs)->Union[Polygon, MultiPolygon]:
    return symmetric_difference(geom1, geom2, grid_size=grid_size, **kwargs)

@apply_on_params(resolveRandomizer)
def ext_unary_union(geoms,grid_size=None, axis=None, **kwargs)->Union[Polygon, MultiPolygon]:
    return unary_union(geoms, grid_size=grid_size, axis=axis, **kwargs)

@apply_on_params(resolveRandomizer)
def ext_buffer_steps(geom, distances:list[float]=[0.0], resolution=16, cap_style=1, join_style=1, mitre_limit=5.0)->list[Union[Polygon, MultiPolygon]]:
    """Buffer-Funktion, die auch Array-Input für variable Abstände unterstützt."""
    return [
        buffer(
            geom, d, 
            resolution=resolution, 
            cap_style=cap_style, 
            join_style=join_style, 
            mitre_limit=mitre_limit
            ) for d in distances
        ]

def ext_buffered_envelope_steps(geom, distances:list[float]=[0.0], resolution=16, cap_style=1, join_style=1, mitre_limit=5.0) -> list[Union[Polygon, MultiPolygon]]:
    """Erstellt für jeden Abstand eine Hülle des gepufferten Geoms."""
    geom = envelope(geom)
    buffered = ext_buffer_steps(geom, distances, resolution, cap_style, join_style, mitre_limit)
    return [envelope(b) for b in buffered]

@apply_on_params(resolveRandomizer)
def ext_select_by_index(default_shape, alternative_shapes: list, index: int = 0) -> Union[Polygon, MultiPolygon]:
    """Pick one of [default_shape, *alternative_shapes] by index. Wraps via modulo so any
    integer (including out-of-range or negative) safely selects a valid shape. index may be a
    plain int, Randomizer, or ReactiveInput — both resolve the same way every other operation's
    args do (Randomizer via this decorator, ReactiveInput upstream in ShapeModule.build())."""
    choices = [default_shape, *alternative_shapes]
    return choices[int(index) % len(choices)]

def ext_MultiPolygon(geoms) -> MultiPolygon:
    """Erstellt ein MultiPolygon aus einer Liste von Geometrien (Liste darf MultiPolygone enthalten)."""
    geom_list = []
    for g in geoms:
        if isinstance(g, MultiPolygon):
            geom_list.extend(g.geoms)
        else:
            geom_list.append(g)
            
    return MultiPolygon(geom_list)


# Operation Mapping mit Fehlerbehandlung
SHAPE_OPERATIONS: dict[str, Callable] = {
    'simplify': ext_simplify,
    'buffer': ext_buffer,
    'translate': ext_translate,
    'rotate': ext_rotate,
    'scale': ext_scale,
    'skew': ext_skew,
    'mirror': ext_mirror,
    'intersection': ext_intersection,
    'union': ext_union,
    'difference': ext_difference,
    'symmetric_difference': ext_symmetric_difference,
    'convex_hull': ext_convex_hull,
    'envelope': ext_envelope,
    'unary_union': ext_unary_union,
    'ext_MultiPolygon': ext_MultiPolygon,
    'select_by_index': ext_select_by_index,
    
    'buffer_steps': ext_buffer_steps,
    'buffered_envelope_steps': ext_buffered_envelope_steps,
    
    'lattice_project': "",
    
    'remove_collinear_points': remove_collinear_points,
    'densify_polygon': densify_polygon,
    'densify_smart': densify_smart,
    'smooth_geom': smooth_geom,

    'generate_skeleton_guess': generate_skeleton_guess,
    'interpolate_poly': interpolate_poly,
    # 'bind_skeleton': ShapeModule.bind_skeleton,
    # 'bind_skeleton_guess': ShapeModule.bind_skeleton_guess,
    # 'interpolate': ShapeModule.interpolate,

    # ── Identity / passthrough ────────────────────────────────────────────────
    'passthrough': lambda geom, **kw: geom,

    # ── Frontend chain op aliases ─────────────────────────────────────────────
    # Wraps generate_skeleton_guess with string→int join_style mapping.

    # Binary op variants ──────────────────────────────────────────────────────
    'difference_left':  ext_difference,                                # (primary, secondary)
    'difference_right': lambda g1, g2, **kw: ext_difference(g2, g1),  # (secondary, primary)
    'group':            lambda g1, g2, **kw: ext_MultiPolygon([g1, g2]),
    'skeleton_of':      lambda g1, g2, **kw: generate_skeleton_guess(g2),
}





  
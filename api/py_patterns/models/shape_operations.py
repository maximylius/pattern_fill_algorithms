
from shapely.geometry import Polygon, MultiPolygon
from shapely.affinity import rotate, scale, skew, translate, affine_transform
from shapely import (
    simplify, unary_union,
    convex_hull, envelope,
    intersection, union, difference, symmetric_difference
    )
from ..interpolate_poly import (
    remove_collinear_points, densify_polygon, densify_smart, 
    interpolate_poly, generate_skeleton_guess
)
from py_patterns.geom_helpers.smooth import smooth_geom, open_geom
from py_patterns.geom_helpers.meld import buffer_respecting_meld
from ..param_preparation import apply_on_params
from .randomizer import resolveRandomizer, Randomizer
from .height_layer import get_height_layer_stack
from .pattern_projection import warp_shapely_geometry
from typing import Union, List, Any, Callable, Literal, Annotated, Optional

def handle_origin(geom, origin) -> tuple[float, float]:
    if origin in ['bl', 'bottom-left']:
        return (geom.bounds[0], geom.bounds[1])
    elif origin in ['br', 'bottom-right']:
        return (geom.bounds[2], geom.bounds[1])
    elif origin in ['tl', 'top-left']:
        return (geom.bounds[0], geom.bounds[3])
    elif origin in ['tr', 'top-right']:
        return (geom.bounds[2], geom.bounds[3])
    elif isinstance(origin, str):
        # 'center'/'centroid' (shapely's own accepted strings) -- pass through unchanged.
        return origin
    else:
        # BUG FIX (live-diagnosed via Playwright: a chain-module rebuild 500'd with "can only
        # concatenate list (not 'tuple') to list"): a custom [x, y] pivot arrives here as a JSON-
        # deserialized Python LIST (frontend sends a plain array), which shapely's own
        # `affinity.interpret_origin` chokes on -- it does `origin + (0.0,)`, concatenating a
        # tuple onto whatever was passed, which only works if `origin` is ALSO already a tuple.
        # Every named-corner branch above already returns a real tuple; this is the one remaining
        # path that was returning the raw (list) value unchanged.
        return tuple(origin)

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
def ext_buffer(geom, distance, quad_segs:int=16, cap_style:Union[int,str]=1, join_style:Union[int,str]=1, mitre_limit:float=5.0, meld:Annotated[bool, "Whether the buffer may merge previously-separate (meld=False) parts that end up touching"]=True)->Union[Polygon, MultiPolygon]:
    return buffer_respecting_meld(geom, distance, meld=meld, quad_segs=quad_segs, cap_style=cap_style, join_style=join_style, mitre_limit=mitre_limit)

@apply_on_params(resolveRandomizer)
def ext_closing(geom, distance: float = 1.0, quad_segs: int = 16) -> Union[Polygon, MultiPolygon]:
    """Morphological CLOSING: grow by `distance`, then shrink back by the same amount. Fills gaps, notches and holes narrower than
    2 x `distance` and joins parts that are closer than that, while leaving the rest of the outline in place."""
    d = abs(distance)
    grown = buffer_respecting_meld(geom, d, meld=True, quad_segs=quad_segs)
    return buffer_respecting_meld(grown, -d, meld=True, quad_segs=quad_segs)


@apply_on_params(resolveRandomizer)
def ext_opening(geom, distance: float = 1.0, quad_segs: int = 16) -> Union[Polygon, MultiPolygon]:
    """Morphological OPENING: shrink by `distance`, then grow back by the same amount. Removes spikes, thin bridges and parts
    narrower than 2 x `distance` and rounds convex corners; falls back to the input if nothing would be left."""
    d = abs(distance)
    shrunk = buffer_respecting_meld(geom, -d, meld=True, quad_segs=quad_segs)
    if shrunk is None or shrunk.is_empty:
        return geom
    return buffer_respecting_meld(shrunk, d, meld=True, quad_segs=quad_segs)


# "Warp by Height Map" chain op (direct ask: distort an arbitrary, non-pattern shape -- not just a
# tiled pattern sheet -- using a Height Map layer's own composited surface, applied IN PLACE on the
# shape's own chain, same "op reshapes this shape's rings, origin recipe remembers the op+params
# for later re-edit" convention every other op here (buffer/rotate/skew/...) already follows --
# see `pattern_projection.py`'s own doc comment for the actual math and why it's a real, positionable
# perspective camera, not just a bare focal-distance scalar). `height_map_layer_id` names a real
# Height Map layer, resolved through `get_height_layer_stack` (an ALREADY-RESOLVED, per-request
# registry populated by `api.py` -- see that function's own doc comment for why this module can't
# resolve masks itself). An unset/dangling id degrades to an empty stack -- height 0 everywhere,
# i.e. the shape warps as if flat/unchanged, not an error.
@apply_on_params(resolveRandomizer)
def ext_warp_height_map(
    geom, height_map_layer_id: str, focal_distance: float = 1000.0,
    # Flat x/y/z scalars, not a `[x, y, z]` list -- matches the chain-op UI's own per-axis number
    # fields (ChainModulesPanel.tsx's OPERATIONS entry for 'warp_height_map') directly, since
    # `op.params` kwargs are passed straight through with no reshaping step. All-zero camera
    # position is treated as "not specified" (derives the default straight-down camera from
    # `focal_distance`, see `pattern_projection.py`'s own doc comment) -- documented in the UI's
    # own param description, not a silent special case.
    camera_x: float = 0.0, camera_y: float = 0.0, camera_z: float = 0.0,
    camera_dir_x: float = 0.0, camera_dir_y: float = 0.0, camera_dir_z: float = 1.0,
    reference_height: float = 0.0, max_segment_length: float = 0.0,
    blend_mode: str = 'override',
) -> Union[Polygon, MultiPolygon]:
    layers = get_height_layer_stack(height_map_layer_id)
    cam_pos = None if (camera_x == 0.0 and camera_y == 0.0 and camera_z == 0.0) else (camera_x, camera_y, camera_z)
    cam_dir = (camera_dir_x, camera_dir_y, camera_dir_z)
    seg_len = max_segment_length if max_segment_length and max_segment_length > 0 else None
    return warp_shapely_geometry(
        geom, layers, focal_distance, cam_pos, cam_dir,
        blend_mode=blend_mode, max_segment_length=seg_len, reference_height=reference_height,
    )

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
def ext_buffer_steps(geom, distances:list[float]=[0.0], resolution=16, cap_style=1, join_style=1, mitre_limit=5.0, meld:Annotated[bool, "Whether each buffer step may merge previously-separate (meld=False) parts that end up touching"]=True)->list[Union[Polygon, MultiPolygon]]:
    """Buffer-Funktion, die auch Array-Input für variable Abstände unterstützt."""
    return [
        buffer_respecting_meld(
            geom, d, meld=meld,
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

def _resolve_index_spec(spec, n: int) -> set:
    """Resolve one entry of `select_group`'s `indices` into a set of flat positions in [0, n).
    An int (possibly negative/out-of-range) wraps via modulo, matching `ext_select_by_index`'s
    existing wrap behavior. A {"from", "to", "step"} dict expands to a strided range (Python
    `range(from, to, step)` semantics), each resolved value itself wrapped via modulo so an
    out-of-range from/to doesn't silently drop the whole spec."""
    if isinstance(spec, dict):
        start = int(spec.get('from', 0))
        stop = int(spec.get('to', n))
        step = int(spec.get('step', 1)) or 1
        return {i % n for i in range(start, stop, step)} if n else set()
    return {int(spec) % n} if n else set()

@apply_on_params(resolveRandomizer)
def ext_select_group(geom, indices: Union[int, list], invert: bool = False) -> Union[Polygon, MultiPolygon]:
    """Select parts of a MultiPolygon by flat 0-based position in `.geoms` (NOT by semantic
    ring/element index -- resolving a semantic group key like "ring 2" to flat positions happens
    one layer up, wherever the grouping metadata from a `return_groups=True` smart-shape build
    is available, e.g. in api.py's route layer or ShapeModule).

    `indices` accepts:
      - a single int (negative/out-of-range wraps via modulo, like `ext_select_by_index`)
      - a list mixing ints and {"from": int, "to": int, "step": int} stride specs -- e.g.
        `[2, {"from": 5, "to": 10, "step": 2}]` unions a literal index with a strided range
        ("every nth AND mth").

    `invert=True` selects the complement of the resolved set instead.

    This is a pure selection/filter -- it preserves the ORDER positions appeared in the original
    and never runs the result through unary_union (so it can't merge or reorder parts). Returns a
    Polygon if exactly one part is selected, otherwise a MultiPolygon."""
    parts = list(geom.geoms) if hasattr(geom, 'geoms') else [geom]
    n = len(parts)
    specs = indices if isinstance(indices, list) else [indices]
    selected = set()
    for spec in specs:
        selected |= _resolve_index_spec(spec, n)
    if invert:
        selected = set(range(n)) - selected
    kept = [parts[i] for i in range(n) if i in selected]
    if len(kept) == 1:
        return kept[0]
    return MultiPolygon(kept)

def resolve_group_selection(group_keys: list, group_by: list, selection: dict) -> list:
    """Phase 4 (per-polygon color/optimization architecture): map a semantic group selection
    against a shape's `group_keys` (from `return_groups=True`, see `smart_shape_helpers.
    GroupedGeom`) to a flat, ascending list of 0-based positions -- exactly what `ext_select_group`'s
    `indices` expects. Pure / no Flask, Shapely, or randomness dependency, so it's trivially
    unit-testable in isolation from route handling.

    `group_keys` -- list[tuple], index-aligned with the geometry's `.geoms` (as produced by a
    `return_groups=True` smart-shape build). A cut splitting one structural part duplicates that
    part's key across the resulting pieces -- both/all of those positions are returned when that
    key matches.

    `group_by` -- the FULL axis-name list for `group_keys` (e.g. `['ring', 'element']`), needed to
    map `selection['groupBy']`'s (possibly partial) axis names to positions inside each
    `group_keys` tuple. This is passed as its own argument (rather than folded into the wire
    dict) because it describes the GEOMETRY, not the selection -- callers already have it
    (SmartShape.group_by after a `return_groups=True` build) independently of whatever selection
    dict a chain node carries.

    `selection` -- the wire-format semantic selection:
        {"groupBy": ["ring"], "keys": [[2], [3]]}
    - `groupBy`: subset (order matters) of `group_by`'s axis names to match on. Omitting it (or
      passing the full `group_by`) means "match the full compound key" -- this is what covers
      both "explicit list of semantic keys" (pass the full group_by, one full tuple per key) and
      "compound-axis explicit tuple(s)" (same thing, spelled out). Passing a single axis name
      (e.g. `["ring"]`) covers "select by one axis value" compactly (the Explode use case) --
      every group_keys entry whose `ring` component matches ANY of `keys` is selected, regardless
      of its other axis values.
    - `keys`: list of tuples (as JSON arrays; partial-length matching `groupBy`, not `group_by`)
      to match against each group_keys entry's corresponding axis values. A match against ANY key
      in this list includes that position (OR semantics across `keys`, AND-per-axis within one
      key tuple).

    Every matching position is included exactly once, in ascending order (group_keys' own order)
    -- stable, order-independent-of-selection output.

    Design correction (post-Phase-4): `meld=True` now fuses touching/overlapping structural parts
    (see smart_shape_helpers.assemble_grouped) under a *compound* key -- a tuple of the fused
    parts' original per-part keys, e.g. `((0, 0), (0, 1))` for a fusion of ring0/element0 and
    ring0/element1 -- instead of a plain `(ring_idx, element_idx)` tuple. Selecting a semantic key
    like "ring 0" must still find that fused part (not just a pure, unfused ring-0 part), so a
    compound key is checked constituent-by-constituent: it matches if ANY of its original
    constituent keys matches the selection, same OR semantics as matching against multiple `keys`.
    """
    # Same truthiness pitfall fixed in channels.py::resolve_group_color_rule -- an explicit
    # `groupBy: []` must NOT be treated the same as an omitted field (only an actually-missing/None
    # field should default to the full axes).
    _sel_group_by = selection.get('groupBy')
    sel_axes = _sel_group_by if _sel_group_by is not None else list(group_by)
    sel_keys = selection.get('keys') or []
    if not sel_keys:
        return []
    axis_idx = [group_by.index(a) for a in sel_axes]
    key_set = {tuple(k) for k in sel_keys}
    result = []
    for pos, gk in enumerate(group_keys):
        # A compound (fused) key is a tuple whose every element is itself a tuple -- a plain
        # structural key's elements are the axis VALUES (ints/strings), never tuples, so this
        # cleanly distinguishes the two shapes without needing a separate marker.
        is_compound = len(gk) > 0 and all(isinstance(part, tuple) for part in gk)
        constituents = gk if is_compound else (gk,)
        if any(tuple(c[i] for i in axis_idx) in key_set for c in constituents):
            result.append(pos)
    return result


@apply_on_params(resolveRandomizer)
def ext_round_corners(geom, radius: float = 20.0, simplify_tolerance: float = 0.0) -> Union[Polygon, MultiPolygon]:
    """Round every convex vertex of an arbitrary upstream polygon by `radius` (absolute units, in
    the geometry's own current coordinate space -- same convention as `ext_buffer`'s `distance`,
    so a preset/frontend layer can translate a shape-relative ratio into this absolute value the
    same way it would for buffer). Chain op, not a bespoke smart-shape generator -- deliberately:
    a "round the corners of whatever's upstream" operation is strictly more general than baking
    rounding into 3 separate Rounded-Rectangle/Square/Triangle generators, and this reuses the
    EXACT existing morphological-opening implementation (`geom_helpers/smooth.py::open_geom`,
    erode-then-dilate with a round join style, already used for brush-stroke cleanup) rather than
    writing new corner-rounding geometry math from scratch. Same caveat as `open_geom` itself: a
    feature narrower than 2x `radius` (e.g. a very thin rectangle side) can erode away entirely
    under the hood -- `open_geom` already falls back to the pre-opening shape rather than
    returning empty geometry in that case."""
    return open_geom(geom, simplify_tolerance=simplify_tolerance, buffer_distance=radius)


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
    'closing': ext_closing,
    'opening': ext_opening,
    'warp_height_map': ext_warp_height_map,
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
    'select_group': ext_select_group,
    'round_corners': ext_round_corners,
    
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





  
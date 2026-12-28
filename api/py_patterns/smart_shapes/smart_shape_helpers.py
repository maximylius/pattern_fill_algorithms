import inspect
import numpy as np
from collections import namedtuple
from functools import wraps
from typing import Annotated, Union, Tuple, List, Literal
from annotated_types import Interval
from math import radians, cos, sin
from shapely.affinity import rotate, skew, scale, translate, affine_transform
from shapely.geometry import Polygon, MultiPolygon, LineString, MultiPoint
from shapely.ops import unary_union
from shapely import make_valid
from shapely import buffer as shapely_buffer
from ..param_preparation import cycle_list
from ..geom_helpers.curve_modifications import make_artistic_curve
from ..geom_helpers.meld import buffer_respecting_meld
from dataclasses import dataclass


@dataclass(frozen=True)
class AppliesWhen:
    """Annotated marker: the parameter only matters while another parameter holds one of `values`; the form hides it
    otherwise (a generator with a `family`/`mode` switch has parameters that belong to one choice each)."""
    param: str
    values: tuple

# Structural grouping (design correction, post-Phase-4): circle_sectors/circle_rays now ALWAYS
# return one of these from their assembly loop (circle_segments was consolidated into
# circle_sectors(n=1) and deleted) -- `meld` is no longer
# a gate on whether grouping exists, only on whether touching/overlapping parts get fused (see
# `assemble_grouped` below). `geom` is the MultiPolygon of final parts; `group_by` names the axes
# the assembly loop iterated (e.g. ['ring', 'element']); `group_keys` is a list, index-aligned
# with `geom.geoms`, giving each polygon's structural position along those axes. A plain
# (non-fused) part's key is a tuple of ints/strings like `(ring_idx, element_idx)`; a *fused* part
# (meld=True merged >1 originally-separate part because they touched/overlapped) carries a
# *compound* key instead: a tuple of its constituents' original keys, e.g.
# `((0, 0), (0, 1))`. `models.shape_operations.resolve_group_selection` knows how to match a
# semantic selection against both shapes.
#
# `return_groups` used to gate whether a GroupedGeom came back at all; it's kept on the three
# producer functions' signatures only as an accepted-but-ignored legacy kwarg (grep across the
# whole repo turned up exactly one caller passing it explicitly -- api/py_patterns/tests/
# test_structural_grouping.py -- so removing it outright was low-risk, but keeping it as a
# harmless no-op costs nothing and means any external/notebook caller that still passes
# return_groups=True doesn't get a surprise TypeError).
GroupedGeom = namedtuple('GroupedGeom', ['geom', 'group_by', 'group_keys'])


def _gg_getattr(self, name):
    # Transparent proxy to `.geom` for old call sites doing `.area`/`.bounds`/`.centroid`/etc on
    # what used to be a bare Polygon/MultiPolygon. This does NOT make `isinstance(result,
    # (Polygon, MultiPolygon))` checks pass elsewhere -- audited the only such checks in the repo
    # (api.py's split_result filter, geom_validate.py, lattice_projections.py) and none of them
    # sit downstream of circle_sectors/circle_rays, so this is judged safe. Any
    # NEW isinstance-based dispatch against these shapes' results must handle GroupedGeom
    # explicitly (or unwrap `.geom` first) instead of relying on this proxy.
    return getattr(self.geom, name)


GroupedGeom.__getattr__ = _gg_getattr


def _shares_seam(a, b) -> bool:
    """True when `a`/`b` should visually fuse under meld: they overlap in area, or share a
    positive-length boundary segment -- NOT merely a single touching point (see assemble_grouped's
    docstring for why a shared apex vertex must not count)."""
    if not a.intersects(b):
        return False
    inter = a.intersection(b)
    if inter.is_empty:
        return False
    return inter.geom_type not in ('Point', 'MultiPoint')


def grouped_by_part(geom, axis: str = 'cell') -> GroupedGeom:
    """A (multi)polygon as a GroupedGeom with one group per polygon, keyed `(index,)` along `axis`: what lets the shape form's group colour rule (colour
    picker / channel gradient per group) colour the separate pieces of a shape whose pieces are not structural parts (cells of a Voronoi, pieces of a vein net)."""
    polys = [g for g in (geom.geoms if hasattr(geom, 'geoms') else [geom]) if not g.is_empty]
    return GroupedGeom(MultiPolygon(polys), [axis], [(i,) for i in range(len(polys))])


def assemble_grouped(parts: list, group_by: list, group_keys: list, meld: bool) -> GroupedGeom:
    """Always-on structural grouping + orthogonal, order-preserving fusion. Replaces the old
    `if meld: unary_union(...) else: MultiPolygon(...) [+ optional GroupedGeom]` split that used
    to make `meld=False` a prerequisite for grouping to exist at all.

    `parts`/`group_keys` are parallel lists straight out of a shape's assembly loop (one entry per
    structural piece, already exploded to single Polygons -- never MultiPolygons). This always
    returns a `GroupedGeom`; `meld` only controls whether parts that actually touch/overlap get
    fused into one polygon.

    Adjacency test: NOT plain `.intersects()`/`.touches()` -- both of those are also true for two
    sectors that share only their common apex VERTEX (every sector in circle_sectors/circle_rays
    radiates from the same center point, so any two of them "touch" there even when angularly far
    apart with a real gap between them everywhere else). Fusing on that basis would collapse
    almost every sector into one giant blob the moment `meld=True`, which is not what "should
    these visually merge" means -- a shared corner point still reads as two distinct wedges, not
    one filled shape. The real test is whether two parts share a POSITIVE-LENGTH boundary segment
    (adjacent solid rings/segments carved from the same disc -- `touches()`'s common case) or
    overlap in area (`overlaps()`'s case, e.g. after a buffer/wiggle grows one part into another).
    `_shares_seam` below implements exactly that: intersects at all, AND the intersection isn't
    just a Point/MultiPoint.

    Connected components are found via union-find over `parts`; each component with >1 member is
    unary_union'd into one geometry (flattened back into single Polygons if the union happens to
    stay disjoint in some sub-area) under a *compound* key -- a tuple of the constituent original
    keys. A singleton component (nothing touched it) keeps its exact original geometry object and
    key. Consequently: whenever no two parts in `parts` actually touch/overlap, `meld=True` and
    `meld=False` produce IDENTICAL output (same objects, same order, same singleton keys) -- unary
    union over genuinely disjoint input doesn't force geometry to merge, and this function makes
    sure grouping doesn't either.
    """
    parts = list(parts)
    keys = list(group_keys)
    if not meld or len(parts) <= 1:
        return GroupedGeom(MultiPolygon(parts), group_by, keys)

    n = len(parts)
    parent = list(range(n))

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb

    # O(n^2) adjacency scan -- fine at the part counts these shapes realistically produce (tens,
    # not thousands); revisit with an STRtree broad phase if that ever changes.
    for i in range(n):
        for j in range(i + 1, n):
            if _shares_seam(parts[i], parts[j]):
                union(i, j)

    components: dict = {}
    for i in range(n):
        components.setdefault(find(i), []).append(i)

    result_parts, result_keys = [], []
    for root in sorted(components.keys(), key=lambda r: min(components[r])):
        members = components[root]
        if len(members) == 1:
            # Identical object/key to the unmelded case -- this is what guarantees meld=True ==
            # meld=False whenever nothing in the assembly actually touches.
            result_parts.append(parts[members[0]])
            result_keys.append(keys[members[0]])
            continue
        fused = unary_union([parts[m] for m in members])
        compound_key = tuple(keys[m] for m in members)
        sub_geoms = list(fused.geoms) if hasattr(fused, 'geoms') else [fused]
        for sub in sub_geoms:
            if not sub.is_empty:
                result_parts.append(sub)
                result_keys.append(compound_key)

    return GroupedGeom(MultiPolygon(result_parts), group_by, result_keys)


def _grouped_map_geom(g, transform):
    """Apply `transform` (a Polygon/MultiPolygon -> Polygon/MultiPolygon callable) to `g`, which
    may be a plain geometry or a GroupedGeom. Affine ops (skew/scale/rotate) act uniformly on
    every coordinate and never reorder or merge a MultiPolygon's parts, so applying them to the
    whole `.geom` and keeping `group_keys` untouched preserves alignment. Buffer is NOT an affine
    op (it can merge, split, or otherwise change part topology) and must NOT go through this path
    for a GroupedGeom -- see `_buffer_grouped` below, which apply_geom_transforms' wrapper uses
    instead whenever `geom` carries grouping."""
    if isinstance(g, GroupedGeom):
        return g._replace(geom=transform(g.geom))
    return transform(g)


def _buffer_grouped(g, distance, meld, **kwargs):
    """Buffer step for apply_geom_transforms' `buffer` param, grouping-aware. A plain buffer()
    call over a whole MultiPolygon can merge previously-separate parts the instant their buffered
    outlines touch -- exactly the "buffer growing two originally-separate parts until they touch"
    case the design correction calls out as the natural analog of assemble_grouped's fusion. So:
    always buffer each structural part independently first (this is what keeps `group_keys`
    index-aligned, regardless of `meld` -- same reasoning as buffer_respecting_meld's meld=False
    branch, just applied unconditionally here since we need the per-part geometry either way), then
    run the buffered parts back through `assemble_grouped` so `meld=True` fuses whichever of them
    now actually touch/overlap (which may be a different, larger set of pairs than touched BEFORE
    buffering) under compound keys, while `meld=False` leaves them as separate buffered parts with
    their original keys -- exactly mirroring the non-buffer assembly-loop behavior one level up.

    Non-grouped geometry (shapes without structural grouping) falls through to the original
    `buffer_respecting_meld`, unchanged."""
    if not isinstance(g, GroupedGeom):
        return buffer_respecting_meld(g, distance, meld=meld, **kwargs)
    if distance == 0:
        return g
    parts = list(g.geom.geoms) if hasattr(g.geom, 'geoms') else ([g.geom] if not g.geom.is_empty else [])
    flat_parts, flat_keys = [], []
    for part, key in zip(parts, g.group_keys):
        buffered = shapely_buffer(part, distance, **kwargs)
        if buffered.is_empty:
            continue
        subs = list(buffered.geoms) if hasattr(buffered, 'geoms') else [buffered]
        for sub in subs:
            if not sub.is_empty:
                flat_parts.append(sub)
                flat_keys.append(key)
    return assemble_grouped(flat_parts, g.group_by, flat_keys, meld)


def _resolve_pivot(pivot):
    """Normalize a wire-format pivot ('center' | 'centroid' | [x, y]) into whatever
    shapely.affinity's `origin` kwarg accepts natively -- shapely already understands the strings
    'center'/'centroid' plus an (x, y) tuple, so this only needs to convert a JSON list into a
    tuple (and fall back to 'center' for anything unrecognized)."""
    if isinstance(pivot, (list, tuple)) and len(pivot) == 2:
        return (pivot[0], pivot[1])
    if pivot in ('center', 'centroid'):
        return pivot
    return 'center'


def _mirror_geom(g, angle_deg: float, origin):
    """Reflect `g` across the line through `origin` ('center' = bbox centre, 'centroid', or an (x, y)) at `angle_deg` from the x axis
    (90 = vertical axis / left-right flip, 0 = horizontal axis / up-down flip): p' = o + M (p - o), M = [[cos 2a, sin 2a], [sin 2a, -cos 2a]]."""
    if g.is_empty:
        return g
    if origin == 'centroid':
        ox, oy = g.centroid.x, g.centroid.y
    elif isinstance(origin, tuple):
        ox, oy = origin
    else:
        minx, miny, maxx, maxy = g.bounds
        ox, oy = (minx + maxx) / 2, (miny + maxy) / 2
    t = radians(angle_deg)
    a, b = cos(2 * t), sin(2 * t)
    return affine_transform(g, [a, b, b, -a, ox - (a * ox + b * oy), oy - (b * ox - a * oy)])


def apply_transform_steps(geom, steps: list):
    """Procedural walk over an ordered list of transform-step dicts (the frontend's reorderable
    Scale/BBoxFit/Rotate/Skew chain -- see SmartShapeForm.tsx's TransformChainEditor), replacing
    apply_geom_transforms' fixed skew->scale->rotate pipeline when `transform_steps` is non-empty.
    Reuses the exact same shapely.affinity calls (and `_grouped_map_geom` for GroupedGeom
    alignment) the fixed pipeline already used -- no new affine math. `buffer` is NOT a step type
    here (stays a separate, always-available param applied after this whole chain, same as
    before) since it isn't affine and interacts specially with grouping via `_buffer_grouped`.

    Each step:
      {"type": "scale", "scale_x": float, "scale_y": float, "pivot": ...}
      {"type": "bbox_fit", "width": float, "height": float, "lock_proportions": bool, "pivot": ...}
      {"type": "rotate", "angle": float, "pivot": ...}
      {"type": "skew", "skew_x": float, "skew_y": float, "pivot": ...}
      {"type": "mirror", "angle": float (0-180, axis angle from the x axis), "pivot": ...}
    where pivot is "center" | "centroid" | [x, y] (see `_resolve_pivot`).

    BBoxFit solves the scale factor(s) needed to make the shape's bounding box, AT THAT POINT IN
    THE CHAIN, become exactly width x height (unlocked -- independent scale_x/scale_y) or fit
    within it preserving aspect ratio (locked -- "fit to longer axis": scale = min(W/bbox_w,
    H/bbox_h), the same fit-to-longer-axis convention ngon.py's unit-square fit already uses).
    """
    result = geom
    for step in steps or []:
        if not isinstance(step, dict):
            continue
        stype = step.get('type')
        pivot = _resolve_pivot(step.get('pivot', 'center'))
        base = result.geom if isinstance(result, GroupedGeom) else result
        if stype == 'scale':
            sx = float(step.get('scale_x', 1.0))
            sy = float(step.get('scale_y', 1.0))
            if sx == 1.0 and sy == 1.0:
                continue
            result = _grouped_map_geom(result, lambda g, sx=sx, sy=sy, o=pivot: scale(g, xfact=sx, yfact=sy, origin=o))
        elif stype == 'bbox_fit':
            if base.is_empty:
                continue
            w = float(step.get('width', 1.0))
            h = float(step.get('height', 1.0))
            lock = bool(step.get('lock_proportions', False))
            minx, miny, maxx, maxy = base.bounds
            bbox_w = (maxx - minx) or 1.0
            bbox_h = (maxy - miny) or 1.0
            if lock:
                f = min(w / bbox_w, h / bbox_h)
                sx = sy = f
            else:
                sx = w / bbox_w
                sy = h / bbox_h
            result = _grouped_map_geom(result, lambda g, sx=sx, sy=sy, o=pivot: scale(g, xfact=sx, yfact=sy, origin=o))
        elif stype == 'rotate':
            angle = float(step.get('angle', 0.0))
            if angle == 0.0:
                continue
            result = _grouped_map_geom(result, lambda g, a=angle, o=pivot: rotate(g, a, origin=o))
        elif stype == 'skew':
            skx = float(step.get('skew_x', 0.0))
            sky = float(step.get('skew_y', 0.0))
            if skx == 0.0 and sky == 0.0:
                continue
            result = _grouped_map_geom(result, lambda g, sx=skx, sy=sky, o=pivot: skew(g, xs=sx, ys=sy, origin=o))
        elif stype == 'mirror':
            angle = float(step.get('angle', 90.0))
            result = _grouped_map_geom(result, lambda g, a=angle, o=pivot: _mirror_geom(g, a, o))
        # Unknown step types are ignored rather than raising -- forward-compatible with a future
        # step type the backend doesn't know about yet.
    return result


def apply_geom_transforms(func):
    # 1. Definiere die Standard-Transform-Parameter als Metadaten
    # Wir speichern sie hier, um sie später der Signatur hinzuzufügen
    extra_params = [
        inspect.Parameter('rotation', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, Interval(ge=0, lt=360), "Rotation in degrees"]),
        inspect.Parameter('scale_x', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=1.0,
                         annotation=Annotated[float, "Horizontal scale factor"]),
        inspect.Parameter('scale_y', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=1.0,
                         annotation=Annotated[float, "Vertical scale factor"]),
        inspect.Parameter('skew_x', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, "Skew angle along x-axis"]),
        inspect.Parameter('skew_y', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, "Skew angle along y-axis"]),
        inspect.Parameter('buffer', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, "Outline buffer distance (positive grows, negative shrinks)"]),
        inspect.Parameter('rotation_origin', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default='center',
                         annotation=Annotated[Union[str, Tuple[float, float]], "Pivot for rotation ('center', 'centroid', or (x,y))"]),
        inspect.Parameter('scale_origin', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default='center',
                         annotation=Annotated[Union[str, Tuple[float, float]], "Pivot for scale ('center', 'centroid', or (x,y))"]),
        inspect.Parameter('skew_origin', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default='center',
                         annotation=Annotated[Union[str, Tuple[float, float]], "Pivot for skew ('center', 'centroid', or (x,y))"]),
        inspect.Parameter('transform_steps', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=[],
                         annotation=Annotated[list, "Optional ordered list of transform-step dicts "
                            "(scale/bbox_fit/rotate/skew) that, when non-empty, REPLACES the fixed "
                            "skew->scale->rotate pipeline below with a procedural walk over these "
                            "steps (see apply_transform_steps). Untyped/bespoke -- not meaningfully "
                            "introspectable, handled by SmartShapeForm.tsx's TransformChainEditor "
                            "instead of the generic param renderer, same precedent as edge_wiggle/"
                            "ring_wiggle/cut_wiggle."]),
        inspect.Parameter('anchor_mode', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default='centroid',
                         annotation=Annotated[Literal[
                             'centroid', 'bbox_center', 'top_left', 'top_center', 'top_right',
                             'mid_left', 'mid_right', 'bottom_left', 'bottom_center', 'bottom_right',
                         ], "Reference point that anchor_x/anchor_y offset FROM. 'centroid' (default) "
                            "is the shape's existing built-in anchor behavior, unchanged. Every other "
                            "mode re-references anchor_x/anchor_y against a corner/edge-midpoint of "
                            "the shape's own (pre-anchor) bounding box instead -- e.g. 'top_left' "
                            "means anchor_x/anchor_y now offset from the shape's top-left bbox corner "
                            "rather than its centroid. Only has an effect on shapes that own an "
                            "anchor_x/anchor_y param themselves; a no-op otherwise. Bbox 'top'/'bottom' "
                            "follow screen convention (smaller y = top, larger y = bottom), matching "
                            "this app's un-flipped y-down coordinate space."]),
    ]

    # Some smart shapes already declare their own param under one of these names for an unrelated
    # purpose (e.g. ngon.py's own scale_x/scale_y drive its per-vertex step scaling, not a post-hoc
    # affine transform) -- injecting a same-named param via __signature__ below would collide
    # (inspect.Signature forbids duplicate parameter names, hard TypeError at import time). Only
    # add names the wrapped function doesn't already own; a colliding name is left untouched and
    # simply passes straight through to func(**kwargs) with its own meaning intact, as before.
    own_names = set(inspect.signature(func).parameters.keys())
    extra_params = [p for p in extra_params if p.name not in own_names]
    added_names = {p.name for p in extra_params}

    @wraps(func)
    def wrapper(*args, **kwargs):
        # Extrahiere die Params für die Transformation
        rot = kwargs.pop('rotation', 0.0) if 'rotation' in added_names else 0.0
        sc_x = kwargs.pop('scale_x', 1.0) if 'scale_x' in added_names else 1.0
        sc_y = kwargs.pop('scale_y', 1.0) if 'scale_y' in added_names else 1.0
        sk_x = kwargs.pop('skew_x', 0.0) if 'skew_x' in added_names else 0.0
        sk_y = kwargs.pop('skew_y', 0.0) if 'skew_y' in added_names else 0.0
        buf = kwargs.pop('buffer', 0.0) if 'buffer' in added_names else 0.0
        # No separate buffer-only meld toggle: shapes that own a `meld` param (circle_sectors/
        # circle_rays -- their own assembly-union switch) already collided it out
        # of extra_params above, so it's still sitting in kwargs for func() below. Peek (don't pop)
        # the same value here so the post-hoc buffer step inherits whatever assembly already
        # decided, instead of introducing a second, independently-settable meld concept.
        buf_meld = kwargs.get('meld', True)
        rot_origin = kwargs.pop('rotation_origin', 'center') if 'rotation_origin' in added_names else 'center'
        scale_origin_ = kwargs.pop('scale_origin', 'center') if 'scale_origin' in added_names else 'center'
        sk_origin = kwargs.pop('skew_origin', 'center') if 'skew_origin' in added_names else 'center'
        anchor_mode = kwargs.pop('anchor_mode', 'centroid') if 'anchor_mode' in added_names else 'centroid'
        transform_steps = kwargs.pop('transform_steps', []) if 'transform_steps' in added_names else []

        # Kern-Funktion aufrufen
        geom = func(*args, **kwargs)

        # anchor_mode: re-reference anchor_x/anchor_y against a bbox corner/edge-midpoint instead
        # of the shape's own built-in anchor reference ('centroid', the default, changes nothing).
        # Every smart shape bakes anchor_x/anchor_y into its own generation math with its own
        # shape-specific scale factor (radius/scale/width -- there's no single shared unit), so
        # this can't just reinterpret anchor_x/anchor_y as a differently-scaled offset up front.
        # Instead: re-run func with anchor_x/anchor_y forced to 0 to get the shape's un-anchored
        # geometry (geom0, naturally built around its own local origin), diff geom0's centroid
        # against the real (anchored) geom's centroid to recover the actual absolute pixel shift
        # anchor_x/anchor_y produced (translation-invariant regardless of the shape's internal
        # scale factor), then translate geom0 by (that shift minus the selected reference point's
        # offset from geom0's local origin) -- landing the shape so anchor_x/anchor_y is now an
        # offset from the requested bbox reference point instead of from centroid/local-origin.
        if anchor_mode != 'centroid' and ('anchor_x' in own_names or 'anchor_y' in own_names):
            kwargs0 = dict(kwargs)
            if 'anchor_x' in own_names:
                kwargs0['anchor_x'] = 0.0
            if 'anchor_y' in own_names:
                kwargs0['anchor_y'] = 0.0
            geom0 = func(*args, **kwargs0)
            base0 = geom0.geom if isinstance(geom0, GroupedGeom) else geom0
            base_anchored = geom.geom if isinstance(geom, GroupedGeom) else geom
            if not base0.is_empty and not base_anchored.is_empty:
                ax = base_anchored.centroid.x - base0.centroid.x
                ay = base_anchored.centroid.y - base0.centroid.y
                minx, miny, maxx, maxy = base0.bounds
                ref_points = {
                    'bbox_center': ((minx + maxx) / 2, (miny + maxy) / 2),
                    'top_left': (minx, miny),
                    'top_center': ((minx + maxx) / 2, miny),
                    'top_right': (maxx, miny),
                    'mid_left': (minx, (miny + maxy) / 2),
                    'mid_right': (maxx, (miny + maxy) / 2),
                    'bottom_left': (minx, maxy),
                    'bottom_center': ((minx + maxx) / 2, maxy),
                    'bottom_right': (maxx, maxy),
                }
                ref = ref_points.get(anchor_mode)
                if ref is not None:
                    dx, dy = ax - ref[0], ay - ref[1]
                    geom = _grouped_map_geom(geom0, lambda g: translate(g, xoff=dx, yoff=dy))

        # Transformationen anwenden. Order: skew -> scale -> rotate -> buffer. Translation is left
        # to each shape's own anchor_x/anchor_y (every shape here already has its own, expressed
        # as a factor of its own radius/scale) rather than a separate absolute offset_x/offset_y —
        # having both was pure redundancy, standardized on anchor.
        # Buffer is deliberately applied AFTER scale/rotate (and thus, along with the rest of
        # the pipeline, is applied in the shape's final, already-scaled coordinate space):
        # buffer grows/shrinks the outline by an absolute distance, so applying it post-scale
        # means the requested `buffer` value means "this many units in the final output size" —
        # applying it pre-scale would let scale_x/scale_y stretch that buffer unevenly into an
        # unintended elliptical offset. Buffer is rotation-invariant (distance-preserving) so its
        # position relative to `rotate` doesn't matter geometrically.
        # `transform_steps`, when non-empty, REPLACES the fixed skew->scale->rotate pipeline below
        # with a procedural walk over the frontend's reorderable transform-step chain -- see
        # apply_transform_steps' docstring. Byte-identical to the old behavior whenever
        # transform_steps is absent/empty (the common/legacy case): falls straight through to the
        # exact same three `if` blocks that existed before this feature.
        def _transform(g):
            if transform_steps:
                return apply_transform_steps(g, transform_steps)
            if sk_x != 0 or sk_y != 0:
                g = _grouped_map_geom(g, lambda x: skew(x, xs=sk_x, ys=sk_y, origin=sk_origin))
            if sc_x != 1 or sc_y != 1:
                g = _grouped_map_geom(g, lambda x: scale(x, xfact=sc_x, yfact=sc_y, origin=scale_origin_))
            if rot != 0:
                g = _grouped_map_geom(g, lambda x: rotate(x, rot, origin=rot_origin))
            return g

        # The cut handles on the canvas live in the frame the shape was cut in; this pipeline then moves the whole result. Recover its affine
        # matrix by running the same pipeline over probe points that share the geometry's bbox (so 'center' pivots come out the same).
        _last_cut_transform.clear()
        _pre = geom.geom if isinstance(geom, GroupedGeom) else geom
        if (transform_steps or sk_x != 0 or sk_y != 0 or sc_x != 1 or sc_y != 1 or rot != 0) and _pre is not None and not _pre.is_empty:
            _x0, _y0, _x1, _y1 = _pre.bounds
            _cx, _cy, _w, _h = (_x0 + _x1) / 2, (_y0 + _y1) / 2, (_x1 - _x0), (_y1 - _y0)
            if _w > 0 and _h > 0:
                _probe = _transform(MultiPoint([(_x0, _y0), (_x1, _y0), (_x1, _y1), (_x0, _y1), (_cx, _cy), (_cx + _w / 4, _cy), (_cx, _cy + _h / 4)]))
                _o = [(p.x, p.y) for p in _probe.geoms]
                _a, _d = (_o[5][0] - _o[4][0]) / (_w / 4), (_o[5][1] - _o[4][1]) / (_w / 4)
                _b, _e = (_o[6][0] - _o[4][0]) / (_h / 4), (_o[6][1] - _o[4][1]) / (_h / 4)
                _last_cut_transform['affine'] = (_a, _b, _d, _e, _o[4][0] - _a * _cx - _b * _cy, _o[4][1] - _d * _cx - _e * _cy)
        geom = _transform(geom)
        if buf != 0:
            geom = _buffer_grouped(geom, buf, meld=buf_meld)

        _last_anchor_point.clear()
        if anchor_mode == 'centroid':
            ap = _anchor_point_of(func, args, kwargs)
            if ap is not None:
                aff = _last_cut_transform.get('affine')
                if aff is not None:
                    a, b, d, e, xo, yo = aff
                    ap = (a * ap[0] + b * ap[1] + xo, d * ap[0] + e * ap[1] + yo)
                _last_anchor_point['xy'] = ap

        return geom

    # 2. Signatur-Magie: Erstelle eine neue Signatur, die die Parameter von func + extra_params enthält
    sig = inspect.signature(func)
    new_params = list(sig.parameters.values()) + extra_params
    wrapper.__signature__ = sig.replace(parameters=new_params)

    # Type Hints für get_type_hints() aktualisieren
    wrapper.__annotations__.update({p.name: p.annotation for p in extra_params})

    return wrapper


# Where the last cut assembly sat (pre-cut bbox as a square of half-size r_ref around the pivot, and the pivot), so the canvas cut handles
# can place themselves exactly (same side channel as ngon.py's `_last_cut_meta`; read by smart_shape.py for functions flagged `_uses_cut_meta`).
_last_cut_meta: dict = {}


def cut_chords(geom, pivot, lines):
    """Where each cut line crosses the shape, for the canvas handles: `lines` is a list of (p, angle_deg), a line at offset `p` from `pivot`, rotated by
    `angle_deg` around it (the frame the cuts are made in). Returns, per line, [x_start, x_end] along the line (in that frame) or the shape's full width where it misses it."""
    out = []
    if geom is None or geom.is_empty:
        return [None] * len(lines)
    local = translate(geom, -pivot[0], -pivot[1])
    for p, ang in lines:
        g = rotate(local, -ang, origin=(0, 0))
        x0, y0, x1, y1 = g.bounds
        big = max(x1 - x0, y1 - y0, abs(p)) * 4 + 1
        hit = g.intersection(LineString([(-big, p), (big, p)]))
        # A line that only touches or misses the shape (the outermost cuts at 0 and 1, or one pushed outside) spans the shape's width instead.
        out.append([x0, x1] if hit.is_empty else [hit.bounds[0], hit.bounds[2]])
    return out


# The affine matrix (a, b, d, e, xoff, yoff: x' = a*x + b*y + xoff, y' = d*x + e*y + yoff) that apply_geom_transforms applied after the build, so the cut
# handles (placed in the pre-transform frame) can be mapped onto what the canvas shows. Empty when the shape was not transformed.
_last_cut_transform: dict = {}

# Where the shape's own anchor sits in the final (transformed) frame: the point `anchor_x`/`anchor_y` place, i.e. the shape's logical centre. Unlike the bounding-box
# centre it does not move when a parameter changes the shape's extent unevenly (circle rays n=4 -> n=3), so the editor pins it when a shape is edited. Only for
# `anchor_mode='centroid'` on the generators listed below; empty otherwise (the editor then falls back to the bounding-box centre).
_last_anchor_point: dict = {}

# generator name -> (parameter that scales anchor_x, parameter that scales anchor_y)
_ANCHOR_SCALE_PARAMS = {
    'create_circle_rays': ('radius', 'radius'), 'create_circle_sectors': ('radius', 'radius'), 'create_gear': ('radius', 'radius'),
    'create_star': ('radius', 'radius'), 'create_circle_cluster': ('radius', 'radius'), 'create_ngon': ('scale', 'scale'),
    'create_arrow': ('width', 'height'), 'create_chevron': ('width', 'height'),
}


def _anchor_point_of(func, args, kwargs):
    """(anchor_x * its scale, anchor_y * its scale) in the generator's own frame, `None` for a generator not listed in `_ANCHOR_SCALE_PARAMS`."""
    names = _ANCHOR_SCALE_PARAMS.get(getattr(func, '__name__', ''))
    if names is None:
        return None
    try:
        bound = inspect.signature(func).bind_partial(*args, **kwargs)
        bound.apply_defaults()
        vals = bound.arguments
        return float(vals['anchor_x']) * float(vals[names[0]]), float(vals['anchor_y']) * float(vals[names[1]])
    except (TypeError, KeyError, ValueError):
        return None


def apply_linear_cuts(func=None, *, pivot='origin'):
    if func is None:
        return lambda f: apply_linear_cuts(f, pivot=pivot)
    """Ported from the (now-deleted) circle_segments' cuts/cut_angles/cut_axis logic so every
    smart shape can use it, not just that one. Adds `cuts` (alternating solid/gap stripe boundaries,
    0.0=center to 1.0=edge), `cut_angles` (rotation per cut), and `cut_axis` (ROADMAP: "the cut
    axis shall be adjustable for all smart shapes" — a single global rotation added on top of
    every individual `cut_angles` entry, giving the whole cut assembly an axis independent of
    the shape's own `rotation`, matching the deleted circle_segments' own `cut_axis` param,
    formerly named `slice_angle`, which already worked this way) — applied as a post-processing intersection
    against the wrapped function's own geometry, using its bounding-box half-extent as the
    radius reference.

    `pivot='origin'` (circle shapes, which sit on the origin): the cut lines run around (0, 0). `pivot='bbox'` (curves, polygons, symbols: shapes
    that are centred on the origin only before their anchor offset): around the centre of the shape's own bounding box, so the cuts follow the
    shape; the pivot and extent are reported in `_last_cut_meta` for the canvas handles."""
    extra_params = [
        inspect.Parameter('cuts', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=[],
                         annotation=Annotated[Union[float, List[float]], "Linear cut positions (0.0=center, 1.0=edge); alternating pairs define solid stripes, others are gaps"]),
        inspect.Parameter('cut_angles', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=[0.0],
                         annotation=Annotated[Union[float, List[float]], "Rotation angle for each linear cut"]),
        inspect.Parameter('cut_axis', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, "Global rotation added on top of every cut_angles entry -- an independent axis for the whole cut assembly"]),
        inspect.Parameter('cut_wiggle', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default={},
                         annotation=Annotated[dict, "Parameters for organic distortion of the cut boundary lines, passed to make_artistic_curve"]),
        inspect.Parameter('keep_first', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=True,
                         annotation=Annotated[bool, "Whether the cut sequence starts with a solid segment (True, default -- matches every pre-existing shape's behavior) or a gap (False)"]),
    ]

    @wraps(func)
    def wrapper(*args, **kwargs):
        cuts = kwargs.pop('cuts', [])
        cut_angles = kwargs.pop('cut_angles', [0.0])
        cut_axis = kwargs.pop('cut_axis', 0.0)
        cut_wiggle = kwargs.pop('cut_wiggle', {})
        keep_first = kwargs.pop('keep_first', True)
        # Frontend/legacy callers may still pass a stale non-dict (e.g. an old-schema list) --
        # normalize so `len(cut_wiggle) > 0` can't pass on a non-empty list and then crash on
        # `**cut_wiggle` below.
        cut_wiggle = cut_wiggle if isinstance(cut_wiggle, dict) else {}
        # avoid_touch belongs to the wrapped shape's own signature (used for its edge/ring taming
        # too) -- peek without popping so the inner func still receives it.
        avoid_touch = kwargs.get('avoid_touch', True)
        _last_cut_meta.clear()

        geom = func(*args, **kwargs)

        grouped = isinstance(geom, GroupedGeom)
        base_geom = geom.geom if grouped else geom

        cuts_list = [cuts] if isinstance(cuts, (int, float)) else cuts
        if len(cuts_list) > 1 and not base_geom.is_empty:
            minx, miny, maxx, maxy = base_geom.bounds
            r_ref = max(maxx - minx, maxy - miny) / 2 or 1.0
            pcx, pcy = ((minx + maxx) / 2, (miny + maxy) / 2) if pivot == 'bbox' else (0.0, 0.0)
            # The cuts are scaled by THIS pre-cut extent, not by the (smaller) cut result the canvas sees: the handles need the real numbers.
            _last_cut_meta.update(bbox=(pcx - r_ref, pcy - r_ref, pcx + r_ref, pcy + r_ref), center=(pcx, pcy))
            c_sorted = sorted(cuts_list, reverse=True)
            angles_list = cycle_list(cut_angles, len(c_sorted))
            _last_cut_meta['chords'] = cut_chords(base_geom, (pcx, pcy), [((c * 2 - 1) * r_ref, angles_list[k] + cut_axis) for k, c in enumerate(c_sorted)])
            bound_size = r_ref * 10

            slice_geoms = []
            for i in range(len(c_sorted) - 1):
                if (i % 2 == 0) == keep_first:
                    p1 = (c_sorted[i] * 2 - 1) * r_ref
                    p2 = (c_sorted[i + 1] * 2 - 1) * r_ref

                    if len(cut_wiggle) > 0:
                        seg_top = [(-bound_size, p1), (bound_size, p1)]
                        seg_bot = [(-bound_size, p2), (bound_size, p2)]

                        pars_top = cut_wiggle.copy()
                        pars_bot = cut_wiggle.copy()
                        if pars_top.get("seed") is not None:
                            pars_top["seed"] = pars_top["seed"] + (i * 50)
                            pars_bot["seed"] = pars_bot["seed"] + (i * 50) + 25

                        top_w = np.array(make_artistic_curve(seg_top, **pars_top))
                        bot_w = np.array(make_artistic_curve(seg_bot, **pars_bot))
                        top_s = np.array(make_artistic_curve(seg_top, **{**pars_top, "amplitude": 0.0, "anchor_strictness": 1.0}))
                        bot_s = np.array(make_artistic_curve(seg_bot, **{**pars_bot, "amplitude": 0.0, "anchor_strictness": 1.0}))

                        current_top = top_w.copy()
                        current_bot = bot_w.copy()

                        max_iter = 20 if avoid_touch else 0
                        for it in range(max_iter):
                            if LineString(current_top).intersects(LineString(current_bot)):
                                t = (it + 1) / max_iter
                                current_top = (1.0 - t) * top_w + t * top_s
                                current_bot = (1.0 - t) * bot_w + t * bot_s
                            else:
                                break

                        h1 = rotate(make_valid(Polygon(list(current_top) + [(bound_size, -bound_size), (-bound_size, -bound_size)])),
                                    angles_list[i] + cut_axis, origin=(0, 0))
                        h2 = rotate(make_valid(Polygon([(-bound_size, bound_size), (bound_size, bound_size)] + list(current_bot)[::-1])),
                                    angles_list[i + 1] + cut_axis, origin=(0, 0))
                    else:
                        h1 = rotate(make_valid(Polygon([(-bound_size, p1), (bound_size, p1),
                                             (bound_size, -bound_size), (-bound_size, -bound_size)])),
                                    angles_list[i] + cut_axis, origin=(0, 0))
                        h2 = rotate(make_valid(Polygon([(-bound_size, bound_size), (bound_size, bound_size),
                                             (bound_size, p2), (-bound_size, p2)])),
                                    angles_list[i + 1] + cut_axis, origin=(0, 0))
                    slice_seg = make_valid(h1.intersection(h2))
                    if not slice_seg.is_empty:
                        slice_geoms.append(slice_seg)

            if slice_geoms:
                slices_union = unary_union(slice_geoms)
                if pcx or pcy:
                    slices_union = translate(slices_union, pcx, pcy)
                if grouped:
                    # Clip each structural part independently (never a whole-geometry union/
                    # intersection across parts) so group_keys stays index-aligned. If a cut
                    # splits one part into several pieces, expand that key across all of them --
                    # they still share the same ring/element provenance.
                    parts = list(base_geom.geoms) if hasattr(base_geom, 'geoms') else [base_geom]
                    new_parts, new_keys = [], []
                    for part, key in zip(parts, geom.group_keys):
                        clipped = make_valid(part.intersection(slices_union))
                        if clipped.is_empty:
                            continue
                        if hasattr(clipped, 'geoms'):
                            for sub in clipped.geoms:
                                if not sub.is_empty:
                                    new_parts.append(sub)
                                    new_keys.append(key)
                        else:
                            new_parts.append(clipped)
                            new_keys.append(key)
                    geom = geom._replace(geom=MultiPolygon(new_parts), group_keys=new_keys)
                else:
                    geom = base_geom.intersection(slices_union)

        return geom

    sig = inspect.signature(func)
    new_params = list(sig.parameters.values()) + extra_params
    wrapper.__signature__ = sig.replace(parameters=new_params)
    wrapper.__annotations__.update({p.name: p.annotation for p in extra_params})
    wrapper._uses_cut_meta = True

    return wrapper

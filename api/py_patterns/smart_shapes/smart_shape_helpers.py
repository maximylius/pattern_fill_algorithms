import inspect
import numpy as np
from collections import namedtuple
from functools import wraps
from typing import Annotated, Union, Tuple, List
from annotated_types import Interval
from shapely.affinity import rotate, skew, scale
from shapely.geometry import Polygon, MultiPolygon, LineString
from shapely.ops import unary_union
from shapely import make_valid
from shapely import buffer as shapely_buffer
from ..param_preparation import cycle_list
from ..geom_helpers.curve_modifications import make_artistic_curve
from ..geom_helpers.meld import buffer_respecting_meld

# Structural grouping (design correction, post-Phase-4): circle_sectors/circle_rays/
# circle_segments now ALWAYS return one of these from their assembly loop -- `meld` is no longer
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
    # sit downstream of circle_sectors/circle_rays/circle_segments, so this is judged safe. Any
    # NEW isinstance-based dispatch against these three shapes' results must handle GroupedGeom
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
        # circle_rays/circle_segments -- their own assembly-union switch) already collided it out
        # of extra_params above, so it's still sitting in kwargs for func() below. Peek (don't pop)
        # the same value here so the post-hoc buffer step inherits whatever assembly already
        # decided, instead of introducing a second, independently-settable meld concept.
        buf_meld = kwargs.get('meld', True)
        rot_origin = kwargs.pop('rotation_origin', 'center') if 'rotation_origin' in added_names else 'center'
        scale_origin_ = kwargs.pop('scale_origin', 'center') if 'scale_origin' in added_names else 'center'
        sk_origin = kwargs.pop('skew_origin', 'center') if 'skew_origin' in added_names else 'center'

        # Kern-Funktion aufrufen
        geom = func(*args, **kwargs)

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
        if sk_x != 0 or sk_y != 0:
            geom = _grouped_map_geom(geom, lambda g: skew(g, xs=sk_x, ys=sk_y, origin=sk_origin))
        if sc_x != 1 or sc_y != 1:
            geom = _grouped_map_geom(geom, lambda g: scale(g, xfact=sc_x, yfact=sc_y, origin=scale_origin_))
        if rot != 0:
            geom = _grouped_map_geom(geom, lambda g: rotate(g, rot, origin=rot_origin))
        if buf != 0:
            geom = _buffer_grouped(geom, buf, meld=buf_meld)

        return geom

    # 2. Signatur-Magie: Erstelle eine neue Signatur, die die Parameter von func + extra_params enthält
    sig = inspect.signature(func)
    new_params = list(sig.parameters.values()) + extra_params
    wrapper.__signature__ = sig.replace(parameters=new_params)

    # Type Hints für get_type_hints() aktualisieren
    wrapper.__annotations__.update({p.name: p.annotation for p in extra_params})

    return wrapper


def apply_linear_cuts(func):
    """Ported from circle_segments' cuts/cut_angles/cut_axis logic so every smart shape can
    use it, not just circle_segments. Adds `cuts` (alternating solid/gap stripe boundaries,
    0.0=center to 1.0=edge), `cut_angles` (rotation per cut), and `cut_axis` (ROADMAP: "the cut
    axis shall be adjustable for all smart shapes" — a single global rotation added on top of
    every individual `cut_angles` entry, giving the whole cut assembly an axis independent of
    the shape's own `rotation`, matching circle_segments' own `cut_axis` param, formerly named
    `slice_angle`, which already worked this way) — applied as a post-processing intersection
    against the wrapped function's own geometry, using its bounding-box half-extent as the
    radius reference."""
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
    ]

    @wraps(func)
    def wrapper(*args, **kwargs):
        cuts = kwargs.pop('cuts', [])
        cut_angles = kwargs.pop('cut_angles', [0.0])
        cut_axis = kwargs.pop('cut_axis', 0.0)
        cut_wiggle = kwargs.pop('cut_wiggle', {})
        # Frontend/legacy callers may still pass a stale non-dict (e.g. an old-schema list) --
        # normalize so `len(cut_wiggle) > 0` can't pass on a non-empty list and then crash on
        # `**cut_wiggle` below.
        cut_wiggle = cut_wiggle if isinstance(cut_wiggle, dict) else {}
        # avoid_touch belongs to the wrapped shape's own signature (used for its edge/ring taming
        # too) -- peek without popping so the inner func still receives it.
        avoid_touch = kwargs.get('avoid_touch', True)

        geom = func(*args, **kwargs)

        grouped = isinstance(geom, GroupedGeom)
        base_geom = geom.geom if grouped else geom

        cuts_list = [cuts] if isinstance(cuts, (int, float)) else cuts
        if len(cuts_list) > 1 and not base_geom.is_empty:
            minx, miny, maxx, maxy = base_geom.bounds
            r_ref = max(maxx - minx, maxy - miny) / 2 or 1.0
            c_sorted = sorted(cuts_list, reverse=True)
            angles_list = cycle_list(cut_angles, len(c_sorted))
            bound_size = r_ref * 10

            slice_geoms = []
            for i in range(len(c_sorted) - 1):
                if i % 2 == 0:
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

    return wrapper

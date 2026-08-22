import inspect
import numpy as np
from functools import wraps
from typing import Annotated, Union, Tuple, List
from annotated_types import Interval
from shapely.affinity import rotate, skew, scale
from shapely.geometry import Polygon, LineString
from shapely.ops import unary_union
from shapely import make_valid
from ..param_preparation import cycle_list
from ..geom_helpers.curve_modifications import make_artistic_curve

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
            geom = skew(geom, xs=sk_x, ys=sk_y, origin=sk_origin)
        if sc_x != 1 or sc_y != 1:
            geom = scale(geom, xfact=sc_x, yfact=sc_y, origin=scale_origin_)
        if rot != 0:
            geom = rotate(geom, rot, origin=rot_origin)
        if buf != 0:
            geom = geom.buffer(buf)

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

        cuts_list = [cuts] if isinstance(cuts, (int, float)) else cuts
        if len(cuts_list) > 1 and not geom.is_empty:
            minx, miny, maxx, maxy = geom.bounds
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
                geom = geom.intersection(unary_union(slice_geoms))

        return geom

    sig = inspect.signature(func)
    new_params = list(sig.parameters.values()) + extra_params
    wrapper.__signature__ = sig.replace(parameters=new_params)
    wrapper.__annotations__.update({p.name: p.annotation for p in extra_params})

    return wrapper

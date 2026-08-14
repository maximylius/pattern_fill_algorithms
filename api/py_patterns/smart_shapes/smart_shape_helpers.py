import inspect
from functools import wraps
from typing import Annotated, Union, Tuple, List
from annotated_types import Interval
from shapely.affinity import rotate, translate, skew, scale
from shapely.geometry import Polygon
from shapely.ops import unary_union
from ..param_preparation import cycle_list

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
        inspect.Parameter('offset_x', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, "Horizontal translation offset"]),
        inspect.Parameter('offset_y', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, "Vertical translation offset"]),
        inspect.Parameter('skew_x', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, "Skew angle along x-axis"]),
        inspect.Parameter('skew_y', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, "Skew angle along y-axis"]),
        inspect.Parameter('buffer', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[float, "Outline buffer distance (positive grows, negative shrinks)"]),
        inspect.Parameter('origin', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default='center',
                         annotation=Annotated[Union[str, Tuple[float, float]], "Shared fallback origin for rotation/scale/skew ('center', 'centroid', or (x,y)) — used whenever the op-specific *_origin below is left at its default (None)"]),
        inspect.Parameter('rotation_origin', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=None,
                         annotation=Annotated[Union[str, Tuple[float, float], None], "Pivot for rotation only; falls back to `origin` when not set"]),
        inspect.Parameter('scale_origin', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=None,
                         annotation=Annotated[Union[str, Tuple[float, float], None], "Pivot for scale only; falls back to `origin` when not set"]),
        inspect.Parameter('skew_origin', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=None,
                         annotation=Annotated[Union[str, Tuple[float, float], None], "Pivot for skew only; falls back to `origin` when not set"]),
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
        off_x = kwargs.pop('offset_x', 0.0) if 'offset_x' in added_names else 0.0
        off_y = kwargs.pop('offset_y', 0.0) if 'offset_y' in added_names else 0.0
        sk_x = kwargs.pop('skew_x', 0.0) if 'skew_x' in added_names else 0.0
        sk_y = kwargs.pop('skew_y', 0.0) if 'skew_y' in added_names else 0.0
        buf = kwargs.pop('buffer', 0.0) if 'buffer' in added_names else 0.0
        origin = kwargs.pop('origin', 'center') if 'origin' in added_names else 'center'
        # Each op falls back to the shared `origin` when its own pivot isn't given, so every
        # existing caller that only passes `origin=` keeps behaving exactly as before.
        rot_origin = kwargs.pop('rotation_origin', None) if 'rotation_origin' in added_names else None
        if rot_origin is None: rot_origin = origin
        scale_origin_ = kwargs.pop('scale_origin', None) if 'scale_origin' in added_names else None
        if scale_origin_ is None: scale_origin_ = origin
        sk_origin = kwargs.pop('skew_origin', None) if 'skew_origin' in added_names else None
        if sk_origin is None: sk_origin = origin

        # Kern-Funktion aufrufen
        geom = func(*args, **kwargs)

        # Transformationen anwenden. Order: skew -> scale -> rotate -> buffer -> translate.
        # Buffer is deliberately applied AFTER scale/rotate (and thus, along with the rest of
        # the pipeline, is applied in the shape's final, already-scaled coordinate space):
        # buffer grows/shrinks the outline by an absolute distance, so applying it post-scale
        # means the requested `buffer` value means "this many units in the final output size" —
        # applying it pre-scale would let scale_x/scale_y stretch that buffer unevenly into an
        # unintended elliptical offset. Buffer is rotation-invariant (distance-preserving) so its
        # position relative to `rotate` doesn't matter geometrically, and it commutes with plain
        # translation, so it's placed right before the final `translate` for a linear left-to-
        # right pipeline (place -> shape -> move into position).
        if sk_x != 0 or sk_y != 0:
            geom = skew(geom, xs=sk_x, ys=sk_y, origin=sk_origin)
        if sc_x != 1 or sc_y != 1:
            geom = scale(geom, xfact=sc_x, yfact=sc_y, origin=scale_origin_)
        if rot != 0:
            geom = rotate(geom, rot, origin=rot_origin)
        if buf != 0:
            geom = geom.buffer(buf)
        if off_x != 0 or off_y != 0:
            geom = translate(geom, xoff=off_x, yoff=off_y)

        return geom

    # 2. Signatur-Magie: Erstelle eine neue Signatur, die die Parameter von func + extra_params enthält
    sig = inspect.signature(func)
    new_params = list(sig.parameters.values()) + extra_params
    wrapper.__signature__ = sig.replace(parameters=new_params)

    # Type Hints für get_type_hints() aktualisieren
    wrapper.__annotations__.update({p.name: p.annotation for p in extra_params})

    return wrapper


def apply_linear_cuts(func):
    """Ported from circle_segments' cuts/cut_angles/slice_angle logic so every smart shape can
    use it, not just circle_segments. Adds `cuts` (alternating solid/gap stripe boundaries,
    0.0=center to 1.0=edge) and `cut_angles` (rotation per cut) — applied as a post-processing
    intersection against the wrapped function's own geometry, using its bounding-box half-extent
    as the radius reference. The equivalent of circle_segments' `slice_angle` (a global rotation)
    is already covered by `apply_geom_transforms`'s `rotation` param — not duplicated here."""
    extra_params = [
        inspect.Parameter('cuts', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=[],
                         annotation=Annotated[Union[float, List[float]], "Linear cut positions (0.0=center, 1.0=edge); alternating pairs define solid stripes, others are gaps"]),
        inspect.Parameter('cut_angles', inspect.Parameter.POSITIONAL_OR_KEYWORD,
                         default=0.0,
                         annotation=Annotated[Union[float, List[float]], "Rotation angle for each linear cut"]),
    ]

    @wraps(func)
    def wrapper(*args, **kwargs):
        cuts = kwargs.pop('cuts', [])
        cut_angles = kwargs.pop('cut_angles', 0.0)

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
                    h1 = rotate(Polygon([(-bound_size, p1), (bound_size, p1),
                                         (bound_size, -bound_size), (-bound_size, -bound_size)]),
                                angles_list[i], origin=(0, 0))
                    h2 = rotate(Polygon([(-bound_size, bound_size), (bound_size, bound_size),
                                         (bound_size, p2), (-bound_size, p2)]),
                                angles_list[i + 1], origin=(0, 0))
                    slice_seg = h1.intersection(h2)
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

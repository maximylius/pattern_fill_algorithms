import inspect
from functools import wraps
from typing import Annotated, Union, Tuple, List
from annotated_types import Interval
from shapely.affinity import rotate, translate, skew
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
        inspect.Parameter('origin', inspect.Parameter.POSITIONAL_OR_KEYWORD, 
                         default='center', 
                         annotation=Annotated[Union[str, Tuple[float, float]], "Origin for rotation/skew ('center', 'centroid', or (x,y))"]),
    ]

    @wraps(func)
    def wrapper(*args, **kwargs):
        # Extrahiere die Params für die Transformation
        rot = kwargs.pop('rotation', 0.0)
        off_x = kwargs.pop('offset_x', 0.0)
        off_y = kwargs.pop('offset_y', 0.0)
        sk_x = kwargs.pop('skew_x', 0.0)
        sk_y = kwargs.pop('skew_y', 0.0)
        origin = kwargs.pop('origin', 'center')

        # Kern-Funktion aufrufen
        geom = func(*args, **kwargs)

        # Transformationen anwenden
        if sk_x != 0 or sk_y != 0:
            geom = skew(geom, xs=sk_x, ys=sk_y, origin=origin)
        if rot != 0:
            geom = rotate(geom, rot, origin=origin)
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

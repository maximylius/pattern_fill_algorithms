import inspect
from functools import wraps
from typing import Annotated, Union, Tuple
from annotated_types import Interval
from shapely.affinity import rotate, translate, skew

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

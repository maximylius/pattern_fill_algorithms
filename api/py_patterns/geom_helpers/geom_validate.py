import numpy as np
from shapely.geometry import Polygon, MultiPolygon
from shapely.validation import make_valid
from shapely.affinity import scale
from shapely.set_precision import set_precision

def repair_geometries_robust(input_data, scale_factor=10000, grid_size=0.001):
    """
    Repariert Geometrien mit Skalierungspuffer gegen numerische Fehler.
    """
    is_single = isinstance(input_data, (Polygon, MultiPolygon))
    items = [input_data] if is_single else input_data
    
    repaired = []
    for geom in items:
        if geom is None:
            repaired.append(None)
            continue
            
        # 1. Hochskalieren vom Nullpunkt aus
        temp_geom = scale(geom, xfact=scale_factor, yfact=scale_factor, origin=(0,0))
        
        # 2. Optional: Präzision auf dem skalierten Gitter setzen
        if grid_size:
            temp_geom = set_precision(temp_geom, grid_size=grid_size)
            
        # 3. Reparieren
        fixed = make_valid(temp_geom)
        
        # 4. Zurückskalieren auf Originalgröße
        inv_factor = 1.0 / scale_factor
        final_geom = scale(fixed, xfact=inv_factor, yfact=inv_factor, origin=(0,0))
        
        repaired.append(final_geom)
    
    return repaired if is_single else (np.array(repaired) if isinstance(input_data, np.ndarray) else repaired)

import numpy as np
from shapely.geometry import Polygon
from .std_lattice import warp_point, rotate_point
from ..randomizer import resolveRandomizer
def transform_to_triangle_cell(points_uv, target_params):
    """
    Präzises Mapping ohne Singularität.
    Interpretiert u, v als Koordinaten im von AB und AC aufgespannten Raum.
    """
    f = target_params[:6].reshape(3, 2)
    curv = target_params[6]
    
    # Ecken: A (Anker), B, C
    A, B, C = f[0], f[1], f[2]
    v1 = B - A
    v2 = C - A
    
    transformed = []
    for u, v in points_uv:
        # Wir mappen das UV-Quadrat auf das Dreieck
        # Um das ganze Dreieck zu füllen, ohne es zu verzerren:
        if u + v > 1:
            u, v = 1 - u, 1 - v # Klappt die zweite Hälfte des Quadrats um
            
        p_flat = A + u * v1 + v * v2
        
        # Warping
        wx, wy = warp_point(p_flat[0], p_flat[1], curv)
        transformed.append([wx, wy])
        
    return np.array(transformed)

def create_trgl_lattice_params(
    ncols:int=20, nrows:int=20, 
    scale:float=1.0, 
    angles:list=[0.0],
    curvature:float=0.00, auto_curvature:bool=False,
    progress:list=[0.95],
    rotation:float=0.0,
):
    ncols           = resolveRandomizer(ncols)
    nrows           = resolveRandomizer(nrows)
    scale           = resolveRandomizer(scale)
    angles          = resolveRandomizer(angles)
    curvature       = resolveRandomizer(curvature)
    auto_curvature  = resolveRandomizer(auto_curvature)
    progress        = resolveRandomizer(progress)
    rotation        = resolveRandomizer(rotation)

    h = scale * np.sqrt(3) / 2
    # Der horizontale Versatz zwischen zwei Dreiecken ist scale/2
    w_step = scale / 2
    
    if auto_curvature:
        # Für einen geschlossenen Ring (360°)
        total_width = ncols * w_step
        curvature = (2 * np.pi) / total_width

    def extend(l, n): 
        l = l if isinstance(l, (list, np.ndarray)) else [l]
        return (l * (n // len(l) + 1))[:n]

    angs = np.radians(extend(angles, nrows))
    rot_rad = np.radians(rotation)
    params = np.empty((nrows * ncols, 7))
    
    for r in range(nrows):
        # Kumulative Scherung der Zeilen
        current_shear = sum(np.tan(angs[:r]) * h)
        local_shear_inc = np.tan(angs[r]) * h
        
        for c in range(ncols):
            # x_base ohne zusätzlichen Offset, da w_step das Ineinandergreifen regelt
            x_base = c * w_step + current_shear
            y_base = r * h
            
            # Die Orientierung alterniert: Spitze oben vs. Spitze unten
            # WICHTIG: r+c sorgt für das korrekte "Mosaik"-Muster
            is_up = (r + c) % 2 == 0
            
            if is_up:
                # Spitze oben (Standard)
                offsets = np.array([[-scale/2, 0], [scale/2, 0], [0, h]])
            else:
                # Spitze unten (Kopfstehend)
                offsets = np.array([[-scale/2, h], [scale/2, h], [0, 0]])
            
            # 1. Flache Ecken berechnen
            f_full = []
            for ox, oy in offsets:
                rel_h = oy / h
                tx = x_base + ox + (local_shear_inc * rel_h)
                ty = y_base + oy
                f_full.append([tx, ty])
            
            f_full = np.array(f_full)
            f_center = np.mean(f_full, axis=0)
            
            # 2. Progress & Transformation
            f_scaled = f_center + (f_full - f_center) * progress[(r*ncols+c)%len(progress)]
            
            final_coords = []
            for pt in f_scaled:
                rx, ry = rotate_point(pt, rot_rad)
                wx, wy = warp_point(rx, ry, curvature)
                final_coords.extend([wx, wy])
            
            params[r*ncols + c] = [*final_coords, curvature]
            
    return params

def create_trgl_lattice(
    ncols:int=20, nrows:int=20, 
    scale:float=1.0, 
    angles:list=[0.0],
    curvature:float=0.00, auto_curvature:bool=False,
    progress:list=[0.95],
    rotation:float=0.0,
    plot:bool=True,
    ):
    latticeparams = create_trgl_lattice_params(
        ncols=ncols, nrows=nrows,scale=scale,
        angles=angles,
        curvature=curvature, auto_curvature=auto_curvature,
        progress=progress, rotation=rotation,
    )
    trgl = np.array([(0,0),(1,0),(0,1)])
    polys = [Polygon(transform_to_triangle_cell(trgl,params)) for params in latticeparams]
    
    if plot:
        from geopandas import GeoSeries
        from matplotlib.pyplot import subplots as _plt_subplots
        fig, ax = _plt_subplots(figsize=(10,10))
        GeoSeries(polys).plot(ax=ax, cmap='viridis',edgecolor='black',alpha=0.6)
   
    from shapely.geometry import MultiPolygon
    return MultiPolygon(polys) if polys else MultiPolygon()




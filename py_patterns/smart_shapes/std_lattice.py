import numpy as np
from shapely.geometry import Polygon
import matplotlib.pyplot as plt
from ..randomizer import resolveRandomizer
import numpy as np

def warp_point(x, y, curvature):
    if abs(curvature) < 1e-6: return x, y
    angle = x * curvature
    radius = (1 / curvature) + y
    return radius * np.sin(angle), radius * np.cos(angle) - (1 / curvature)

def rotate_point(pt, angle_rad):
    x, y = pt
    c, s = np.cos(angle_rad), np.sin(angle_rad)
    return x * c - y * s, x * s + y * c

def transform_to_cell(points_uv, cell_params):
    """
    Transformiert (u, v) Punkte in die Zielzelle.
    Berücksichtigt: Shift, kumulative Winkel-Scherung, Rotation UND Biegung.
    
    points_uv: (N, 2) Array mit Werten zwischen 0.0 und 1.0
    cell_idx: Index im params-Array
    params: Das (N, 9) Array aus create_lattice_params
    """
    # Daten für die spezifische Zelle extrahieren
    # Die 4 flachen Eckpunkte: BL(0,1), BR(2,3), TR(4,5), TL(6,7)
    f = cell_params[:8].reshape(4, 2) 
    curvature = cell_params[8]
    
    transformed_points = []
    
    for u, v in points_uv:
        # BILINEARE INTERPOLATION (Mapping von Unit-Square auf beliebiges Viereck)
        # 1. Interpolation entlang der horizontalen Kanten (unten und oben)
        p_bottom = f[0] * (1 - u) + f[1] * u
        p_top    = f[3] * (1 - u) + f[2] * u
        
        # 2. Interpolation zwischen unten und oben (vertikal)
        p_flat = p_bottom * (1 - v) + p_top * v
        
        # 3. GLOBALES WARPING (Die Biegung anwenden)
        tx, ty = warp_point(p_flat[0], p_flat[1], curvature)
        transformed_points.append([tx, ty])
        
    return np.array(transformed_points)


def create_standard_cell_uv(n=10):
    """
    Erzeugt UV-Punkte für eine Einheitszelle (0,0 bis 1,1).
    n: Anzahl der Zwischenpunkte pro Kante.
    Returns: (4 * (n + 1), 2) Array der Randpunkte im Uhrzeigersinn.
    """
    # Lineare Verteilung von 0 bis 1
    steps = np.linspace(0, 1, n + 2)
    
    # 1. Untere Kante: (0,0) -> (1,0)
    bottom = np.column_stack((steps[:-1], np.zeros_like(steps[:-1])))
    # 2. Rechte Kante: (1,0) -> (1,1)
    right = np.column_stack((np.ones_like(steps[:-1]), steps[:-1]))
    # 3. Obere Kante: (1,1) -> (0,1) [rückwärts]
    top = np.column_stack((steps[::-1][:-1], np.ones_like(steps[::-1][:-1])))
    # 4. Linke Kante: (0,1) -> (0,0) [rückwärts]
    left = np.column_stack((np.zeros_like(steps[::-1][:-1]), steps[::-1][:-1]))
    # Alle Kanten zusammenfügen
    return np.vstack([bottom, right, top, left])

# Beispiel:
# points_uv = create_standard_cell_uv(n=5)


def create_lattice_params(
    ncols:int=20, nrows:int=20,
    widths:list=[6.0], heights:list=[6.0],
    angles:list=[0.0], angle_row:bool=True,
    shifts:float=[0.], shift_row:bool=True,
    curvature:float=0.00, auto_curvature:bool=False,
    progress:list=[0.95], rotation:float=0.0,
):
    """
    returns array of shape (n,9) where first 8 are corner points of cell, the last global curvature
    [f_bl_x, f_bl_y, f_br_x, f_br_y, f_tr_x, f_tr_y, f_tl_x, f_tl_y, curvature]
    """
    ncols           = resolveRandomizer(ncols)
    nrows           = resolveRandomizer(nrows)
    widths          = resolveRandomizer(widths)
    heights         = resolveRandomizer(heights)
    angles          = resolveRandomizer(angles)
    angle_row       = resolveRandomizer(angle_row)
    shifts          = resolveRandomizer(shifts)
    shift_row       = resolveRandomizer(shift_row)
    curvature       = resolveRandomizer(curvature)
    auto_curvature  = resolveRandomizer(auto_curvature)
    progress        = resolveRandomizer(progress)
    rotation        = resolveRandomizer(rotation)
    
    def extend(l, n): 
        if not type(l) is list:
            l = list(l)
        return (l * (n // len(l) + 1))[:n]
    ws, hs = extend(widths, ncols), extend(heights, nrows)
    angles = np.radians(extend(angles, nrows if angle_row else ncols))
    print(nrows,"shifts0",shifts)
    shifts = extend(shifts, nrows if shift_row else ncols)
    print(nrows,"shifts1",shifts)
    rot_rad = np.radians(rotation)
    if auto_curvature:
        total_width = sum(ws)
        curvature = (2 * np.pi) / total_width

    params = np.empty((nrows * ncols, 9))
    
    # Vorberechnen der kumulativen Basen
    cum_w = np.insert(np.cumsum(ws), 0, 0)
    cum_h = np.insert(np.cumsum(hs), 0, 0)

    for r in range(nrows):
        for c in range(ncols):
            w, h = ws[c], hs[r]
            
            # BASIS KOORDINATEN (Rechteck ohne Shift/Angle)
            x_base, y_base = cum_w[c], cum_h[r]
            
            if shift_row:
                # Zeilen schieben sich horizontal (Brick Wall)
                x_offset = sum(shifts[:r])  # Versatz der aktuellen Zeile
                y_offset = 0.0
            else:
                # Spalten schieben sich vertikal
                x_offset = 0.0
                y_offset = sum(shifts[:c])  # Versatz der aktuellen Spalte

            # FLAT COORDINATES (Seamless Mapping)
            # Wir berechnen die 4 Ecken basierend auf den kumulativen Offsets
            if angle_row:
                # Wichtig: Damit es lückenlos bleibt, müssen alle Punkte der Zeile r 
                # die kumulative Scherung aller vorherigen Zeilen plus die aktuelle erhalten
                current_shear_x = sum(np.tan(angles[:r]) * hs[:r])
                total_shear_x = current_shear_x + np.tan(angles[r]) * h
                f_bl = [x_base + x_offset + current_shear_x, y_base + y_offset]
                f_br = [x_base + x_offset + w + current_shear_x, y_base + y_offset]
                f_tr = [x_base + x_offset + w + total_shear_x, y_base + y_offset + h]
                f_tl = [x_base + x_offset + total_shear_x, y_base + y_offset + h]
            else:
                current_shear_y = sum(np.tan(angles[:c]) * ws[:c])
                total_shear_y = current_shear_y + np.tan(angles[c]) * w
                f_bl = [x_base + x_offset, y_base + y_offset + current_shear_y]
                f_br = [x_base + x_offset + w, y_base + y_offset + total_shear_y]
                f_tr = [x_base + x_offset + w, y_base + y_offset + total_shear_y + h]
                f_tl = [x_base + x_offset, y_base + y_offset + current_shear_y + h]
            f_full = np.array([f_bl, f_br, f_tr, f_tl])
            # ROTATION & CURVATURE
            
            # 2. ZENTRUM IM FLACHEN RAUM BERECHNEN
            # Wir nehmen den Durchschnitt der 4 flachen Ecken als Ankerpunkt
            f_center = np.mean(f_full, axis=0)
        
            # 3. PROGRESS ANWENDEN (Skalierung zum Zentrum)
            # Bei progress=0.0 liegen alle Punkte auf f_center
            # Bei progress=1.0 sind sie an ihrer Originalposition
            f_scaled = f_center + (f_full-f_center) * progress[(r*ncols+c)%len(progress)]

            flat_coords = []
            for pt in f_scaled:
                rx, ry = rotate_point(pt, rot_rad)
                flat_coords.extend([rx, ry])
            
            params[r*ncols + c] = [*flat_coords, curvature]
    
    return params

def create_lattice(
    ncols:int=20, nrows:int=20, 
    widths:list=[1.0], heights:list=[1.0], 
    angles:list=[0.0], angle_row:bool=True,
    shifts:list=[0.], shift_row:bool=True,
    curvature:float=0.00, auto_curvature:bool=False,
    progress:list=[1.0], rotation:float=0.0, 
    n_edge_pts:int=10,
    plot:bool=False
    ) -> list:
    """
    Creates a grid of pixel fields with specified width, height, pixel size, and gap between pixels.
    """
    from shapely.geometry import Polygon,Point
    latticeparams = create_lattice_params(
        ncols=ncols, nrows=nrows,widths=widths,heights=heights,
        angles=angles,angle_row=angle_row,
        shifts=shifts,shift_row=shift_row,
        curvature=curvature, auto_curvature=auto_curvature,
        progress=progress, rotation=rotation,
    )
    points_uv = create_standard_cell_uv(n_edge_pts)
    polys = [
        Polygon(transform_to_cell(points_uv, cell_params)) 
        for cell_params in latticeparams
    ]
    
    if plot:
        from geopandas import GeoSeries
        from matplotlib.pyplot import subplots as _plt_subplots
        fig, ax = _plt_subplots(figsize=(10,10))
        GeoSeries(polys).plot(ax=ax, cmap='viridis',edgecolor='black',alpha=0.6)
        GeoSeries([
            Point(*transform_to_cell(np.array([[.5,.5]]), cell_params)) for cell_params in latticeparams
        ]).plot(ax=ax,color='black',marker="x",markersize=20/max(nrows, ncols))

    from shapely.geometry import MultiPolygon
    return MultiPolygon(polys) if polys else MultiPolygon()

# def create_unit_cell(
#         centroid:tuple=(0,0),
#         width:float=1.0,
#         height:float=1.0,
#         angle_col:float=0,
#         angle_row:float=90,
#         return_polygon=True
#     ):
#     """
#     Erstellt ein Parallelogramm-Polygon basierend auf seinem Centroid.
#     """
#     # Umrechnung der Winkel in Radiant
#     rad_col = np.radians(angle_col)
#     rad_row = np.radians(angle_row)
    
#     # Die beiden Richtungsvektoren (Spannweiten des Parallelogramms)
#     v1 = np.array([width * np.cos(rad_col), width * np.sin(rad_col)])
#     v2 = np.array([height * np.cos(rad_row), height * np.sin(rad_row)])
    
#     # Um das Polygon um den Centroid zu zentrieren, 
#     # starten wir bei: Centroid - 0.5*v1 - 0.5*v2
#     base = np.array(centroid) - 0.5 * v1 - 0.5 * v2
    
#     # Die vier Eckpunkte im Uhrzeigersinn/Gegenuhrzeigersinn
#     p1 = base                 # Unten links (relativ)
#     p2 = base + v1            # Unten rechts
#     p3 = base + v1 + v2       # Oben rechts
#     p4 = base + v2            # Oben links
#     if return_polygon:
#         return Polygon([p1, p2, p3, p4])
#     else:
#         return np.array([p1, p2, p3, p4])

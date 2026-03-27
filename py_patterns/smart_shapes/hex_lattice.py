from shapely.geometry import Polygon, MultiPolygon, Point
from shapely.affinity import translate, rotate
from matplotlib.pyplot import subplots
from geopandas import GeoSeries
from ..randomizer import resolveRandomizer
from numpy import empty, array, clip
# from .module_hex import gen_hex
from .std_lattice import warp_point, rotate_point
import numpy as np

# def create_hex_grid_centroids(
#         nrows:int=[12, Randomizer()][0], 
#         ncols:int=[6, Randomizer()][0], 
#         angle:float=[45, Randomizer()][0], 
#         scale:float=[1, Randomizer()][0], 
#         wh_ratio:float=2/(3**.5),
#         origin:tuple=[(0,0), Randomizer()][0], 
#         plot:bool=True
#         ) -> MultiPolygon:
#     """Flat top hexagone
#     """
#     if type(nrows)==Randomizer:
#         nrows = nrows.run()
#     if type(ncols)==Randomizer:
#         ncols = ncols.run()
#     if type(angle)==Randomizer:
#         angle = angle.run()
#     if type(scale)==Randomizer:
#         scale = scale.run()
#     if type(wh_ratio)==Randomizer:
#         wh_ratio = wh_ratio.run()
#     if type(origin)==Randomizer:
#         origin = origin.run()
    
#     c_x, c_y = origin
#     # w,h=(scale*2,scale*3**.5)
#     w = scale*2
#     h = w/wh_ratio
#     x_step = .75*w
#     y_step = .5*h
    

#     hex_cntrds = empty((nrows*ncols,2))
#     for i in range(nrows):
#         for j in range(ncols):
#             if not (i%2==1 and j == ncols-1): 
#                 xoff = c_x + j*2*x_step+int(i%2==1)*x_step
#                 yoff = c_y + i*y_step
#                 hex_cntrds[i*ncols+j] = (xoff, yoff)
    
    
#     if plot:
#         GeoSeries([Point(x,y) for x,y in hex_cntrds]).plot(cmap='viridis')
#         # fig, ax = subplots()
#         # GeoSeries([multipoly]).plot(ax=ax,color='black')
#         # GeoSeries([center_point]).plot(ax=ax,color='red')
#     return hex_cntrds

# def create_hex_grid(
#         nrows:int=[12, Randomizer()][0], 
#         ncols:int=[6, Randomizer()][0], 
#         gap=[0.1, Randomizer()][0], 
#         wh_ratio:float=2/(3**.5),
#         angle:float=[45, Randomizer()][0], 
#         scale:float=[1, Randomizer()][0], 
#         origin:tuple=[(0,0), Randomizer()][0], 
#         plot:bool=True
#         ) -> MultiPolygon:
#     """Flat top hexagone grid, rotates after creation
#     """
#     if type(nrows)==Randomizer:
#         nrows = nrows.run()
#     if type(ncols)==Randomizer:
#         ncols = ncols.run()
#     if type(gap)==Randomizer:
#         gap = gap.run()
#     if type(angle)==Randomizer:
#         angle = angle.run()
#     if type(scale)==Randomizer:
#         scale = scale.run()
#     if type(origin)==Randomizer:
#         origin = origin.run()
    
#     w = scale*2
#     h = w/wh_ratio

#     hex_cntrds = create_hex_grid_centroids(nrows, ncols, angle, scale, wh_ratio, origin, plot=False)
#     hex_grid = []
#     for x, y in hex_cntrds:
#         i = int((y-origin[1])/(scale/wh_ratio*0.5))+1
#         j = int((x-origin[0])/(scale*2*0.75))+1
#         # progress = (1-0.4*(abs(nrows/2-i)/nrows*abs(ncols/2-j)/ncols+abs(nrows/2-i)/nrows+abs(ncols/2-j)/ncols)**2)**(.8)
#         # progress = (1-0.6*(abs(nrows/2-i)/nrows*abs(ncols/2-j)/ncols+abs(nrows/2-i)/nrows+abs(ncols/2-j)/ncols)**2)**(.8)
#         # 1. Normierte Abstände zur Mitte (0.0 in der Mitte, 0.5 am Rand)
#         dx = abs(i - nrows/2) / nrows
#         dy = abs(j - ncols/2) / ncols
#         # 2. Die kombinierte Distanz-Metrik
#         # (Dein Original: dx*dy + dx + dy)
#         dist = dx * dy + dx + dy
#         # 3. Die finale Transformation
#         progress = clip((1 - 0.6 * dist**2),0.0,1.0)**0.8
#         # print(x,y,i,j,progress)
#         progress =  0.5
#         hex = gen_hex(
#             x, y, w, h, 
#             progress=progress, angle=angle, 
#             return_polygon=True
#             )
#         hex_grid.append(hex)
#     gs = GeoSeries(hex_grid)
    
#     if plot:
#         gs.plot(cmap='viridis')
#         # fig, ax = subplots()
#         # GeoSeries([multipoly]).plot(ax=ax,color='black')
#         # GeoSeries([center_point]).plot(ax=ax,color='red')
#     return gs#.union_all()

def create_hex_lattice_params(
    ncols:int=20, nrows:int=20,
    scale:float=6.0, wh_ratio:float=2/(3**0.5),
    angles:list=[0.0], angle_row:bool=True,
    curvature:float=0.00,auto_curvature:bool=False,
    progress:list=[0.95], rotation:float=0.0, 
):
    """
    Erstellt ein nahtloses Hexagon-Gitter (Flat-Top).
    params-Layout: [x1, y1, ..., x6, y6, curvature] (13 Werte pro Zelle)
    """
    
    ncols           = resolveRandomizer(ncols)
    nrows           = resolveRandomizer(nrows)
    scale           = resolveRandomizer(scale)
    wh_ratio        = resolveRandomizer(wh_ratio)
    angles          = resolveRandomizer(angles)
    angle_row       = resolveRandomizer(angle_row)
    curvature       = resolveRandomizer(curvature)
    auto_curvature  = resolveRandomizer(auto_curvature)
    progress        = resolveRandomizer(progress)
    rotation        = resolveRandomizer(rotation)
    
    def extend(l, n): 
        l = l if isinstance(l, (list, np.ndarray)) else [l]
        return (l * (n // len(l) + 1))[:n]

    angs = np.radians(extend(angles, nrows if angle_row else ncols))
    rot_rad = np.radians(rotation)
    
    params = np.empty((nrows * ncols, 13))
    
    # Hexagon Dimensionen berechnen
    w = scale * 2
    h = w / wh_ratio
    x_step = 0.75 * w
    y_step = h
    if auto_curvature:
        # Die Gesamtbreite im flachen Raum ist (ncols * x_step)
        # Plus die halbe Breite des letzten Hexagons (0.25w), um bündig abzuschließen
        total_width = ncols * x_step
        curvature = (2 * np.pi) / total_width

    for r in range(nrows):
        for c in range(ncols):
            # 1. Basis-Zentrum (Flat-Top Layout)
            # Spalten-Versatz für Hex-Struktur: jede 2. Spalte ist um h/2 verschoben
            x_base = c * x_step
            y_base = r * y_step + (0.5 * h if c % 2 == 1 else 0.0)
            
            # 2. Kumulative Scherung (Seamless-Logik)
            if angle_row:
                # Scherung wandert mit der Zeilenhöhe r
                current_shear = sum(np.tan(angs[:r]) * h)
                # Die Scherung innerhalb der aktuellen Zelle (von Boden zu Decke)
                local_shear_top = np.tan(angs[r]) * h
            else:
                # Scherung wandert mit der Spaltenbreite c
                current_shear = sum(np.tan(angs[:c]) * x_step)
                local_shear_top = np.tan(angs[c]) * x_step

            # 3. Die 6 Ecken (Flat-Top Offsets)
            # Wir berechnen die Ecken so, dass sie bei Scherung mitwandern
            # [Links, Oben-Links, Oben-Rechts, Rechts, Unten-Rechts, Unten-Links]
            offsets = np.array([
                [-w/2, 0],         # L
                [-w/4, h/2],       # UL
                [w/4,  h/2],       # UR
                [w/2,  0],         # R
                [w/4, -h/2],       # DR
                [-w/4, -h/2]       # DL
            ])*progress[(r*ncols+c)%len(progress)]
            
            f_coords = []
            for ox, oy in offsets:
                # Horizontale Scherung proportional zur vertikalen Position (oy) anwenden
                # oy + h/2 normiert die Höhe innerhalb der Zelle auf 0 bis h
                internal_shear = current_shear + (local_shear_top * (oy + h/2) / h if angle_row else 0)
                
                # Wenn angle_row=False, müsste die Scherung vertikal wirken (analog zum Quad-Gitter)
                # Hier vereinfacht für angle_row=True:
                tx, ty = x_base + ox + internal_shear, y_base + oy
                
                # Rotation anwenden
                rx, ry = rotate_point((tx, ty), rot_rad)
                f_coords.extend([rx, ry])
            
            params[r*ncols + c] = [*f_coords, curvature]
            
    return params

def reconstruct_hex_polygons(params):
    """Erzeugt die gebogenen Hexagon-Polygone."""
    polys = []
    for p in params:
        f_coords = p[:12].reshape(6, 2)
        curv = p[12]
        
        # Jede Ecke einzeln biegen
        warped = [warp_point(pt[0], pt[1], curv) for pt in f_coords]
        # Polygon schließen
        polys.append(np.vstack([warped, warped[0]]))
    return polys

def create_hex_lattice(
    ncols:int=20, nrows:int=20, 
    scale:float=1.0, wh_ratio:float=2/(3**0.5), 
    angles:list=[0.0], angle_row:bool=True,
    curvature:float=0.05, auto_curvature:bool=False, 
    progress:list=[0.95], rotation:float=0.0, 
    plot:bool=False):
    
    hexgridparams = create_hex_lattice_params(
        ncols=ncols, nrows=nrows,
        scale=scale, wh_ratio=wh_ratio,
        angles=angles,angle_row=angle_row,
        progress=progress, rotation=rotation, 
        curvature=curvature,auto_curvature=auto_curvature)
    
    hexcoords_arr = reconstruct_hex_polygons(hexgridparams)
    polys = [
        Polygon(hexcoords) for hexcoords in hexcoords_arr 
    ]
    
    if plot:
        from geopandas import GeoSeries
        from matplotlib.pyplot import subplots as _plt_subplots
        fig, ax = _plt_subplots(figsize=(10,10))
        GeoSeries(polys).plot(ax=ax, cmap='viridis',edgecolor='black',alpha=0.6)
        # GeoSeries([
        #     Point(*transform_to_cell(np.array([[.5,.5]]), cell_params)) for cell_params in latticeparams
        # ]).plot(ax=ax,color='black',marker="x",markersize=20/max(nrows, ncols))

    from shapely.geometry import MultiPolygon
    return MultiPolygon(polys) if polys else MultiPolygon()

def transform_to_hex_cell(points_uv, target_hex_params):
    """
    Transformiert (u, v) Punkte in ein deformiertes Hexagon.
    UV (0.5, 0.5) entspricht dem Zentrum des Hexagons.
    
    target_hex_params: [x1,y1, ..., x6,y6, curvature] (13 Werte)
    """
    # 1. Daten extrahieren
    f = target_hex_params[:12].reshape(6, 2)
    curv = target_hex_params[12]
    
    # 2. Zentrum berechnen (arithmetisches Mittel der 6 Ecken im flachen Raum)
    center = np.mean(f, axis=0)
    
    transformed_points = []
    
    for u, v in points_uv:
        # Relativer Vektor vom Zentrum im UV-Raum (-0.5 bis 0.5)
        du, dv = u - 0.5, v - 0.5
        
        # Winkel im UV-Raum bestimmen, um das richtige Dreiecks-Segment zu finden
        angle = np.arctan2(dv, du)
        # Winkel auf [0, 2*pi] normieren
        angle = (angle + 2 * np.pi) % (2 * np.pi)
        
        # Welches der 6 Segmente? (Jedes Segment deckt 60 Grad ab)
        segment_idx = int(angle // (np.pi / 3))
        
        # Die zwei Ecken des Segments am Rand
        p1 = f[segment_idx]
        p2 = f[(segment_idx + 1) % 6]
        
        # Lokale baryzentrische Interpolation innerhalb des Dreiecks (Center, p1, p2)
        # Wir berechnen, wie weit der Punkt vom Zentrum Richtung Rand und 
        # zwischen den beiden Eckpunkten liegt.
        
        # Normierter Radius (0 = Zentrum, 1 = Kante)
        # (Korrekturfaktor für Hexagon-Form, damit UV-Quadrat das Hexagon füllt)
        dist_to_center = np.sqrt(du**2 + dv**2) * 2 
        
        # Interpolations-Gewichte
        # Hier nutzen wir eine Vereinfachung: Wir gewichten das Zentrum 
        # und die beiden Ecken basierend auf dem Winkel innerhalb des Segments.
        seg_angle_norm = (angle % (np.pi / 3)) / (np.pi / 3)
        
        p_flat = (1 - dist_to_center) * center + \
                 dist_to_center * ((1 - seg_angle_norm) * p1 + seg_angle_norm * p2)
        
        # 3. Globales Warping (Biegung)
        tx, ty = warp_point(p_flat[0], p_flat[1], curv)
        transformed_points.append([tx, ty])
        
    return np.array(transformed_points)



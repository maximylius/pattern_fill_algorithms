import numpy as np
from shapely.geometry import Polygon
from .std_lattice import rotate_point, warp_point
from ..randomizer import resolveRandomizer
import numpy as np


def create_octa_sq_lattice_params(
    ncols:int=20, nrows:int=20,
    scale:float=6.0,
    angles:list=[0.0], angle_row:bool=True,
    curvature:float=0.00, auto_curvature:bool=False,
    progress:list=[0.95],
    rotation:float=0.0,
):
    ncols           = resolveRandomizer(ncols)
    nrows           = resolveRandomizer(nrows)
    scale           = resolveRandomizer(scale)
    angles          = resolveRandomizer(angles)
    angle_row       = resolveRandomizer(angle_row)
    curvature       = resolveRandomizer(curvature)
    auto_curvature  = resolveRandomizer(auto_curvature)
    progress        = resolveRandomizer(progress)
    rotation        = resolveRandomizer(rotation)

    s = scale 
    d_quad = s / np.sqrt(2)  # Halbe Diagonale des Quadrats für Kantenlänge s
    step = s * (1 + np.sqrt(2)) # Gesamtbreite einer Unit (Achteck-Durchmesser)
    
    if auto_curvature:
        total_width = ncols * step
        curvature = (2 * np.pi) / total_width

    def extend(l, n): 
        l = l if isinstance(l, (list, np.ndarray)) else [l]
        return (l * (n // len(l) + 1))[:n]

    angs = np.radians(extend(angles, nrows if angle_row else ncols))
    rot_rad = np.radians(rotation)
    
    # 2 Zellen pro Unit (Oct + Sqr), 17 Werte pro Zeile
    params = np.zeros((nrows * ncols * 2, 17))
    idx = 0
    
    for r in range(nrows):
        current_shear = sum(np.tan(angs[:r]) * step)
        local_shear_inc = np.tan(angs[r]) * step
        
        for c in range(ncols):
            x_base = c * step + current_shear
            y_base = r * step
            
            # --- 1. ACHTECK (Zentriert) ---
            o_center = np.array([step/2, step/2])
            h = step / 2
            o_off = np.array([
                [-s/2, -h], [s/2, -h], [h, -s/2], [h, s/2],
                [s/2, h], [-s/2, h], [-h, s/2], [-h, -s/2]
            ])
            
            # --- 2. QUADRAT (45° rotiert an den Ecken der Unit) ---
            q_center = np.array([step, step])
            q_off = np.array([[0, -d_quad], [d_quad, 0], [0, d_quad], [-d_quad, 0]])
            
            # Pipeline für beide Zelltypen
            for offsets, center_rel in [(o_off, o_center), (q_off, q_center)]:
                f_full = []
                for ox, oy in offsets:
                    px, py = center_rel[0] + ox, center_rel[1] + oy
                    rel_h = py / step
                    tx = x_base + px + (local_shear_inc * rel_h)
                    ty = y_base + py
                    f_full.append([tx, ty])
                
                f_full = np.array(f_full)
                f_center = np.mean(f_full, axis=0)
                
                # Progress (Skalierung im flachen Raum)
                f_scaled = f_center + (f_full - f_center) * progress[(r*ncols+c)%len(progress)]
                
                # Transformation (Rotation & Warping)
                current_warped = []
                for pt in f_scaled:
                    rx, ry = rotate_point(pt, rot_rad)
                    wx, wy = warp_point(rx, ry, curvature)
                    current_warped.extend([wx, wy]) # Fügt x und y einzeln hinzu
                
                # Finales Mapping in die 17er Zeile
                row = np.zeros(17)
                num_coords = len(current_warped) # 16 für Oct, 8 für Sqr
                row[:num_coords] = current_warped
                row[16] = curvature # Immer am Ende
                
                params[idx] = row
                idx += 1
                
    return params


def transform_to_octosquare_cell(points_uv, target_params):
    # Check ob Octagon (16 Coords) oder Quadrat (8 Coords)
    # Wir prüfen einfach, ob der 9. Wert im Array ungleich 0 ist
    is_octagon = target_params[8] != 0
    num_pts = 8 if is_octagon else 4
    
    f = target_params[:num_pts*2].reshape(num_pts, 2)
    curv = target_params[-1]
    center = np.mean(f, axis=0)
    
    transformed = []
    for u, v in points_uv:
        du, dv = u - 0.5, v - 0.5
        dist = np.sqrt(du**2 + dv**2) * 2
        angle = (np.arctan2(dv, du) + 2 * np.pi) % (2 * np.pi)
        
        # Segmentierung (8 oder 4 Teile)
        seg_size = 2 * np.pi / num_pts
        seg_idx = int(angle // seg_size)
        
        p1, p2 = f[seg_idx], f[(seg_idx + 1) % num_pts]
        seg_alpha = (angle % seg_size) / seg_size
        
        p_flat = (1 - dist) * center + dist * ((1 - seg_alpha) * p1 + seg_alpha * p2)
        transformed.append(warp_point(p_flat, p_flat, curv))
        
    return np.array(transformed)

def reconstruct_octosquare(params):
    polys = []
    for p in params:
        # Krümmung am Ende holen
        curv = p[16]
        # Wenn der 9. Wert (Index 8) ungleich Null ist, haben wir ein Achteck
        if abs(p[8]) > 1e-9:
            pts = p[:16].reshape(8, 2)
        else:
            pts = p[:8].reshape(4, 2)
            
        # Hier kannst du transform_to_cell nutzen oder direkt plotten
        polys.append(np.vstack([pts, pts])) # Schließen für Plot
    return polys

def create_polygon_uv(num_sides=8, n_intermediate=10):
    """
    Erzeugt UV-Punkte für den Umriss eines Polygons (4 oder 8 Seiten).
    n_intermediate: Punkte zwischen den Ecken für saubere Kurven im Warp.
    """
    # Ecken im UV-Raum (Radius 0.5 um das Zentrum 0.5, 0.5)
    angles = np.linspace(0, 2*np.pi, num_sides + 1)
    ecken_u = 0.5 + 0.5 * np.cos(angles)
    ecken_v = 0.5 + 0.5 * np.sin(angles)
    
    u_list, v_list = [], []
    for i in range(num_sides):
        # Zwischenpunkte für jede Kante
        u_seg = np.linspace(ecken_u[i], ecken_u[i+1], n_intermediate + 2)[:-1]
        v_seg = np.linspace(ecken_v[i], ecken_v[i+1], n_intermediate + 2)[:-1]
        u_list.extend(u_seg)
        v_list.extend(v_seg)
        
    # Den Kreis schließen
    u_list.append(u_list[0])
    v_list.append(v_list[0])
    
    return np.column_stack((u_list, v_list))


def create_octa_sq_lattice(
    ncols:int=20, nrows:int=20, 
    scale:float=1.0, 
    angles:list=[0.0], angle_row:bool=True,
    curvature:float=0.00, auto_curvature:bool=False,
    progress:list=[0.95],
    rotation:float=0.0,
    plot:bool=False,
):
    latticeparams = create_octa_sq_lattice_params(
        ncols=ncols, nrows=nrows,
        scale=scale, angles=angles, angle_row=angle_row,
        curvature=curvature, auto_curvature=auto_curvature,
        progress=progress, rotation=rotation,
    )
    # params stores [x1,y1,x2,y2,x3,y3,x4,y4,x5,y5, curvature] — use vertices directly
    
    polys = [Polygon(coords) for coords in reconstruct_octosquare(latticeparams)]
    # uv8 = create_polygon_uv(8, n_edge_pts)
    # uv4 = create_polygon_uv(4, n_edge_pts)
    # polys = [
    #     Polygon(transform_to_octosquare_cell(uv8, p) 
    #     if p[8] != 0 else
    #     transform_to_octosquare_cell(uv4, p))
    #     for p in latticeparams
    #     ]

    if plot:
        from geopandas import GeoSeries
        from matplotlib.pyplot import subplots as _plt_subplots
        fig, ax = _plt_subplots(figsize=(10,10))
        GeoSeries(polys).plot(
            ax=ax, cmap='viridis',edgecolor='black',alpha=0.6)

    from shapely.geometry import MultiPolygon
    return MultiPolygon(polys) if polys else MultiPolygon()
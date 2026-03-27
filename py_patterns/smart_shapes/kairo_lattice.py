import numpy as np
from shapely.geometry import Polygon
from .std_lattice import warp_point, rotate_point
from ..randomizer import resolveRandomizer

def create_kairo_lattice_params(
    ncols:int=20, nrows:int=20,
    scale:float=6.0,
    angles:list=[0.0],
    curvature:float=0.00, auto_curvature:bool=False,
    progress:list=[0.95],
    apex:float=0.25,   # inner T-node offset, dimensionless fraction of cell size (0..0.5); larger → rounder pentagons
    rotation:float=0.0,
):
    
    ncols           = resolveRandomizer(ncols)
    nrows           = resolveRandomizer(nrows)
    scale           = resolveRandomizer(scale)
    angles          = resolveRandomizer(angles)
    curvature       = resolveRandomizer(curvature)
    auto_curvature  = resolveRandomizer(auto_curvature)
    progress        = resolveRandomizer(progress)
    apex            = resolveRandomizer(apex)
    rotation        = resolveRandomizer(rotation)
    # Die Kairo-Kachel basiert auf einem Quadrat, das in 4 Fünfecke unterteilt wird
    # Ein Standard-Block hat die Breite und Höhe (2 + sqrt(3)) * apex
    # Wir vereinfachen: Grund-Block ist quadratisch
    size = scale * 2

    if auto_curvature:
        curvature = (2 * np.pi) / (ncols * size)

    def extend(l, n): 
        l = l if isinstance(l, (list, np.ndarray)) else [l]
        return (l * (n // len(l) + 1))[:n]

    angs = np.radians(extend(angles, nrows))
    rot_rad = np.radians(rotation)
    # Jedes Fünfeck hat 5 Ecken + curvature = 11 Werte
    # Da wir 4 Fünfecke pro "Zelle" erzeugen, ist das Array (nrows*ncols*4, 11)
    params = np.empty((nrows * ncols * 4, 11))
    
    idx = 0
    for r in range(nrows):
        current_shear = sum(np.tan(angs[:r]) * size)
        local_shear_inc = np.tan(angs[r]) * size
        
        for c in range(ncols):
            x_base = c * size + current_shear
            y_base = r * size
            
            # 9 nodes for the cell (unit square scaled by size).
            # apex is dimensionless (0..0.5): inner T-nodes offset from edge midpoints toward center.
            # a≈0.25 gives near-equilateral pentagons; a→0 makes them triangular; a→0.5 degenerates.
            nodes = np.array([
                [0, 0], [0.5, apex], [1, 0],       # 0, 1, 2
                [1-apex, 0.5], [1, 1], [0.5, 1-apex], # 3, 4, 5
                [0, 1], [apex, 0.5], [0.5, 0.5]    # 6, 7, 8
            ]) * size
            
            # Definition der 4 Pentagone (5 eindeutige Ecken pro Pentagon)
            p_indices = [
                [0, 2, 1, 8, 7],  # Unten  (Kante: 0→2)
                [2, 4, 3, 8, 1],  # Rechts (Kante: 2→4)
                [4, 6, 5, 8, 3],  # Oben   (Kante: 4→6)
                [6, 0, 7, 8, 5],  # Links  (Kante: 6→0)
            ]

            for poly_idxs in p_indices:
                f_full = []
                for node_idx in poly_idxs:
                    nx, ny = nodes[node_idx]
                    rel_h = ny / size
                    tx = x_base + nx + (local_shear_inc * rel_h)
                    ty = y_base + ny
                    f_full.append([tx, ty])
                
                f_full = np.array(f_full)
                f_center = np.mean(f_full, axis=0)
                
                # Progress & Transformation
                f_scaled = f_center + (f_full - f_center) * progress[(r*ncols+c)%len(progress)]
                
                final_coords = []
                for pt in f_scaled:
                    rx, ry = rotate_point(pt, rot_rad)
                    wx, wy = warp_point(rx, ry, curvature)
                    final_coords.extend([wx, wy])
                
                params[idx] = [*final_coords, curvature]
                idx += 1
                
    return params


def transform_to_pentagon_cell(points_uv, target_params):
    """
    Präzises Mapping von UV (0.0 bis 1.0) in ein deformiertes Fünfeck.
    UV (0.5, 0.5) entspricht dem Zentrum.
    
    target_params: [x1,y1, ..., x5,y5, curvature] (11 Werte)
    """
    # 1. Daten extrahieren (5 Ecken + Krümmung)
    f = target_params[:10].reshape(5, 2)
    curv = target_params[10]
    
    # 2. Zentrum im flachen Raum (arithmetisches Mittel)
    center = np.mean(f, axis=0)
    
    transformed_points = []
    
    for u, v in points_uv:
        # Zentrieren auf -0.5 bis 0.5
        du, dv = u - 0.5, v - 0.5
        
        # Winkel bestimmen, um das Segment (1 von 5) zu finden
        # Winkelbereich: 0 bis 2*pi
        angle = (np.arctan2(dv, du) + 2 * np.pi) % (2 * np.pi)
        
        # Jedes Segment deckt 72 Grad ab (2*pi / 5)
        segment_idx = int(angle // (2 * np.pi / 5))
        
        # Die zwei Ecken am Rand für dieses Segment
        p1 = f[segment_idx]
        p2 = f[(segment_idx + 1) % 5]
        
        # 3. Interpolation
        # Normierter Radius (0 = Zentrum, 1 = Kante)
        # Wir skalieren du,dv so auf, dass das UV-Quadrat das Pentagon füllt
        dist = np.sqrt(du**2 + dv**2) * 2 
        
        # Wie weit sind wir innerhalb der 72 Grad des Segments? (0.0 bis 1.0)
        seg_alpha = (angle % (2 * np.pi / 5)) / (2 * np.pi / 5)
        
        # Punkt im flachen Raum (Scherung/Rotation inklusive)
        p_flat = (1 - dist) * center + \
                 dist * ((1 - seg_alpha) * p1 + seg_alpha * p2)
        
        # 4. Globales Warping (Biegung zum Ring)
        wx, wy = warp_point(p_flat[0], p_flat[1], curv)
        transformed_points.append([wx, wy])
        
    return np.array(transformed_points)

def create_pentagon_uv(n=10):
    """Erzeugt UV-Punkte für den scharfen Umriss eines Pentagons."""
    # 5 Ecken im UV-Raum (0 bis 1)
    # Diese korrespondieren mit der Segment-Logik in transform_to_pentagon_cell
    angles = np.linspace(0, 2*np.pi, 6)[:-1]
    ecken_u = 0.5 + 0.5 * np.cos(angles)
    ecken_v = 0.5 + 0.5 * np.sin(angles)
    
    u_list, v_list = [], []
    for i in range(5):
        # Zwischenpunkte für jede der 5 Kanten
        u_seg = np.linspace(ecken_u[i], ecken_u[(i+1)%5], n + 2)[:-1]
        v_seg = np.linspace(ecken_v[i], ecken_v[(i+1)%5], n + 2)[:-1]
        u_list.extend(u_seg)
        v_list.extend(v_seg)
        
    return np.column_stack((u_list, v_list))

def create_kairo_lattice(
    ncols:int=20, nrows:int=20,
    scale:float=1.0,
    angles:list=[0.0],
    curvature:float=0.05, auto_curvature:bool=False,
    progress:list=[0.95],
    rotation:float=0.0,
    apex:float=0.25,   # inner T-node offset (0..0.5); larger → more pentagonal appearance
    plot:bool=False,
):
    latticeparams = create_kairo_lattice_params(
        ncols=ncols, nrows=nrows,
        scale=scale, angles=angles,
        curvature=curvature, auto_curvature=auto_curvature,
        progress=progress, rotation=rotation, apex=apex,
    )
    # params stores [x1,y1,x2,y2,x3,y3,x4,y4,x5,y5, curvature] — use vertices directly
    polys = [Polygon(p[:10].reshape(5, 2)) for p in latticeparams]
 
    if plot:
        from geopandas import GeoSeries
        from matplotlib.pyplot import subplots as _plt_subplots
        fig, ax = _plt_subplots(figsize=(10,10))
        GeoSeries(polys).plot(ax=ax, cmap='viridis',edgecolor='black',alpha=0.6)

    from shapely.geometry import MultiPolygon
    return MultiPolygon(polys) if polys else MultiPolygon()



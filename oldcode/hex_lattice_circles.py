from shapely.geometry import Polygon, MultiPolygon, Point
from shapely.affinity import translate, rotate
from matplotlib.pyplot import subplots
from geopandas import GeoSeries
from py_patterns.param_preparation import cycle_list, apply_on_params
from ..randomizer import resolveRandomizer
from numpy import empty, array, clip
# from .module_hex import gen_hex
import numpy as np
from ..randomizer import resolveRandomizer
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .lattice_projections import warp_points, rotate_points, transform_to_cell, permute_lattice_vertices
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval

@apply_on_params(resolveRandomizer)
def create_hex_lattice(
    ncols: Annotated[int, Ge(1)] = 20,
    nrows: Annotated[int, Ge(1)] = 20,
    scale: Annotated[float, Gt(0)] = 100.0,
    wh_ratio: float = 2/(3**0.5), 
    angles: List[float] = [0.0],
    angle_row: bool = True,
    shifts: List[float] = [0.0], # Hexagons haben inhärenten Shift, zusätzliche möglich
    shift_row: bool = True,
    curvature: float = 0.0,
    auto_curvature: bool = False,
    progress: Annotated[List[float], Interval(ge=0, le=1)] = [1.0],
    rotation: float = 0.0,
    n_edge_pts: Annotated[int, Ge(0)] = 5,
    # Subtraktives Shading (6 Kanten)
    nshade1: Annotated[int, Ge(0)] = 0, # Paar 1 (Oben/Unten)
    nshade2: Annotated[int, Ge(0)] = 0, # Paar 2 (Diagonalen)
    nshade3: Annotated[int, Ge(0)] = 0, # Paar 3 (Diagonalen)
    shading_type: Union[float, Literal['radial']] = 0.0,
    shading_widths: Annotated[Tuple[float, float], Interval(ge=0, le=1)] = (1.0, 0.2),
    shading_origin: Tuple[float, float] = (0.0, 0.0),
    shading_repeat: Annotated[float, Gt(0)] = 1.0,
    shading_wiggle: Annotated[float, Ge(0)] = 0.0,
    # Vertex Permutation
    vertex_permute_iters: Annotated[int, Ge(0)] = 0,
    vertex_weight_range: Tuple[float, float] = (0.25, 0.75),
    plot: bool = False
) -> MultiPolygon:

    # 1. SETUP
    w = scale * 2
    h = w / wh_ratio
    x_step = 0.75 * w
    y_step = h
    
    total_grid_width = (ncols - 1) * x_step + w 
    if auto_curvature:
        curvature = (2 * np.pi) / total_grid_width

    angles_rad = np.radians(cycle_list(angles, nrows, np.array))
    progress_arr = cycle_list(progress, nrows * ncols, np.array)

    # 2. FLAT NODES (Hex-Mesh)
    # Ein Hex-Mesh ist komplexer; wir generieren Zentren und daraus die 6 Ecken
    # Um Permutation zu ermöglichen, nutzen wir ein Shared-Vertex-Dictionary
    grid_nodes = {} # Key: (r, c, corner_idx), Value: [x, y]
    
    def get_hex_offsets():
        return np.array([[-w/2, 0], [-w/4, h/2], [w/4, h/2], [w/2, 0], [w/4, -h/2], [-w/4, -h/2]])

    centers = np.zeros((nrows, ncols, 2))
    for r in range(nrows):
        shear_x = np.sum(np.tan(angles_rad[:r]) * h)
        for c in range(ncols):
            x = c * x_step + shear_x
            y = r * y_step + (0.5 * h if c % 2 == 1 else 0.0)
            centers[r, c] = [x, y]

    # 3. TRANSFORMATION & SHADING LOOP
    all_polys = []
    min_sh, max_sh = shading_widths
    # Check ob Shading aktiv (nshade 1, 2 oder 3 schalten Border-Bereiche frei)
    has_shading = any([nshade1 > 0, nshade2 > 0, nshade3 > 0])

    for r in range(nrows):
        for c in range(ncols):
            prog_val = progress_arr[r * ncols + c]
            base_f = centers[r, c] + get_hex_offsets() * prog_val
            
            if abs(rotation) > 1e-6:
                base_f = rotate_points(base_f, np.radians(rotation), centers[r, c])
            
            # Parameter für transform_to_hex_cell_vec (12 Koord + 1 Curv)
            cell_params = np.append(base_f.flatten(), curvature)

            if not has_shading:
                # Schneller Pfad: Volles Hexagon
                uv_hex = create_unit_hex_uv(steps=n_edge_pts)
                world_pts = transform_to_hex_cell_vec(uv_hex, cell_params)
                all_polys.append(Polygon(world_pts))
                continue

            # Shading Pfad
            sh_prog = get_shading_progress(r, c, nrows, ncols, shading_type, shading_origin, shading_repeat)
            current_ratio = min_sh + (max_sh - min_sh) * sh_prog
            
            # Subtraktives Inset-Hexagon
            uv_inset = create_hex_shading_uv(
                n1=nshade1, n2=nshade2, n3=nshade3,
                ratio=current_ratio, wiggle=shading_wiggle, n_seg=n_edge_pts
            )
            
            world_pts = transform_to_hex_cell_vec(uv_inset, cell_params)
            if len(world_pts) > 2:
                all_polys.append(Polygon(world_pts))

    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        GeoSeries(all_polys).plot(figsize=(20,20),cmap='viridis', edgecolor='black', alpha=0.6)
        plt.show()

    return MultiPolygon(all_polys)

# --- NEUE VEKTORISIERTE HELFER FÜR HEX ---

def transform_to_hex_cell_vec(points_uv, target_params):
    """Vektorisierte Radiale Transformation für Hexagons."""
    f = target_params[:12].reshape(6, 2)
    curv = target_params[12]
    center = np.mean(f, axis=0)
    
    u, v = points_uv[:, 0], points_uv[:, 1]
    du, dv = u - 0.5, v - 0.5
    
    dist = np.sqrt(du**2 + dv**2) * 2
    angle = (np.arctan2(dv, du) + 2*np.pi) % (2*np.pi)
    
    # 60 Grad Segmente (pi/3)
    seg_idx = (angle // (np.pi / 3)).astype(int) % 6
    seg_angle_norm = (angle % (np.pi / 3)) / (np.pi / 3)
    
    # Vektorisierte Auswahl der Segment-Ecken
    p1 = f[seg_idx]
    p2 = f[(seg_idx + 1) % 6]
    
    p_flat = (1 - dist)[:, None] * center + \
             dist[:, None] * ((1 - seg_angle_norm)[:, None] * p1 + seg_angle_norm[:, None] * p2)
             
    return warp_points(p_flat, curv)

def create_hex_shading_uv(n1, n2, n3, ratio, wiggle, n_seg):
    """Erzeugt ein subtraktives Inset-Hexagon im UV-Raum."""
    # Basis-Offsets für ein perfektes Hexagon im UV-Zentrum (0.5, 0.5)
    # Radius ist 0.5, damit es ins 0-1 Quadrat passt
    r = 0.5 * ratio
    angles = np.linspace(0, 2*np.pi, 7)[:-1]
    
    # Inset-Logik: n1, n2, n3 wirken paarweise auf gegenüberliegende Ecken
    # (Hier vereinfacht als gleichmäßiges Inset, wenn Schalter aktiv)
    pts = []
    for a in angles:
        pts.append([0.5 + r * np.cos(a), 0.5 + r * np.sin(a)])
    
    pts = np.array(pts)
    # n_seg Zwischenpunkte pro Kante für Biegung/Wiggle
    res = []
    for i in range(6):
        segment = np.linspace(pts[i], pts[(i+1)%6], n_seg + 2)
        res.append(segment[:-1])
    
    ring = np.vstack(res)
    if wiggle > 0:
        ring += np.random.normal(0, wiggle * 0.02, ring.shape)
        
    return ring

def create_unit_hex_uv(steps=5):
    """Erzeugt die UV-Koordinaten für ein Standard-Hexagon."""
    return create_hex_shading_uv(0,0,0, 1.0, 0.0, steps)

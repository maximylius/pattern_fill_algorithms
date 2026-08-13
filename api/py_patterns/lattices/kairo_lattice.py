from shapely.geometry import Polygon, MultiPolygon, Point
from shapely.affinity import translate, rotate
from matplotlib.pyplot import subplots
from geopandas import GeoSeries
from py_patterns.param_preparation import cycle_list, apply_on_params
from ..models.randomizer import resolveRandomizer
from numpy import empty, array, clip
# from .module_hex import gen_hex
import numpy as np
from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .lattice_projections import warp_points, rotate_points, transform_to_cell, permute_lattice_vertices, get_shading_progress
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval
import numpy as np
from typing import Annotated, Literal
from annotated_types import Gt, Ge
from shapely.geometry import Polygon, MultiPolygon
from .lattice_projections import warp_points, rotate_points
from py_patterns.param_preparation import cycle_list, apply_on_params

@apply_on_params(resolveRandomizer)
def create_kairo_lattice(
    ncols: Annotated[int, Ge(1), "Number of columns"] = 20, 
    nrows: Annotated[int, Ge(1), "Number of rows"] = 20,
    scale: Annotated[float, Gt(0), "Base scale of the cells"] = 6.0,
    angles: Annotated[List[float], "Shear angles per row in degrees"] = [0.0],
    curvature: Annotated[float, "Curvature strength for global warping"] = 0.0, 
    auto_curvature: Annotated[bool, "Automatically calculate curvature based on width"] = False,
    progress: Annotated[List[float], Interval(ge=0, le=1), "Scaling factor for individual pentagons"] = [1.0],
    apex: Annotated[float, Ge(0), "Indentation depth of the pentagon tips (form factor)"] = 0.25, 
    rotation: Annotated[float, "Total rotation of the lattice in degrees"] = 0.0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x, applied after curvature/rotation"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y, applied after curvature/rotation"] = 0.,
    seed: Annotated[Optional[int], "Random seed for reproducibility"] = None,
    return_type: Annotated[Literal['list', 'array', 'multipolygon'], "Format of the returned data"] = 'list',
    plot: Annotated[bool, "Trigger visualization after generation"] = False,
) -> Union[List[List[List[Polygon]]], np.ndarray, MultiPolygon]:
    """Generates a Cairo lattice (pentagonal tiling) using radial vectorization."""

    
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))
    size = scale * 2
    if auto_curvature:
        curvature = (2 * np.pi) / (ncols * size)

    # 1. Parameter-Setup
    angs = np.radians(cycle_list(angles, nrows))
    prog = np.array(cycle_list(progress, nrows * ncols)).reshape(nrows, ncols, 1, 1, 1)
    
    # 2. Meshgrid mit Scherung
    y_coords = np.arange(nrows) * size
    shear_offsets = np.cumsum(np.tan(angs) * size) - (np.tan(angs) * size)
    x_grid, y_grid = np.meshgrid(np.arange(ncols) * size, y_coords)
    x_grid += shear_offsets[:, np.newaxis]

    # 3. Kairo-Pentagon Template (9 Knoten definieren 4 Pentagone)
    t = np.array([
        [0, 0], [0.5, apex], [1, 0],            # 0, 1, 2
        [1-apex, 0.5], [1, 1], [0.5, 1-apex],   # 3, 4, 5
        [0, 1], [apex, 0.5], [0.5, 0.5]         # 6, 7, 8
    ]) * size

    p_idx = np.array([
        [0, 2, 1, 8, 7], [2, 4, 3, 8, 1], 
        [4, 6, 5, 8, 3], [6, 0, 7, 8, 5]
    ])

    # 4. Geometrie-Erzeugung via Broadcasting
    origins = np.stack([x_grid, y_grid], axis=-1)[:, :, np.newaxis, np.newaxis, :]
    all_pts = origins + t[p_idx] # Shape: (rows, cols, 4, 5, 2)

    # 5. Lokales Shading / Progress
    centers = np.mean(all_pts, axis=3, keepdims=True)
    all_pts = centers + (all_pts - centers) * prog

    # 6. Globale Transformation (Rotation & Warp)
    flat_pts = all_pts.reshape(-1, 2)
    if abs(rotation) > 1e-9:
        flat_pts = rotate_points(flat_pts, np.radians(rotation), center=np.mean(flat_pts, axis=0))
    if abs(curvature) > 1e-9:
        flat_pts = warp_points(flat_pts, curvature)
    if anchor_x != 0. or anchor_y != 0.:
        flat_pts = flat_pts + np.array([anchor_x, anchor_y])

    # 7. Daten-Strukturierung & Return
    polys_flat = flat_pts.reshape(-1, 5, 2)

    # Shapely Konvertierung
    polys = [Polygon(p) for p in polys_flat]
    
    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        GeoSeries(polys).plot(cmap='viridis', edgecolor='black', alpha=0.6)
        plt.show()

    if return_type == 'list':
        return [[polys[(r * ncols + c) * 4:(r * ncols + c) * 4 + 4] for c in range(ncols)] for r in range(nrows)]
    if return_type == 'array':
        return np.array(polys).reshape(nrows, ncols, 4)
    return MultiPolygon(polys)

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


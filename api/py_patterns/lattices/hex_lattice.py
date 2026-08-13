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
from itertools import islice, cycle

@apply_on_params(resolveRandomizer)
def create_hex_lattice(
    ncols: Annotated[int, Ge(1)] = 20,
    nrows: Annotated[int, Ge(1)] = 20,
    scale: Annotated[float, Gt(0)] = 100.0,
    # Default wh_ratio for regular equilateral hexagons: 2 / sqrt(3)
    wh_ratio: Annotated[float, Gt(0)] = 2 / (3**0.5),
    curvature: Annotated[float, "Global projection curvature"] = 0.0,
    auto_curvature: Annotated[bool, "Calculate curvature from width"] = False,
    progress: Annotated[List[float], Interval(ge=0, le=1)] = [1.0],
    rotation: Annotated[float, "Global rotation in degrees"] = 0.0,
    vertex_permute_iters: Annotated[int, Ge(0)] = 0,
    vertex_weight_range: Annotated[Tuple[float, float], "Jitter range"] = (0.25, 0.75),
    n_edge_pts: Annotated[int, Ge(0), "NOT IMPLEMENTED: Number of points in between each vertex"] = 0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x, applied after curvature/rotation"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y, applied after curvature/rotation"] = 0.,
    seed: Annotated[Optional[int],"set the random seed"] = None,
    return_type: Annotated[Literal['list', 'array', 'multipolygon'], "Output format"] = 'list',
    plot: Annotated[bool, "Visualize results"] = False
) -> Union[List[List[List[Polygon]]], np.ndarray, MultiPolygon]:
    """
    Generates a hexagonal lattice with support for vertex jittering, 
    per-cell progress, and curvature warping.
    """
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))


    if progress is None:
        progress = [1.0]

    
    # default ratio for regular hex
    REGULAR_HEX_RATIO = 2 / np.sqrt(3)
    # Vertical scaling factor relative to a regular hex
    y_scale = REGULAR_HEX_RATIO / wh_ratio


    # -------------------------------------------------
    # 1. HEX CENTERS (FULLY VECTORIZED)
    # -------------------------------------------------
    x_step = 1.5 * scale
    y_step = np.sqrt(3) * scale * y_scale

    cols = np.arange(ncols)
    rows = np.arange(nrows)

    cx_grid, cy_grid = np.meshgrid(cols * x_step, rows * y_step)

    # Stagger every second column (pointy-top layout)
    cy_grid[:, 1::2] += 0.5 * y_step
    centers = np.stack([cx_grid, cy_grid], axis=-1)  # (R, C, 2)

    # -------------------------------------------------
    # 2. HEX CORNERS (BROADCASTED)
    # -------------------------------------------------
    angles = np.deg2rad([180, 120, 60, 0, 300, 240])
    offsets = np.stack([
        scale * np.cos(angles),
        scale * np.sin(angles) * y_scale
    ], axis=-1)

    # broadcast to all cells
    hexes = centers[..., None, :] + offsets  # (R, C, 6, 2)

    # -------------------------------------------------
    # 3. VERTEX JITTER (VECTORIZED, MULTI-ITER)
    # -------------------------------------------------
    if vertex_permute_iters > 0:
        for _ in range(vertex_permute_iters):
            jitter = (
                np.random.uniform(*vertex_weight_range, size=hexes.shape)
                - 0.5
            ) * (scale * 0.2)
            # keep centers stable → jitter relative to center
            hexes = centers[..., None, :] + (hexes - centers[..., None, :] + jitter)

    # -------------------------------------------------
    # 4. PROGRESS SCALING (VECTORIZED)
    # -------------------------------------------------
    prog = np.resize(np.array(progress), nrows * ncols).reshape(nrows, ncols)
    centers_exp = centers[..., None, :]
    hexes = centers_exp + (hexes - centers_exp) * prog[..., None, None]

    # -------------------------------------------------
    # 4. ROTATION (VECTORIZED)
    # -------------------------------------------------
    if abs(rotation) > 1e-6:
        theta = np.radians(rotation)
        rot = np.array([
            [np.cos(theta), -np.sin(theta)],
            [np.sin(theta),  np.cos(theta)],
        ])
        hexes = (hexes - centers_exp) @ rot.T + centers_exp

    # -------------------------------------------------
    # 5. USE ONLY HEX VERTICES (NO EDGE SAMPLING)
    # -------------------------------------------------
    # Keep only the 6 true vertices per hex
    edge_pts = hexes  # (R, C, 6, 2)

    # -------------------------------------------------
    # 6. CURVATURE WARP (VECTORIZED) (VECTORIZED)
    # -------------------------------------------------
    if auto_curvature:
        curvature = (2 * np.pi) / (ncols * 1.5 * scale)

    if curvature != 0:
        x = edge_pts[..., 0]
        y = edge_pts[..., 1]
        r = np.sqrt(x**2 + y**2)
        theta = np.arctan2(y, x)
        theta = theta + curvature * r
        edge_pts = np.stack([r * np.cos(theta), r * np.sin(theta)], axis=-1)

    if anchor_x != 0. or anchor_y != 0.:
        edge_pts = edge_pts + np.array([anchor_x, anchor_y])

    # -------------------------------------------------
    # 7. POLYGON CREATION (UNAVOIDABLE PYTHON EDGE)
    # -------------------------------------------------
    polys = [Polygon(edge_pts[r, c]) for r in range(nrows) for c in range(ncols)]


    # 8. OUTPUT
    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        GeoSeries(polys).plot(figsize=(12, 12), cmap='viridis', edgecolor='black', alpha=0.6)
        plt.axis('equal')
        plt.show()

    if return_type == 'list':
        return [[[polys[r * ncols + c]] for c in range(ncols)] for r in range(nrows)]
    if return_type == 'array':
        return np.array(polys).reshape(nrows, ncols)
    return MultiPolygon(polys)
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

def extract_hex_corners(grid_nodes, r, c):
    """
    Extrahiert 6 Knoten aus dem Mesh für ein Hexagon an Position (r, c).
    Das Mesh muss so aufgebaut sein, dass jede zweite Spalte vertikal versetzt ist.
    """
    # Die Indizierung hängt davon ab, ob die Spalte gerade oder ungerade ist
    # (wegen des vertikalen Versatzes im Mesh)
    if c % 2 == 0:
        # Spalte gerade
        return np.array([
            grid_nodes[r, c],       # Links unten
            grid_nodes[r+1, c],     # Links oben
            grid_nodes[r+1, c+1],   # Mitte oben (versetzt)
            grid_nodes[r+1, c+2],   # Rechts oben
            grid_nodes[r, c+2],     # Rechts unten
            grid_nodes[r, c+1]      # Mitte unten (versetzt)
        ])
    else:
        # Spalte ungerade
        return np.array([
            grid_nodes[r, c],       # Links unten
            grid_nodes[r+1, c],     # Links oben
            grid_nodes[r+2, c+1],   # Mitte oben
            grid_nodes[r+1, c+2],   # Rechts oben
            grid_nodes[r, c+2],     # Rechts unten
            grid_nodes[r-1, c+1]    # Mitte unten
        ])

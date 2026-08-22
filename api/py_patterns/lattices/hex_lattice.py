import shapely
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
from .lattice_projections import warp_points, rotate_points, transform_to_cell, permute_lattice_vertices, get_shading_progress, apply_lattice_transforms
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval
from itertools import islice, cycle

@apply_on_params(resolveRandomizer)
def create_hex_lattice(
    ncols: Annotated[int, Ge(1), "Number of columns"] = 20,
    nrows: Annotated[int, Ge(1), "Number of rows"] = 20,
    scale: Annotated[float, Gt(0), "Base scale of the hexagons"] = 1000.0,
    # Default wh_ratio for regular equilateral hexagons: 2 / sqrt(3)
    aspect_ratio: Annotated[float, Gt(0), "Global aspect ratio (1.0 = regular equilateral hexagons)"] = 1.0,
    curvature: Annotated[float, "Global projection curvature"] = 0.0,
    auto_curvature: Annotated[bool, "Calculate curvature from width"] = False,
    progress: Annotated[List[float], Interval(ge=0, le=1), "Per-cell fill/reveal progress, cycled across cells"] = [1.0],
    rotation: Annotated[float, "Rigid rotation of the whole lattice in degrees, around the center of its center cell"] = 0.0,
    cell_rotations: Annotated[List[float], "Per-cell rotation in degrees, around each cell's own center, cycled across cells like progress"] = [0.0],
    vertex_permute_iters: Annotated[int, Ge(0), "Iterations of random vertex displacement to shared lattice vertices"] = 0,
    vertex_weight_range: Annotated[Tuple[float, float], "Jitter range"] = (0.25, 0.75),
    n_edge_pts: Annotated[int, Ge(0), "NOT IMPLEMENTED: Number of points in between each vertex"] = 0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x, applied after curvature/rotation"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y, applied after curvature/rotation"] = 0.,
    scale_x: Annotated[float, "Post-hoc horizontal scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    scale_y: Annotated[float, "Post-hoc vertical scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    skew_x: Annotated[float, "Post-hoc skew angle along x (Transform group, applied after generation)"] = 0.0,
    skew_y: Annotated[float, "Post-hoc skew angle along y (Transform group, applied after generation)"] = 0.0,
    buffer: Annotated[float, "Per-cell outline buffer distance, positive grows/negative shrinks (Transform group)"] = 0.0,
    scale_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for scale_x/scale_y ('center', 'centroid', or (x,y))"] = 'center',
    skew_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for skew_x/skew_y ('center', 'centroid', or (x,y))"] = 'center',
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
    
    REGULAR_HEX_RATIO = 2 / np.sqrt(3)
    y_scale = REGULAR_HEX_RATIO / (REGULAR_HEX_RATIO * aspect_ratio)

    # -------------------------------------------------
    # 1. HEX CENTERS (DEINE ORIGINALLOGIK - 100% BEIBEHALTEN)
    # -------------------------------------------------
    x_step = 1.5 * scale
    y_step = np.sqrt(3) * scale * y_scale

    cols = np.arange(ncols)
    rows = np.arange(nrows)

    cx_grid, cy_grid = np.meshgrid(cols * x_step, rows * y_step)
    cy_grid[:, 1::2] += 0.5 * y_step
    centers = np.stack([cx_grid, cy_grid], axis=-1)  # (R, C, 2)

    # -------------------------------------------------
    # 2. HEX CORNERS (DEINE ORIGINALLOGIK - PERFEKTE HEXAGONE)
    # -------------------------------------------------
    angles = np.deg2rad([180, 120, 60, 0, 300, 240])
    offsets = np.stack([
        scale * np.cos(angles),
        scale * np.sin(angles) * y_scale
    ], axis=-1)

    # Erzeugt exakt deine originalen, makellosen Hexagone
    hexes = centers[..., None, :] + offsets  # (R, C, 6, 2)

    # -------------------------------------------------
    # 3. NAHTLOSER VERTEX JITTER (KORRIGIERT & GEPUFFERT)
    # -------------------------------------------------
    if vertex_permute_iters > 0:
        jitter_scale = scale * 0.2
        for _ in range(vertex_permute_iters):
            # Forme das Array zu einer Liste aller Ecken um (N_Zellen * 6, 2)
            flat_hexes = hexes.reshape(-1, 2)
            
            # Finde identische Punkte im Raum durch leichtes Runden (Vermeidet Floating-Point-Ungenauigkeiten)
            # Das sorgt dafür, dass geteilte Ecken exakt dieselbe ID zugewiesen bekommen
            _, inverse_indices = np.unique(np.round(flat_hexes, decimals=3), axis=0, return_inverse=True)
            num_unique_points = np.max(inverse_indices) + 1
            
            # Würfle genau EINEN Jitter-Vektor pro geteiltem Knotenpunkt
            unique_jitter = (np.random.uniform(*vertex_weight_range, size=(num_unique_points, 2)) - 0.5) * jitter_scale
            
            # Map den geteilten Jitter zurück auf alle Ecken (Sorgt für den nahtlosen Zusammenhalt)
            shared_jitter = unique_jitter[inverse_indices].reshape(hexes.shape)
            
            # Jitter aufprägen
            hexes += shared_jitter

    # -------------------------------------------------
    # 4. PROGRESS SCALING (Skalierung zum Center)
    # -------------------------------------------------
    prog = np.resize(np.array(progress), nrows * ncols).reshape(nrows, ncols)
    centers_exp = centers[..., None, :]
    hexes = centers_exp + (hexes - centers_exp) * prog[..., None, None]

    # Per-cell rotation around each cell's own center (restores the old "spin in place"
    # behavior as an explicit, opt-in feature) -- via complex-number rotation, vectorized
    # across the (R, C, 6) corner grid.
    cell_rotations_arr = np.resize(np.array(cell_rotations, dtype=float), nrows * ncols).reshape(nrows, ncols)
    if np.any(cell_rotations_arr != 0):
        theta_cell = np.radians(cell_rotations_arr)[..., None]
        rel = hexes - centers_exp
        rel_c = (rel[..., 0] + 1j * rel[..., 1]) * np.exp(1j * theta_cell)
        hexes = centers_exp + np.stack([rel_c.real, rel_c.imag], axis=-1)

    # -------------------------------------------------
    # 5. ROTATION
    # -------------------------------------------------
    if abs(rotation) > 1e-6:
        # ROADMAP fix: pivoting on each hex's own `centers_exp` spun every cell in place instead
        # of rotating the lattice as a whole. `rotation` now pivots around the center of the
        # lattice's own CENTER CELL (not the overall bbox) -- the old per-cell-spin behavior is
        # still available, explicitly, as `cell_rotations` above.
        lattice_pivot = centers[nrows // 2, ncols // 2]
        theta = np.radians(rotation)
        rot = np.array([
            [np.cos(theta), -np.sin(theta)],
            [np.sin(theta),  np.cos(theta)],
        ])
        hexes = (hexes - lattice_pivot) @ rot.T + lattice_pivot

    edge_pts = hexes  # (R, C, 6, 2)

    # -------------------------------------------------
    # 6. CURVATURE WARP
    # -------------------------------------------------
    if auto_curvature:
        curvature = (2 * np.pi) / (ncols * 1.5 * scale)

    if curvature != 0:
        # Must go through the shared warp_points helper (bends a flat strip into a circular arc)
        # rather than a from-scratch polar formula: `theta = atan2(y, x) + curvature * r` rotates
        # each point by an amount proportional to its OWN distance from the origin -- a
        # logarithmic-spiral formula, not a circular bend -- so the lattice spiraled outward
        # instead of closing into a circle. Same bug already fixed in quad_lattice.py; see that
        # file's comment for the full diagnosis.
        orig_shape = edge_pts.shape
        edge_pts = warp_points(edge_pts.reshape(-1, 2), curvature).reshape(orig_shape)

    if anchor_x != 0. or anchor_y != 0.:
        edge_pts = edge_pts + np.array([anchor_x, anchor_y])

    # -------------------------------------------------
    # 7. POLYGON CREATION (Superschnelle C-Bulk Engine)
    # -------------------------------------------------
    flat_coords = edge_pts.reshape(-1, 6, 2)
    polys_flat = shapely.polygons(flat_coords)
    polys = polys_flat.tolist()
    polys = apply_lattice_transforms(polys, scale_x, scale_y, skew_x, skew_y, buffer, scale_origin, skew_origin)

    # -------------------------------------------------
    # 8. OUTPUT
    # -------------------------------------------------
    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        GeoSeries(polys).plot(figsize=(12, 12), cmap='viridis', edgecolor='black', alpha=0.6)
        plt.axis('equal')
        plt.show()

    if return_type == 'list':
        polys_array = np.array(polys, dtype=object).reshape(nrows, ncols)
        return [[[polys_array[r, c]] for c in range(ncols)] for r in range(nrows)]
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

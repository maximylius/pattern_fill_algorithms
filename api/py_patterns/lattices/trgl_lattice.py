import numpy as np
from typing import Annotated, List, Tuple, Union, Literal
from annotated_types import Gt, Ge, Interval
import shapely
from shapely.geometry import Polygon, MultiPolygon
from shapely.affinity import translate
from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .lattice_projections import warp_points, rotate_points, transform_to_cell, get_shading_progress, permute_lattice_vertices
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval

# Konstante für den schnellen Pfad ohne Shading
UNIT_TRIANGLE_UV = np.array([[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]])

@apply_on_params(resolveRandomizer)
def create_trgl_lattice(
    ncols: Annotated[int, Ge(1), "Number of columns"] = 20,
    nrows: Annotated[int, Ge(1), "Number of rows"] = 20,
    scale: Annotated[float, Gt(0), "Base edge length of the triangles"] = 2000.0,
    aspect_ratio: Annotated[float, Gt(0), "Global aspect ratio (1.0 = regular equilateral triangles)"] = 1.0,
    angles: Annotated[List[float], "Shear angles per row in degrees"] = [0.0],
    curvature: Annotated[float, "Curvature strength for global warping"] = 0.0,
    auto_curvature: Annotated[bool, "Automatically calculate curvature based on width"] = False,
    progress: Annotated[List[float], Interval(ge=0, le=1), "Per-cell scaling factor"] = [1.0],
    rotation: Annotated[float, "Global rotation of the lattice in degrees"] = 0.0,
    # Shading & Wiggle
    nshade1: Annotated[int, Ge(0), "Number of stripes parallel to the first edge"] = 0,
    nshade2: Annotated[int, Ge(0), "Number of stripes parallel to the second edge"] = 0,
    nshade3: Annotated[int, Ge(0), "Number of stripes parallel to the third edge"] = 0,
    shading_type: Annotated[Union[float, Literal['radial']], "Shading orientation (angle or 'radial')"] = 0.0,
    shading_widths: Annotated[Tuple[float, float], Interval(ge=0, le=1), "Min/Max width ratio for shading"] = (0.2, 0.8),
    shading_origin: Annotated[Tuple[float, float], "Coordinate origin for the shading gradient"] = (0.0, 0.0),
    shading_repeat: Annotated[float, Gt(0), "Number of cycles across the grid"] = 1.0,
    shading_wiggle: Annotated[float, Ge(0), "Magnitude of random edge displacement for shading"] = 0.0,
    # Vertex Permutation
    vertex_permute_iters: Annotated[int, Ge(0), "Iterations of vertex displacement"] = 0,
    vertex_weight_range: Annotated[Tuple[float, float], "Weight range for vertex jitter"] = (0.25, 0.75),
    n_edge_pts: Annotated[float, Ge(0), "Number of intermediate points for smooth edge warping"] = 0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x, applied after curvature/rotation"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y, applied after curvature/rotation"] = 0.,
    seed: Annotated[Optional[int], "Random seed for reproducibility"] = None,
    return_type: Annotated[Literal['list', 'array', 'multipolygon'], "Output data format"] = 'list',
    plot: Annotated[bool, "Show plot after generation"] = False,
) -> Union[List[List[List[Polygon]]], np.ndarray, MultiPolygon]:
    """Generates a triangular lattice with advanced shading, vertex jittering, and curvature support."""

    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))
   
    # 1. INPUT NORMALISIERUNG & SEITENVERHÄLTNIS (wh_ratio)
    # Default wh_ratio für reguläre, gleichseitige Dreiecke: 2 / sqrt(3)
    REGULAR_TRGL_RATIO = 2 / np.sqrt(3)
    y_scale = REGULAR_TRGL_RATIO / (REGULAR_TRGL_RATIO * aspect_ratio)

    h = float(scale) * np.sqrt(3) / 2 * y_scale
    w_step = float(scale) / 2
    if auto_curvature:
        curvature = (2 * np.pi) / (ncols * w_step)

    angles_rad = np.radians(cycle_list(angles, nrows, np.array))
    progress_arr = cycle_list(progress, nrows * ncols, np.array).reshape(nrows, ncols)

    # 2. FLAT NODES GENERIEREN
    grid_nodes = np.zeros((nrows + 1, ncols + 2, 2))
    # Da die Scherrung zeilenabhängig akkumuliert, nutzen wir eine schnelle kumulative Summe
    shear_accum = np.cumsum(np.tan(angles_rad) * h)
    # Ersten Eintrag für die Basis-Zeile auf 0 setzen
    shear_x_per_row = np.zeros(nrows + 1)
    shear_x_per_row[1:] = shear_accum

    rows_idx = np.arange(nrows + 1)[:, None]
    cols_idx = np.arange(ncols + 2)

    grid_nodes[..., 0] = cols_idx * w_step + shear_x_per_row[rows_idx]
    grid_nodes[..., 1] = rows_idx * h

    # 3. VERTEX PERMUTATION (Bleibt als nativer Mesh-Zugriff nahtlos)
    if vertex_permute_iters > 0:
        grid_nodes = permute_lattice_vertices(grid_nodes, vertex_permute_iters, 
                                              vertex_weight_range, nrows, ncols + 1)

    # 4. ZELLEN-LAYOUT ERSTELLEN
    has_shading = nshade1 > 0 or nshade2 > 0 or nshade3 > 0

    if not has_shading:
        # --- HIGH-SPEED VEKTORISIERTER PFAD ---
        r_grid, c_grid = np.meshgrid(np.arange(nrows), np.arange(ncols), indexing='ij')
        
        # Bedingungsmatrix für Dreiecke mit Spitze oben vs. Spitze unten
        is_upright = ((r_grid + c_grid) % 2 == 0)[..., None, None]

        # Mesh-Indizes für aufrechte Dreiecke (Spitze oben)
        p0_up = grid_nodes[r_grid, c_grid]
        p1_up = grid_nodes[r_grid, c_grid + 2]
        p2_up = grid_nodes[r_grid + 1, c_grid + 1]
        trgls_up = np.stack([p0_up, p1_up, p2_up], axis=-2)

        # Mesh-Indizes für invertierte Dreiecke (Spitze unten)
        p0_down = grid_nodes[r_grid + 1, c_grid]
        p1_down = grid_nodes[r_grid + 1, c_grid + 2]
        p2_down = grid_nodes[r_grid, c_grid + 1]
        trgls_down = np.stack([p0_down, p1_down, p2_down], axis=-2)

        # Kombinieren der beiden Layouts basierend auf der Schachbrett-Bedingung
        trgls = np.where(is_upright, trgls_up, trgls_down) # Form: (nrows, ncols, 3, 2)

        # Progress-Skalierung
        centers = np.mean(trgls, axis=-2, keepdims=True)
        trgls = centers + (trgls - centers) * progress_arr[..., None, None]

        # Rotation
        if abs(rotation) > 1e-6:
            theta = np.radians(rotation)
            rot = np.array([[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]])
            trgls = (trgls - centers) @ rot.T + centers

        # Curvature Warp
        if curvature != 0:
            x = trgls[..., 0]
            y = trgls[..., 1]
            r = np.sqrt(x**2 + y**2)
            theta = np.arctan2(y, x) + curvature * r
            trgls = np.stack([r * np.cos(theta), r * np.sin(theta)], axis=-1)

        # Anchor Translation
        if anchor_x != 0. or anchor_y != 0.:
            trgls += np.array([anchor_x, anchor_y])

        # Blitzschnelle C-Level Polygon Engine
        flat_coords = trgls.reshape(-1, 3, 2)
        polys = shapely.polygons(flat_coords).tolist()

    else:
        # --- GEFILTERTER HYBRID-SCHLEIFENPFAD FÜR SHADING ---
        polys = []
        min_sh, max_sh = shading_widths
        
        for r in range(nrows):
            for c in range(ncols):
                if (r + c) % 2 == 0:
                    f = np.array([grid_nodes[r, c], grid_nodes[r, c+2], grid_nodes[r+1, c+1]])
                else:
                    f = np.array([grid_nodes[r+1, c], grid_nodes[r+1, c+2], grid_nodes[r, c+1]])
                
                center = np.mean(f, axis=0)
                f = center + (f - center) * progress_arr[r, c]
                
                if abs(rotation) > 1e-6:
                    f = rotate_points(f, np.radians(rotation), center)

                cell_params = np.append(f.flatten(), curvature)

                # Shading Progress & Ratio
                prog_val = get_shading_progress(r, c, nrows, ncols, shading_type, shading_origin, shading_repeat)
                current_ratio = min_sh + (max_sh - min_sh) * prog_val

                uv_samples = create_triangle_shading_uv(
                    nshade1=nshade1, nshade2=nshade2, nshade3=nshade3, 
                    ratio=current_ratio, wiggle=shading_wiggle, n_seg=n_edge_pts
                )

                for uv_pts in uv_samples:
                    world_pts = transform_to_triangle_cell_vec(uv_pts, cell_params)
                    if len(world_pts) >= 3:
                        # Krümmung und Anchor direkt in den World-Points verarbeiten, wenn vorhanden
                        if curvature != 0:
                            x, y = world_pts[:, 0], world_pts[:, 1]
                            r_coords = np.sqrt(x**2 + y**2)
                            theta_coords = np.arctan2(y, x) + curvature * r_coords
                            world_pts = np.column_stack([r_coords * np.cos(theta_coords), r_coords * np.sin(theta_coords)])
                        if anchor_x != 0. or anchor_y != 0.:
                            world_pts += np.array([anchor_x, anchor_y])
                        polys.append(Polygon(world_pts))
                    else:
                        polys.append(Polygon())

    # 5. OUTPUT BINDUNG & VISUALISIERUNG
    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(10,10))
        # Leere Polygone filtern, damit der Plot nicht meckert
        plot_polys = [p for p in polys if not p.is_empty]
        if plot_polys:
            GeoSeries(plot_polys).plot(ax=ax, cmap='viridis', edgecolor='black', alpha=0.6)
            plt.show()
    
    if return_type == 'list':
        polys_array = np.array(polys, dtype=object).reshape(nrows, ncols, -1)
        # Wenn kein Shading da ist, ist die innerste Dimension 1
        return [[[polys_array[r, c, i]] for i in range(polys_array.shape[2])] for c in range(ncols) for r in range(nrows)]
    if return_type == 'array':
        return np.array(polys).reshape(nrows, ncols, -1)
    return MultiPolygon([p for p in polys if not p.is_empty])


def transform_to_triangle_cell_vec(points_uv, target_params):
    """Vektorisierte Transformation für Dreiecke (0-1 UV -> Welt + Warp)."""
    f = target_params[:6].reshape(3, 2)
    curv = target_params[6]
    
    A, B, C = f[0], f[1], f[2]
    u, v = points_uv[:, 0], points_uv[:, 1]
    
    # "Fold-over" Logik um das UV-Quadrat auf das Dreieck zu mappen
    mask = (u + v > 1)
    u[mask], v[mask] = 1 - u[mask], 1 - v[mask]
    
    p_flat = A + u[:, None] * (B - A) + v[:, None] * (C - A)
    return warp_points(p_flat, curv)

def create_triangle_shading_uv(nshade1, nshade2, nshade3, ratio, wiggle, n_seg):
    """
    Erzeugt ein Inset-Dreieck basierend auf den 3 Kanten-Schaltern.
    nshade1: Schaltet Einrücken der Basis frei (v=0)
    nshade2: Schaltet Einrücken der linken Kante frei (u=0)
    nshade3: Schaltet Einrücken der rechten Kante frei (u+v=1)
    ratio:   Verbleibende Größe (1.0 = Voll, 0.0 = Verschwunden)
    """
    # Wenn alle Schalter 0 sind oder ratio 1, gib das volle Dreieck zurück
    if (nshade1 + nshade2 + nshade3 == 0) or ratio >= 1.0:
        return [UNIT_TRIANGLE_UV]

    # Berechne den Inset-Faktor (wie weit rücken wir von 0 nach innen?)
    # Wir skalieren den Einzug so, dass das Dreieck bei ratio=0 im Zentrum kollabiert.
    inset = (1.0 - ratio) / 2.0  # Faktor 0.5 sorgt für symmetrisches Schrumpfen

    # Neue Grenzen im UV-Raum (0 bis 1)
    v_min = inset if nshade1 > 0 else 0.0
    u_min = inset if nshade2 > 0 else 0.0
    # Die Hypotenuse (u+v=s_limit) rückt nach innen
    s_limit = (1.0 - inset) if nshade3 > 0 else 1.0

    # Sicherheits-Check: Falls das Dreieck durch das Inset negativ wird
    if v_min + u_min >= s_limit:
        return []

    # Die 3 neuen Eckpunkte des geschrumpften Dreiecks berechnen
    # Schnittpunkt Links-Unten (u_min, v_min)
    p1 = np.array([u_min, v_min])
    # Schnittpunkt Rechts-Unten (Basis trifft Hypotenuse)
    p2 = np.array([s_limit - v_min, v_min])
    # Schnittpunkt Oben (Linke Kante trifft Hypotenuse)
    p3 = np.array([u_min, s_limit - u_min])

    # Kanten mit Zwischenpunkten für Wiggle und Biegung generieren
    steps = n_seg + 2
    edge_base  = np.column_stack([np.linspace(p1[0], p2[0], steps), np.linspace(p1[1], p2[1], steps)])
    edge_right = np.column_stack([np.linspace(p2[0], p3[0], steps), np.linspace(p2[1], p3[1], steps)])
    edge_left  = np.column_stack([np.linspace(p3[0], p1[0], steps), np.linspace(p3[1], p1[1], steps)])

    # Zu einem geschlossenen Ring verbinden
    inner_ring = np.vstack([edge_base[:-1], edge_right[:-1], edge_left[:-1]])

    if wiggle > 0:
        # Organisches Zittern (relativ zur Inset-Stärke)
        noise = np.random.normal(0, wiggle * 0.02, inner_ring.shape)
        inner_ring += noise

    return [inner_ring]

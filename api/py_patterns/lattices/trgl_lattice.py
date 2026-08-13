import numpy as np
from typing import Annotated, List, Tuple, Union, Literal
from annotated_types import Gt, Ge, Interval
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
    scale: Annotated[float, Gt(0), "Base edge length of the triangles"] = 100.0,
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
    # 1. INPUT NORMALISIERUNG
    h = scale * np.sqrt(3) / 2
    w_step = scale / 2
    if auto_curvature:
        curvature = (2 * np.pi) / (ncols * w_step)

    # Helper cycle_list muss im Scope sein
    angles_rad = np.radians(cycle_list(angles, nrows, np.array))
    progress_arr = cycle_list(progress, nrows * ncols, np.array)

    # 2. FLAT NODES GENERIEREN (Zusätzliche Spalte für volle Dreiecksbreite)
    grid_nodes = np.zeros((nrows + 1, ncols + 2, 2))
    for r in range(nrows + 1):
        shear_x = np.sum(np.tan(angles_rad[:r]) * h)
        for c in range(ncols + 2):
            grid_nodes[r, c] = [c * w_step + shear_x, r * h]

    # 3. VEKTORISIERTE VERTEX PERMUTATION
    if vertex_permute_iters > 0:
        grid_nodes = permute_lattice_vertices(grid_nodes, vertex_permute_iters, 
                                              vertex_weight_range, nrows, ncols + 1)

    # 4. ZELLEN-LOOP
    polys = []
    min_sh, max_sh = shading_widths
    has_shading = nshade1 > 0 or nshade2 > 0 or nshade3 > 0
    
    for r in range(nrows):
        for c in range(ncols):
            # Dreiecks-Ecken: Basis über 2 Schritte, Spitze versetzt um 1 Schritt
            if (r + c) % 2 == 0:
                # Spitze oben: BL, BR, TopCenter
                f = np.array([grid_nodes[r, c], grid_nodes[r, c+2], grid_nodes[r+1, c+1]])
            else:
                # Spitze unten: TL, TR, BottomCenter
                f = np.array([grid_nodes[r+1, c], grid_nodes[r+1, c+2], grid_nodes[r, c+1]])
            
            center = np.mean(f, axis=0)
            f = center + (f - center) * progress_arr[r * ncols + c]
            
            if abs(rotation) > 1e-6:
                f = rotate_points(f, np.radians(rotation), center)

            cell_params = np.append(f.flatten(), curvature)

            if not has_shading:
                world_pts = transform_to_triangle_cell_vec(UNIT_TRIANGLE_UV, cell_params)
                polys.append(Polygon(world_pts))
                continue

            # Shading Progress (0.0 bis 1.0)
            prog = get_shading_progress(r, c, nrows, ncols, shading_type, shading_origin, shading_repeat)

            # Ratio berechnen: min_sh (z.B. 1.0 = voll) bis max_sh (z.B. 0.2 = fast leer)
            current_ratio = min_sh + (max_sh - min_sh) * prog

            # UV-Berechnung mit nshade1, nshade2, nshade3
            uv_samples = create_triangle_shading_uv(
                nshade1=nshade1, 
                nshade2=nshade2, 
                nshade3=nshade3, 
                ratio=current_ratio, 
                wiggle=shading_wiggle, 
                n_seg=n_edge_pts
            )

            for uv_pts in uv_samples:
                world_pts = transform_to_triangle_cell_vec(uv_pts, cell_params)
                polys.append(Polygon([] if len(world_pts) < 3 else world_pts))

    if anchor_x != 0. or anchor_y != 0.:
        polys = [translate(p, xoff=anchor_x, yoff=anchor_y) for p in polys]

    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(10,10))
        GeoSeries(polys).plot(ax=ax, cmap='viridis', edgecolor='black', alpha=0.6)
        plt.show()
    
    if return_type == 'list':
        return [[[polys[r * ncols + c]] for c in range(ncols)] for r in range(nrows)]
    if return_type == 'array':
        return np.array(polys).reshape(nrows, ncols, 1)
    return MultiPolygon(polys)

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

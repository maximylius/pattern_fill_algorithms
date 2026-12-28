import numpy as np
import shapely
from shapely.geometry import Polygon, MultiPolygon
from ..models.randomizer import resolveRandomizer
import numpy as np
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
import numpy as np
from shapely.geometry import Polygon, MultiPolygon

# --- HELPER ---
def make_flow_stripe(start, end, mode, is_octa, ratio, n_seg, w_amp, flow_intensity=0.4):
    """
    Generates a UV stripe that organically flows around squares.
    flow_intensity: 0.0 = straight through, 0.5 = maximum split to the edge.
    """
    t = np.linspace(0, 1, n_seg + 2)
    noise = np.random.normal(0, w_amp, len(t))
    
    # Calculate displacement based on global shading ratio
    push = (1.0 - ratio) * flow_intensity if not is_octa else 0.0
    
    def apply_flow(val):
        if is_octa: 
            return val
        # Shift the line away from the center (0.5)
        # Lines above the middle move up, lines below move down
        dist_to_mid = val - 0.5
        return val + np.sign(dist_to_mid) * push

    # Transform start and end edges of the stripe line
    s_f, e_f = apply_flow(start), apply_flow(end)

    if mode == 'h':
        # Horizontal flow: u runs 0->1, v is pushed away from mid
        l = np.column_stack([t, np.full_like(t, s_f) + noise])
        r = np.column_stack([t[::-1], np.full_like(t, e_f) + noise[::-1]])
    else:
        # Vertical flow: v runs 0->1, u is pushed away from mid
        l = np.column_stack([np.full_like(t, s_f) + noise, t])
        r = np.column_stack([np.full_like(t, e_f) + noise[::-1], t[::-1]])
        
    return np.vstack([l, r])


def create_octa_sq_flow_uv(n_h, n_v, ratio_h, ratio_v, is_octa, wiggle, n_seg):
    """
    Collects all flow stripes for a specific cell.
    """
    stripes = []
    
    # Horizontal flow lines
    if n_h > 0:
        steps = np.linspace(0, 1, n_h + 1)
        for i in range(n_h):
            mid = (steps[i] + steps[i+1]) / 2
            w = (steps[i+1] - steps[i]) * ratio_h
            # In a square cell, split lines crossing the dead-center
            if not is_octa and abs(mid - 0.5) < 0.1:
                 # Split the central flow line into two half-streams
                 stripes.append(make_flow_stripe(mid-w/2, mid, 'h', is_octa, ratio_h, n_seg, wiggle))
                 stripes.append(make_flow_stripe(mid, mid+w/2, 'h', is_octa, ratio_h, n_seg, wiggle))
            else:
                 stripes.append(make_flow_stripe(mid-w/2, mid+w/2, 'h', is_octa, ratio_h, n_seg, wiggle))

    # Vertical flow lines
    if n_v > 0:
        steps = np.linspace(0, 1, n_v + 1)
        for i in range(n_v):
            mid = (steps[i] + steps[i+1]) / 2
            w = (steps[i+1] - steps[i]) * ratio_v
            stripes.append(make_flow_stripe(mid-w/2, mid+w/2, 'v', is_octa, ratio_v, n_seg, wiggle))

    return stripes if stripes else [create_polygon_uv(8 if is_octa else 4, n_seg)]


# --- MAIN LATTICE ASSEMBLY ENGINE ---

@apply_on_params(resolveRandomizer)
def create_octa_sq_lattice(
    ncols: Annotated[int, Ge(1), "Number of columns"] = 20,
    nrows: Annotated[int, Ge(1), "Number of rows"] = 20,
    angles: Annotated[List[float], "Per-cell octagon rotation angles (degrees), cycled across cells"] = [0.0],
    angle_row: Annotated[bool, "Cycle angles per-row instead of per-cell"] = True,
    progress: Annotated[List[float], Interval(ge=0, le=1), "Per-cell fill/reveal progress, cycled across cells"] = [1.0],
    scale: Annotated[float, Gt(0), "Base scale of the cells"] = 1000.0,
    aspect_ratio: Annotated[float, Gt(0), "Aspect ratio of the cells"] = 1.0,
    rotation: Annotated[float, "Rigid rotation of the whole lattice in degrees, around the center of its center cell"] = 0.0,
    cell_rotations: Annotated[List[float], "Per-cell rotation in degrees, around each cell's own center, cycled across cells like progress"] = [0.0],
    curvature: Annotated[float, "Global projection curvature"] = 0.0,
    auto_curvature: Annotated[bool, "Calculate curvature from width"] = False,
    shading_widths: Annotated[Tuple[float, float], "Min/max shading width range"] = (1.0, 0.7),
    shading_origin: Annotated[Tuple[float, float], "Origin point the shading pattern radiates/repeats from"] = (0.0, 0.0),
    shading_repeat_h: Annotated[float, Gt(0), "Horizontal repeat distance for shading"] = 1.0,
    shading_repeat_v: Annotated[float, Gt(0), "Vertical repeat distance for shading"] = 1.0,
    shading_mode: Annotated[Literal['add', 'mul', 'max', 'min', 'mean'], "How multiple shading passes combine"] = 'add',
    shading_radial: Annotated[bool, "Apply radial shading"] = False,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y"] = 0.,
    scale_x: Annotated[float, "Post-hoc horizontal scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    scale_y: Annotated[float, "Post-hoc vertical scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    skew_x: Annotated[float, "Post-hoc skew angle along x (Transform group, applied after generation)"] = 0.0,
    skew_y: Annotated[float, "Post-hoc skew angle along y (Transform group, applied after generation)"] = 0.0,
    buffer: Annotated[float, "Per-cell outline buffer distance, positive grows/negative shrinks (Transform group)"] = 0.0,
    scale_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for scale_x/scale_y ('center', 'centroid', or (x,y))"] = 'center',
    skew_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for skew_x/skew_y ('center', 'centroid', or (x,y))"] = 'center',
    seed: Annotated[Optional[int], "Set the random seed"] = None,
    return_type: Annotated[Literal['list', 'array', 'MultiPolygon'], "Output format"] = 'MultiPolygon',
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> MultiPolygon:
    
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))

    # 1. GEOMETRICAL CONFIGURATION SETUP
    s_w, s_h = float(scale) * float(aspect_ratio), float(scale)
    step_w, step_h = s_w * (1 + np.sqrt(2)), s_h * (1 + np.sqrt(2))
    if auto_curvature: 
        curvature = (2 * np.pi) / (ncols * step_w)

    angs_rad = np.radians(cycle_list(angles, nrows if angle_row else ncols, np.array))
    prog_arr = cycle_list(progress, nrows * ncols, np.array).reshape(nrows, ncols)
    min_w, max_w = shading_widths

    # 2. CELL CENTERS GENERATION (FULLY VECTORIZED MESH)
    rv, cv = np.mgrid[0:nrows, 0:ncols]
    shear_x = np.cumsum(np.tan(angs_rad) * step_h) - (np.tan(angs_rad) * step_h)
    c_o_x = cv * step_w + (shear_x[:, np.newaxis] if angle_row else 0)
    c_o_y = rv * step_h
    
    centers_o = np.stack([c_o_x, c_o_y], axis=-1)
    centers_q = centers_o + np.array([step_w / 2, step_h / 2])

    # 3. BASE BOUNDARY CORNER GEOMETRY TRACKS
    o_off = np.array([
        [-s_w/2, -step_h/2], [s_w/2, -step_h/2], [step_w/2, -s_h/2], [step_w/2, s_h/2],
        [s_w/2, step_h/2], [-s_w/2, step_h/2], [-step_w/2, s_h/2], [-step_w/2, -s_h/2]
    ])
    q_off = np.array([[0, -s_h/np.sqrt(2)], [s_w/np.sqrt(2), 0], [0, s_h/np.sqrt(2)], [-s_w/np.sqrt(2), 0]])

    # 4. CALCULATE SHADING METRICS IN BULK FOR ALL ROWS AND COLUMNS
    if shading_radial:
        # ROADMAP fix: this used to (a) PRE-MULTIPLY r_rel/c_rel by repeat_v/repeat_h and then
        # (b) divide the resulting distance by the lattice's own diagonal (sqrt(nrows^2+ncols^2))
        # -- the opposite convention from the linear ('else') branch just below, which divides
        # the raw projected distance BY repeat directly (via the shared get_shading_progress:
        # proj/repeat) with no grid-size term at all. That meant a bigger shading_repeat sped
        # radial shading up while it slows linear shading down, AND radial mode's visual period
        # changed whenever nrows/ncols changed even with shading_repeat held fixed (reproduced:
        # holding shading_repeat_h=shading_repeat_v=1.0, the shading value at the same (r=0,c=2)
        # cell was 0.231/0.235/0.238 for a 10x10/20x20/40x40 grid -- purely a function of grid
        # size, not position/repeat). Dividing by repeat (matching the linear branch's units and
        # direction) instead of multiplying, and dropping the grid-diagonal term entirely, makes
        # radial shading depend only on cell position relative to shading_origin and the repeat
        # distance, exactly like linear shading already did.
        r_rel = (rv - shading_origin[0]) / shading_repeat_v
        c_rel = (cv - shading_origin[1]) / shading_repeat_h
        s_prog = np.sqrt(r_rel**2 + c_rel**2) % 1.0
    else:
        # Fast vectorized broadcast evaluation for linear blend setups
        p_h = np.zeros((nrows, ncols))
        p_v = np.zeros((nrows, ncols))
        for r in range(nrows):
            for c in range(ncols):
                p_h[r, c] = get_shading_progress(r, c, nrows, ncols, 0.0, shading_origin, shading_repeat_h)
                p_v[r, c] = get_shading_progress(r, c, nrows, ncols, 90.0, shading_origin, shading_repeat_v)

        if shading_mode == 'mul':     s_prog = p_h * p_v
        elif shading_mode == 'max':   s_prog = np.maximum(p_h, p_v)
        elif shading_mode == 'min':   s_prog = np.minimum(p_h, p_v)
        elif shading_mode == 'mean':  s_prog = (p_h + p_v) / 2
        else:                         s_prog = (p_h + p_v) / 2  # 'add' fallback

    current_ratio = (min_w + (max_w - min_w) * s_prog)[..., np.newaxis, np.newaxis]
    p_val = prog_arr[..., np.newaxis, np.newaxis]
    total_scale_factor = current_ratio * p_val

    # 5. TRANSFORM GEOMETRIES IN BULK FOR OCTAGONS AND SQUARES
    # Track 5.1: Build Octagons Matrix -> shape: (nrows, ncols, 8, 2)
    octas = centers_o[..., np.newaxis, :] + (o_off[np.newaxis, np.newaxis, ...] * total_scale_factor)
    
    # Track 5.2: Build Squares Matrix -> shape: (nrows, ncols, 4, 2)
    squares = centers_q[..., np.newaxis, :] + (q_off[np.newaxis, np.newaxis, ...] * total_scale_factor)

    # Per-cell rotation around each cell's own center (restores the old "spin in place"
    # behavior as an explicit, opt-in feature) -- octagon rotates around its own center_o,
    # square around its own center_q, both from the same per-cell angle.
    cell_rotations_arr = cycle_list(cell_rotations, nrows * ncols, np.array).reshape(nrows, ncols)
    if np.any(cell_rotations_arr != 0):
        theta_cell = np.radians(cell_rotations_arr)[..., None]
        rel_o = octas - centers_o[..., np.newaxis, :]
        rel_o_c = (rel_o[..., 0] + 1j * rel_o[..., 1]) * np.exp(1j * theta_cell)
        octas = centers_o[..., np.newaxis, :] + np.stack([rel_o_c.real, rel_o_c.imag], axis=-1)
        rel_q = squares - centers_q[..., np.newaxis, :]
        rel_q_c = (rel_q[..., 0] + 1j * rel_q[..., 1]) * np.exp(1j * theta_cell)
        squares = centers_q[..., np.newaxis, :] + np.stack([rel_q_c.real, rel_q_c.imag], axis=-1)

    # Global rotation mapping rule -- pivots around the center of the lattice's own CENTER
    # CELL (not the overall bbox; ROADMAP: rotation must spin the whole lattice as one rigid
    # body while keeping that one cell in place -- the old per-cell-spin behavior is still
    # available, explicitly, as `cell_rotations` above).
    if abs(rotation) > 1e-6:
        theta = np.radians(rotation)
        rot_m = np.array([[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]])

        r_c, c_c = nrows // 2, ncols // 2
        lattice_pivot = (centers_o[r_c, c_c] + centers_q[r_c, c_c]) / 2
        octas = (octas - lattice_pivot) @ rot_m.T + lattice_pivot
        squares = (squares - lattice_pivot) @ rot_m.T + lattice_pivot

    # Global projection curvature warping rule -- must actually go through warp_points (bends a
    # flat strip into a circular arc). The previous inline formula (theta = atan2(y,x) +
    # curvature*r) rotates each point by an amount proportional to its OWN distance from the
    # origin -- a logarithmic-spiral formula, not a circular bend -- see quad_lattice.py's comment
    # for the full diagnosis of the same bug there.
    anchor_offset = np.array([anchor_x, anchor_y])
    if curvature != 0:
        o_shape = octas.shape
        octas = warp_points(octas.reshape(-1, 2), curvature).reshape(o_shape)
        q_shape = squares.shape
        squares = warp_points(squares.reshape(-1, 2), curvature).reshape(q_shape)

    # Inject static anchor offsets
    octas += anchor_offset
    squares += anchor_offset

    # 6. INSTANTIATE GEOMETRIES (FAST C-LEVEL GEOS ENGINE INITIALIZATION)
    flat_octas_coords = octas.reshape(-1, 8, 2)
    flat_squares_coords = squares.reshape(-1, 4, 2)
    
    polys_octas = shapely.polygons(flat_octas_coords)
    polys_squares = shapely.polygons(flat_squares_coords)

    # Reassemble shapes to match your interleaved cell-by-cell indexing layout
    polys_octas_list = polys_octas.tolist()
    polys_squares_list = polys_squares.tolist()
    
    polys = []
    for idx in range(nrows * ncols):
        polys.append(polys_octas_list[idx])
        polys.append(polys_squares_list[idx])

    polys = apply_lattice_transforms(polys, scale_x, scale_y, skew_x, skew_y, buffer, scale_origin, skew_origin)

    # 7. VISUALIZATION AND PREVIEW RENDERING
    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        GeoSeries(polys).plot(figsize=(12, 12), cmap='viridis', edgecolor='black', alpha=0.6)
        plt.axis('equal')
        plt.show()
    
    # 8. DATA EXPORT STRUCTURING AND BOUNDING FORMATS
    if return_type == list or return_type == 'list':
        return [[polys[(r * ncols + c) * 2 : (r * ncols + c) * 2 + 2] for c in range(ncols)] for r in range(nrows)]
    if return_type == np.array or return_type == 'array':
        return np.array(polys).reshape(nrows, ncols, 2)
    
    return MultiPolygon(polys)


def create_octa_sq_border_uv(is_octa, ratio_h, ratio_v, wiggle, n_seg):
    """
    Erzeugt einen Inset-Rahmen. 
    ratio_h/v = 1.0 -> Volle Zelle (Kanten berühren sich)
    ratio_h/v = 0.5 -> Zelle schrumpft (Gitterstege werden breit)
    """
    num_pts = 8 if is_octa else 4
    # Wir nutzen die Symmetrie: ratio steuert die Skalierung der Ecken
    angles = np.linspace(0, 2*np.pi, num_pts, endpoint=False)
    
    # Skalierung der UV-Ecken (Zentrum ist 0.5, 0.5)
    corners = np.column_stack([
        0.5 + 0.5 * ratio_h * np.cos(angles),
        0.5 + 0.5 * ratio_v * np.sin(angles)
    ])
    
    res = []
    steps = n_seg + 2
    for i in range(num_pts):
        # Lineare Verbindung der Ecken (strikt gerade Kanten)
        edge = np.linspace(corners[i], corners[(i+1)%num_pts], steps)
        res.append(edge[:-1])
    
    ring = np.vstack(res)
    if wiggle > 0:
        ring += np.random.normal(0, wiggle * 0.02, ring.shape)
    return [ring]

def make_straight_stripe(start, end, mode, n_seg, w_amp):
    """Hilfsfunktion für gerade UV-Streifen."""
    t = np.linspace(0, 1, n_seg + 2)
    noise = np.random.normal(0, w_amp, len(t))
    if mode == 'h': # Horizontaler Streifen (verläuft entlang u)
        l = np.column_stack([t, np.full_like(t, start) + noise])
        r = np.column_stack([t[::-1], np.full_like(t, end) + noise[::-1]])
    else: # Vertikaler Streifen (verläuft entlang v)
        l = np.column_stack([np.full_like(t, start) + noise, t])
        r = np.column_stack([np.full_like(t, end) + noise[::-1], t[::-1]])
    return np.vstack([l, r])

# --- OPTIMIERTE HELFER ---

def transform_to_octosquare_cell_vec(points_uv, cell_params):
    """Mappt UV-Punkte auf Achtecke und Quadrate mit strikt geraden Kanten."""
    # Identifikation basierend auf dem 17-Werte-Array
    is_octa = abs(cell_params[8]) > 1e-9 
    num_pts = 8 if is_octa else 4
    
    f = cell_params[:num_pts*2].reshape(num_pts, 2)
    curv = cell_params[16]
    center = np.mean(f, axis=0)
    
    u, v = points_uv[:, 0], points_uv[:, 1]
    
    if num_pts == 4:
        # QUADRAT: Bilinear (perfekt gerade)
        p_bot = f[0] * (1-u)[:, None] + f[1] * u[:, None]
        p_top = f[3] * (1-u)[:, None] + f[2] * u[:, None]
        p_flat = p_bot * (1-v)[:, None] + p_top * v[:, None]
    else:
        # ACHTECK: Sektor-basierte lineare Abbildung
        du, dv = u - 0.5, v - 0.5
        angle = (np.arctan2(dv, du) + 2*np.pi) % (2*np.pi)
        
        # 1. Bestimme den Sektor (8 Sektoren à 45°)
        seg_size = 2 * np.pi / 8
        seg_idx = (angle // seg_size).astype(int) % 8
        alpha = (angle % seg_size) / seg_size
        
        # 2. Berechne die Distanz zum Rand eines regulären UV-Achtecks
        # Ein Einheits-Achteck hat im UV-Raum nicht überall Radius 0.5
        # Wir nutzen den Schnittpunkt des Strahls mit der Kante p1-p2
        p1_uv = np.array([0.5 + 0.5*np.cos(seg_idx*seg_size), 0.5 + 0.5*np.sin(seg_idx*seg_size)])
        p2_uv = np.array([0.5 + 0.5*np.cos((seg_idx+1)*seg_size), 0.5 + 0.5*np.sin((seg_idx+1)*seg_size)])
        
        # Strahl-Distanz-Korrektur (verhindert Kleeblatt-Look)
        # Wir berechnen, wie weit der UV-Punkt relativ zum UV-Rand entfernt ist
        dist_uv = np.sqrt(du**2 + dv**2)
        # Maximaler Radius in diesem spezifischen Winkel
        max_r_uv = 0.5 * np.cos(seg_size/2) / np.cos( (angle % seg_size) - seg_size/2 )
        t = np.clip(dist_uv / max_r_uv, 0, 1)
        
        # 3. Lineare Interpolation auf der Ziel-Kante
        target_p1, target_p2 = f[seg_idx], f[(seg_idx + 1) % 8]
        edge_pt = (1 - alpha)[:, None] * target_p1 + alpha[:, None] * target_p2
        
        p_flat = (1 - t)[:, None] * center + t[:, None] * edge_pt

    return warp_points(p_flat, curv)

def create_polygon_uv(num_sides, n_seg):
    """Erzeugt UV-Punkte für ein Polygon mit exakt geraden Kanten."""
    if num_sides == 4:
        # Perfektes Quadrat im UV-Raum
        corners = np.array([[0, 0], [1, 0], [1, 1], [0, 1]])
    elif num_sides == 8:
        # Perfektes Achteck (berechnet aus scale und step Verhältnis)
        # s_uv ist die relative Kantenlänge im 0..1 Raum
        s_uv = 1 / (1 + np.sqrt(2)) 
        h_uv = 0.5
        d_uv = s_uv / 2
        corners = np.array([
            [0.5-d_uv, 0], [0.5+d_uv, 0], [1, 0.5-d_uv], [1, 0.5+d_uv],
            [0.5+d_uv, 1], [0.5-d_uv, 1], [0, 0.5+d_uv], [0, 0.5-d_uv]
        ])
    else:
        # Fallback für andere n-Ecke via Kreis (dann aber mit Ecken-Fokus)
        angles = np.linspace(0, 2*np.pi, num_sides, endpoint=False)
        corners = np.column_stack([0.5 + 0.5 * np.cos(angles), 0.5 + 0.5 * np.sin(angles)])

    res = []
    for i in range(len(corners)):
        # LINEARE Interpolation zwischen den Ecken
        # n_seg sorgt für Punkte, die erst durch warp_point gebogen werden
        edge = np.linspace(corners[i], corners[(i+1)%len(corners)], n_seg + 2)
        res.append(edge[:-1])
    
    return np.vstack(res)

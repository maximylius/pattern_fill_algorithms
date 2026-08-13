import numpy as np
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
from .lattice_projections import warp_points, rotate_points, transform_to_cell, permute_lattice_vertices, get_shading_progress
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval
import numpy as np
from shapely.geometry import Polygon, MultiPolygon

# --- HELPER ---

def make_flow_stripe(start, end, mode, is_octa, ratio, n_seg, w_amp, flow_intensity=0.4):
    """
    Erzeugt einen UV-Streifen, der Quadrate organisch umfließt.
    flow_intensity: 0.0 = gerade durch, 0.5 = maximaler Split an den Rand.
    """
    t = np.linspace(0, 1, n_seg + 2)
    noise = np.random.normal(0, w_amp, len(t))
    
    # Der 'Push'-Faktor: Wie stark weicht die Linie im Quadrat aus?
    # Wir berechnen den Versatz basierend auf dem globalen Shading-Ratio
    push = (1.0 - ratio) * flow_intensity if not is_octa else 0.0
    
    def apply_flow(val):
        if is_octa: return val
        # Verschiebe die Linie weg vom Zentrum (0.5)
        # Linien oberhalb der Mitte rücken nach oben, unterhalb nach unten
        dist_to_mid = val - 0.5
        return val + np.sign(dist_to_mid) * push

    # Transformiere Start- und Endkante der Linie
    s_f, e_f = apply_flow(start), apply_flow(end)

    if mode == 'h':
        # Horizontaler Fluss: u läuft von 0->1, v wird 'gepusht'
        l = np.column_stack([t, np.full_like(t, s_f) + noise])
        r = np.column_stack([t[::-1], np.full_like(t, e_f) + noise[::-1]])
    else:
        # Vertikaler Fluss: v läuft von 0->1, u wird 'gepusht'
        l = np.column_stack([np.full_like(t, s_f) + noise, t])
        r = np.column_stack([np.full_like(t, e_f) + noise[::-1], t[::-1]])
        
    return np.vstack([l, r])

def create_octa_sq_flow_uv(n_h, n_v, ratio_h, ratio_v, is_octa, wiggle, n_seg):
    """
    Sammelt alle Flow-Stripes für eine Zelle.
    """
    stripes = []
    
    # Horizontale Linien
    if n_h > 0:
        steps = np.linspace(0, 1, n_h + 1)
        for i in range(n_h):
            mid = (steps[i] + steps[i+1]) / 2
            w = (steps[i+1] - steps[i]) * ratio_h
            # Wenn wir im Quadrat sind, splitten wir Linien, die das Zentrum kreuzen würden
            if not is_octa and abs(mid - 0.5) < 0.1:
                 # Hier splitten wir die Zentrallinie in zwei halbe Ströme
                 stripes.append(make_flow_stripe(mid-w/2, mid, 'h', is_octa, ratio_h, n_seg, wiggle))
                 stripes.append(make_flow_stripe(mid, mid+w/2, 'h', is_octa, ratio_h, n_seg, wiggle))
            else:
                 stripes.append(make_flow_stripe(mid-w/2, mid+w/2, 'h', is_octa, ratio_h, n_seg, wiggle))

    # Vertikale Linien (analog)
    if n_v > 0:
        steps = np.linspace(0, 1, n_v + 1)
        for i in range(n_v):
            mid = (steps[i] + steps[i+1]) / 2
            w = (steps[i+1] - steps[i]) * ratio_v
            stripes.append(make_flow_stripe(mid-w/2, mid+w/2, 'v', is_octa, ratio_v, n_seg, wiggle))

    return stripes if stripes else [create_polygon_uv(8 if is_octa else 4, n_seg)]

# --- HAUPTFUNKTION ---

@apply_on_params(resolveRandomizer)
def create_octa_sq_lattice(
    ncols: Annotated[int, Ge(1)] = 20,
    nrows: Annotated[int, Ge(1)] = 20,
    angles: List[float] = [0.0],
    angle_row: bool = True,
    progress: Annotated[List[float], Interval(ge=0, le=1)] = [1.0],
    scale: Annotated[float, Gt(0)] = 100.0,
    aspect_ratio: Annotated[float, Gt(0)] = 1.0,
    rotation: float = 0.0,
    curvature: float = 0.0,
    auto_curvature: bool = False,
    # Shading Parameter
    shading_widths: Tuple[float, float] = (1.0, 0.7),
    shading_origin: Tuple[float, float] = (0.0, 0.0),
    shading_repeat_h: Annotated[float, Gt(0)] = 1.0,
    shading_repeat_v: Annotated[float, Gt(0)] = 1.0,
    shading_mode: Literal['add', 'mul', 'max', 'min', 'mean'] = 'add', # Art der Wellen-Mischung
    shading_radial: bool = False,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x, applied after curvature/rotation"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y, applied after curvature/rotation"] = 0.,
    seed: int = None,
    return_type: Literal['list', 'array', 'MultiPolygon'] = 'MultiPolygon',
    plot:bool=False,
    ) -> MultiPolygon:
    
    
    
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))
    # 1. GEOMETRIE SETUP
    s_w, s_h = scale * aspect_ratio, scale
    step_w, step_h = s_w * (1 + np.sqrt(2)), s_h * (1 + np.sqrt(2))
    if auto_curvature: 
        curvature = (2 * np.pi) / (ncols * step_w)

    angs_rad = np.radians(cycle_list(angles, nrows if angle_row else ncols, np.array))
    prog_arr = cycle_list(progress, nrows * ncols, np.array)
    min_w, max_w = shading_widths

    # 2. ZENTREN-MESH
    rv, cv = np.mgrid[0:nrows, 0:ncols]
    shear_x = np.cumsum(np.tan(angs_rad) * step_h) - (np.tan(angs_rad) * step_h)
    c_o_x = cv * step_w + (shear_x[:, np.newaxis] if angle_row else 0)
    c_o_y = rv * step_h
    centers_o = np.stack([c_o_x, c_o_y], axis=-1)
    centers_q = centers_o + np.array([step_w / 2, step_h / 2])

    # 3. BASIS-OFFSETS
    o_off = np.array([
        [-s_w/2, -step_h/2], [s_w/2, -step_h/2], [step_w/2, -s_h/2], [step_w/2, s_h/2],
        [s_w/2, step_h/2], [-s_w/2, step_h/2], [-step_w/2, s_h/2], [-step_w/2, -s_h/2]
    ])
    q_off = np.array([[0, -s_h/np.sqrt(2)], [s_w/np.sqrt(2), 0], [0, s_h/np.sqrt(2)], [-s_w/np.sqrt(2), 0]])

    # 4. ZELLEN-GENERIERUNG
    polys = []
    anchor_offset = np.array([anchor_x, anchor_y])

    for r in range(nrows):
        for c in range(ncols):
            # 4.1 Progress-Berechnung basierend auf bool
            if shading_radial:
                # Elliptische Distanz
                r_rel = (r - shading_origin[0]) * shading_repeat_v
                c_rel = (c - shading_origin[1]) * shading_repeat_h
                diag = np.sqrt(nrows**2 + ncols**2)
                s_prog = (np.sqrt(r_rel**2 + c_rel**2) / diag) % 1.0
            else:
                # Lineare Mischung (H + V)
                p_h = get_shading_progress(r, c, nrows, ncols, 0.0, shading_origin, shading_repeat_h)
                p_v = get_shading_progress(r, c, nrows, ncols, 90.0, shading_origin, shading_repeat_v)

                if shading_mode == 'mul':   s_prog = p_h * p_v
                elif shading_mode == 'max': s_prog = max(p_h, p_v)
                elif shading_mode == 'min': s_prog = min(p_h, p_v)
                else:                       s_prog = (p_h + p_v) / 2 # 'add'

            current_ratio = min_w + (max_w - min_w) * s_prog
            p_val = prog_arr[r * ncols + c]

            for center, offsets, is_octa in [(centers_o[r,c], o_off, True), (centers_q[r,c], q_off, False)]:
                f = center + (offsets * current_ratio * p_val)
                if abs(rotation) > 1e-6:
                    f = rotate_points(f, np.radians(rotation), center)
                f_final = warp_points(f, curvature) + anchor_offset
                polys.append(Polygon(f_final))

    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        GeoSeries(polys).plot(cmap='viridis', edgecolor='black', alpha=0.6)
        plt.show()
    
    if return_type == list:
        return [[polys[(r * ncols + c) * 2:(r * ncols + c) * 2 + 2] for c in range(ncols)] for r in range(nrows)]
    if return_type == np.array:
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

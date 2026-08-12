import numpy as np

# --- 1. GLOBALE TRANSFORMATIONEN ---

def warp_points(pts, curvature):
    """
    Biegt flache Punkte auf einen Kreisbogen (Vektorisiert).
    pts: (N, 2) Array oder einzelner Punkt [x, y]
    """
    pts = np.atleast_2d(pts)
    if abs(curvature) < 1e-9: 
        return pts
    
    x, y = pts[:, 0], pts[:, 1]
    r_inv = 1 / curvature
    
    # Der x-Wert bestimmt den Winkel, der y-Wert den Radius-Offset
    angle = x * curvature
    radius = r_inv + y
    
    new_x = radius * np.sin(angle)
    new_y = radius * np.cos(angle) - r_inv
    return np.column_stack([new_x, new_y])

def rotate_points(pts, angle_rad, center=(0, 0)):
    """
    Rotiert Punkte um ein Zentrum (Vektorisiert).
    """
    pts = np.atleast_2d(pts)
    if abs(angle_rad) < 1e-9: 
        return pts
        
    c, s = np.cos(angle_rad), np.sin(angle_rad)
    rot_mat = np.array([[c, -s], [s, c]])
    
    # Verschieben -> Rotieren -> Zurückverschieben
    return (pts - center) @ rot_mat.T + center

def invert_warp(pts_world, curvature):
    """
    Hebt die Biegung auf (Welt-Raum -> Flacher Raum).
    """
    pts_world = np.atleast_2d(pts_world)
    if abs(curvature) < 1e-9: 
        return pts_world
        
    x, y = pts_world[:, 0], pts_world[:, 1]
    r_inv = 1 / curvature
    
    # Radius und Winkel aus kartesischen Koordinaten zurückrechnen
    # Wir addieren r_inv auf y, da das Zentrum des Kreises bei (0, -r_inv) liegt
    radius = np.sqrt(x**2 + (y + r_inv)**2)
    angle = np.arctan2(x, y + r_inv)
    
    return np.column_stack([angle / curvature, radius - r_inv])


# --- 2. INVERSE TRANSFORMATIONEN (Welt -> UV) ---
def get_uv_bilinear(pts_flat, f_coords):
    """Welt (Flach) -> UV für Vierecke via Newton-Iteration."""
    f = f_coords.reshape(4, 2)
    # A=BL, B=BR-BL, C=TL-BL, D=BL-BR+TR-TL
    A, B, C, D = f[0], f[1]-f[0], f[3]-f[0], f[0]-f[1]+f[2]-f[3]
    uv = np.full_like(pts_flat, 0.5)
    for _ in range(3): # Konvergiert extrem schnell
        u, v = uv[:, 0], uv[:, 1]
        res = A + np.outer(u, B) + np.outer(v, C) + np.outer(u*v, D) - pts_flat
        fu, fv = B + np.outer(v, D), C + np.outer(u, D)
        det = fu[:, 0] * fv[:, 1] - fu[:, 1] * fv[:, 0]
        uv[:, 0] -= (res[:, 0] * fv[:, 1] - res[:, 1] * fv[:, 0]) / det
        uv[:, 1] -= (fu[:, 0] * res[:, 1] - fu[:, 1] * res[:, 0]) / det
    return np.clip(uv, 0, 1)

def get_uv_radial(pts_flat, p_coords):
    """Welt (Flach) -> UV für n-Ecke (Hex, Pentagon, Triangle)."""
    f = p_coords.reshape(-1, 2)
    center = np.mean(f, axis=0)
    d_pts = pts_flat - center
    dist = np.linalg.norm(d_pts, axis=1)
    angles = (np.arctan2(d_pts[:, 1], d_pts[:, 0]) + 2*np.pi) % (2*np.pi)
    
    num_sides = len(f)
    seg_size = 2 * np.pi / num_sides
    seg_idx = (angles // seg_size).astype(int)
    
    uv_res = np.empty_like(pts_flat)
    for i in range(num_sides):
        mask = (seg_idx == i)
        if not np.any(mask): continue
        # Max-Radius an Kante finden (Linear-Interp zwischen Ecken)
        rel_a = (angles[mask] % seg_size) / seg_size
        r1, r2 = np.linalg.norm(f[i]-center), np.linalg.norm(f[(i+1)%num_sides]-center)
        norm_r = (dist[mask] / ((1-rel_a)*r1 + rel_a*r2)) * 0.5
        uv_res[mask, 0] = 0.5 + norm_r * np.cos(angles[mask])
        uv_res[mask, 1] = 0.5 + norm_r * np.sin(angles[mask])
    return np.clip(uv_res, 0, 1)


def transform_to_cell(points, target_params, origin_params=None, preserve_rot=False):
    """
    Holistische Transformation für alle Gittertypen (Quad, Hex, etc.).
    
    points: (N, 2) Array (UV oder Welt-Koordinaten)
    target_params: Parameter der Zielzelle [x1, y1, ..., xn, yn, curvature]
    origin_params: (Optional) Parameter der Ursprungszelle für Reprojektion
    preserve_rot: Wenn True, wird die Orientierung des Inhalts an der Zelle ausgerichtet
    """
    points = np.atleast_2d(points)
    target_params
    # --- 1. NORMALISIERUNG IN DEN UV-RAUM (0-1) ---
    if origin_params is not None:
        curv_orig = origin_params[-1]
        # Welt -> Flach
        pts_flat = invert_warp(points, curv_orig)
        # Flach -> UV
        if len(origin_params) == 9:
            points_uv = get_uv_bilinear(pts_flat, origin_params[:8])
        else:
            points_uv = get_uv_radial(pts_flat, origin_params[:-1])
    else:
        points_uv = points

    # --- 2. OPTIONAL: ROTATION IM UV-RAUM ANPASSEN ---
    if preserve_rot:
        f_coords = target_params[:-1].reshape(-1, 2)
        # Winkel der Basis-Kante (Punkt 0 zu Punkt 1) berechnen
        edge_vec = f_coords[1] - f_coords[0]
        angle = np.arctan2(edge_vec[1], edge_vec[0])
        
        c, s = np.cos(angle), np.sin(angle)
        rot_mat = np.array([[c, -s], [s, c]])
        # Rotation um das UV-Zentrum (0.5, 0.5)
        points_uv = (points_uv - 0.5) @ rot_mat.T + 0.5

    # --- 3. UV -> ZIEL-WELT (FLACH) ---
    L_target = len(target_params)
    curv_target = target_params[-1]
    f_target = target_params[:-1].reshape(-1, 2)
    
    u, v = points_uv[:, 0], points_uv[:, 1]

    if L_target == 9:
        # Hochpräzises Bilineares Mapping für Quads
        f = f_target
        p_bot = f[0] * (1-u)[:, None] + f[1] * u[:, None]
        p_top = f[3] * (1-u)[:, None] + f[2] * u[:, None]
        p_flat = p_bot * (1-v)[:, None] + p_top * v[:, None]
    else:
        # Radiales Mapping für n-Ecke
        center = np.mean(f_target, axis=0)
        du, dv = u - 0.5, v - 0.5
        dist = np.sqrt(du**2 + dv**2) * 2
        angle = (np.arctan2(dv, du) + 2*np.pi) % (2*np.pi)
        
        num_sides = len(f_target)
        seg_size = 2 * np.pi / num_sides
        s_idx = (angle // seg_size).astype(int)
        
        p_flat = np.zeros_like(points_uv)
        for i in range(num_sides):
            m = (s_idx == i)
            if not np.any(m): continue
            alpha = (angle[m] % seg_size) / seg_size
            edge_pt = (1-alpha)[:, None] * f_target[i] + alpha[:, None] * f_target[(i+1)%num_sides]
            p_flat[m] = (1-dist[m])[:, None] * center + dist[m][:, None] * edge_pt

    # --- 4. FINALES WARPING (BIEGUNG) ---
    # Nutzt die vektorisierte warp_points von oben
    return warp_points(p_flat, curv_target)

# --- 4. HELPER: CENTROIDS ---
def get_lattice_centroids(params):
    """Gibt die Mittelpunkte aller Zellen zurück."""
    mid_uv = np.array([[0.5, 0.5]])
    return np.array([transform_to_cell(mid_uv, p)[0] for p in params])

def permute_lattice_vertices(grid_nodes, iterations, weight_range, nrows, ncols):
    for _ in range(iterations):
        # Zufallswerte für alle inneren Knoten gleichzeitig
        a = np.random.uniform(*weight_range, size=(nrows-1, ncols-1, 1))
        b = np.random.uniform(*weight_range, size=(nrows-1, ncols-1, 1))
        
        # Vektorisierte Mittelwertbildung (Slicing)
        h_interp = grid_nodes[1:-1, :-2] * a + grid_nodes[1:-1, 2:] * (1 - a)
        v_interp = grid_nodes[:-2, 1:-1] * b + grid_nodes[2:, 1:-1] * (1 - b)
        
        grid_nodes[1:-1, 1:-1] = (h_interp + v_interp) / 2
    return grid_nodes

# --- SHADING & WIGGLE ---

def get_shading_progress(r, c, nrows, ncols, stype, origin, repeat):
    # Schutz vor Division durch Null
    if abs(repeat) < 1e-9: return 0.0
    
    # Koordinaten relativ zum Ursprung (origin ist Tuple)
    r_rel, c_rel = r - origin[0], c - origin[1]
    
    if stype == 'radial':
        dist = np.sqrt(r_rel**2 + c_rel**2)
        # repeat = Radius eines vollen Zyklus in Zellen-Einheiten
        return (dist / repeat) % 1.0
    
    else:
        angle_rad = np.radians(stype)
        # Projektion auf den Richtungsvektor
        proj = c_rel * np.cos(angle_rad) + r_rel * np.sin(angle_rad)
        
        # repeat = Anzahl der Zellen für einen vollen Zyklus
        # Jetzt bedeutet repeat=10: Alle 10 Spalten/Zeilen ein voller Verlauf
        return (proj / repeat) % 1.0




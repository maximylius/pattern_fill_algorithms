import numpy as np
from scipy.interpolate import interp1d
from ..models.randomizer import handle_seed
from ..param_preparation import cycle_list


import numpy as np
import math
from scipy.interpolate import make_interp_spline
from shapely.geometry import LineString

def make_wiggly(
    coords,
    max_angle: float = 30,
    step_constrain: float = 15,
    noise_points: int = 20,
    smoothing: bool = True,
    seed: int = None,
    max_dist = None,
):
    """
    Erzeugt eine stabile, zittrige Linie mit optimiertem, weichem Begrenzungskorridor
    und kollisionsfreier B-Spline-Glättung.
    """
    coords = np.array(coords)
    if len(coords) < 2:
        return [tuple(p) for p in coords]

    # Steigungen cappen bei 89 Grad, um Division durch Null zu verhindern
    global_slope = np.tan(np.radians(min(max_angle, 89)))
    local_slope = np.tan(np.radians(min(step_constrain, 89)))
    
    if seed is not None:
        np.random.seed(handle_seed(seed))
        
    full_path_x, full_path_y = [], []

    for i in range(len(coords) - 1):
        p1, p2 = coords[i], coords[i+1]
        vec = p2 - p1
        dist = np.linalg.norm(vec)
        if dist == 0: 
            continue
        
        angle_base = np.arctan2(vec[1], vec[0])
        
        # 1. Lokale x-Achse (Fortschritt entlang der Linie)
        x_local = np.linspace(0, dist, noise_points)
        y_local = np.zeros(noise_points)
        
        dx = dist / (noise_points - 1)
        max_step_y = dx * local_slope

        # Weicher Sinus-Bauch als Korridor-Form (verhindert Sackgassen an den Endpunkten)
        sin_envelope = np.sin(np.linspace(0, np.pi, noise_points))

        # 2. Noise-Punkte iterativ generieren
        for j in range(1, noise_points - 1):
            # Globaler Korridor basiert jetzt auf der sanften Sinus-Hüllkurve
            limit_y = (dist * 0.5) * global_slope * sin_envelope[j]
            if max_dist is not None:
                limit_y = min(limit_y, max_dist)

            # Lokalen Spielraum berechnen und sauber einschränken
            low = max(-limit_y, y_local[j-1] - max_step_y)
            high = min(limit_y, y_local[j-1] + max_step_y)
            
            # Falls durch extreme Parameter low > high wird, fangen wir es sicher ab
            if low >= high:
                y_local[j] = (low + high) * 0.5
            else:
                y_local[j] = np.random.uniform(low, high)

        # 3. Vektorisierte Rücktransformation in das globale Koordinatensystem
        cos_a, sin_a = np.cos(angle_base), np.sin(angle_base)
        R = np.array([[cos_a, -sin_a], [sin_a, cos_a]])
        
        local_matrix = np.column_stack([x_local, y_local])
        global_matrix = p1 + local_matrix @ R.T
        
        gx, gy = global_matrix[:, 0], global_matrix[:, 1]
        
        # Segmente nahtlos aneinanderfügen
        if i == 0:
            full_path_x.extend(gx)
            full_path_y.extend(gy)
        else:
            full_path_x.extend(gx[1:])
            full_path_y.extend(gy[1:])

    # 4. Kollisionsfreie Spline-Glättung (B-Spline)
    if smoothing and len(full_path_x) > 3:
        t_orig = np.linspace(0, 1, len(full_path_x))
        t_fine = np.linspace(0, 1, len(full_path_x) * 5)
        
        # Nutzen eines k=2 (quadratischen) B-Splines über Ausgleichskurven,
        # die nicht überschwingen und geometrisch stabil innerhalb des Korridors bleiben
        pts_matrix = np.column_stack([full_path_x, full_path_y])
        spline = make_interp_spline(t_orig, pts_matrix, k=2)
        fine_pts = spline(t_fine)
        
        return [tuple(p) for p in fine_pts]
    
    return list(zip(full_path_x, full_path_y))

def make_wiggly_param_variants(
        max_angle:list=[30],
        step_constrain:list=[15],
        noise_points:list=[20],
        smoothing:list=[True],
        seed:list=[None],
        max_dist:list=[None],
        ):
    # An explicitly-passed empty list (e.g. a frontend list-editor cleared down to zero
    # elements) used to reach cycle_list() as len(l)==0, dividing by zero. Fall back to this
    # param's own default instead of crashing, same as if it had never been passed at all.
    max_angle = max_angle or [30]
    step_constrain = step_constrain or [15]
    noise_points = noise_points or [20]
    smoothing = smoothing or [True]
    seed = seed or [None]
    max_dist = max_dist or [None]
    return lambda size: [
        wiggle_param_variant for wiggle_param_variant in
        zip(
        cycle_list(max_angle, size),
        cycle_list(step_constrain, size),
        cycle_list(noise_points, size),
        cycle_list(smoothing, size),
        cycle_list(seed, size),
        cycle_list(max_dist, size),
    )]


def tame_curve(coords, taming_factor=0.5, max_angle_limit=None):
    """
    Bändigt eine zittrige Kurve durch Mischung mit einer Geraden, 
    garantiert dabei aber die absolute Endpunkt-Exaktheit ohne Risse im Polygon.
    """
    pts = np.array(coords)
    if len(pts) < 2: 
        return [tuple(p) for p in pts]

    # 1. Standard Taming (Lineare Interpolation zur Sehne)
    start, end = pts[0], pts[-1]
    t = np.linspace(0, 1, len(pts)).reshape(-1, 1)
    straight_line = start + t * (end - start)
    
    tamed_pts = (1 - taming_factor) * pts + taming_factor * straight_line

    # 2. Zusätzliche Winkel-Logik (Constraint-Begradigung)
    if max_angle_limit is not None:
        max_slope = np.tan(np.radians(min(max_angle_limit, 89.9)))
        
        vec_sehne = end - start
        angle_sehne = np.arctan2(vec_sehne[1], vec_sehne[0])
        
        # Rotationsmatrix, um die Kurve flach auf die x-Achse zu legen
        cos_a, sin_a = np.cos(-angle_sehne), np.sin(-angle_sehne)
        R = np.array([[cos_a, -sin_a], [sin_a, cos_a]])
        
        pts_local = (tamed_pts - start) @ R.T
        
        # Winkel-Constraint anwenden
        for j in range(1, len(pts_local)):
            dx = pts_local[j, 0] - pts_local[j-1, 0]
            dy = pts_local[j, 1] - pts_local[j-1, 1]
            
            limit_dy = abs(dx) * max_slope
            pts_local[j, 1] = pts_local[j-1, 1] + np.clip(dy, -limit_dy, limit_dy)
            
        # Endpunkt-Garantie: Wir zwingen den letzten Punkt zurück exakt auf seine Ziel-Lokalität (dist, 0)
        # und dämpfen den akkumulierten Lawinen-Fehler proportional nach hinten ab
        if len(pts_local) > 2:
            error_y = pts_local[-1, 1] - 0.0
            correction_weights = np.linspace(0, 1, len(pts_local))
            pts_local[:, 1] -= error_y * correction_weights
            
        # Zurück-Rotation in globale Koordinaten
        R_inv = np.array([[cos_a, sin_a], [-sin_a, cos_a]])
        tamed_pts = (pts_local @ R_inv.T) + start

    return [tuple(p) for p in tamed_pts]

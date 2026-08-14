import numpy as np
from scipy.interpolate import interp1d
from ..models.randomizer import handle_seed

def make_wiggly(
        coords,
        max_angle:float=30,
        step_constrain:float=15,
        noise_points:int=20,
        smoothing:bool=True,
        seed:int=None,
        max_dist=None,
        ):
    """
    Erzeugt eine zittrige Linie mit strikten Winkel-Vorgaben.
    
    :param coords: Liste von (x, y) Stützpunkten.
    :param max_angle: Globaler max. Winkel (Abweichung von der direkten Verbindung).
    :param step_constrain: Lokaler max. Winkel (Abweichung zwischen zwei Noise-Punkten).
    :param noise_points: Anzahl der generierten Rausch-Punkte pro Segment.
    :param smoothing: Wenn True, wird die eckige Linie in eine glatte Kurve verwandelt.
    """
    coords = np.array(coords)
    full_path_x, full_path_y = [], []

    # Tangens für die Umrechnung von Winkel in Steigung/Amplitude
    # Wir cappen bei 89 Grad, um Division durch Null (unendlich) zu vermeiden
    global_slope = np.tan(np.radians(min(max_angle, 89)))
    local_slope = np.tan(np.radians(min(step_constrain, 89)))
    if seed is not None:
        np.random.seed(handle_seed(seed))
    for i in range(len(coords) - 1):
        p1, p2 = coords[i], coords[i+1]
        vec = p2 - p1
        dist = np.linalg.norm(vec)
        if dist == 0: continue
        
        angle_base = np.arctan2(vec[1], vec[0])
        
        # 1. Lokale x-Achse (Fortschritt entlang der Linie)
        x_local = np.linspace(0, dist, noise_points)
        y_local = np.zeros(noise_points)
        
        # Schrittweite für lokale Winkelbeschränkung
        dx = dist / (noise_points - 1)
        max_step_y = dx * local_slope

        # 2. Noise-Punkte generieren (Iterativ für step_constrain)
        for j in range(1, noise_points - 1):
            # Globaler Korridor (Zelt-Form: wird zur Mitte hin breiter)
            limit_y = min(x_local[j], dist - x_local[j]) * global_slope
            if max_dist is not None:
                limit_y = min(limit_y, max_dist)

            # Lokaler Spielraum basierend auf dem vorherigen Punkt
            low = max(-limit_y, y_local[j-1] - max_step_y)
            high = min(limit_y, y_local[j-1] + max_step_y)
            
            y_local[j] = np.random.uniform(low, high)

        # 3. Rücktransformation in das globale Koordinatensystem
        cos_a, sin_a = np.cos(angle_base), np.sin(angle_base)
        gx = p1[0] + x_local * cos_a - y_local * sin_a
        gy = p1[1] + x_local * sin_a + y_local * cos_a
        
        # Segmente zusammenfügen (Vermeidung von Doppelpunkten am Übergang)
        if i == 0:
            full_path_x.extend(gx)
            full_path_y.extend(gy)
        else:
            full_path_x.extend(gx[1:])
            full_path_y.extend(gy[1:])

    # 4. Spline-Glättung (Interpolation)
    if smoothing and len(full_path_x) > 3:
        t_orig = np.linspace(0, 1, len(full_path_x))
        t_fine = np.linspace(0, 1, len(full_path_x) * 5) # Höhere Auflösung
        
        # 'quadratic' erhält die Form besser als 'cubic' bei engen Constraints
        fx = interp1d(t_orig, full_path_x, kind='quadratic')
        fy = interp1d(t_orig, full_path_y, kind='quadratic')
        
        return list(zip(fx(t_fine), fy(t_fine)))
    
    return list(zip(full_path_x, full_path_y))

from ..param_preparation import cycle_list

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
    Bändigt eine zittrige Kurve durch Mischung mit einer Geraden 
    und/oder Begrenzung der Segmentwinkel.
    
    :param coords: Liste von (x, y) Koordinaten.
    :param taming_factor: 0.0 (Original) bis 1.0 (perfekte Gerade).
    :param max_angle_limit: Optionaler Winkel in Grad. Segmente, die steiler sind 
                            als dieser Winkel (relativ zur Sehne), werden gekappt.
    """
    pts = np.array(coords)
    if len(pts) < 2: return pts

    # 1. Standard Taming (Lineare Interpolation zur Sehne)
    start, end = pts[0], pts[-1]
    t = np.linspace(0, 1, len(pts)).reshape(-1, 1)
    straight_line = start + t * (end - start)
    
    # Mix zwischen Original und Ideallinie
    tamed_pts = (1 - taming_factor) * pts + taming_factor * straight_line

    # 2. Zusätzliche Winkel-Logik (Constraint-Begradigung)
    if max_angle_limit is not None:
        max_slope = np.tan(np.radians(min(max_angle_limit, 89.9)))
        
        # Lokales System: x-Achse ist die Sehne
        vec_sehne = end - start
        dist_sehne = np.linalg.norm(vec_sehne)
        angle_sehne = np.arctan2(vec_sehne[1], vec_sehne[0])
        
        # Rotationsmatrix, um die Kurve flach auf die x-Achse zu legen
        cos_a, sin_a = np.cos(-angle_sehne), np.sin(-angle_sehne)
        R = np.array([[cos_a, -sin_a], [sin_a, cos_a]])
        
        # Punkte rotieren und verschieben (Start auf 0,0)
        pts_local = (tamed_pts - start) @ R.T
        
        # Winkel-Constraint anwenden:
        # Die y-Abweichung darf nicht steiler wachsen als max_slope relativ zu x
        for j in range(1, len(pts_local)):
            dx = pts_local[j, 0] - pts_local[j-1, 0]
            dy = pts_local[j, 1] - pts_local[j-1, 1]
            
            # Wenn das Segment zu steil ist, kappen wir y
            limit_dy = abs(dx) * max_slope
            pts_local[j, 1] = pts_local[j-1, 1] + np.clip(dy, -limit_dy, limit_dy)
            
        # Zurück-Rotation in globale Koordinaten
        R_inv = np.array([[cos_a, sin_a], [-sin_a, cos_a]])
        tamed_pts = (pts_local @ R_inv.T) + start

    return [tuple(p) for p in tamed_pts]


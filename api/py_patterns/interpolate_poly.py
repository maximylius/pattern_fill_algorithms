import numpy as np
from shapely import ops
from math import pi
from shapely.geometry import Polygon, LinearRing, MultiPolygon
from .models.randomizer import resolveRandomizer
from .param_preparation import apply_on_params
import numpy as np
from shapely.geometry import Polygon, LinearRing
from typing import Union, List, Any, Callable, Literal

def remove_collinear_points_np(coords: np.ndarray, tolerance: float = 1e-9) -> np.ndarray:
    """Entfernt kollineare Punkte aus einem Nx2 NumPy-Array."""
    if len(coords) < 4:
        return coords

    # Wir betrachten nur die Punkte ohne den schließenden Endpunkt
    pts = coords[:-1]
    
    # Vektorisierte Berechnung des Kreuzprodukts (Flächeninhalt)
    # p_prev: roll um +1, p_next: roll um -1
    p_prev = np.roll(pts, 1, axis=0)
    p_next = np.roll(pts, -1, axis=0)
    
    # (x2-x1)*(y3-y2) - (y2-y1)*(x3-x2)
    area = np.abs((pts[:, 0] - p_prev[:, 0]) * (p_next[:, 1] - pts[:, 1]) - 
                  (pts[:, 1] - p_prev[:, 1]) * (p_next[:, 0] - pts[:, 0]))
    
    # Maske für Punkte, die keine Linie bilden
    mask = area > tolerance
    
    # Falls zu viele Punkte gelöscht würden, Original behalten
    if np.count_nonzero(mask) < 3:
        return coords
        
    cleaned = pts[mask]
    # Ring wieder schließen
    return np.vstack([cleaned, cleaned[0]])

def remove_collinear_points(poly: Polygon, tolerance: float = 1e-9) -> Polygon:
    """Säubert ein Shapely-Polygon mithilfe von NumPy-Vektorisierung."""
    
    def process_ring(ring):
        return remove_collinear_points_np(np.array(ring.coords), tolerance)

    new_ext = process_ring(poly.exterior)
    new_holes = [process_ring(h) for h in poly.interiors]
    
    return Polygon(shell=new_ext, holes=new_holes)


def densify_polygon(poly: Polygon, points_per_segment: int = 1, sparse_bias: bool = True, remove_collinear_first: bool = True) -> Polygon:
    """
    Fügt eine feste Anzahl an Punkten zwischen jedem bestehenden Eckpunkt ein.

    :param poly: Das zu verfeinernde Shapely Polygon.
    :param points_per_segment: Anzahl der neuen Punkte pro vorhandener Kante.
    :param sparse_bias: Wenn True, densifiziere stärker in Bereichen mit großen Abständen zwischen Punkten.
    :param remove_collinear_first: Wenn True, entferne exakt kollineare Punkte vor Densifizierung (schneller).
    """
    if points_per_segment < 1:
        return poly

    # Optionale Vorverarbeitung
    if remove_collinear_first:
        poly = remove_collinear_points(poly, tolerance=0.0)

    def _densify_ring(ring: LinearRing) -> list:
        coords = list(ring.coords)
        if len(coords) < 3:
            return coords

        new_coords = []

        # Berechne Kantenlängen für Sparse-Bias
        edge_lengths = []
        if sparse_bias:
            for i in range(len(coords) - 1):
                p1 = np.array(coords[i])
                p2 = np.array(coords[i+1])
                edge_lengths.append(np.linalg.norm(p2 - p1))
            median_length = np.median(edge_lengths) if edge_lengths else 1.0

        for i in range(len(coords) - 1):
            p1 = np.array(coords[i])
            p2 = np.array(coords[i+1])

            # Füge den Startpunkt des Segments hinzu
            new_coords.append(tuple(p1))

            # Berechne Punkt-Anzahl basierend auf Sparsity
            if sparse_bias and median_length > 0:
                sparsity_factor = max(1.0, edge_lengths[i] / median_length)
                pps = max(1, int(np.round(points_per_segment * sparsity_factor)))
            else:
                pps = points_per_segment

            # Berechne die Zwischenpunkte (linear interpoliert)
            for j in range(1, pps + 1):
                fraction = j / (pps + 1)
                interp_point = p1 + fraction * (p2 - p1)
                new_coords.append(tuple(interp_point))

        # Schließe den Ring mit dem letzten Originalpunkt
        new_coords.append(coords[-1])
        return new_coords

    # 1. Exterior verarbeiten
    new_exterior = _densify_ring(poly.exterior)

    # 2. Alle Interiors (Löcher) verarbeiten
    new_interiors = [_densify_ring(hole) for hole in poly.interiors]

    return Polygon(shell=new_exterior, holes=new_interiors)


def densify_smart(
    poly: Polygon,
    iterations: int = 3,
    curvature_influence: float = 0.5,
    sharp_corner_threshold: float = 45.0,
    sparse_bias: bool = True,
    remove_collinear_first: bool = True
) -> Polygon:
    """
    Verfeinert ein Polygon und rundet Kurven, während scharfe Ecken erhalten bleiben.

    :param iterations: Wie oft der Rundungsalgorithmus läuft (höher = glatter).
    :param curvature_influence: 0.0 (eckig) bis 1.0 (maximal gerundet).
    :param sharp_corner_threshold: Winkel in Grad. Ecken, die spitzer sind als dieser
                                   Wert, bleiben hart (z.B. 90° bei Quadraten).
    :param sparse_bias: Wenn True, erhöhe curvature_influence lokal in Bereichen mit großen Abständen.
    :param remove_collinear_first: Wenn True, entferne exakt kollineare Punkte vor Verarbeitung.
    """

    # Optionale Vorverarbeitung
    if remove_collinear_first:
        poly = remove_collinear_points(poly, tolerance=0.0)

    def get_angle(p1, p2, p3):
        # Berechnet den Innenwinkel an Punkt p2
        v1 = np.array(p1) - np.array(p2)
        v2 = np.array(p3) - np.array(p2)
        norm1, norm2 = np.linalg.norm(v1), np.linalg.norm(v2)
        if norm1 == 0 or norm2 == 0: return 180
        cos_theta = np.dot(v1, v2) / (norm1 * norm2)
        return np.degrees(np.arccos(np.clip(cos_theta, -1.0, 1.0)))

    def _process_ring(ring: LinearRing):
        coords = list(ring.coords)
        if coords[0] == coords[-1]: coords = coords[:-1] # Ring öffnen

        current_coords = [np.array(c) for c in coords]
        n_orig = len(current_coords)

        # Berechne Kantenlängen für Sparse-Bias
        edge_lengths = None
        if sparse_bias and n_orig > 2:
            edge_lengths = []
            for i in range(n_orig):
                p1 = current_coords[i]
                p2 = current_coords[(i+1) % n_orig]
                edge_lengths.append(np.linalg.norm(p2 - p1))
            median_length = np.median(edge_lengths) if edge_lengths else 1.0

        for iter_num in range(iterations):
            next_coords = []
            n = len(current_coords)

            for i in range(n):
                p_prev = current_coords[i-1]
                p_curr = current_coords[i]
                p_next = current_coords[(i+1) % n]

                # Prüfe, ob die aktuelle Ecke "scharf" ist
                angle = get_angle(p_prev, p_curr, p_next)

                if angle < sharp_corner_threshold:
                    # Ecke ist zu scharf -> Punkt hart beibehalten
                    next_coords.append(p_curr)
                else:
                    # Chaikin-Schnitt mit sparsity-adaptivem curvature_influence
                    local_influence = curvature_influence

                    # Im ersten Durchgang: Sparse-Bias basierend auf ursprünglichen Kantenlängen
                    if sparse_bias and edge_lengths and iter_num == 0:
                        # Finde die "ursprüngliche" Kante nahe bei (p_prev, p_curr)
                        # Für Iterationen >0 ist dies nicht trivial, also nur im 1. Durchgang
                        if i < n_orig:
                            sparsity_factor = max(1.0, edge_lengths[i] / median_length)
                            local_influence = min(1.0, curvature_influence * sparsity_factor)

                    q = p_curr + (p_prev - p_curr) * (0.25 * local_influence)
                    r = p_curr + (p_next - p_curr) * (0.25 * local_influence)
                    next_coords.append(q)
                    next_coords.append(r)

            current_coords = next_coords

        return [tuple(c) for c in current_coords] + [tuple(current_coords[0])]

    new_ext = _process_ring(poly.exterior)
    new_ints = [_process_ring(hole) for hole in poly.interiors]

    return Polygon(shell=new_ext, holes=new_ints)


@apply_on_params(resolveRandomizer)
def generate_skeleton_guess(
    body,
    progress: float = 0.15,
    hole_bias: float = 1.0,
    join_style:Literal['round', 1, 'mitre', 2, 'bevel', 3]='mitre',
    mitre_limit: float = 5.0,
    resolution: int = 16,
    simplify_tolerance: float = 0.001,
    dist_factor: float = 0.9999,
):
    if isinstance(body, (list, tuple)):
        body = ops.unary_union([g for item in body for g in (item.geoms if isinstance(item, MultiPolygon) else [item])])
    elif isinstance(body, MultiPolygon):
        body = ops.unary_union(body)
    if body is None or body.is_empty:
        return body
    if progress >= 1.0: return body

    # 1. Bestimme die maximale Wandstärke (Incircle Radius des GESAMTEN Bodys)
    def _find_max_radius(poly):
        low, high = 0.0, np.sqrt(poly.area)
        for _ in range(15):
            mid = (low + high) / 2
            # Hier prüfen wir den Body inkl. Löchern!
            if poly.buffer(-mid).is_empty: high = mid
            else: low = mid
        return low

    max_wall_thickness = _find_max_radius(body)
    
    # 2. Erosion berechnen (Abstand vom Rand zur Skelett-Linie)
    # Bei progress=0 schrumpfen wir um fast die gesamte Wandstärke
    
    skeleton_area = 0
    it=0
    while skeleton_area <= 0:

        # 3. Den Body von beiden Seiten "einschnüren"
        # A: Von außen nach innen (Erosion)
        dist = max_wall_thickness * (1.0 - progress) * dist_factor
        skeleton = body.buffer(-dist, join_style=join_style, mitre_limit=mitre_limit)
        
        # B: Optionaler hole_bias (lässt Löcher schneller/langsamer expandieren)
        if abs(hole_bias - 1.0) > 0.001:
            # Falls gewünscht, manipulieren wir die Löcher separat nach der Erosion
            # (Komplexere Logik für feine Kontrolle über Loch-Dominanz)
            pass

        # 4. Falls das Ergebnis durch die Erosion in Teile zerfällt, behalten wir alles (MultiPolygon)
        skeleton_area = skeleton.area
        dist_factor = max(dist_factor-0.01, dist_factor*0.99)
        it+=1
    if type(skeleton) != type(body):
        if isinstance(skeleton, MultiPolygon):
            # Wir blähen die Teile minimal auf, um Lücken zu schließen, 
            # und schrumpfen sie wieder (Morphological Closing)
            gap_filler = max_wall_thickness * 0.05
            skeleton = skeleton.buffer(gap_filler).buffer(-gap_filler)
        skeleton_pre_densify = skeleton
        body_densified = body
        densify_iterations = [1,2,4,8,16,32,64,128][::-1]
        while type(skeleton) != type(body) and len(densify_iterations)>0:
            skeleton = densify_polygon(body_densified, densify_iterations.pop()).buffer(-dist, join_style=join_style, mitre_limit=mitre_limit)
            skeleton = skeleton.buffer(gap_filler).buffer(-gap_filler)
        print("it",it, "dist_factor",dist_factor, "densify_iteration", 2**(7-len(densify_iterations)))
        if type(skeleton) != type(body):
            if (
                abs(len(skeleton_pre_densify.geoms) if hasattr(skeleton_pre_densify,'geoms') else 1 - len(body.geoms) if hasattr(body,'geoms') else 1) <= 
                abs(len(skeleton.geoms) if hasattr(skeleton,'geoms') else 1 - len(body.geoms) if hasattr(body,'geoms') else 1) 
            ):
                skeleton = skeleton_pre_densify
                print("Using pre-densify skeleton", len(skeleton_pre_densify.geoms) if hasattr(skeleton_pre_densify,'geoms') else None,len(skeleton.geoms) if hasattr(skeleton,'geoms') else None)
    return skeleton.simplify(simplify_tolerance, preserve_topology=True)


@apply_on_params(resolveRandomizer)
def interpolate_poly(
        body: Polygon, 
        skeleton: Polygon, 
        progress: float = 1.0, 
        join_style: int = 2, 
        ext_easing = [lambda x: x, lambda x: x][0], 
        int_easing = [lambda x: x, lambda x: x/0.7][0],
        ext_max:float=None,
        int_max:float=None,
        silent:bool=False
        ):
    """
    Saturiert skeleton zu body mit getrennter Behandlung von Außenhülle und Löchern.
    
    :param hole_speed: Multiplikator für die Geschwindigkeit der Loch-Konvergenz.
                       1.0 = beide erreichen gleichzeitig das Ziel (body).
    """
    if progress == 1.0: return body
    if progress == 0.0: return skeleton

    # --- 1. TRANSFORMATION DER AUSSENHÜLLE (SHELL) ---
    body_shell = Polygon(body.exterior)
    skel_shell = Polygon(skeleton.exterior)
    
    dist_shell = body_shell.hausdorff_distance(skel_shell)
    if ext_max is None:
        ext_max = 1.0
        it=0
        min_shell_dist_for_share099 = 0.0001 * min((p.area/pi)**.5, p.boundary.length/(2*pi))
        while skel_shell.buffer(0.99 * dist_shell * ext_max, join_style=join_style).intersection(body_shell).union(skel_shell).exterior.hausdorff_distance(body_shell) < min_shell_dist_for_share099:
            it+=1
            ext_max = max(ext_max-0.01, ext_max*0.9)
    exterior_distance = ext_max * dist_shell
    if not silent:
        print("it",it,"ext_max",ext_max)
    # Wachsen nach außen
    new_shell_poly = skel_shell.buffer(exterior_distance * ext_easing(progress), join_style=join_style)
    # Begrenzung durch das Ziel-Body
    final_shell = new_shell_poly.intersection(body_shell).union(skel_shell).exterior

    # --- 2. TRANSFORMATION DER LÖCHER (INTERIORS) ---
    final_holes = []
    
    # Wir nehmen an, dass die Löcher korrespondieren (einfaches Modell)
    # Für komplexere Fälle müsste man hier ein Mapping über Schwerpunkte machen
    for body_interior_coords, skeleton_hole_coords in zip(body.interiors, skeleton.interiors):
        body_interior = Polygon(body_interior_coords)
        skeleton_interior = Polygon(skeleton_hole_coords)
        
        # Distanz, um das (meist größere) Skeleton-Loch auf das kleine Body-Loch zu schrumpfen
        # Wir nutzen hier einen negativen Buffer oder berechnen die Distanz zum Ziel
        dist_interior = skeleton_interior.hausdorff_distance(body_interior)
        if int_max is None:
            int_max = 1.0
            it=0
            min_interior_dist_for_share099 = 0.0001 * min((p.area/pi)**.5, p.boundary.length/(2*pi))
            while skeleton_interior.buffer(-int_max * dist_interior * 0.99, join_style=join_style).union(body_interior).intersection(skeleton_interior).hausdorff_distance(body_interior) < min_interior_dist_for_share099:
                it+=1
                int_max = max(int_max-0.01, int_max*0.9)
            if not silent:
                print("it",it,"int_max",int_max)
        interior_distance = int_max * dist_interior
        # Wir puffern das Skeleton-Loch INNEN (negativ), damit es zum Body-Loch konvergiert
        # Da Löcher in Shapely "Leere" sind, bedeutet ein kleineres Loch mehr "Körper"
        new_hole = skeleton_interior.buffer(-interior_distance * int_easing(progress), join_style=join_style)
        
        # Sicherstellen, dass das Loch das Ziel (body_hole) umfasst, 
        # aber niemals kleiner wird als dieses.
        final_hole = new_hole.union(body_interior).intersection(skeleton_interior)
        final_holes.append(final_hole.exterior)

    # --- 3. ZUSAMMENBAU ---
    return Polygon(shell=final_shell, holes=final_holes)


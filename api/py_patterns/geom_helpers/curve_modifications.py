import numpy as np
from ..models.randomizer import handle_seed
from ..param_preparation import cycle_list
from typing import Annotated, List, Tuple, Union, Literal
from annotated_types import Gt, Ge, Interval, Len
from scipy.interpolate import make_interp_spline
import math
from scipy.interpolate import interp1d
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

def make_artistic_curve(
    coords,
    amplitude: Annotated[float, Ge(0), "Max relative wiggle amplitude"] = 0.05,
    wavelength: Annotated[float, Ge(0), "Relative wave distance"] = 0.2,
    noise_style: Annotated[Literal["organic", "jagged"], "Style of the wiggling effect"] = "organic",
    smoothness: Annotated[float, Ge(0), "Relative smoothing radius"] = 0.1,
    anchor_strictness: Annotated[float, Interval(ge=0, le=1), "Anchor vertex loyalty"] = 0.5,
    seed: Annotated[int | None, "Random seed for reproducible noise (patterns)"] = None,
    densify: Annotated[float, Ge(1.0), "Point-density multiplier along each segment. Raise above 1.0 to sample more points per wave and smooth out visible kinks (e.g. at a short wavelength/low smoothness combination); 1.0 keeps the existing automatic density"] = 1.0,
):
    """
    Transforms a rigid geometric path into an organic, hand-drawn curve by applying 
    stylized geometric distortion along its segments.

    This function adds controlled wiggles, stabilizes paths to prevent overlapping, 
    and smooths rough edges while maintaining a consistent visual appearance 
    regardless of the shape's size.

    Parameters:
    -----------
    coords : iterable
        A sequence of (x, y) coordinates representing the original sharp line or shape.
    seed : int or None, optional
        A static value to lock the random distortion pattern, ensuring the exact 
        same artistic variations are generated every time.
    amplitude : float, optional
        The maximum height of the wiggles. Expressed as a percentage of the overall 
        shape size (e.g., 0.02 means wiggles will pop out up to 2% of the total size).
    wavelength : float, optional
        The physical distance from one wave peak to the next. Smaller values create
        tight, rapid jitter; larger values create long, sweeping waves.
    noise_style : {'organic', 'jagged'}, optional
        The structural theme of the distortion. 'organic' simulates fluid, natural 
        hand tremors, while 'jagged' produces a harsh, step-like digital roughness.
    smoothness : float, optional
        Blurs and rounds out the rough, sharp edges of the distortion, converting 
        pointy, mechanical zig-zags into soft, fluid vector curves.
    anchor_strictness : float, optional
        Controls how strictly the final line must pass through the original vertices.
        At 1.0, corners are perfectly preserved and locked in place. At 0.0, the
        line flows freely and curves organically right over the vertices.
    densify : float, optional
        Multiplies how many points get sampled per segment. The automatic density (1.0) is
        tuned for the default wavelength/amplitude range; a short wavelength (tight, rapid jitter)
        combined with low smoothness can visibly kink at that density -- raise densify to sample
        more points per wave and round those kinks out into a smooth curve.

    Returns:
    --------
    list of tuple
        A new list of (x, y) coordinate pairs forming the artistic, distorted curve.
    """
    # A cleared/unset list element (None) reaching here (e.g. a wiggle list editor with an empty chip) used to crash with
    # "unsupported operand NoneType * float": fall back to the parameter's own default instead.
    amplitude = 0.05 if amplitude is None else amplitude
    wavelength = 0.2 if wavelength is None else wavelength
    noise_style = "organic" if noise_style is None else noise_style
    smoothness = 0.1 if smoothness is None else smoothness
    anchor_strictness = 0.5 if anchor_strictness is None else anchor_strictness
    densify = 1.0 if densify is None else densify
    pts = np.array(coords, dtype=float)
    n_segments = len(pts) - 1
    if n_segments < 1:
        return [tuple(p) for p in pts]
        
    if seed is not None:
        np.random.seed(seed)

    # --- 1. GLOBALE SKALIERUNG (BOUNDING BOX DIAGONALE) ---
    min_bounds = np.min(pts, axis=0)
    max_bounds = np.max(pts, axis=0)
    shape_scale = np.linalg.norm(max_bounds - min_bounds)
    if shape_scale == 0: shape_scale = 1.0

    abs_amplitude = amplitude * shape_scale
    abs_wavelength = wavelength * shape_scale
    abs_smooth_dist = smoothness * shape_scale

    # --- 2. SEGMENT-METRIKEN BERECHNEN (VEKTORISIERT) ---
    p1 = pts[:-1]
    p2 = pts[1:]
    vectors = p2 - p1
    distances = np.linalg.norm(vectors, axis=1)
    
    # Null-Längen-Segmente herausfiltern
    valid_mask = distances > 0
    if not np.any(valid_mask):
        return [tuple(p) for p in pts]
    
    p1, p2, vectors, distances = p1[valid_mask], p2[valid_mask], vectors[valid_mask], distances[valid_mask]
    n_valid = len(distances)
    
    angles = np.arctan2(vectors[:, 1], vectors[:, 0])

    # Dynamische Detailstufe: Maximale Punktanzahl für das längste Segment ermitteln
    max_pts_needed = max(5, int(np.ceil(densify * np.max(distances) / (abs_wavelength * 0.1 if abs_wavelength > 0 else 1.0))))
    
    # --- 3. MATRIX-RAUM AUFBAUEN ---
    # Erzeugt ein Gitter der Form (n_valid, max_pts_needed)
    t = np.linspace(0, 1, max_pts_needed)
    x_local = distances[:, None] * t[None, :] # Fortschritt entlang jedes Segments

    # --- 4. VEKTORISIERTES KOHÄRENTES RAUSCHEN ---
    if noise_style == "organic":
        cycles = distances / abs_wavelength if abs_wavelength > 0 else np.ones(n_valid)

        # Zufällige Frequenzen für JEDES Segment separat (als Spaltenvektoren) -- keeping these
        # independent per segment preserves the organic amplitude/frequency variety.
        freq1 = cycles[:, None] * np.random.uniform(0.8, 1.2, size=(n_valid, 1))
        freq2 = cycles[:, None] * np.random.uniform(2.2, 2.8, size=(n_valid, 1))
        # ROADMAP: "hard breaks" in ring wiggle at high segment counts -- confirmed real and
        # reproduced directly (a closed ring with anchor_strictness=0.5 showed a 106 degree
        # tangent-angle discontinuity exactly at a shared vertex between two segments). Root
        # cause: phase1/phase2 used to be drawn independently per segment, so segment i's noise
        # value at its own t=1 (a shared vertex) had no relationship to segment i+1's value at
        # its t=0 -- only anchor_strictness=1.0 (which forces both to exactly 0 via the envelope
        # below) accidentally hid the mismatch; anything less revealed it as a visible kink. Fixed
        # by chaining phase1/phase2 sequentially: segment i's starting phase is set to continue
        # exactly from segment i-1's ending phase (at its own, possibly different, frequency), so
        # sin(phase) matches at every internal shared vertex by construction, not by luck. This is
        # inherently sequential (each phase depends on the previous one), so drawn segment-by-
        # segment for the first row/random draws instead of one vectorized np.random call --
        # cheap relative to the matrix work below (n_valid scalar ops, not n_valid*max_pts_needed).
        # For a CLOSED ring, this still leaves at most ONE residual seam where the last segment
        # meets the first (perfect closure would require abandoning per-segment frequency
        # variety) -- a large improvement over one potential kink per vertex, not a total fix.
        phase1 = np.empty((n_valid, 1))
        phase2 = np.empty((n_valid, 1))
        phase1[0, 0] = np.random.uniform(0, 2 * np.pi)
        phase2[0, 0] = np.random.uniform(0, 2 * np.pi)
        for i in range(1, n_valid):
            phase1[i, 0] = (2 * np.pi * freq1[i - 1, 0] + phase1[i - 1, 0]) % (2 * np.pi)
            phase2[i, 0] = (2 * np.pi * freq2[i - 1, 0] + phase2[i - 1, 0]) % (2 * np.pi)

        # Alle Wellen für alle Segmente gleichzeitig berechnen
        noise = 0.75 * np.sin(2 * np.pi * freq1 * t[None, :] + phase1) + \
                0.25 * np.sin(2 * np.pi * freq2 * t[None, :] + phase2)
    else: # 'jagged' via kumulativem Zufall horizontal integriert
        raw_steps = np.random.uniform(-1, 1, size=(n_valid, max_pts_needed))
        raw_steps[:, 0] = 0
        noise = np.cumsum(raw_steps, axis=1)
        max_vals = np.max(np.abs(noise), axis=1, keepdims=True)
        noise = np.where(max_vals > 0, noise / max_vals, 0)

    # --- 5. ANCHOR STRICTNESS (CORNER LOCKING) VEKTORISIERT ---
    sin_envelope = np.sin(np.linspace(0, np.pi, max_pts_needed))
    envelope = (1.0 - anchor_strictness) + anchor_strictness * sin_envelope[None, :]
    y_local = noise * envelope * abs_amplitude

    # --- 6. SMOOTHNESS (RUGGED TO SMOOTH) VEKTORISIERT ---
    if abs_smooth_dist > 0.0 and max_pts_needed > 3:
        # Da Segmente unterschiedliche Dichten haben, nutzen wir die mittlere Dichte des Arrays
        avg_seg_dist = np.mean(distances) / max_pts_needed
        window_size = int(np.round(abs_smooth_dist / avg_seg_dist))
        if window_size > 1:
            if window_size % 2 == 0: window_size += 1
            
            # Zeilenweises Glätten mittels 1D-Faltung (horizontal geshiftet)
            kernel = np.ones(window_size) / window_size
            # Padding für die Ränder aller Zeilen gleichzeitig
            padded = np.pad(y_local, ((0, 0), (window_size//2, window_size//2)), mode='edge')
            
            # Schnelle Vektor-Faltung mittels einer "Sliding Window" Matrix-Multiplikation
            shape = (n_valid, max_pts_needed, window_size)
            strides = (padded.strides[0], padded.strides[1], padded.strides[1])
            sub_matrices = np.lib.stride_tricks.as_strided(padded, shape=shape, strides=strides)
            y_local = np.einsum('ijk,k->ij', sub_matrices, kernel)

    # Absoluter Vertex-Lock Schutz
    if anchor_strictness == 1.0:
        y_local[:, 0] = 0.0
        y_local[:, -1] = 0.0

    # --- 7. GLOBALE TRANSFORMATION (SIMULTANE MATRIX-ROTATION) ---
    cos_a = np.cos(angles)[:, None]
    sin_a = np.sin(angles)[:, None]
    
    # Globale X und Y Koordinaten über Broad-Casting berechnen
    glob_x = p1[:, 0, None] + x_local * cos_a - y_local * sin_a
    glob_y = p1[:, 1, None] + x_local * sin_a + y_local * cos_a

    # --- 8. NAHTLOSES ZUSAMMENFÜGEN OHNE DUPLIKATE ---
    # Wir nehmen von jedem Segment alle Punkte außer dem letzten, und hängen am Ende den allerletzten Zielpunkt an
    final_x = np.append(glob_x[:, :-1].ravel(), glob_x[-1, -1])
    final_y = np.append(glob_y[:, :-1].ravel(), glob_y[-1, -1])

    return list(zip(final_x, final_y))


def make_artistic_curve_param_variants(
        amplitude:Annotated[list[float], "List of max relative wiggle amplitudes"]=[0.05],
        wavelength:Annotated[list[float], "List of Relative wave distances"]=None,
        noise_style:Annotated[list[Literal["organic", "jagged"]], "List of noise style values"]=["organic"],
        smoothness:Annotated[list[float], "List of relative smoothing values"]=[0.1],
        anchor_strictness:Annotated[list[float], "List of anchor strictness values"]=[0.5],
        seed:Annotated[list[int | None], "List of seed values"]=[None],
        densify:Annotated[list[float], "List of point-density multipliers — raise above 1.0 to smooth out visible kinks"]=[1.0],
        **_legacy,
        ):
    # Backward compat for the frequency -> wavelength rename (CHANGELOG): a shape's edge_wiggle/
    # ring_wiggle dict is user data that can outlive a rename -- already-saved args, in-session
    # undo/redo history, a project loaded before the rename all still carry the old key. Without
    # `**_legacy` swallowing it, an unrecognized 'frequency' keyword raised a bare TypeError here
    # (a real gap in the original rename -- found live: "make_artistic_curve_param_variants() got
    # an unexpected keyword argument 'frequency'"). Only used when `wavelength` itself wasn't also
    # explicitly passed (which should never happen from real UI state, but explicit wins if it did).
    if wavelength is None:
        wavelength = _legacy.get('frequency', [0.2])
    # An explicitly-passed empty list (e.g. a frontend list-editor cleared down to zero
    # elements) used to reach cycle_list() as len(l)==0, dividing by zero. Fall back to this
    # param's own default instead of crashing, same as if it had never been passed at all.
    amplitude = amplitude or [0.05]
    wavelength = wavelength or [0.2]
    noise_style = noise_style or ["organic"]
    smoothness = smoothness or [0.1]
    anchor_strictness = anchor_strictness or [0.5]
    seed = seed or [None]
    densify = densify or [1.0]
    # Dicts, not tuples: every call site does `.copy()`/`.get("seed")`/`**pars` against each
    # variant (to feed straight into make_artistic_curve(coords, **pars)), none of which a plain
    # zip()-tuple supports. Keys match make_artistic_curve's own param names exactly.
    return lambda size: [
        dict(zip(
            ("amplitude", "wavelength", "noise_style", "smoothness", "anchor_strictness", "seed", "densify"),
            variant,
        ))
        for variant in zip(
            cycle_list(amplitude, size),
            cycle_list(wavelength, size),
            cycle_list(noise_style, size),
            cycle_list(smoothness, size),
            cycle_list(anchor_strictness, size),
            cycle_list(seed, size),
            cycle_list(densify, size),
        )
    ]

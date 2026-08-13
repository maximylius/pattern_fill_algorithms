import numpy as np
from shapely.geometry import Polygon, MultiPolygon
from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .lattice_projections import warp_points, rotate_points, transform_to_cell, permute_lattice_vertices, get_shading_progress
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval


def get_global_shading_progress(
    r: int, c: int, 
    nrows: int, ncols: int, 
    shading_type: Union[float, Literal['radial']], 
    shading_origin: Tuple[float, float], 
    shading_repeat: float
) -> float:
    """Berechnet den Shading-Wert (0.0 - 1.0) basierend auf der Zellposition."""
    # Koordinaten relativ zum Ursprung (z.B. (1.0, 0.0) für Start in 2. Zeile)
    r_rel = r - shading_origin[0]
    c_rel = c - shading_origin[1]

    if shading_type == 'radial':
        dist = np.sqrt(r_rel**2 + c_rel**2)
        # Normalisierung: Diagonale des Gitters als Referenz für einen vollen Zyklus
        diag = np.sqrt(nrows**2 + ncols**2)
        return (dist / (diag / shading_repeat)) % 1.0
    
    else:
        # Winkel-Projektion
        angle_rad = np.radians(shading_type)
        # Projektion des (r,c) Vektors auf den Richtungsvektor des Winkels
        projection = c_rel * np.cos(angle_rad) + r_rel * np.sin(angle_rad)
        
        # Referenzmaß für die Breite eines Zyklus
        # (Bezogen auf die Gitterbreite geteilt durch die Anzahl der Wiederholungen)
        return (projection / (ncols / shading_repeat)) % 1.0




def create_uv_stripes(n_stripes, ratio, wiggle_mag, n_seg):
    if n_stripes < 1: return [np.array([[0,0],[1,0],[1,1],[0,1]])]
    stripes = []
    slot_w = 1.0 / n_stripes
    actual_w = slot_w * ratio
    for i in range(n_stripes):
        center = (i + 0.5) * slot_w
        v = np.linspace(0, 1, n_seg + 1)
        # Wiggle Effekt
        l_noise = np.random.normal(0, wiggle_mag * slot_w, len(v))
        r_noise = np.random.normal(0, wiggle_mag * slot_w, len(v))
        left = np.column_stack([center - actual_w/2 + l_noise, v])
        right = np.column_stack([center + actual_w/2 + r_noise, v[::-1]])
        stripes.append(np.vstack([left, right]))
    return stripes

def periodic_progress(idx, origin, repeat):
    """Returns periodic progress in [0,1)."""
    if repeat <= 1e-10:
        return 0.0
    return ((idx - origin) / repeat) % 1.0


def cosine_loop(t):
    """Smooth seamless loop (C1 continuous)."""
    return 0.5 * (1 - np.cos(2 * np.pi * t))


def triangle_wave(t):
    """Linear up/down seamless loop."""
    return 2 * np.abs(t - np.floor(t + 0.5))


def map_width(t, start, end, mode="cosine"):
    """Maps t in [0,1] to width using chosen mode."""
    if mode == "cosine":
        tt = cosine_loop(t)
    elif mode == "triangle":
        tt = triangle_wave(t)
    else:  # fallback linear (non-seamless!)
        tt = t
    return start + (end - start) * tt

@apply_on_params(resolveRandomizer)
def create_quad_lattice(
    ncols: Annotated[int, Ge(1), "Number of columns"] = 20,
    nrows: Annotated[int, Ge(1), "Number of rows"] = 20,
    widths: Annotated[List[float], Gt(0), "Widths of individual columns"] = [1.0],
    heights: Annotated[List[float], Gt(0), "Heights of individual rows"] = [1.0],
    angles: Annotated[List[float], "Shear angles in degrees"] = [0.0],
    angle_row: Annotated[bool, "Apply angles to rows (True) or columns (False)"] = True,
    shifts: Annotated[List[float], "Offset/shift values"] = [0.0],
    shift_row: Annotated[bool, "Apply shifts to rows (True) or columns (False)"] = True,
    progress: Annotated[List[float], Interval(ge=0, le=1), "Scaling factor per cell"] = [1.0],
    scale: Annotated[float, Gt(0), "Overall scale of the lattice"] = 1500.0,
    aspect_ratio: Annotated[float, Gt(0), "Aspect ratio of the scaling"] = 1.0,
    rotation: Annotated[float, "Total rotation of the lattice in degrees"] = 0.0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y"] = 0.,
    curvature: Annotated[float, "Curvature strength for projection"] = 0.0,
    auto_curvature: Annotated[bool, "Automatic curvature calculation"] = False,
    shading_repeat_h: Annotated[float, Ge(0), "Horizontal shading repetitions"] = 0.0,
    shading_repeat_v: Annotated[float, Ge(0), "Vertical shading repetitions"] = 0.0,
    shading_widths: Annotated[Tuple[float, float], Interval(ge=0, le=1), "Min/Max width modified by shading"] = (0.2, 0.8),
    shading_heights: Annotated[Tuple[float, float], Interval(ge=0, le=1), "Min/Max height modified by shading"] = (0.2, 0.8),
    shading_origin: Annotated[Tuple[float, float], "Origin point of the shading effect"] = (0.0, 0.0),
    shading_mode: Annotated[Literal['add', 'mul', 'max', 'min', 'none'], "Combination mode for shading"] = 'add',
    shading_radial: Annotated[bool, "Radial instead of linear shading"] = False,
    shading_wiggle: Annotated[float, Ge(0), "Strength of random edge distortion"] = 0.0,
    vertex_permute_iters: Annotated[int, Ge(0), "Iterations of vertex displacement"] = 0,
    vertex_weight_range: Annotated[Tuple[float, float], "Weight range for vertex displacement"] = (0.25, 0.75),
    n_edge_pts: Annotated[int, Ge(0), "Additional points per edge"] = 0,
    seed: Annotated[Optional[int], "Random seed"] = None,
    return_type: Annotated[Literal['list', 'array', 'multipolygon'], "Output format"] = 'list',
    plot: Annotated[bool, "Enable immediate visualization"] = False,
    plot_range=None,
) -> Union[List[Polygon], np.ndarray, MultiPolygon]:
    """Generates a complex quad lattice with support for shading, curvature, and vertex permutation."""

    
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))
    
    # 1. PARAMETER SETUP
    
    shifts = cycle_list(shifts, nrows if shift_row else ncols)
    angles = cycle_list(angles, 1 + (nrows if angle_row else ncols))
    heights = cycle_list(heights, nrows); widths = cycle_list(widths, ncols)
    progress = cycle_list(progress, (nrows * ncols))
    if auto_curvature: curvature = (2 * np.pi) / np.sum(widths)
    
    # 2. FLAT NODES GENERIEREN
    grid_nodes = np.zeros((nrows + 1, ncols + 1, 2))
    cum_w, cum_h = np.insert(np.cumsum(widths), 0, 0), np.insert(np.cumsum(heights), 0, 0)
    for r in range(nrows + 1):
        r_sh = np.sum(np.array(shifts[:r])) if shift_row else 0
        r_ang = np.tan(np.radians(angles[r])) * cum_h[r] if angle_row else 0
        for c in range(ncols + 1):
            c_sh = np.sum(np.array(shifts[:c])) if not shift_row else 0
            c_ang = np.tan(np.radians(angles[c])) * cum_w[c] if not angle_row else 0
            grid_nodes[r, c] = [cum_w[c] + r_sh + r_ang, cum_h[r] + c_sh + c_ang]
    
    # 3. VERTEX PERMUTATION
    if vertex_permute_iters > 0:
        grid_nodes = permute_lattice_vertices(
            grid_nodes, 
            vertex_permute_iters, 
            vertex_weight_range, 
            nrows, 
            ncols
        )
    # 3. TEMPLATE & PRE-ALLOCATION (Effizienz-Kern)
    has_shading = (
        (shading_mode != 'none') and 
        ((shading_repeat_h > 1e-10 and shading_widths[0]!=shading_widths[1]) or 
         (shading_repeat_v > 1e-10 and shading_heights[0]!=shading_heights[1]))
    )
    steps = n_edge_pts + 2
    template_uv = np.zeros((4 * steps, 2))
    t_lin = np.linspace(0, 1, steps)
    template_uv[0:steps, 0] = t_lin                 # Bottom u:0->1
    template_uv[steps:2*steps, 0] = 1; template_uv[steps:2*steps, 1] = t_lin # Right v:0->1
    template_uv[2*steps:3*steps, 0] = t_lin[::-1]; template_uv[2*steps:3*steps, 1] = 1 # Top u:1->0
    template_uv[3*steps:, 1] = t_lin[::-1]          # Left v:1->0
    
    if has_shading:
        if shading_wiggle != 0:
            all_noise = np.random.normal(0, shading_wiggle * 0.02, (nrows * ncols, 4 * steps, 2))
            all_noise[:, 0:steps, 0] = 0; all_noise[:, steps:2*steps, 1] = 0 # Wiggle senkrecht zur Kante
            all_noise[:, 2*steps:3*steps, 0] = 0; all_noise[:, 3*steps:, 1] = 0
            
        start_w, end_w = shading_widths; 
        start_h, end_h = shading_heights
    print("has_shading",has_shading)

    polys = [None] * nrows * ncols
    current_uv = np.empty((4 * steps, 2))
    scales, offsets = scale*np.array([aspect_ratio, 1]), np.array([anchor_x, anchor_y])
    u_slots = np.array([0.0,1.0]); v_slots = np.array([0.0,1.0])

    # 4. BERECHNUNGS-SCHLEIFE
    poly_idx = 0
    scaled_nodes = grid_nodes * scales
    for r in range(nrows):
        for c in range(ncols):
            f = np.array([scaled_nodes[r,c], scaled_nodes[r,c+1], scaled_nodes[r+1,c+1], scaled_nodes[r+1,c]])
            cp = progress[r * ncols + c]
            if cp < 0.999999999:
                f = np.mean(f, axis=0) + (f - np.mean(f, axis=0)) * cp

            if abs(rotation) > 1e-6:
                f = rotate_points(f, np.radians(rotation), np.mean(f, axis=0))
            
            cell_params = np.append(f.flatten(), curvature)

    # 4. CALCULATION LOOP
    poly_idx = 0
    scaled_nodes = grid_nodes * scales

    for r in range(nrows):
        for c in range(ncols):

            f = np.array([
                scaled_nodes[r, c],
                scaled_nodes[r, c+1],
                scaled_nodes[r+1, c+1],
                scaled_nodes[r+1, c]
            ])

            cp = progress[r * ncols + c]
            if cp < 0.999999999:
                center = np.mean(f, axis=0)
                f = center + (f - center) * cp

            if abs(rotation) > 1e-6:
                f = rotate_points(f, np.radians(rotation), np.mean(f, axis=0))

            cell_params = np.append(f.flatten(), curvature)

            # =========================================================
            # ✅ NEW SEAMLESS SHADING BLOCK (REPLACES YOUR OLD ONE)
            # =========================================================
            if has_shading:

                shading_interp = "cosine"  # or "triangle"
                shading_interp = "triangle"
                

                # --- periodic progress per corner ---
                su_bl = periodic_progress(c,   shading_origin[1], shading_repeat_h)
                su_br = periodic_progress(c+1, shading_origin[1], shading_repeat_h)
                su_tr = periodic_progress(c+1, shading_origin[1], shading_repeat_h)
                su_tl = periodic_progress(c,   shading_origin[1], shading_repeat_h)

                sv_bl = periodic_progress(r,   shading_origin[0], shading_repeat_v)
                sv_br = periodic_progress(r,   shading_origin[0], shading_repeat_v)
                sv_tr = periodic_progress(r+1, shading_origin[0], shading_repeat_v)
                sv_tl = periodic_progress(r+1, shading_origin[0], shading_repeat_v)

                # --- map to widths/heights ---
                w_bl = map_width(su_bl, start_w, end_w, shading_interp)
                w_br = map_width(su_br, start_w, end_w, shading_interp)
                w_tr = map_width(su_tr, start_w, end_w, shading_interp)
                w_tl = map_width(su_tl, start_w, end_w, shading_interp)

                h_bl = map_width(sv_bl, start_h, end_h, shading_interp)
                h_br = map_width(sv_br, start_h, end_h, shading_interp)
                h_tr = map_width(sv_tr, start_h, end_h, shading_interp)
                h_tl = map_width(sv_tl, start_h, end_h, shading_interp)

                # --- bilinear UV mapping (unchanged) ---
                u_t, v_t = template_uv[:, 0], template_uv[:, 1]

                # horizontal deformation
                u0_b, u1_b = (1 - w_bl)/2, 1 - (1 - w_br)/2
                u0_t, u1_t = (1 - w_tl)/2, 1 - (1 - w_tr)/2
                du_b = su_br - su_bl
                du_t = su_tr - su_tl

                tilt_strength = 0.3  # tweak this

                u0_b = 0.5 - w_bl/2 - tilt_strength * du_b
                u1_b = 0.5 + w_br/2 - tilt_strength * du_b

                u0_t = 0.5 - w_tl/2 - tilt_strength * du_t
                u1_t = 0.5 + w_tr/2 - tilt_strength * du_t
                current_uv[:, 0] = (
                    (1 - v_t) * (u0_b + u_t * (u1_b - u0_b)) +
                    v_t       * (u0_t + u_t * (u1_t - u0_t))
                )

                # vertical deformation
                v0_l, v1_l = (1 - h_bl)/2, 1 - (1 - h_tl)/2
                v0_r, v1_r = (1 - h_br)/2, 1 - (1 - h_tr)/2

                current_uv[:, 1] = (
                    (1 - u_t) * (v0_l + v_t * (v1_l - v0_l)) +
                    u_t       * (v0_r + v_t * (v1_r - v0_r))
                )

            else:
                current_uv[:, 0] = (1 - cp)/2 + template_uv[:, 0] * cp
                current_uv[:, 1] = (1 - cp)/2 + template_uv[:, 1] * cp

            # optional wiggle
            if has_shading and shading_wiggle != 0:
                current_uv += all_noise[poly_idx]

            res = transform_to_cell(current_uv, cell_params) + offsets
            polys[poly_idx] = Polygon(res) if len(res) >= 3 else Polygon()

            poly_idx += 1
                
    if plot:
        from geopandas import GeoSeries
        GeoSeries(polys).plot(figsize=(30,30),cmap='viridis', edgecolor='black', alpha=0.6)
   
    if return_type == 'list':
        return [[[polys[r * ncols + c]] for c in range(ncols)] for r in range(nrows)]
    if return_type == 'array':
        return np.array(polys).reshape(nrows, ncols, -1)
    
    return MultiPolygon(polys)



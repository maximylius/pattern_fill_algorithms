import numpy as np
import shapely
from shapely.geometry import Polygon, MultiPolygon
from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from .lattice_projections import warp_points, rotate_points, transform_to_cell, permute_lattice_vertices, get_shading_progress, apply_lattice_transforms
from typing import Annotated, List, Tuple, Union, Literal, Optional
from annotated_types import Gt, Ge, Interval

def get_global_shading_progress(
    r: int, c: int, 
    nrows: int, ncols: int, 
    shading_type: Union[float, Literal['radial']], 
    shading_origin: Tuple[float, float], 
    shading_repeat: float
) -> float:
    """
    Calculates the normalized shading metric (0.0 to 1.0) based on cell coordinates.
    """
    # Coordinates relative to specified gradient origin point
    r_rel = r - shading_origin[0]
    c_rel = c - shading_origin[1]

    if shading_type == 'radial':
        dist = np.sqrt(r_rel**2 + c_rel**2)
        # Normalization: Use lattice diagonal dimension as reference scale for a full cycle
        diag = np.sqrt(nrows**2 + ncols**2)
        return (dist / (diag / shading_repeat)) % 1.0
    
    else:
        # Linear/Angular direction calculation
        angle_rad = np.radians(shading_type)
        # Project (r, c) relative vector onto target angular heading vector
        projection = c_rel * np.cos(angle_rad) + r_rel * np.sin(angle_rad)
        
        # Determine current cycle progression based on structural repeat count
        return (projection / (ncols / shading_repeat)) % 1.0


def create_uv_stripes(n_stripes: int, ratio: float, wiggle_mag: float, n_seg: int) -> List[np.ndarray]:
    """
    Generates vectorized UV coordinate stripes inside a standard quad frame.
    """
    if n_stripes < 1: 
        return [np.array([[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]])]
        
    stripes = []
    slot_w = 1.0 / n_stripes
    actual_w = slot_w * ratio
    
    # Pre-allocate static V dimension values 
    v = np.linspace(0, 1, n_seg + 1)
    v_rev = v[::-1]
    
    # Compute noise scale factors uniformly
    noise_scale = wiggle_mag * slot_w

    for i in range(n_stripes):
        center = (i + 0.5) * slot_w
        
        # Vectorized generation of organic edge displacement noise
        l_noise = np.random.normal(0, noise_scale, size=len(v))
        r_noise = np.random.normal(0, noise_scale, size=len(v))
        
        # Formulate left bound tracks and reversed right bound tracks
        left = np.column_stack([center - actual_w / 2 + l_noise, v])
        right = np.column_stack([center + actual_w / 2 + r_noise, v_rev])
        
        stripes.append(np.vstack([left, right]))
        
    return stripes


def periodic_progress(idx: float, origin: float, repeat: float) -> float:
    """Returns periodic progress bound strictly within [0.0, 1.0)."""
    if repeat <= 1e-10:
        return 0.0
    return ((idx - origin) / repeat) % 1.0


def cosine_loop(t: float) -> float:
    """Smooth seamless loop matching continuous C1 curves."""
    return 0.5 * (1 - np.cos(2 * np.pi * t))


def triangle_wave(t: float) -> float:
    """Linear up/down symmetric seamless loop profile."""
    return 2 * np.abs(t - np.floor(t + 0.5))


def map_width(t: float, start: float, end: float, mode: str = "cosine") -> float:
    """Maps progressive metric t [0, 1] to target width using chosen modulation strategy."""
    if mode == "cosine":
        tt = cosine_loop(t)
    elif mode == "triangle":
        tt = triangle_wave(t)
    else:  # Fallback: simple linear transformation (non-seamless variant)
        tt = t
    return start + (end - start) * tt

@apply_on_params(resolveRandomizer)
def create_quad_lattice(
    ncols: Annotated[int, Ge(1), "Number of columns"] = 20,
    nrows: Annotated[int, Ge(1), "Number of rows"] = 20,
    widths: Annotated[List[float], Gt(0), "Widths of individual columns"] = [1.0],
    heights: Annotated[List[float], Gt(0), "Heights of individual rows"] = [1.0],
    angles: Annotated[List[float], "Shear angles in degrees"] = [0.0],
    angle_row: Annotated[bool, "Apply angles to rows (1=True) or columns (0=False)"] = True,
    shifts: Annotated[List[float], "Offset/shift (values relative to width)"] = [0.0],
    shift_row: Annotated[bool, "Apply shifts to rows (True) or columns (False)"] = True,
    progress: Annotated[List[float], Interval(ge=0, le=1), "Scaling factor per cell"] = [1.0],
    scale: Annotated[float, Gt(0), "Overall scale of the lattice"] = 1500.0,
    aspect_ratio: Annotated[float, Gt(0), "Aspect ratio of the scaling"] = 1.0,
    rotation: Annotated[float, "Rigid rotation of the whole lattice in degrees, around the center of its center cell"] = 0.0,
    cell_rotations: Annotated[List[float], "Per-cell rotation in degrees, around each cell's own center, cycled across cells like progress"] = [0.0],
    anchor_x: Annotated[float, "Rigid whole-lattice offset x"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y"] = 0.,
    scale_x: Annotated[float, "Post-hoc horizontal scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    scale_y: Annotated[float, "Post-hoc vertical scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    skew_x: Annotated[float, "Post-hoc skew angle along x (Transform group, applied after generation)"] = 0.0,
    skew_y: Annotated[float, "Post-hoc skew angle along y (Transform group, applied after generation)"] = 0.0,
    buffer: Annotated[float, "Per-cell outline buffer distance, positive grows/negative shrinks (Transform group)"] = 0.0,
    scale_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for scale_x/scale_y ('center', 'centroid', or (x,y))"] = 'center',
    skew_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for skew_x/skew_y ('center', 'centroid', or (x,y))"] = 'center',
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
    plot_range: Annotated[Optional[Tuple[float, float]], "X/Y axis limits for the debug plot when plot=True"] = None,
) -> Union[List[Polygon], np.ndarray, MultiPolygon]:
    """Generates a complex quad lattice with support for shading, curvature, and vertex permutation."""

    
    if isinstance(seed, (float,int)):
        np.random.seed(int(seed))
    
    # 1. PARAMETER SETUP & CYCLING
    shifts = cycle_list(shifts, nrows if shift_row else ncols)
    angles = cycle_list(angles, 1 + (nrows if angle_row else ncols))
    heights = cycle_list(heights, nrows)
    widths = cycle_list(widths, ncols)
    progress = cycle_list(progress, (nrows * ncols))
    
    if auto_curvature:
        # warp_points treats x as arc-length in the SAME units as the actual node coordinates
        # (scaled_nodes = grid_nodes * scale * aspect_ratio below) -- np.sum(widths) alone is the
        # raw, unscaled total width, missing that factor entirely. With the default scale=1500,
        # that made curvature ~1500x too strong, collapsing the lattice to a point instead of a
        # circle (reproduced directly: bounding box shrank to a few thousand units instead of
        # spanning tens of thousands, and the shape rendered as a near-degenerate diamond).
        curvature = (2 * np.pi) / (np.sum(widths) * scale * aspect_ratio)
    
    # 2. GENERATE FLAT NODES (FULLY VECTORIZED)
    grid_nodes = np.zeros((nrows + 1, ncols + 1, 2))
    cum_w = np.insert(np.cumsum(widths), 0, 0)
    cum_h = np.insert(np.cumsum(heights), 0, 0)
    
    if shift_row:
        r_sh = np.insert(np.cumsum(shifts[:nrows]), 0, 0)
        c_sh = np.zeros(ncols + 1)
    else:
        r_sh = np.zeros(nrows + 1)
        c_sh = np.insert(np.cumsum(shifts[:ncols]), 0, 0)
        
    if angle_row:
        r_ang = np.tan(np.radians(angles[:nrows + 1])) * cum_h
        c_ang = np.zeros(ncols + 1)
    else:
        r_ang = np.zeros(nrows + 1)
        c_ang = np.tan(np.radians(angles[:ncols + 1])) * cum_w

    # Broadcast calculations across the coordinate grid matrices instantly
    grid_nodes[..., 0] = cum_w[None, :] + r_sh[:, None] + r_ang[:, None]
    grid_nodes[..., 1] = cum_h[:, None] + c_sh[None, :] + c_ang[None, :]
    
    # 3. VERTEX PERMUTATION
    if vertex_permute_iters > 0:
        grid_nodes = permute_lattice_vertices(
            grid_nodes, 
            vertex_permute_iters, 
            vertex_weight_range, 
            nrows, 
            ncols
        )

    # 4. TEMPLATE & PRE-ALLOCATION (Efficiency Core)
    has_shading = (
        (shading_mode != 'none') and 
        ((shading_repeat_h > 1e-10 and shading_widths[0] != shading_widths[1]) or 
         (shading_repeat_v > 1e-10 and shading_heights[0] != shading_heights[1]))
    )
    
    steps = n_edge_pts + 2
    template_uv = np.zeros((4 * steps, 2))
    t_lin = np.linspace(0, 1, steps)
    
    template_uv[0:steps, 0] = t_lin                                        # Bottom edge u: 0 -> 1
    template_uv[steps:2*steps, 0] = 1; template_uv[steps:2*steps, 1] = t_lin # Right edge  v: 0 -> 1
    template_uv[2*steps:3*steps, 0] = t_lin[::-1]; template_uv[2*steps:3*steps, 1] = 1 # Top edge u: 1 -> 0
    template_uv[3*steps:, 1] = t_lin[::-1]                                 # Left edge  v: 1 -> 0
    
    if has_shading:
        if shading_wiggle != 0:
            all_noise = np.random.normal(0, shading_wiggle * 0.02, (nrows * ncols, 4 * steps, 2))
            all_noise[:, 0:steps, 0] = 0           # Suppress along edge direction
            all_noise[:, steps:2*steps, 1] = 0 
            all_noise[:, 2*steps:3*steps, 0] = 0 
            all_noise[:, 3*steps:, 1] = 0
            
        start_w, end_w = shading_widths
        start_h, end_h = shading_heights

    scales = float(scale) * np.array([float(aspect_ratio), 1.0])
    offsets = np.array([anchor_x, anchor_y])
    scaled_nodes = grid_nodes * scales

    # ROADMAP fix: `rotation` used to pivot each cell around its OWN center, so the lattice
    # never actually rotated as a whole -- each quad just spun in place, which from a distance
    # read as random per-cell jitter, not a coherent rotation. `rotation` now pivots around the
    # center of the lattice's own CENTER CELL (not the overall bbox -- picked so `rotation`
    # keeps that one cell roughly in place while everything else swings around it, matching
    # what "rotate the whole lattice" reads as visually). The old per-cell-spin behavior is
    # still available, explicitly, as `cell_rotations` below (cycled per cell like `progress`).
    r_c, c_c = nrows // 2, ncols // 2
    lattice_pivot = scaled_nodes[[r_c, r_c, r_c + 1, r_c + 1], [c_c, c_c + 1, c_c + 1, c_c]].mean(axis=0)
    cell_rotations_arr = cycle_list(cell_rotations, nrows * ncols, np.array).reshape(nrows, ncols)

    # --- CHOOSE PATHWAY BASED ON SHADING REQUIREMENTS ---
    if not has_shading:
        # --- HIGH-SPEED VECTORIZED PATHWAY (NO SHADING) ---
        r_grid, c_grid = np.meshgrid(np.arange(nrows), np.arange(ncols), indexing='ij')
        
        # Extract corners in bulk using multidimensional array layout indexing
        p0 = scaled_nodes[r_grid, c_grid]
        p1 = scaled_nodes[r_grid, c_grid + 1]
        p2 = scaled_nodes[r_grid + 1, c_grid + 1]
        p3 = scaled_nodes[r_grid + 1, c_grid]
        quads = np.stack([p0, p1, p2, p3], axis=-2) # Matrix dimensions: (nrows, ncols, 4, 2)

        # Apply progress scaling vectors
        centers = np.mean(quads, axis=-2, keepdims=True)
        progress_arr = np.array(progress).reshape(nrows, ncols, 1, 1)
        quads = centers + (quads - centers) * progress_arr

        # Per-cell rotation around each cell's own center (restores the old "spin in place"
        # behavior as an explicit, opt-in feature) -- via complex-number rotation so it
        # vectorizes cleanly across the (nrows, ncols, 4) corner grid.
        if np.any(cell_rotations_arr != 0):
            theta_cell = np.radians(cell_rotations_arr)[..., None]
            rel = quads - centers
            rel_c = (rel[..., 0] + 1j * rel[..., 1]) * np.exp(1j * theta_cell)
            quads = centers + np.stack([rel_c.real, rel_c.imag], axis=-1)

        # Apply spatial rotations -- around the single shared lattice_pivot (whole-lattice rigid
        # rotation), NOT the per-cell `centers` computed above (that's only used for `progress`
        # scaling, which legitimately IS per-cell).
        if abs(rotation) > 1e-6:
            theta = np.radians(rotation)
            rot = np.array([[np.cos(theta), -np.sin(theta)], [np.sin(theta), np.cos(theta)]])
            quads = (quads - lattice_pivot) @ rot.T + lattice_pivot

        # Apply projection curvature warping curves. Must go through the shared warp_points
        # helper (same one hex/cairo lattices use) rather than a from-scratch polar formula:
        # `theta = atan2(y, x) + curvature * r` rotates each point by an amount proportional to
        # its OWN distance from the origin, which is a logarithmic-spiral formula, not "bend a
        # flat strip into a circular arc" -- points further along a row (larger x) AND points in
        # later rows (larger y, hence larger r) both got extra twist piled on, so the lattice
        # spiraled outward instead of closing into a circle (reproduced directly: the inline
        # formula put the shape's centroid ~100000 units from its own bounding box; warp_points,
        # which treats x as arc-length-along-the-strip and y as a radial offset from a curvature-
        # sized circle center, gives a centroid inside the bbox as expected).
        if curvature != 0:
            quads = warp_points(quads.reshape(-1, 2), curvature).reshape(quads.shape)

        # Translate relative to rigid anchor offsets
        quads += offsets

        # Execute ultra-fast geometric instantiation via compiled C layer (GEOS)
        flat_coords = quads.reshape(-1, 4, 2)
        polys = shapely.polygons(flat_coords).tolist()

    else:
        # --- BLENDED HYBRID CELL LOGIC FOR PROGRESSIVE BILINEAR GRADIENTS ---
        polys = [None] * (nrows * ncols)
        current_uv = np.empty((4 * steps, 2))
        shading_interp = "triangle"
        poly_idx = 0

        for r in range(nrows):
            for c in range(ncols):
                f = np.array([
                    scaled_nodes[r, c],
                    scaled_nodes[r, c+1],
                    scaled_nodes[r+1, c+1],
                    scaled_nodes[r+1, c]
                ])

                cp = progress[(r * ncols + c) % len(progress)] if progress else 1.0
                if cp < 0.999999999:
                    cell_center = np.mean(f, axis=0)
                    f = cell_center + (f - cell_center) * cp

                if cell_rotations_arr[r, c] != 0:
                    f = rotate_points(f, np.radians(cell_rotations_arr[r, c]), np.mean(f, axis=0))

                if abs(rotation) > 1e-6:
                    # Whole-lattice pivot, not this cell's own center -- see lattice_pivot's
                    # doc comment above (same fix as the no-shading pathway).
                    f = rotate_points(f, np.radians(rotation), lattice_pivot)

                cell_params = np.append(f.flatten(), curvature)

                # --- Execute Bilinear Shading Evaluation Track ---
                # Periodic progress per corner
                su_bl = periodic_progress(c,   shading_origin[1], shading_repeat_h)
                su_br = periodic_progress(c+1, shading_origin[1], shading_repeat_h)
                su_tr = periodic_progress(c+1, shading_origin[1], shading_repeat_h)
                su_tl = periodic_progress(c,   shading_origin[1], shading_repeat_h)

                sv_bl = periodic_progress(r,   shading_origin[0], shading_repeat_v)
                sv_br = periodic_progress(r,   shading_origin[0], shading_repeat_v)
                sv_tr = periodic_progress(r+1, shading_origin[0], shading_repeat_v)
                sv_tl = periodic_progress(r+1, shading_origin[0], shading_repeat_v)

                # Map to widths/heights
                w_bl = map_width(su_bl, start_w, end_w, shading_interp)
                w_br = map_width(su_br, start_w, end_w, shading_interp)
                w_tr = map_width(su_tr, start_w, end_w, shading_interp)
                w_tl = map_width(su_tl, start_w, end_w, shading_interp)

                h_bl = map_width(sv_bl, start_h, end_h, shading_interp)
                h_br = map_width(sv_br, start_h, end_h, shading_interp)
                h_tr = map_width(sv_tr, start_h, end_h, shading_interp)
                h_tl = map_width(sv_tl, start_h, end_h, shading_interp)

                # Bilinear UV mapping track calculations
                u_t, v_t = template_uv[:, 0], template_uv[:, 1]

                # Horizontal grid deformations
                tilt_strength = 0.3
                du_b = su_br - su_bl
                du_t = su_tr - su_tl

                u0_b = 0.5 - w_bl / 2 - tilt_strength * du_b
                u1_b = 0.5 + w_br / 2 - tilt_strength * du_b
                u0_t = 0.5 - w_tl / 2 - tilt_strength * du_t
                u1_t = 0.5 + w_tr / 2 - tilt_strength * du_t
                
                current_uv[:, 0] = (
                    (1 - v_t) * (u0_b + u_t * (u1_b - u0_b)) +
                    v_t       * (u0_t + u_t * (u1_t - u0_t))
                )

                # Vertical grid deformations
                v0_l, v1_l = (1 - h_bl) / 2, 1 - (1 - h_tl) / 2
                v0_r, v1_r = (1 - h_br) / 2, 1 - (1 - h_tr) / 2

                current_uv[:, 1] = (
                    (1 - u_t) * (v0_l + v_t * (v1_l - v0_l)) +
                    u_t       * (v0_r + v_t * (v1_r - v0_r))
                )

                # Optional wiggle application track
                if shading_wiggle != 0:
                    current_uv += all_noise[poly_idx]
                    current_uv = np.clip(current_uv, 0.0, 1.0)

                # Project cell coordinates out to world points. transform_to_cell already applies
                # curvature internally (cell_params's last element, via its own warp_points(...,
                # curv_target) call) -- the inline r/theta spiral formula that used to run here
                # afterward wasn't filling a gap, it was a second, buggy curvature warp stacked on
                # top of an already-correctly-curved result. Removed rather than replaced; see the
                # matching comment in the non-shading pathway above, which DOES need its own single
                # warp_points call since that pathway never goes through transform_to_cell at all.
                res = transform_to_cell(current_uv, cell_params)
                res += offsets
                polys[poly_idx] = Polygon(res) if len(res) >= 3 else Polygon()
                poly_idx += 1

    polys = apply_lattice_transforms(polys, scale_x, scale_y, skew_x, skew_y, buffer, scale_origin, skew_origin)

    # 5. RENDER GRAPHICS PREVIEWS
    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        fig, ax = plt.subplots(figsize=(30, 30))
        valid_plots = [p for p in polys if not p.is_empty]
        if valid_plots:
            GeoSeries(valid_plots).plot(ax=ax, cmap='viridis', edgecolor='black', alpha=0.6)
            if plot_range: 
                ax.set_xlim(plot_range)
                ax.set_ylim(plot_range)
            plt.show()

    # 6. EXPORT RETURN DATASETS
    if return_type == 'list':
        return [[[polys[r * ncols + c]] for c in range(ncols)] for r in range(nrows)]
    if return_type == 'array':
        return np.array(polys).reshape(nrows, ncols, -1)
    return MultiPolygon([p for p in polys if not p.is_empty])



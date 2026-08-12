# spiral_hex_lattice.py

import numpy as np
from shapely.geometry import Polygon
from geopandas import GeoSeries
import matplotlib.pyplot as plt
import matplotlib.cm as cm
import matplotlib.colors as mcolors
from .lattice_projections import warp_point, rotate_point


# ── Core conformal helpers (same as spiral_lattice.py) ───────────────────────

def make_beta(q):
    ls    = np.log(q)
    denom = ls**2 + 4 * np.pi**2
    return complex(4 * np.pi**2 / denom,
                   2 * np.pi * ls  / denom)


def make_breakpoints(weights, v_min, v_max):
    w = np.asarray(weights, dtype=float)
    w = w / w.sum()
    return v_min + np.concatenate([[0.0], np.cumsum(w)]) * (v_max - v_min)


def _tile_weights(weights, n):
    return np.tile(np.asarray(weights, dtype=float), n)


def _apply_beta(x, y, beta):
    w = np.exp(beta * complex(x, y))
    if np.isfinite(w.real) and np.isfinite(w.imag):
        return w.real, w.imag
    return None


def _build_uv_grid(q, n_levels, r_outer, radial_weights, angular_weights, rotation):
    qs = [float(q)] * n_levels if np.isscalar(q) else list(q)
    if len(qs) != n_levels:
        raise ValueError(f"len(q)={len(qs)} must equal n_levels={n_levels}")

    betas  = [make_beta(qk) for qk in qs]
    log_qs = [np.log(qk)   for qk in qs]

    rot_rad  = np.radians(rotation)
    u_max    = np.log(r_outer)
    u_cursor = u_max

    us = []
    for k in range(n_levels - 1, -1, -1):
        u_top    = u_cursor
        u_bottom = u_cursor - log_qs[k]
        us.insert(0, make_breakpoints(radial_weights, u_bottom, u_top))
        u_cursor = u_bottom

    vs = make_breakpoints(
        _tile_weights(angular_weights, n_levels),
        rot_rad,
        rot_rad + n_levels * 2 * np.pi,
    )

    return us, vs, betas, qs


# ── Spiral hex params ────────────────────────────────────────────────────────

def create_spiral_hex_lattice_params(
    q=4.0, n_levels=6, r_outer=1.0,
    radial_weights=[1.0],
    angular_weights=[1.0],
    progress=[1.0],
    rotation=0.0,
    # hex geometry
    ncols=12, nrows=8,
    wh_ratio=2 / (3 ** 0.5),
    angles=[0.0], angle_row=True,
):
    """
    Returns list of dicts, one per hex cell:
      { u_center, v_center, offsets_uv (6x2), beta, level, col, row }

    The hex grid is laid out in (u, v) space the same way create_hex_lattice_params
    lays it out in flat (x, y) space — column stagger included — then the
    conformal map is applied per-vertex rather than per-centroid.
    """
    us, vs, betas, qs = _build_uv_grid(
        q, n_levels, r_outer, radial_weights, angular_weights, rotation)

    # ── (u,v) domain extents ──────────────────────────────────────────────────
    u_min = us[-1][0]    # innermost
    u_max = us[0][-1]    # outermost  (= log(r_outer))
    v_min = vs[0]
    v_max = vs[-1]
    u_span = u_max - u_min
    v_span = v_max - v_min

    rot_rad  = np.radians(rotation)
    n_ang    = len(angular_weights)

    # ── Hex geometry in normalised flat space (same as hex_lattice.py) ────────
    # We work in a [0,1]x[0,1] flat space first, then stretch to (u,v) domain.
    # Flat-top hex:
    #   x_step = 0.75 * w  (w = 2 * scale)
    #   y_step = h          (h = w / wh_ratio)
    # We choose scale so that ncols * x_step = 1.0 (fills the flat unit square).

    x_step_norm = 1.0 / ncols           # normalised x spacing between hex centres
    w_norm      = x_step_norm / 0.75    # normalised full hex width
    h_norm      = w_norm / wh_ratio     # normalised full hex height

    # angles / shear (same logic as hex_lattice_params)
    from py_patterns.param_preparation import cycle_list
    angs = np.radians(cycle_list(angles, nrows if angle_row else ncols))

    # 6 unit offsets for flat-top hex (normalised, relative to centroid)
    unit_offsets = np.array([
        [-w_norm/2, 0],
        [-w_norm/4, h_norm/2],
        [ w_norm/4, h_norm/2],
        [ w_norm/2, 0],
        [ w_norm/4,-h_norm/2],
        [-w_norm/4,-h_norm/2],
    ])

    progress = list(progress)
    params   = []

    for r in range(nrows):
        # cumulative shear (mirrors hex_lattice_params)
        if angle_row:
            current_shear = sum(np.tan(angs[:r]) * h_norm)
            local_shear   = np.tan(angs[r]) * h_norm
        else:
            current_shear = 0.0
            local_shear   = 0.0

        for c in range(ncols):
            # centroid in normalised flat space
            x_base = c * x_step_norm
            y_base = r * h_norm + (0.5 * h_norm if c % 2 == 1 else 0.0)

            prog = progress[(r * ncols + c) % len(progress)]

            # 6 corner offsets (with progress scaling + shear)
            offsets_flat = []
            for ox, oy in unit_offsets * prog:
                if angle_row:
                    shear_x = current_shear + local_shear * (oy + h_norm/2) / h_norm
                    tx = x_base + ox + shear_x
                else:
                    cs_y = sum(np.tan(angs[:c]) * x_step_norm)
                    ls_y = np.tan(angs[c]) * x_step_norm
                    shear_y = cs_y + ls_y * (ox + w_norm/2) / w_norm
                    tx = x_base + ox
                ty = y_base + oy
                offsets_flat.append((tx, ty))

            # centroid in normalised flat space
            cx_flat = np.mean([p[0] for p in offsets_flat])
            cy_flat = np.mean([p[1] for p in offsets_flat])

            # Map normalised flat → (u,v) spiral domain
            # x_flat ∈ [0,1] → u ∈ [u_min, u_max]
            # y_flat ∈ [0, nrows*h_norm] → v ∈ [v_min, v_max]
            y_total = nrows * h_norm

            def flat_to_uv(xf, yf):
                u = u_min + (xf / 1.0)         * u_span
                v = v_min + (yf / y_total)      * v_span
                return u, v

            u_c, v_c = flat_to_uv(cx_flat, cy_flat)

            # Determine which level this cell's u_center falls into
            level = n_levels - 1   # default: innermost
            for k, u_breaks in enumerate(us):
                if u_breaks[0] <= u_c <= u_breaks[-1]:
                    level = k
                    break

            offsets_uv = [flat_to_uv(xf, yf) for xf, yf in offsets_flat]

            params.append({
                'u_center': u_c,
                'v_center': v_c,
                'offsets_uv': offsets_uv,   # list of 6 (u,v) corner positions
                'beta': betas[level],
                'level': level,
                'row': r,
                'col': c,
            })

    return params


# ── Build polygons ────────────────────────────────────────────────────────────

def _hex_cell_to_polygon(offsets_uv, beta, n_edge=16):
    """
    Map 6 hex corner (u,v) positions through exp(beta*(u+iv)).
    Edges between corners are sampled with n_edge intermediate points
    so curved edges stay smooth after the conformal map.
    """
    corners_w = []
    for u, v in offsets_uv:
        pt = _apply_beta(u, v, beta)
        if pt:
            corners_w.append(pt)

    if len(corners_w) < 3:
        return None

    # Resample edges for smooth curves
    pts = []
    n = len(corners_w)
    for i in range(n):
        u0, v0 = offsets_uv[i]
        u1, v1 = offsets_uv[(i + 1) % n]
        for t in np.linspace(0, 1, n_edge, endpoint=False):
            u = u0 * (1 - t) + u1 * t
            v = v0 * (1 - t) + v1 * t
            pt = _apply_beta(u, v, beta)
            if pt:
                pts.append(pt)

    if len(pts) < 4:
        return None
    try:
        p = Polygon(pts)
        p = p if p.is_valid else p.buffer(0)
        return p if not p.is_empty else None
    except Exception:
        return None


# ── Main function ─────────────────────────────────────────────────────────────

def create_spiral_hex_lattice(
    q=4.0, n_levels=6, r_outer=1.0,
    radial_weights=[1.0],
    angular_weights=[1.0],
    progress=[1.0],
    rotation=0.0,
    # hex geometry
    ncols=12, nrows=8,
    wh_ratio=2 / (3 ** 0.5),
    angles=[0.0], angle_row=True,
    scale:float=1000.0,
    n_edge_pts=16,
    plot=False,
    plot_cmap='twilight',
) -> list:
    """
    Spiral variant of create_hex_lattice.

    Parameters mirror create_hex_lattice:
      q               ↔  scale factor per spiral turn
      n_levels        ↔  number of spiral turns
      r_outer         ↔  outer radius
      radial_weights  ↔  non-uniform ring sizes within one level
      angular_weights ↔  non-uniform sector sizes within one revolution
      progress        ↔  progress  (shrink hex toward centroid, 0..1)
      rotation        ↔  rotation  (rotate whole spiral in degrees)
      ncols/nrows     ↔  ncols/nrows  (hex grid density)
      wh_ratio        ↔  wh_ratio
      angles          ↔  angles  (shear)
      angle_row       ↔  angle_row
      n_edge_pts      ↔  n_edge_pts  (samples per hex edge for smooth curves)

    Returns:
      result[row][col] = [Polygon]   — same structure as create_hex_lattice
    """
    params = create_spiral_hex_lattice_params(
        q=q, n_levels=n_levels, r_outer=r_outer,
        radial_weights=radial_weights,
        angular_weights=angular_weights,
        progress=progress,
        rotation=rotation,
        ncols=ncols, nrows=nrows,
        wh_ratio=wh_ratio,
        angles=angles, angle_row=angle_row,
    )

    polys  = []
    colors = []

    for cell in params:
        p = _hex_cell_to_polygon(cell['offsets_uv'], cell['beta'], n_edge=n_edge_pts)
        polys.append(p)
        v_mid = cell['v_center']
        colors.append((v_mid % (2 * np.pi)) / (2 * np.pi))

    if plot:
        valid = [(p, c) for p, c in zip(polys, colors) if p is not None]
        if valid:
            vp, vc = zip(*valid)
            cmap_obj    = cm.get_cmap(plot_cmap)
            rgba_colors = [mcolors.to_hex(cmap_obj(c)) for c in vc]
            ax = GeoSeries(list(vp)).plot(
                color=rgba_colors, edgecolor='black',
                linewidth=0.2, alpha=0.9, figsize=(14, 14),
            )
            ax.set_aspect('equal')
            ax.set_axis_off()
            q_label = q if np.isscalar(q) else f"[{', '.join(str(v) for v in q)}]"
            plt.title(f"Spiral hex  q={q_label}  levels={n_levels}", fontsize=12)
            plt.tight_layout(pad=0)
            plt.show()

    # Build nested result[row][col] = [Polygon]
    return [[[polys[r * ncols + c]] for c in range(ncols)] for r in range(nrows)]
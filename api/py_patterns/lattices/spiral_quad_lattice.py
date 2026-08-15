from typing import Annotated
import numpy as np
from shapely.geometry import Polygon
from shapely.affinity import translate
from geopandas import GeoSeries
import matplotlib.pyplot as plt
import matplotlib.cm as cm
import matplotlib.colors as mcolors

from py_patterns.param_preparation import apply_on_params, cycle_list
from ..models.randomizer import resolveRandomizer

# ── Helpers (mirror of lattice helpers) ──────────────────────────────────────

def make_beta(q):
    """Complex exponent β for the Lenstra–Escher conformal map."""
    ls    = np.log(q)
    denom = ls**2 + 4 * np.pi**2
    return complex(4 * np.pi**2 / denom,
                   2 * np.pi * ls  / denom)

def make_breakpoints(weights, v_min, v_max):
    """
    Proportional weights → breakpoints spanning [v_min, v_max].
    Mirrors cycle_list / cumsum logic from create_lattice_params.
    """
    w = np.asarray(weights, dtype=float)
    w = w / w.sum()
    return v_min + np.concatenate([[0.0], np.cumsum(w)]) * (v_max - v_min)

def _tile_weights(weights_per_period, n_periods):
    """Repeat a weight pattern n_periods times (like cycle_list for the spiral)."""
    return np.tile(np.asarray(weights_per_period, dtype=float), n_periods)

# ── Params (mirrors create_lattice_params) ────────────────────────────────────
def create_spiral_params(
    q: float = 4.0,
    n_levels: int = 6,
    r_outer: float = 1.0,
    radial_weights: list = [1.0],       # proportional heights per ring, per level
    angular_weights: list = [1.0],      # proportional widths per sector, per revolution
    progress: list = [1.0],             # scaling toward cell centre (mirrors lattice)
    rotation: float = 0.0,              # global rotation of the whole spiral in degrees
):
    """
    Returns array of shape (n_cells, 5):
      [u0, u1, v0, v1, cell_index]
    where u = log(r), v = theta, covering the full spiral domain.

    radial_weights  : one entry per ring  WITHIN one level; tiled across n_levels.
    angular_weights : one entry per sector WITHIN one revolution; tiled across n_levels.
    progress        : same semantics as in create_lattice_params — scales each cell
                      toward its centre.  Cycled over cells.
    rotation        : rotates the entire spiral by adding an offset to all v values.
    """
    beta  = make_beta(q)
    log_q = np.log(q)
    u_max = np.log(r_outer)
    u_min = u_max - n_levels * log_q

    rot_rad = np.radians(rotation)

    # Build non-uniform breakpoints
    us = make_breakpoints(_tile_weights(radial_weights,  n_levels),  u_min, u_max)
    vs = make_breakpoints(_tile_weights(angular_weights, n_levels),  
                          rot_rad, rot_rad + n_levels * 2 * np.pi)

    n_u = len(us) - 1
    n_v = len(vs) - 1

    progress = list(progress)

    params = []
    for i in range(n_u):
        for j in range(n_v):
            u0, u1 = us[i], us[i + 1]
            v0, v1 = vs[j], vs[j + 1]

            # progress: scale cell toward its centre in (u,v) space
            prog = progress[(i * n_v + j) % len(progress)]
            if prog < 1.0:
                uc = (u0 + u1) * 0.5
                vc = (v0 + v1) * 0.5
                u0 = uc + (u0 - uc) * prog
                u1 = uc + (u1 - uc) * prog
                v0 = vc + (v0 - vc) * prog
                v1 = vc + (v1 - vc) * prog

            params.append([u0, u1, v0, v1, i * n_v + j])

    return np.array(params), beta


# ── UV → complex plane (mirrors transform_to_cell) ───────────────────────────

def transform_spiral_cell(u0, u1, v0, v1, beta, n_edge=48):
    """
    Map one (u,v) rectangle through w = exp(beta*(u+iv)) to a curved polygon.
    Mirrors transform_to_cell / create_standard_cell_uv combined.
    """
    pts = []

    def add(u, v):
        w = np.exp(beta * complex(u, v))
        if np.isfinite(w.real) and np.isfinite(w.imag):
            pts.append((w.real, w.imag))

    for v in np.linspace(v0, v1, n_edge):   # bottom edge
        add(u0, v)
    for u in np.linspace(u0, u1, n_edge):   # right edge
        add(u, v1)
    for v in np.linspace(v1, v0, n_edge):   # top edge
        add(u1, v)
    for u in np.linspace(u1, u0, n_edge):   # left edge
        add(u, v0)

    if len(pts) < 4:
        return None
    try:
        p = Polygon(pts)
        p = p if p.is_valid else p.buffer(0)
        return p if not p.is_empty else None
    except Exception:
        return None


# ── Main function (mirrors create_quad_lattice) ────────────────────────────────────
@apply_on_params(resolveRandomizer)
def create_spiral_lattice(
    q: Annotated[float, "Scale factor per spiral turn (replaces quad_lattice's widths/heights units)"] = 4.0,
    n_levels: Annotated[int, "Number of spiral turns inward (like nrows)"] = 4,
    r_outer: Annotated[float, "Overall scale / outer radius"] = 1.0,
    n_radial: Annotated[int, "Number of radial subdivisions per turn"] = 4,
    n_angular: Annotated[int, "Number of angular subdivisions per revolution"] = 16,
    radial_weights: Annotated[list, "Proportional ring sizes within one level (like heights)"] = [1.0],
    angular_weights: Annotated[list, "Proportional sector sizes within one revolution (like widths)"] = [1.0],
    progress: Annotated[list, "Per-cell shrink toward its centre (0=point, 1=full), cycled across cells"] = [1.0],
    rotation: Annotated[float, "Rotate the whole spiral in degrees"] = 0.0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x"] = 0.0,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y"] = 0.0,
    n_edge_pts: Annotated[int, "Number of points used to approximate each cell's curved edges"] = 48,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
    plot_cmap: Annotated[str, "Matplotlib colormap name used for the debug plot"] = 'viridis',
) -> list:
    """
    Creates a spiral (Escher–Lenstra) grid of polygons.

    Parameters mirror create_quad_lattice as closely as possible:

      q               ↔  scale factor per spiral turn  (replaces widths/heights units)
      n_levels        ↔  nrows  (number of spiral turns inward)
      r_outer         ↔  overall scale
      radial_weights  ↔  heights  — proportional ring sizes within one level
      angular_weights ↔  widths   — proportional sector sizes within one revolution
      progress        ↔  progress — shrink each cell toward its centre (0=point, 1=full)
      rotation        ↔  rotation — rotate the whole spiral in degrees
      n_edge_pts      ↔  n_edge_pts
      plot            ↔  plot

    Returns:
      Nested list  result[level][sector] = [Polygon]
      matching the  result[row][col] = [Polygon]  format of create_quad_lattice.
    """
    radial_weights = cycle_list(radial_weights, n_radial)
    angular_weights = cycle_list(angular_weights, n_angular)

    params, beta = create_spiral_params(
        q=q, n_levels=n_levels, r_outer=r_outer,
        radial_weights=radial_weights,
        angular_weights=angular_weights,
        progress=progress,
        rotation=rotation,
    )

    n_u = len(set(params[:, 0]))   # number of unique u0 values = radial rings
    n_v = len(set(params[:, 2]))   # number of unique v0 values = angular sectors

    polys  = []
    colors = []

    for row in params:
        u0, u1, v0, v1, idx = row
        p = transform_spiral_cell(u0, u1, v0, v1, beta, n_edge=n_edge_pts)
        polys.append(p)
        # color by angular position within one 2π revolution
        v_mid = (v0 + v1) / 2
        colors.append((v_mid % (2 * np.pi)) / (2 * np.pi))

    if anchor_x != 0. or anchor_y != 0.:
        polys = [translate(p, xoff=anchor_x, yoff=anchor_y) if p is not None else None for p in polys]

    if plot:
        valid_polys  = [p for p in polys if p is not None]
        valid_colors = [c for p, c in zip(polys, colors) if p is not None]
        cmap_obj     = cm.get_cmap(plot_cmap)
        rgba_colors  = [mcolors.to_hex(cmap_obj(c)) for c in valid_colors]
        ax = GeoSeries(valid_polys).plot(
            color=rgba_colors,
            edgecolor='black',
            linewidth=0.2,
            alpha=0.5,
            figsize=(14, 14),
        )
        ax.set_aspect('equal')
        ax.set_axis_off()
        plt.title(f"Spiral lattice  q={q}  levels={n_levels}", fontsize=12)
        plt.tight_layout(pad=0)
        plt.show()

    # Build nested list: result[radial_ring][angular_sector] = [Polygon]
    # mirrors  result[row][col] = [Polygon]
    n_radial  = len(params) // n_v   # rings across all levels
    n_angular = n_v

    lattice_grid = [
        [[polys[r * n_angular + s]] for s in range(n_angular)]
        for r in range(n_radial)
    ]
    return lattice_grid
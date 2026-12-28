"""Voronoi lattice: one cell per seed, the cells being the Voronoi regions of a set of seeds, like a stone mosaic.

The seeds start on a jittered grid, as a Poisson-disc style blue-noise set or at random, optionally weighted by a density (a procedural gradient and/or the
darkness of an image layer: dark = small cells), and are then relaxed with Lloyd's algorithm on a pixel grid weighted by that density. With an image and
`edge_alignment` the cells are grown on a cost map that is expensive to cross at image edges, so their borders follow the edges instead of cutting through
them. Every cell has a (row, column) like the cells of the other lattices: a jittered grid keeps its own, the other distributions sort the seeds into
`nrows` bands of `ncols` seeds, so patterns, repetition groups and colour rules work on it exactly as on a regular lattice. The cells are plain polygons:
the colours come from the app's colour inputs (e.g. a reactive input sampling the image layer), not from here.

The image layer reaches the generator through `IMAGE_RESOLVER` (set by the API layer from the request's `input_layers`).
"""
from typing import Annotated, List, Tuple, Union, Literal, Optional

import numpy as np
import shapely
from shapely.geometry import Polygon, MultiPolygon, box as _box
from annotated_types import Gt, Ge, Interval

from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params
from ..utils.noise import smooth_noise
from ..smart_shapes.smart_shape_helpers import AppliesWhen
from ..pixel_transformer import image_prominence_map
from .lattice_projections import warp_points, apply_lattice_transforms

# layer id -> an object with `.pixels` (H, W, 3 floats 0..1) or None; replaced by the API layer (see func_interface.py)
IMAGE_RESOLVER = lambda layer_id: None  # noqa: E731
# (code, message, **extra) -> None: reports a broken input of the request to the UI; replaced by the API layer like the resolver
WARN = lambda code, message, **extra: None  # noqa: E731

_MAX_GRID = 900
_MIN_PX_PER_CELL = 8


# ---------------------------------------------------------------------------
# density
# ---------------------------------------------------------------------------

def _density_field(grid_w, grid_h, width, height, gradient, angle, prominence, image_density, contrast, noise=0.0, noise_sigma=1.0, rng=None):
    """(grid_h, grid_w) positive weights: larger = smaller cells. `prominence` (0..1, 1 = smallest cells) is what the image asks for, or None."""
    d = np.ones((grid_h, grid_w))
    xs = (np.arange(grid_w) + 0.5) / grid_w * width
    ys = (np.arange(grid_h) + 0.5) / grid_h * height
    if gradient > 0:
        th = np.radians(angle)
        c, s = np.cos(th), np.sin(th)
        half = max(0.5 * (abs(width * c) + abs(height * s)), 1e-9)
        t = ((xs[None, :] - width / 2) * c + (ys[:, None] - height / 2) * s) / half
        d *= np.clip(1.0 + gradient * t, 0.05, None)
    if noise > 0 and rng is not None:
        d *= np.exp(noise * 1.6 * smooth_noise(rng, (grid_h, grid_w), noise_sigma))  # clusters of small and of big cells, organically
    if prominence is not None and image_density > 0:
        d *= (1.0 - image_density) + image_density * (0.05 + 0.95 * np.clip(prominence, 0, 1)) ** max(contrast, 1e-3)
    return np.clip(d, 1e-4, None)


# ---------------------------------------------------------------------------
# seeds
# ---------------------------------------------------------------------------

def _make_sampler(rng, density, width, height):
    """sample(n): n points drawn in proportion to the density (the cumulative table is built once)."""
    gh, gw = density.shape
    cdf = np.cumsum(density.ravel())
    cdf /= cdf[-1]
    def sample(n):
        idx = np.minimum(np.searchsorted(cdf, rng.random(n)), gh * gw - 1)
        iy, ix = np.divmod(idx, gw)
        return np.column_stack([(ix + rng.random(n)) / gw * width, (iy + rng.random(n)) / gh * height])
    return sample


def _sample_from_density(rng, density, width, height, n):
    return _make_sampler(rng, density, width, height)(n)


def _grid_seeds(rng, density, width, height, ncols, nrows, jitter):
    """A structured grid warped by the density (the x positions are the quantiles of the density's marginal along x, the y positions those of its
    distribution inside each column strip), then jittered. Uniform density gives the plain regular grid."""
    gh, gw = density.shape
    xs_edges = np.linspace(0, width, gw + 1)
    ys_edges = np.linspace(0, height, gh + 1)
    col_mass = density.sum(axis=0)
    cx = np.concatenate([[0.0], np.cumsum(col_mass) / col_mass.sum()])
    qx = (np.arange(ncols) + 0.5) / ncols
    x_c = np.interp(qx, cx, xs_edges)
    strip_of_col = np.clip(((cx[:-1] + cx[1:]) / 2 * ncols).astype(int), 0, ncols - 1)
    seeds = np.zeros((nrows, ncols, 2))
    qy = (np.arange(nrows) + 0.5) / nrows
    for j in range(ncols):
        cols = strip_of_col == j
        mass = density[:, cols].sum(axis=1) if cols.any() else density.sum(axis=1)
        cy = np.concatenate([[0.0], np.cumsum(mass) / mass.sum()])
        seeds[:, j, 0] = x_c[j]
        seeds[:, j, 1] = np.interp(qy, cy, ys_edges)
    if jitter > 0:
        sx = np.gradient(seeds[..., 0], axis=1) if ncols > 1 else np.full((nrows, ncols), width)
        sy = np.gradient(seeds[..., 1], axis=0) if nrows > 1 else np.full((nrows, ncols), height)
        seeds[..., 0] += (rng.random((nrows, ncols)) - 0.5) * jitter * np.abs(sx)
        seeds[..., 1] += (rng.random((nrows, ncols)) - 0.5) * jitter * np.abs(sy)
    seeds[..., 0] = np.clip(seeds[..., 0], 0, width)
    seeds[..., 1] = np.clip(seeds[..., 1], 0, height)
    return seeds.reshape(-1, 2)


def _blue_noise_seeds(rng, density, width, height, n, candidates=16):
    """Mitchell's best-candidate sampling, density aware: each new seed is the candidate (drawn in proportion to the density) farthest from the existing
    ones, measured in units of the local spacing (which shrinks with the square root of the density)."""
    from scipy.spatial import cKDTree
    sample = _make_sampler(rng, density, width, height)
    pts = np.zeros((n, 2))
    pts[0] = sample(1)[0]
    gh, gw = density.shape
    tree = cKDTree(pts[:1])
    built = 1
    rebuild_every = max(8, n // 150)
    for k in range(1, n):
        cand = sample(candidates)
        d_tree, _ = tree.query(cand)
        if built < k:  # points added since the tree was built: brute force against those
            recent = pts[built:k]
            d_recent = np.min(np.linalg.norm(cand[:, None, :] - recent[None, :, :], axis=2), axis=1)
            d_tree = np.minimum(d_tree, d_recent)
        ix = np.clip((cand[:, 0] / width * gw).astype(int), 0, gw - 1)
        iy = np.clip((cand[:, 1] / height * gh).astype(int), 0, gh - 1)
        score = d_tree * np.sqrt(density[iy, ix])
        pts[k] = cand[int(np.argmax(score))]
        if k - built + 1 >= rebuild_every:
            tree = cKDTree(pts[:k + 1])
            built = k + 1
    return pts


# ---------------------------------------------------------------------------
# labelling the pixel grid (Euclidean or along image edges) and Lloyd relaxation
# ---------------------------------------------------------------------------

def _euclid_labels(seeds, grid_w, grid_h, width, height):
    from scipy.spatial import cKDTree
    xs = (np.arange(grid_w) + 0.5) / grid_w * width
    ys = (np.arange(grid_h) + 0.5) / grid_h * height
    gx, gy = np.meshgrid(xs, ys)
    _, lab = cKDTree(seeds).query(np.column_stack([gx.ravel(), gy.ravel()]))
    return lab.reshape(grid_h, grid_w)


def _geodesic_labels(seeds, cost, width, height):
    """Which seed reaches each pixel cheapest on the cost map: multi-source Dijkstra, the label found by following the traceback to its source."""
    from skimage.graph import MCP_Geometric
    gh, gw = cost.shape
    sx = np.clip((seeds[:, 0] / width * gw).astype(int), 0, gw - 1)
    sy = np.clip((seeds[:, 1] / height * gh).astype(int), 0, gh - 1)
    starts = list(zip(sy.tolist(), sx.tolist()))
    mcp = MCP_Geometric(cost, fully_connected=True)
    _, tb = mcp.find_costs(starts)
    offsets = np.array(mcp.offsets)
    yy, xx = np.mgrid[0:gh, 0:gw]
    idx = tb.astype(int)
    has_parent = idx >= 0
    py = np.where(has_parent, yy + offsets[np.clip(idx, 0, len(offsets) - 1), 0], yy)
    px = np.where(has_parent, xx + offsets[np.clip(idx, 0, len(offsets) - 1), 1], xx)
    parent = np.clip(py, 0, gh - 1) * gw + np.clip(px, 0, gw - 1)
    parent = parent.ravel()
    for _ in range(int(np.ceil(np.log2(max(gh * gw, 2)))) + 1):  # pointer jumping: every pixel ends on its source
        nxt = parent[parent]
        if np.array_equal(nxt, parent):
            break
        parent = nxt
    owner = np.full(gh * gw, -1)
    seed_pix = sy * gw + sx
    owner[seed_pix] = np.arange(len(seeds))
    lab = owner[parent]
    lab[lab < 0] = _euclid_labels(seeds, gw, gh, width, height).ravel()[lab < 0]  # unreachable pixels (cannot happen on a connected grid)
    return lab.reshape(gh, gw)


def _edge_pusher(edge, width, height, limit=0.25):
    """A function that moves every seed standing on an image edge (its edge strength above `limit`) to the nearest pixel that is not: a seed in the band would
    only own a thin sliver of it, whereas the cells on both sides of an edge should meet in the middle of it."""
    from scipy.ndimage import distance_transform_edt
    gh, gw = edge.shape
    low = edge < limit
    if not low.any() or low.all():
        return lambda seeds: seeds
    _, (iy, ix) = distance_transform_edt(~low, return_indices=True)
    def push(seeds):
        px = np.clip((seeds[:, 0] / width * gw).astype(int), 0, gw - 1)
        py = np.clip((seeds[:, 1] / height * gh).astype(int), 0, gh - 1)
        on_edge = edge[py, px] >= limit
        if on_edge.any():
            seeds = seeds.copy()
            seeds[on_edge, 0] = (ix[py[on_edge], px[on_edge]] + 0.5) / gw * width
            seeds[on_edge, 1] = (iy[py[on_edge], px[on_edge]] + 0.5) / gh * height
        return seeds
    return push


def _relax(seeds, density, cost, width, height, iterations, strength, push=None):
    gh, gw = density.shape
    xs = (np.arange(gw) + 0.5) / gw * width
    ys = (np.arange(gh) + 0.5) / gh * height
    gx, gy = np.meshgrid(xs, ys)
    n = len(seeds)
    if push is not None:
        seeds = push(seeds)
    for _ in range(iterations):
        lab = _geodesic_labels(seeds, cost, width, height) if cost is not None else _euclid_labels(seeds, gw, gh, width, height)
        flat = lab.ravel()
        w = density.ravel()
        mass = np.bincount(flat, weights=w, minlength=n)
        cx = np.bincount(flat, weights=w * gx.ravel(), minlength=n)
        cy = np.bincount(flat, weights=w * gy.ravel(), minlength=n)
        ok = mass > 0
        target = seeds.copy()
        target[ok, 0] = cx[ok] / mass[ok]
        target[ok, 1] = cy[ok] / mass[ok]
        seeds = seeds + strength * (target - seeds)
        if push is not None:
            seeds = push(seeds)
    return seeds


# ---------------------------------------------------------------------------
# cells
# ---------------------------------------------------------------------------

def _vector_cells(seeds, width, height):
    """The Voronoi cell of every seed clipped to the domain, exactly: the seeds are mirrored across the four edges so that every real cell is bounded."""
    from scipy.spatial import Voronoi
    n = len(seeds)
    mirrors = [seeds * [-1, 1], seeds * [-1, 1] + [2 * width, 0], seeds * [1, -1], seeds * [1, -1] + [0, 2 * height]]
    vor = Voronoi(np.vstack([seeds] + mirrors))
    clip = _box(0, 0, width, height)
    cells = []
    for i in range(n):
        region = vor.regions[vor.point_region[i]]
        poly = None
        if region and -1 not in region:
            poly = Polygon(vor.vertices[region]).buffer(0).intersection(clip)
        cells.append(poly)
    return cells


def _raster_cells(labels, n, width, height):
    """Polygons of the labelled pixel regions (their outline pushed out by half a pixel so neighbours meet), simplified a little."""
    import cv2
    gh, gw = labels.shape
    sx, sy = width / gw, height / gh
    clip = _box(0, 0, width, height)
    cells = []
    for i in range(n):
        mask = (labels == i).astype(np.uint8)
        if not mask.any():
            cells.append(None)
            continue
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        best, area = None, -1.0
        for c in contours:
            if len(c) < 3:
                continue
            pts = (c.reshape(-1, 2).astype(float) + 0.5) * [sx, sy]
            p = Polygon(pts).buffer(0)
            if p.area > area:
                best, area = p, p.area
        if best is None:  # a single pixel or a line
            ys, xs = np.nonzero(mask)
            best = _box((xs.min()) * sx, (ys.min()) * sy, (xs.max() + 1) * sx, (ys.max() + 1) * sy)
        poly = best.buffer(0.5 * max(sx, sy), join_style=2).simplify(0.4 * max(sx, sy)).intersection(clip)
        cells.append(poly)
    return cells


def _as_polygon(geom, seed_xy):
    """The largest polygon of a geometry, or a tiny square around the seed when there is none (a cell must never be missing: it would shift every index)."""
    if geom is not None and not geom.is_empty:
        if geom.geom_type == 'Polygon':
            return geom
        parts = [g for g in getattr(geom, 'geoms', []) if g.geom_type == 'Polygon' and not g.is_empty]
        if parts:
            return max(parts, key=lambda g: g.area)
    x, y = seed_xy
    return _box(x - 0.5, y - 0.5, x + 0.5, y + 0.5)


def _round_corners(poly, radius):
    """Rounded corners: an opening (shrink, grow back) with round joins; never more than the cell can take."""
    if radius <= 0:
        return poly
    inset = poly.buffer(-radius, join_style=1)
    if inset.is_empty:
        return poly
    out = inset.buffer(radius, quad_segs=8, join_style=1)
    return out if (not out.is_empty and out.geom_type == 'Polygon') else poly


# ---------------------------------------------------------------------------
# the lattice
# ---------------------------------------------------------------------------

@apply_on_params(resolveRandomizer)
def create_voronoi_lattice(
    ncols: Annotated[int, Ge(1), "Number of seed columns"] = 12,
    nrows: Annotated[int, Ge(1), "Number of seed rows"] = 12,
    scale: Annotated[float, Gt(0), "Average distance between neighbouring seeds (cells are about this big)"] = 450.0,
    aspect_ratio: Annotated[float, Gt(0), "Height of a seed row relative to the column width (1 = square cells on average)"] = 1.0,
    distribution: Annotated[Literal['jittered_grid', 'poisson_disc', 'uniform_random'], "How the seeds are placed: on a jittered grid (keeps its rows and columns), evenly spread (blue noise) or at random"] = 'jittered_grid',
    jitter: Annotated[float, Interval(ge=0, le=1), "Jittered grid: how far a seed may move from its grid position, as a fraction of the spacing"] = 0.6,
    relax_iterations: Annotated[int, Ge(0), "Lloyd relaxation steps: 0 keeps the raw seeds, more makes the cells more even"] = 3,
    relax_strength: Annotated[float, Interval(ge=0, le=1), "How far a seed moves toward the centre of mass of its cell in each step"] = 1.0,
    density_gradient: Annotated[float, Interval(ge=0, le=1), "Smaller cells toward one side (0 = even)"] = 0.0,
    density_angle: Annotated[float, "Direction of the density gradient in degrees (the side with the smaller cells)"] = 0.0,
    density_noise: Annotated[float, Interval(ge=0, le=1), "Uneven cell sizes: organic clusters of small and of big cells (0 = even)"] = 0.0,
    image_layer: Annotated[Optional[str], "Image layer that guides the cells: dark areas get small cells, edges are followed (empty: none)"] = None,
    density_source: Annotated[Literal['brightness', 'color_distance', 'palette_fit'], "What the image sets the density by: its brightness, how close its colours are to `density_color`, or whether they are nearer to a colour of the `palette` than to the `background_color` (small cells where the picture has detail)", AppliesWhen('image_layer', ('*',))] = 'brightness',
    density_color: Annotated[Union[str, dict], "Colour (or colour image) the cells gather around when the density follows colour distance", AppliesWhen('density_source', ('color_distance',))] = '#000000',
    palette: Annotated[list, "The colours (or colour images) the picture is made of: at least one", AppliesWhen('density_source', ('palette_fit',))] = [],
    background_color: Annotated[Union[str, dict], "The background colour (or image): areas near it get big cells", AppliesWhen('density_source', ('palette_fit',))] = '#ffffff',
    image_density: Annotated[float, Interval(ge=0, le=1), "How strongly the image's darkness sets the cell size", AppliesWhen('image_layer', ('*',))] = 0.8,
    density_contrast: Annotated[float, Gt(0), "Contrast of the density from the image (above 1 = more extreme)", AppliesWhen('image_layer', ('*',))] = 1.5,
    invert_density: Annotated[bool, "Light areas get the small cells instead of dark ones", AppliesWhen('image_layer', ('*',))] = False,
    edge_alignment: Annotated[float, Interval(ge=0, le=1), "How strongly cell borders follow the image's edges (0 = ignore them)", AppliesWhen('image_layer', ('*',))] = 0.5,
    image_fit: Annotated[Literal['cover', 'fit', 'stretch'], "How the image is laid over the lattice area", AppliesWhen('image_layer', ('*',))] = 'cover',
    corner_radius: Annotated[float, Interval(ge=0, le=0.5), "Rounded cell corners, as a fraction of the spacing"] = 0.0,
    curvature: Annotated[float, "Global projection curvature"] = 0.0,
    auto_curvature: Annotated[bool, "Calculate curvature from width"] = False,
    rotation: Annotated[float, "Rigid rotation of the whole lattice in degrees, around the center of its center cell"] = 0.0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x, applied after curvature/rotation"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y, applied after curvature/rotation"] = 0.,
    scale_x: Annotated[float, "Post-hoc horizontal scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    scale_y: Annotated[float, "Post-hoc vertical scale of the whole lattice (Transform group, applied after generation)"] = 1.0,
    skew_x: Annotated[float, "Post-hoc skew angle along x (Transform group, applied after generation)"] = 0.0,
    skew_y: Annotated[float, "Post-hoc skew angle along y (Transform group, applied after generation)"] = 0.0,
    buffer: Annotated[float, "Per-cell outline buffer distance, positive grows/negative shrinks: negative leaves a gap between the cells (Transform group)"] = 0.0,
    scale_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for scale_x/scale_y ('center', 'centroid', or (x,y))"] = 'center',
    skew_origin: Annotated[Union[str, Tuple[float, float]], "Pivot for skew_x/skew_y ('center', 'centroid', or (x,y))"] = 'center',
    seed: Annotated[Optional[int], "set the random seed"] = None,
    return_type: Annotated[Literal['list', 'array', 'multipolygon'], "Output format"] = 'list',
    plot: Annotated[bool, "Visualize results"] = False,
) -> Union[List[List[List[Polygon]]], np.ndarray, MultiPolygon]:
    """Generates a Voronoi lattice: nrows x ncols cells, the Voronoi regions of seeds that are spread by a distribution, a density (gradient and/or image) and
    Lloyd relaxation, optionally following the edges of an image layer."""
    rng = np.random.default_rng(int(seed) if isinstance(seed, (int, float)) and not isinstance(seed, bool) else None)
    n = int(nrows) * int(ncols)
    width = ncols * scale
    height = nrows * scale * aspect_ratio

    # the grid everything is measured on (about 8 pixels per cell at least)
    longest = max(ncols, nrows)
    grid = int(np.clip(max(256, _MIN_PX_PER_CELL * longest), 64, _MAX_GRID))
    if width >= height:
        grid_w, grid_h = grid, max(8, int(round(grid * height / width)))
    else:
        grid_h, grid_w = grid, max(8, int(round(grid * width / height)))

    layer = IMAGE_RESOLVER(image_layer) if image_layer else None
    if image_layer and (layer is None or getattr(layer, 'pixels', None) is None):
        WARN('missing_image_layer', f"The lattice follows the image layer '{image_layer}', which is not available; the plain density is used.", layer_id=image_layer)
    prominence, lum = (None, None)
    if layer is not None:
        prominence, lum = image_prominence_map(layer, IMAGE_RESOLVER, grid_w, grid_h, width, height, image_fit, density_source, density_color, palette or [], background_color, invert_density)
    density = _density_field(grid_w, grid_h, width, height, density_gradient, density_angle, prominence, image_density, density_contrast,
                             density_noise, 2.0 * grid_w / max(int(ncols), 1), rng)

    cost = None
    push = None
    if lum is not None and edge_alignment > 0:
        from scipy.ndimage import gaussian_gradient_magnitude
        mag = gaussian_gradient_magnitude(lum.astype(float), sigma=max(1.0, grid / 200.0))
        top = np.percentile(mag, 99)
        edge = np.clip(mag / top, 0, 1) if top > 1e-9 else np.zeros_like(mag)
        cost = 1.0 + 200.0 * edge_alignment * edge
        push = _edge_pusher(edge, width, height)

    # seeds
    if distribution == 'jittered_grid':
        seeds = _grid_seeds(rng, density, width, height, int(ncols), int(nrows), jitter)
        keep_order = True
    elif distribution == 'poisson_disc':
        seeds = _blue_noise_seeds(rng, density, width, height, n)
        keep_order = False
    else:
        seeds = _sample_from_density(rng, density, width, height, n)
        keep_order = False

    seeds = _relax(seeds, density, cost, width, height, int(relax_iterations), float(relax_strength), push)
    seeds[:, 0] = np.clip(seeds[:, 0], 0, width)
    seeds[:, 1] = np.clip(seeds[:, 1], 0, height)

    # (row, column) of every cell: the seed's own for a grid, otherwise bands by y of ncols seeds each, ordered by x
    if keep_order:
        order = np.arange(n)
    else:
        by_y = np.argsort(seeds[:, 1], kind='stable')
        order = np.concatenate([row[np.argsort(seeds[row, 0], kind='stable')] for row in by_y.reshape(nrows, ncols)])
    seeds = seeds[order]

    # the cells
    if cost is not None:
        raw = _raster_cells(_geodesic_labels(seeds, cost, width, height), n, width, height)
    else:
        raw = _vector_cells(seeds, width, height)
    polys = [_round_corners(_as_polygon(g, seeds[i]), corner_radius * scale) for i, g in enumerate(raw)]

    # rotation about the centre cell, curvature, anchor (the same order the other lattices use)
    coords = np.empty(n, dtype=object)
    for i, p in enumerate(polys):
        coords[i] = p
    centre_idx = (nrows // 2) * ncols + (ncols // 2)
    pivot = np.array(polys[centre_idx].centroid.coords[0])
    if abs(rotation) > 1e-6:
        th = np.radians(rotation)
        r = np.array([[np.cos(th), -np.sin(th)], [np.sin(th), np.cos(th)]])
        coords = shapely.transform(coords, lambda pts: (pts - pivot) @ r.T + pivot)
    if auto_curvature:
        curvature = (2 * np.pi) / width
    if curvature != 0:
        coords = shapely.transform(coords, lambda pts: warp_points(pts, curvature))
    if anchor_x != 0. or anchor_y != 0.:
        coords = shapely.transform(coords, lambda pts: pts + np.array([anchor_x, anchor_y]))
    polys = apply_lattice_transforms(list(coords), scale_x, scale_y, skew_x, skew_y, buffer, scale_origin, skew_origin)

    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt
        GeoSeries(polys).plot(figsize=(12, 12), cmap='viridis', edgecolor='black', alpha=0.6)
        plt.axis('equal')
        plt.show()

    if return_type == 'list':
        arr = np.empty(n, dtype=object)
        for i, p in enumerate(polys):
            arr[i] = p
        arr = arr.reshape(nrows, ncols)
        return [[[arr[r][c]] for c in range(ncols)] for r in range(nrows)]
    if return_type == 'array':
        arr = np.empty(n, dtype=object)
        for i, p in enumerate(polys):
            arr[i] = p
        return arr.reshape(nrows, ncols)
    return MultiPolygon(polys)

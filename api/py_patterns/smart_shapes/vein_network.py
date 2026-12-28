"""Vein Network: an organic, hierarchical net of veins (slime-mould / leaf look) whose thickness follows an image (adapted from the vein_pattern.py draft).

A few big rounded cells give thick trunks that taper along their length and swell into hubs; smaller cells next to the trunks give branches that fade out as dead
ends; hairlines come off those (see `_network_signed`). The veins are everything closer to those lines than half their local width, computed on a raster and
vectorised with cv2 (holes kept).

The image reaches the generator through `IMAGE_RESOLVER` / `WARN` (set by the API layer, like the Voronoi lattice); how an image is read (brightness /
colour distance, laid over the domain) is `pixel_transformer.image_prominence_map`, shared with the Voronoi lattice and the reactive pixel inputs.
Colours are not this shape's business: fill / edge / background come from the layer's and the shape's own style (and the colour rule's image fit), so the draft's
two-colour shader is gone. The pieces are colour groups (`grouped_by_part`).
"""
from typing import Annotated, Literal, Optional, Union

import cv2
from scipy.spatial import cKDTree
import numpy as np
from annotated_types import Gt, Ge, Interval
from scipy.ndimage import gaussian_filter
from shapely.geometry import Polygon, MultiPolygon, box
from shapely.ops import unary_union
from shapely.validation import make_valid

from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params
from ..utils.world_noise import value_noise, jittered_cell_points, hash_normal
from ..pixel_transformer import image_prominence_map, placement_from
from .smart_shape_helpers import apply_geom_transforms, AppliesWhen, grouped_by_part

# layer id -> an object with `.pixels` (H, W, 3 floats 0..1) or None; replaced by the API layer (see func_interface.py)
IMAGE_RESOLVER = lambda layer_id: None  # noqa: E731
# (code, message, **extra) -> None: reports a broken input of the request to the UI; replaced by the API layer
WARN = lambda code, message, **extra: None  # noqa: E731

_MAX_GRID = 800


def _weighted_fields(seeds, radii, gx, gy, k=8):
    """The three smallest additively weighted distances |x - s_i| - r_i (of the k nearest seeds) at every raster point, each (h, w). The weights make the
    borders between cells arcs (a big cell bulges into a small one) instead of straight lines."""
    d, idx = cKDTree(seeds).query(np.column_stack([gx.ravel(), gy.ravel()]), k=min(k, len(seeds)))
    f = d - radii[idx]
    f.sort(axis=1)
    return [f[:, i].reshape(gx.shape) for i in range(3)]


def _network_signed(width, height, grid_w, grid_h, feature_size, size_variation, hub_size, warp, seed, thickness, prominence):
    """Signed distance (world units, < 0 inside a vein) of a hierarchical, organic vein net, built the way such a net grows rather than as the borders of one set
    of cells: (1) a few BIG rounded cells (additively weighted Voronoi: arcs, big cells bulging into small ones); their borders are the trunks, thin in the
    middle of a side and swelling into hubs where three cells meet; (2) smaller cells that only exist next to the trunks (and, with an image, where it is
    prominent): their borders are the branches, fading out (tapering dead ends) into the big cells; (3) hairlines next to the branches. The levels are joined by
    a smooth minimum, which fills the corners between trunk and branch like a web. Computed at half the raster resolution (everything in it is smooth).

    Everything random is a function of WORLD position and the seed (utils/world_noise.py: seeds are hashes of lattice cells, noise is evaluated at world points),
    with the box centre as the origin: a bigger or smaller box shows more or less of the SAME net instead of drawing a new one.
    `thickness` (world units, (grid_h, grid_w)) sets the trunk width; branches and hairlines are fractions of it. `prominence` (0..1 or None): where the image is
    prominent there are more small cells."""
    gw, gh = max(grid_w // 2, 8), max(grid_h // 2, 8)
    ux, uy = width / gw, height / gh
    unit2 = 0.5 * (ux + uy)
    spacing = feature_size * 0.5
    X, Y = np.meshgrid((np.arange(gw) + 0.5) * ux - width / 2, (np.arange(gh) + 0.5) * uy - height / 2)
    amount = warp * spacing * 0.3
    Qx = X + amount * value_noise(X, Y, seed, spacing * 2.4, 11)
    Qy = Y + amount * value_noise(X, Y, seed, spacing * 2.4, 12)
    thick = cv2.resize(thickness.astype(np.float32), (gw, gh), interpolation=cv2.INTER_AREA)
    mean_t = max(float(thick.mean()), 1e-6)
    # An image should show: the width follows the thickness more than proportionally (1.5 power around the average), so dark areas get clearly fatter veins.
    base = mean_t * (thick / mean_t) ** 1.5 * 0.5  # trunk width, world units

    margin = 3.0 * spacing
    bounds = (float(Qx.min()) - margin, float(Qy.min()) - margin, float(Qx.max()) + margin, float(Qy.max()) + margin)
    if prominence is not None:
        pg = prominence.astype(np.float32)

        def image_factor(x, y):  # more small cells where the image is prominent
            ix = np.clip(((x + width / 2) / width * pg.shape[1]).astype(int), 0, pg.shape[1] - 1)
            iy = np.clip(((y + height / 2) / height * pg.shape[0]).astype(int), 0, pg.shape[0] - 1)
            return 0.3 + 1.4 * pg[iy, ix]
    else:
        image_factor = lambda x, y: 1.0  # noqa: E731

    sigma_w = 0.3 + 0.6 * size_variation
    # 1. trunks. The weights stay below the distance between neighbouring seeds: a weight difference as big as that makes one cell swallow its neighbour (a wide,
    # flat border).
    s0, _, i0, j0 = jittered_cell_points(seed, bounds, spacing, 0.85, 1)
    r0 = spacing * 0.3 * np.exp(np.clip(sigma_w * hash_normal(seed, i0, j0, 1), -0.7, 0.6))
    f1, f2, f3 = _weighted_fields(s0, r0, Qx, Qy)
    edge0, junction0 = 0.5 * (f2 - f1), 0.5 * (f3 - f1)
    swell = np.exp(0.5 * value_noise(X, Y, seed, spacing * 5.0, 13))  # some trunks are fatter than others
    hub = np.exp(-junction0 / (0.45 * spacing))
    w0 = np.minimum(base * swell * (0.25 + 1.8 * hub_size * hub), 7.0 * base)  # a hub swells, but never into a lake
    fields = [edge0 - 0.5 * w0]
    band0 = np.clip(1.0 - edge0 / (0.6 * spacing), 0.0, 1.0) ** 1.5

    def level(level_spacing, parent_band_at, salt, weight_sigma):
        """Seeds of a finer level: candidates on a fine jittered lattice, kept with a probability that is high next to the parent's veins (and, with an image,
        where it is prominent)."""
        cand, u, ic, jc = jittered_cell_points(seed, bounds, level_spacing * 0.75, 0.9, salt)
        keep = np.clip(parent_band_at(cand[:, 0], cand[:, 1]) * image_factor(cand[:, 0], cand[:, 1]), 0.0, 1.0) * 0.9 > u
        pts, ii, jj = cand[keep], ic[keep], jc[keep]
        if len(pts) < 4:
            return None
        return pts, level_spacing * 0.3 * np.exp(weight_sigma * hash_normal(seed, ii, jj, salt))

    def band0_at(x, y):
        a, b, _ = _weighted_fields(s0, r0, x, y)
        return np.clip(1.0 - 0.5 * (b - a) / (0.6 * spacing), 0.0, 1.0) ** 1.5

    # 2. branches: smaller cells near the trunks, their borders fade out
    sp1 = spacing * 0.55
    lv1 = level(sp1, lambda x, y: 0.05 + band0_at(x, y), 2, 0.5)
    if lv1 is not None:
        g1, g2, _ = _weighted_fields(lv1[0], lv1[1], Qx, Qy)
        edge1 = 0.5 * (g2 - g1)
        tip1 = np.clip(0.5 + 0.7 * value_noise(X, Y, seed, spacing * 1.6, 21) + 0.8 * band0, 0.0, 1.0)
        fields.append(edge1 - 0.5 * (0.8 * base * band0 * tip1))
        band1 = np.clip(1.0 - edge1 / (0.7 * sp1), 0.0, 1.0) ** 1.5 * band0

        # 3. hairlines next to the branches
        def band1_at(x, y):
            a, b, _ = _weighted_fields(lv1[0], lv1[1], x, y)
            return np.clip(1.0 - 0.5 * (b - a) / (0.7 * sp1), 0.0, 1.0) ** 1.5 * band0_at(x, y)

        sp2 = sp1 * 0.5
        lv2 = level(sp2, lambda x, y: 0.02 + band1_at(x, y), 3, 0.4)
        if lv2 is not None:
            h1, h2, _ = _weighted_fields(lv2[0], lv2[1], Qx, Qy)
            edge2 = 0.5 * (h2 - h1)
            tip2 = np.clip(0.4 + 0.8 * value_noise(X, Y, seed, spacing * 1.0, 22) + band1, 0.0, 1.0)
            fields.append(edge2 - 0.5 * (0.36 * base * band1 * tip2))
    stack = np.stack(fields)
    low = stack.min(axis=0)
    k = np.clip(0.5 * base, 0.2 * unit2, 1.5 * unit2)  # softness of the union: follows the local width, so thin veins are not fattened by their own corner fillets
    signed = low - k * np.log(np.sum(np.exp(-(stack - low) / k), axis=0))
    return cv2.resize(signed.astype(np.float32), (grid_w, grid_h), interpolation=cv2.INTER_CUBIC)


def _thickness_map(grid_w, grid_h, width, height, layer, min_thickness, max_thickness, image_strength, contrast, invert, placement, source, color):
    """(grid_h, grid_w) vein thickness in domain units, and the image's prominence (0..1, 1 = thickest) it came from (None without an image)."""
    mid = 0.5 * (min_thickness + max_thickness)
    prom, _ = (image_prominence_map(layer, IMAGE_RESOLVER, grid_w, grid_h, width, height, 'stretch', source, color, (), '#ffffff', invert, placement)
               if layer is not None else (None, None))
    if prom is None or image_strength <= 0:
        return np.full((grid_h, grid_w), mid), None
    dark = np.clip(prom, 0.0, 1.0) ** max(contrast, 1e-3)
    return mid + image_strength * (min_thickness + dark * (max_thickness - min_thickness) - mid), dark


def _polygons_from_signed(signed, unit, smooth, simplify, min_area):
    """Shapely polygons (with holes), in domain units, of the region where `signed` < 0. The field is upsampled 2x (cubic) before it is cut at 0, so veins
    thinner than a raster pixel keep their line instead of vanishing in the pixel grid."""
    if smooth > 0:
        signed = gaussian_filter(signed, smooth)
    up = cv2.resize(signed, (signed.shape[1] * 2, signed.shape[0] * 2), interpolation=cv2.INTER_CUBIC)
    unit = unit / 2.0
    binary = (up < 0).astype(np.uint8)
    contours, hierarchy = cv2.findContours(binary, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    if hierarchy is None:
        return []
    hierarchy = hierarchy[0]
    out = []
    for i, c in enumerate(contours):
        if hierarchy[i][3] != -1 or len(c) < 4:  # holes are cut out of their outer ring below
            continue
        # buffer(0) resolves the pinch points a pixel contour has where two veins touch diagonally (they would make the ring invalid and lose area)
        poly = Polygon((c.reshape(-1, 2).astype(float) + 0.5) * unit).buffer(0)
        holes = []
        child = hierarchy[i][2]
        while child != -1:
            if len(contours[child]) >= 4:
                holes.append(Polygon((contours[child].reshape(-1, 2).astype(float) + 0.5) * unit).buffer(0))
            child = hierarchy[child][0]
        if holes:
            poly = poly.difference(unary_union(holes))
        if simplify > 0:
            poly = poly.simplify(simplify * unit, preserve_topology=True)
        if poly.is_empty or poly.area < min_area:
            continue
        out.extend(g for g in (poly.geoms if hasattr(poly, 'geoms') else [poly]) if isinstance(g, Polygon) and g.area >= min_area)
    return out


def _coverage_cost(signed, target_blurred, sigma):
    """How far the veins' local coverage is from what the image asks for (blurred squared deviation, on a quarter-size raster); lower is better."""
    small = cv2.resize((signed < 0).astype(np.float32), (target_blurred.shape[1], target_blurred.shape[0]), interpolation=cv2.INTER_AREA)
    return float(np.mean((gaussian_filter(small, sigma) - target_blurred) ** 2))


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
def create_vein_network(
    scale: Annotated[float, Gt(0), "Width of the net (the size every shape is scaled by)"] = 1200.0,
    aspect_ratio: Annotated[float, Gt(0), "Height relative to the width"] = 1.0,
    feature_size: Annotated[float, Gt(0), "Width of one group of big cells (a big cell is about half of it): a larger box (scale, aspect ratio) holds more of them; smaller = a finer, denser net"] = 400.0,
    size_variation: Annotated[float, Interval(ge=0, le=1), "How uneven the cells are (0 = all alike, 1 = big and tiny cells side by side)"] = 0.5,
    hub_size: Annotated[float, Ge(0), "How much a vein swells where cells meet"] = 1.2,
    warp: Annotated[float, Ge(0), "How strongly the structure is bent (how curved the borders are)"] = 1.0,
    min_thickness: Annotated[float, Ge(0), "Vein thickness where the image is light (or far from the colour)"] = 3.0,
    max_thickness: Annotated[float, Ge(0), "Vein thickness where the image is dark (or close to the colour)"] = 30.0,
    image_layer: Annotated[Optional[str], "Image layer that sets the thickness (empty: every vein has the average of min and max thickness)"] = None,
    thickness_source: Annotated[Literal['brightness', 'color_distance'], "What the image sets the thickness by: its brightness, or how close its colours are to `thickness_color` (the same readings as a reactive pixel input)", AppliesWhen('image_layer', ('*',))] = 'brightness',
    thickness_color: Annotated[Union[str, dict], "Colour (or colour image) the veins thicken around when the thickness follows colour distance", AppliesWhen('thickness_source', ('color_distance',))] = '#000000',
    image_strength: Annotated[float, Interval(ge=0, le=1), "How strongly the image sets the thickness (0 = not at all)", AppliesWhen('image_layer', ('*',))] = 1.0,
    image_contrast: Annotated[float, Gt(0), "Contrast of the thickness from the image (above 1 = more extreme)", AppliesWhen('image_layer', ('*',))] = 1.0,
    invert_image: Annotated[bool, "Light areas get the thick veins instead of dark ones", AppliesWhen('image_layer', ('*',))] = False,
    optimize_scale: Annotated[bool, "Try a few feature sizes around the given one and keep the net whose vein coverage matches the image best (needs an image)", AppliesWhen('image_layer', ('*',))] = False,
    invert: Annotated[bool, "On: the spaces between the veins (the cells, as separate shapes); off: the veins themselves (one connected web)"] = True,
    smoothing: Annotated[float, Ge(0), "Rounding of the vein outlines, in raster pixels (0 = raw; more rounds the junctions into smooth webs, but erases hairlines)"] = 0.6,
    min_area: Annotated[float, Ge(0), "Drop pieces smaller than this area (the small specks where hairlines end)"] = 120.0,
    place_x: Annotated[Optional[float], "Set by the app: canvas x of the shape's origin, so an image layer is read where the shape really lies (empty: the image is stretched over the shape)"] = None,
    place_y: Annotated[Optional[float], "Set by the app: canvas y of the shape's origin"] = None,
    place_scale: Annotated[float, "Set by the app: canvas units per unit of the shape (the preview's extra scale)"] = 1.0,
    place_cx: Annotated[Optional[float], "Set by the app: canvas x of the shape's centre when it was last read from the image (to notice when it was moved)"] = None,
    place_cy: Annotated[Optional[float], "Set by the app: canvas y of that centre"] = None,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of scale)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of scale)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
) -> "Polygon | MultiPolygon":
    """The vein net (see the module doc), centred on the origin plus the anchor."""
    width = scale
    height = width * aspect_ratio
    if width >= height:
        grid_w, grid_h = _MAX_GRID, max(16, int(round(_MAX_GRID * height / width)))
    else:
        grid_h, grid_w = _MAX_GRID, max(16, int(round(_MAX_GRID * width / height)))
    unit = width / grid_w  # domain units per raster pixel
    lo, hi = sorted((float(min_thickness), float(max_thickness)))

    layer = IMAGE_RESOLVER(image_layer) if image_layer else None
    if image_layer and (layer is None or getattr(layer, 'pixels', None) is None):
        WARN('missing_image_layer', f"The vein network follows the image layer '{image_layer}', which is not available; the average thickness is used.", layer_id=image_layer)
        layer = None
    thickness, dark = _thickness_map(grid_w, grid_h, width, height, layer, lo, hi, image_strength, image_contrast, invert_image,
                                     placement_from(place_x, place_y, place_scale, anchor_x * scale, anchor_y * scale), thickness_source, thickness_color)

    def build(size_factor):
        return _network_signed(width, height, grid_w, grid_h, feature_size * size_factor, float(size_variation), float(hub_size), float(warp),
                               0 if seed is None else int(seed), thickness, dark)

    factors = [1.0]
    if optimize_scale and dark is not None:
        factors = [0.8, 0.9, 1.0, 1.1, 1.25]  # a few feature sizes around the given one
    target_blurred = None
    if dark is not None:
        small_dark = cv2.resize(dark.astype(np.float32), (max(8, grid_w // 4), max(8, grid_h // 4)), interpolation=cv2.INTER_AREA)
        target_blurred = gaussian_filter(small_dark, 3.0)
    best_signed, best_cost = None, float('inf')
    for factor in factors:
        signed = build(factor)
        cost = _coverage_cost(signed, target_blurred, 3.0) if dark is not None else 0.0
        if cost < best_cost:
            best_signed, best_cost = signed, cost

    polys = _polygons_from_signed(best_signed, unit, float(smoothing), 0.6, float(min_area))
    merged = unary_union(polys) if polys else Polygon()
    from shapely.affinity import translate
    if invert:
        frame = box(0.0, 0.0, width, height)
        merged = frame.difference(merged)  # the spaces between the veins
    return grouped_by_part(translate(merged, -width / 2 + anchor_x * width, -height / 2 + anchor_y * width), 'cell' if invert else 'vein')

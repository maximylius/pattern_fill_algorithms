"""Voronoi Pattern: white cells separated by a dark gap, like stained glass / cracked mud, as ONE shape (adapted from the voronoi_pattern.py draft).

The cells are the Voronoi regions of seeds drawn from WORLD position (utils/world_noise.py): a hash of the seed and a fine lattice cell decides whether a seed is
there and where, and the uneven cell sizes come from noise evaluated at world points. So a bigger or smaller box (scale, aspect ratio) shows more or less of the
SAME pattern, and the same seed always gives the same cell at the same place. Lloyd relaxation is local (a ring of seeds around the box, one more cell wide than
the steps can travel). The cells are pulled in by half the gap and get rounded corners; `invert` returns the gaps instead (the dark web as one connected shape,
the cells as its holes). An image (a layer, read through the Voronoi lattice module's IMAGE_RESOLVER / WARN hooks) makes cells small where it is prominent.
"""
from typing import Annotated, Literal, Optional, Union

import numpy as np
import shapely
from annotated_types import Gt, Ge, Interval
from shapely.affinity import translate
from shapely.geometry import MultiPoint, MultiPolygon, Point, Polygon, box
from shapely.ops import unary_union, voronoi_diagram

from ..lattices import voronoi_lattice as _lattice_module
from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params
from ..pixel_transformer import image_prominence_map, placement_from
from ..utils.world_noise import value_noise, jittered_cell_points
from .smart_shape_helpers import apply_geom_transforms, grouped_by_part, AppliesWhen, GroupedGeom


def _inset_rounded(cell, inset, radius):
    """The cell pulled in by `inset`, its corners rounded with `radius` (never more than the cell can take); None when nothing is left."""
    r = min(radius, 0.25 * np.sqrt(max(cell.area, 0.0)))
    inner = cell.buffer(-(inset + r), join_style=1)
    if inner.is_empty:
        inner = cell.buffer(-inset, join_style=1)
        r = 0.0
    if inner.is_empty:
        return None
    return inner.buffer(r, quad_segs=8, join_style=1) if r > 0 else inner


def _voronoi_regions(points, extent):
    """The Voronoi region of every point (a shapely polygon, clipped to `extent`), in the order of `points` (n, 2)."""
    geoms = list(voronoi_diagram(MultiPoint(points), envelope=extent).geoms)
    tree = shapely.STRtree([Point(p) for p in points])
    out = [None] * len(points)
    for region in geoms:
        hit = tree.query(region, predicate='contains')
        if len(hit):
            out[int(hit[0])] = region.intersection(extent)
    return out


def _world_seeds(seed, bounds, cell_size, size_variation, prominence, size, image_density, contrast):
    """Seeds on a fine jittered lattice (four candidates per cell_size^2), each kept with a probability that follows the density at its place: organic clusters of
    small and big cells (noise at world points) times, with an image, how prominent it is there. The same lattice cell always gives the same decision."""
    cand, u, _, _ = jittered_cell_points(seed, bounds, cell_size * 0.5, 0.9, 1)
    sv = 1.6 * size_variation
    density = np.exp(sv * value_noise(cand[:, 0], cand[:, 1], seed, cell_size * 4.0, 31)) / np.exp(0.5 * sv * sv)
    if prominence is not None:
        width, height = size
        ix = np.clip(((cand[:, 0] + width / 2) / width * prominence.shape[1]).astype(int), 0, prominence.shape[1] - 1)
        iy = np.clip(((cand[:, 1] + height / 2) / height * prominence.shape[0]).astype(int), 0, prominence.shape[0] - 1)
        factor = lambda p: (1.0 - image_density) + image_density * (0.05 + 0.95 * np.clip(p, 0, 1)) ** max(contrast, 1e-3)  # noqa: E731
        density = density * factor(prominence[iy, ix]) / max(float(np.mean(factor(prominence))), 1e-6)
    return cand[u < np.clip(0.25 * density, 0.0, 1.0)]


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
def create_voronoi_pattern(
    scale: Annotated[float, Gt(0), "Width of the pattern (the size every shape is scaled by)"] = 1200.0,
    aspect_ratio: Annotated[float, Gt(0), "Height relative to the width"] = 0.6,
    cell_size: Annotated[float, Gt(0), "Average width of a cell: a larger box (scale, aspect ratio) shows more of the same pattern"] = 66.0,
    size_variation: Annotated[float, Interval(ge=0, le=1), "Uneven cells: organic clusters of small and of big cells (0 = all alike)"] = 0.4,
    relax_iterations: Annotated[int, Ge(0), "Lloyd relaxation steps: 0 keeps the raw, irregular cells, more makes them rounder and more even"] = 2,
    gap: Annotated[float, Ge(0), "Width of the gap between the cells (the average, when the gap follows the cell size)"] = 10.0,
    gap_relativity: Annotated[float, Interval(ge=0, le=1), "How the gap is determined: 0 = the same absolute width everywhere (small cells then lose much of their area to the gap), 1 = proportional to each cell's size (the same share of gap everywhere, the average width stays `gap`)"] = 0.0,
    corner_radius: Annotated[float, Ge(0), "Rounding of the cell corners"] = 14.0,
    invert: Annotated[bool, "Return the gaps (one connected web with the cells as holes) instead of the cells"] = False,
    background: Annotated[bool, "Also return the area between the cells as one more piece (the background), so it can have its own colour in the colour rule: colour group 'part' 1; the cells are 'part' 0", AppliesWhen('invert', (False,))] = False,
    image_layer: Annotated[Optional[str], "Image layer that guides the cells: small cells where it is prominent (empty: none)"] = None,
    density_source: Annotated[Literal['brightness', 'color_distance', 'palette_fit'], "What the image sets the cell size by: its brightness, how close its colours are to `density_color`, or whether they are nearer to a colour of the `palette` than to the `background_color` (small cells where the picture has detail)", AppliesWhen('image_layer', ('*',))] = 'brightness',
    density_color: Annotated[Union[str, dict], "Colour (or colour image) the cells gather around when the size follows colour distance", AppliesWhen('density_source', ('color_distance',))] = '#000000',
    palette: Annotated[list, "The colours (or colour images) the picture is made of: at least one", AppliesWhen('density_source', ('palette_fit',))] = [],
    background_color: Annotated[Union[str, dict], "The background colour (or image): areas near it get big cells", AppliesWhen('density_source', ('palette_fit',))] = '#ffffff',
    image_density: Annotated[float, Interval(ge=0, le=1), "How strongly the image sets the cell size", AppliesWhen('image_layer', ('*',))] = 0.8,
    density_contrast: Annotated[float, Gt(0), "Contrast of the cell size from the image (above 1 = more extreme)", AppliesWhen('image_layer', ('*',))] = 1.5,
    invert_image: Annotated[bool, "Light areas get the small cells instead of dark ones", AppliesWhen('image_layer', ('*',))] = False,
    place_x: Annotated[Optional[float], "Set by the app: canvas x of the shape's origin, so an image layer is read where the shape really lies (empty: the image is stretched over the shape)"] = None,
    place_y: Annotated[Optional[float], "Set by the app: canvas y of the shape's origin"] = None,
    place_scale: Annotated[float, "Set by the app: canvas units per unit of the shape (the preview's extra scale)"] = 1.0,
    place_cx: Annotated[Optional[float], "Set by the app: canvas x of the shape's centre when it was last read from the image (to notice when it was moved)"] = None,
    place_cy: Annotated[Optional[float], "Set by the app: canvas y of that centre"] = None,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of scale)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of scale)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
) -> "Polygon | MultiPolygon":
    """White cells with a dark gap between them (or, inverted, the gap web)."""
    width, height = float(scale), float(scale) * float(aspect_ratio)
    seed_i = 0 if seed is None else int(seed)
    cell_size = max(float(cell_size), 1e-3)
    frame = box(-width / 2, -height / 2, width / 2, height / 2)

    prominence = None
    layer = _lattice_module.IMAGE_RESOLVER(image_layer) if image_layer else None
    if image_layer and (layer is None or getattr(layer, 'pixels', None) is None):
        _lattice_module.WARN('missing_image_layer', f"The pattern follows the image layer '{image_layer}', which is not available; the plain cell size is used.", layer_id=image_layer)
    elif layer is not None:
        gw = int(np.clip(width / cell_size * 4, 32, 400))
        gh = max(8, int(round(gw * height / width)))
        prominence, _ = image_prominence_map(layer, _lattice_module.IMAGE_RESOLVER, gw, gh, width, height, 'stretch', density_source, density_color, palette or [],
                                             background_color, invert_image, placement_from(place_x, place_y, place_scale, anchor_x * scale, anchor_y * scale))

    # Seeds over the box and a ring around it: each relaxation step moves a cell by at most about one cell, and the cells of the ring are the ones whose borders
    # are wrong, so the ring is wider than the steps can reach. The ring is a function of cell_size only, never of the box.
    margin = cell_size * (relax_iterations + 3)
    bounds = (-width / 2 - margin, -height / 2 - margin, width / 2 + margin, height / 2 + margin)
    pts = _world_seeds(seed_i, bounds, cell_size, size_variation, prominence, (width, height), image_density, density_contrast)
    if len(pts) < 4:
        return grouped_by_part(MultiPolygon(), 'cell')
    extent = box(*bounds)
    for _ in range(int(relax_iterations)):
        regions = _voronoi_regions(pts, extent)
        pts = np.array([[r.centroid.x, r.centroid.y] if r is not None and not r.is_empty else p for r, p in zip(regions, pts)])
    regions = _voronoi_regions(pts, extent)

    # The pieces inside the frame; the gap at a cell: `gap` blended between the same everywhere (0) and proportional to its size relative to the nominal cell (1).
    cells, gaps = [], []
    for r in regions:
        if r is None or r.is_empty:
            continue
        piece = r.intersection(frame)
        for g in (piece.geoms if hasattr(piece, 'geoms') else [piece]):
            if isinstance(g, Polygon) and not g.is_empty:
                cells.append(g)
                gaps.append(gap * ((1.0 - gap_relativity) + gap_relativity * np.sqrt(r.area) / cell_size))
    shaped = [_inset_rounded(c, 0.5 * g, corner_radius) for c, g in zip(cells, gaps)]
    cell_polys = [g for c in shaped if c is not None and not c.is_empty for g in (c.geoms if hasattr(c, 'geoms') else [c]) if isinstance(g, Polygon)]
    if not cell_polys:
        return grouped_by_part(MultiPolygon(), 'cell')
    dx, dy = anchor_x * width, anchor_y * width
    cell_polys = [translate(c, dx, dy) for c in cell_polys]
    frame = translate(frame, dx, dy)
    if invert:
        return grouped_by_part(frame.difference(unary_union(cell_polys)), 'web')
    if not background:
        return grouped_by_part(MultiPolygon(cell_polys), 'cell')
    # cells and the background around them tile the frame without overlap: colour groups (part, index): cells (0, i), the background (1, 0)
    web = frame.difference(unary_union(cell_polys))
    web_polys = [g for g in (web.geoms if hasattr(web, 'geoms') else [web]) if isinstance(g, Polygon) and not g.is_empty]
    return GroupedGeom(MultiPolygon(cell_polys + web_polys), ['part', 'index'],
                       [(0, i) for i in range(len(cell_polys))] + [(1, j) for j in range(len(web_polys))])

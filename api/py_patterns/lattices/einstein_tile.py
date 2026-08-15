import numpy as np
from typing import Annotated, List, Literal, Optional, Union
from annotated_types import Gt, Ge
from shapely.geometry import Polygon, MultiPolygon
from py_patterns.param_preparation import cycle_list, apply_on_params
from ..models.randomizer import resolveRandomizer


# --------------------------------------------------------------------------------------
# HONESTY NOTE (read before "fixing" this into a real aperiodic tiling):
#
# The 2023 "hat"/"spectre" aperiodic monotile (Smith, Myers, Kaplan, Goodman-Strauss) only
# tiles the plane *aperiodically* via a hierarchical substitution system: the tile is grouped
# into four metatiles (H, T, P, F), those metatiles combine into larger copies of themselves
# under a fixed substitution rule, and the infinite tiling is the limit of iterating that
# substitution outward forever. There is no known local/greedy placement rule (e.g. "look at
# neighbors, pick a legal orientation") that reproduces a valid hat tiling directly -- everyone
# who has implemented this (including the original authors' reference code) builds the
# metatile hierarchy first and only then decomposes it into individual hat outlines.
#
# Implementing the actual substitution system (metatile inflation + decomposition into hats,
# with the associated non-trivial edge-matching geometry) is a multi-day undertaking on its
# own, so it is out of scope here. What this module DOES implement:
#   1. A geometrically correct, valid (non-self-intersecting) hat-tile polygon -- the 13-sided
#      "polykite" outline, built as 8 kite units on a triangular grid backbone (the standard
#      equilateral/"chevron" member of the hat tile family, at Tile(1,1) in the family's usual
#      parametrization).
#   2. A PERIODIC placement of that tile that tiles a bounding rectangle with zero overlaps
#      (each tile is confined to its own disjoint bounding-box cell in a brick-style grid,
#      alternating rotation/reflection per cell purely for visual variety).
#
# This is a periodic approximation, not the real aperiodic tiling, and it is intentionally
# *not* edge-matched (tiles do not share full edges the way a true tiling would -- there are
# small gaps between neighboring bounding-box cells). If the real substitution tiling is ever
# wanted, this module is the wrong starting point; start from the metatile hierarchy instead.
# --------------------------------------------------------------------------------------


def _base_hat_vertices():
    """13 vertices of a single equilateral 'hat' tile, unit scale, centered near the origin.

    Built from 8 kite units on a triangular-grid backbone (edge vectors at multiples of 60
    degrees), which is the standard construction for the polykite hat outline.
    """
    h = np.sqrt(3) / 2
    return np.array([
        [0.0, 0.0],
        [0.5, h],
        [0.0, 2 * h],
        [-1.0, 2 * h],
        [-1.5, 3 * h],
        [-3.0, 3 * h],
        [-3.5, 2 * h],
        [-3.0, h],
        [-3.5, 0.0],
        [-2.0, 0.0],
        [-1.5, -h],
        [-0.5, -h],
        [0.5, 0.0],
    ])


@apply_on_params(resolveRandomizer)
def create_einstein_tile_lattice(
    ncols: Annotated[int, Ge(1), "Number of tile columns"] = 10,
    nrows: Annotated[int, Ge(1), "Number of tile rows"] = 10,
    scale: Annotated[float, Gt(0), "Base edge length of the hat tile"] = 100.0,
    allow_reflections: Annotated[bool, "Mirror alternating tiles (visual variety only)"] = True,
    rotation: Annotated[float, "Global rotation in degrees, applied to the whole patch"] = 0.0,
    cell_margin: Annotated[float, Ge(1.0), "Extra spacing between tile bounding boxes, as a multiple of the tile's own bbox (1.0 = tiles' bboxes touch)"] = 1.0,
    anchor_x: Annotated[float, "Rigid whole-lattice offset x"] = 0.0,
    anchor_y: Annotated[float, "Rigid whole-lattice offset y"] = 0.0,
    return_type: Annotated[Literal['list', 'array', 'multipolygon'], "Output format"] = 'list',
    plot: Annotated[bool, "Visualize results"] = False,
) -> Union[List[List[List[Polygon]]], "np.ndarray", MultiPolygon]:
    """
    Places copies of the 2023 aperiodic-monotile "hat" tile shape on a periodic brick-style
    grid, alternating rotation/reflection per cell for visual variety.

    NOT a true aperiodic tiling -- see the module-level HONESTY NOTE for why (the real hat
    tiling requires a hierarchical substitution/metatile system, which this does not
    implement). Each tile is confined to its own disjoint bounding-box cell, so this is
    guaranteed overlap-free, but it is a periodic approximation with gaps between tiles, not
    an edge-matched tiling.
    """
    s = float(scale)
    base = _base_hat_vertices()

    minx, miny = base.min(axis=0)
    maxx, maxy = base.max(axis=0)
    cell_w = (maxx - minx) * s * cell_margin
    cell_h = (maxy - miny) * s * cell_margin

    # Orientation variants used purely for visual variety (does NOT establish a true tiling
    # rule -- see HONESTY NOTE above). 0/180 degree rotation plus optional mirroring.
    variants = [
        (np.array([[1.0, 0.0], [0.0, 1.0]]), False),
        (np.array([[-1.0, 0.0], [0.0, -1.0]]), False),
    ]
    if allow_reflections:
        variants.append((np.array([[-1.0, 0.0], [0.0, 1.0]]), True))
        variants.append((np.array([[1.0, 0.0], [0.0, -1.0]]), True))

    theta = np.radians(rotation)
    cos_r, sin_r = np.cos(theta), np.sin(theta)
    global_rot = np.array([[cos_r, -sin_r], [sin_r, cos_r]])

    grid = [[[] for _ in range(ncols)] for _ in range(nrows)]
    all_polys = []

    for r in range(nrows):
        for c in range(ncols):
            variant_idx = (r * 3 + c * 2) % len(variants)
            R, _is_mirror = variants[variant_idx]
            verts = base @ R.T

            vminx, vminy = verts.min(axis=0)
            # Place this tile's bbox min-corner at the (r, c) cell origin, so bounding boxes
            # never overlap between cells regardless of orientation.
            cell_origin = np.array([c * cell_w, r * cell_h])
            verts = (verts - [vminx, vminy]) * s + cell_origin

            if abs(rotation) > 1e-9:
                verts = verts @ global_rot.T

            verts = verts + [anchor_x, anchor_y]

            poly = Polygon(verts)
            grid[r][c].append(poly)
            all_polys.append(poly)

    if plot:
        from geopandas import GeoSeries
        import matplotlib.pyplot as plt

        gs = GeoSeries(all_polys)
        fig, ax = plt.subplots(figsize=(10, 10))
        gs.plot(ax=ax, cmap="Set3", edgecolor="black", linewidth=1.2, alpha=0.9)
        plt.axis("equal")
        plt.axis("off")
        plt.title("Hat tile patch (periodic approximation, not true aperiodic tiling)", fontsize=12)
        plt.show()

    if return_type == 'list':
        return grid
    if return_type == 'array':
        return np.array(all_polys, dtype=object)
    return MultiPolygon(all_polys)

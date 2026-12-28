from typing import Annotated
from math import pi, sin, cos
from annotated_types import Gt, Ge, Interval
from shapely.geometry import Polygon
import numpy as np
from ..models.randomizer import Randomizer, resolveRandomizer
from ..param_preparation import apply_on_params
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts


def _alternating_radius_points(n_points: int, r_outer: float, r_inner: float) -> list:
    """Shared construction for Star/Gear: `2 * n_points` vertices alternating between an outer and
    an inner radius, evenly spaced around a full circle, first point straight up. A gear
    (`gear.py::create_gear`) is conceptually this exact same alternating-radius idea but with each
    outer vertex widened into a flat-topped tooth instead of a single sharp point -- see that
    file's `_gear_points` for the flat-tooth variant built on the same per-tooth angle math."""
    pts = []
    step = pi / n_points
    for i in range(2 * n_points):
        angle = i * step - pi / 2
        r = r_outer if i % 2 == 0 else r_inner
        pts.append((r * cos(angle), r * sin(angle)))
    return pts


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_star(
    n_points: Annotated[int, Ge(3), "Number of star points"] = 5,
    radius: Annotated[float, Gt(0), "Outer radius (point tips), before rotation/scale"] = 500.0,
    inner_radius_ratio: Annotated[float, Interval(gt=0, lt=1), "Inner (valley) radius as a fraction of the outer radius"] = 0.5,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> Polygon:
    """Generalizes the original brainstorm's separate 5-Point/6-Point/N-Point Star ideas into one
    shape: `n_points` + `inner_radius_ratio` covers all of them (5-point default; 6-point is just
    `n_points=6`)."""
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    pts = _alternating_radius_points(n_points, radius, radius * inner_radius_ratio)
    ax, ay = anchor_x * radius, anchor_y * radius
    poly = Polygon([(x + ax, y + ay) for x, y in pts])
    if plot:
        from geopandas import GeoSeries
        GeoSeries([poly]).plot(cmap="viridis", alpha=0.6)
    return poly

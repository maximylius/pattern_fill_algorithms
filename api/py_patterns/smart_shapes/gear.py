from typing import Annotated
from math import pi, sin, cos
from annotated_types import Gt, Ge, Interval
from shapely.geometry import Polygon
import numpy as np
from ..models.randomizer import Randomizer, resolveRandomizer
from ..param_preparation import apply_on_params
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts
from .star import _alternating_radius_points  # noqa: F401 (documents the shared construction; gear builds its own flat-tooth variant below)


def _gear_points(n_teeth: int, r_outer: float, r_root: float, tooth_width_ratio: float, bottom_land_ratio: float = 0.0) -> list:
    """A gear as the alternating-radius idea (see star.py) generalized: instead of `n_teeth` sharp
    outer points, each tooth is flat-topped -- 4 vertices per period (root-in, tip-out-left,
    tip-out-right, root-out) instead of star's 2 (peak, valley). `tooth_width_ratio` controls what
    fraction of each angular period the flat tip occupies (rest is the flat root land between
    teeth); the transition between root and tip is a straight radial step (no bevel), matching the
    simple, no-wiggle/no-cuts complexity level `ngon.py`'s own baseline shapes stay at."""
    pts = []
    period = 2 * pi / n_teeth
    half_tip = (tooth_width_ratio * period) / 2
    # The flat root land (`bottom_land_ratio` of a period) is centered between neighbouring teeth, so
    # meshing gears have clearance; 0 makes adjacent flanks meet at a single root point.
    half_gap = min(bottom_land_ratio, 0.99 * (1 - tooth_width_ratio)) * period / 2
    for i in range(n_teeth):
        center = i * period - pi / 2
        a0 = center - period / 2 + half_gap
        a1 = center - half_tip
        a2 = center + half_tip
        pts.append((r_root * cos(a0), r_root * sin(a0)))
        pts.append((r_outer * cos(a1), r_outer * sin(a1)))
        pts.append((r_outer * cos(a2), r_outer * sin(a2)))
        if half_gap > 0:
            a3 = center + period / 2 - half_gap
            pts.append((r_root * cos(a3), r_root * sin(a3)))
    return pts


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_gear(
    n_teeth: Annotated[int, Interval(ge=3, le=100), "Number of teeth"] = 12,
    radius: Annotated[float, Gt(0), "Outer radius (tooth tips), before rotation/scale"] = 500.0,
    tooth_depth_ratio: Annotated[float, Interval(gt=0, lt=1), "Tooth depth (outer radius minus root radius) as a fraction of the outer radius"] = 0.2,
    tooth_width_ratio: Annotated[float, Interval(gt=0, lt=1), "Fraction of each angular tooth period occupied by the flat tooth tip (rest is the flat gap/root land between teeth)"] = 0.32,
    bottom_land_ratio: Annotated[float, Interval(ge=0, lt=1), "Bottom land: fraction of each angular tooth period taken by the flat floor at the root circle between teeth, giving meshing teeth clearance (0 = flanks meet at one point; capped so teeth still fit)"] = 0.35,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> Polygon:
    """A gear/cog is `star.py`'s alternating-radius construction with flat-topped teeth instead of
    sharp points -- reuses the same per-period angle math (`_gear_points` here is the flat-tooth
    sibling of `star.py::_alternating_radius_points`) rather than an unrelated implementation."""
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    r_root = radius * (1 - tooth_depth_ratio)
    pts = _gear_points(n_teeth, radius, r_root, tooth_width_ratio, bottom_land_ratio)
    ax, ay = anchor_x * radius, anchor_y * radius
    poly = Polygon([(x + ax, y + ay) for x, y in pts])
    if plot:
        from geopandas import GeoSeries
        GeoSeries([poly]).plot(cmap="viridis", alpha=0.6)
    return poly

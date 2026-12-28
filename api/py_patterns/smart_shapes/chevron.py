from typing import Annotated
from annotated_types import Gt, Interval
from shapely.geometry import Polygon, LineString
import numpy as np
from math import radians, sin, cos, hypot
from ..models.randomizer import Randomizer, resolveRandomizer
from ..param_preparation import apply_on_params
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_chevron(
    width: Annotated[float, Gt(0), "Full width of the chevron's bounding V (tip to open end), before rotation/scale"] = 1000.0,
    height: Annotated[float, Gt(0), "Full height of the chevron's open end, before rotation/scale"] = 1000.0,
    thickness_ratio: Annotated[float, Interval(gt=0, lt=1), "Ribbon thickness as a fraction of min(width, height) -- how thick the two arms of the bracket are"] = 0.3,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of width)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of height)"] = 0.,
    angle: Annotated[float, Interval(ge=0, le=360), "Opening angle of the V at the tip in degrees (90 = right-angle chevron, 180 = straight bar, >180 points the arms forward, 0/360 = arms folded together)"] = 90.0,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> Polygon:
    """A 2D bracket/ribbon-end shape (concave "chevron.io" arrow head / patrol-stripe look): a
    uniform-thickness ribbon bent into a V pointing along +x, built by buffering a 3-point V-shaped
    centerline (flat caps, mitered join) -- gives a clean, always-simple concave polygon without
    hand-deriving each offset vertex."""
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))

    thickness = thickness_ratio * min(width, height)
    # Arm length is angle-independent (taken from the width/height box), so any angle stays a sane size.
    arm = hypot(width, height / 2)
    half = radians(angle) / 2
    dx, dy = arm * cos(half), arm * sin(half)
    centerline = LineString([(-dx, dy), (0.0, 0.0), (-dx, -dy)])
    ribbon = centerline.buffer(thickness / 2, cap_style="flat", join_style="mitre")
    minx, miny, maxx, maxy = ribbon.bounds
    ox, oy = (minx + maxx) / 2, (miny + maxy) / 2
    cx, cy = anchor_x * width, anchor_y * height
    poly = Polygon(ribbon.exterior.coords)
    poly = Polygon([(x - ox + cx, y - oy + cy) for x, y in poly.exterior.coords])

    if plot:
        from geopandas import GeoSeries
        GeoSeries([poly]).plot(cmap="viridis", alpha=0.6)
    return poly

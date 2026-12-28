from typing import Annotated
from annotated_types import Gt, Interval
from shapely.geometry import Polygon
import numpy as np
from ..models.randomizer import Randomizer, resolveRandomizer
from ..param_preparation import apply_on_params
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_arrow(
    width: Annotated[float, Gt(0), "Total arrow length (tip to tail), before rotation/scale"] = 1000.0,
    height: Annotated[float, Gt(0), "Full height of the arrow (max span of the head), before rotation/scale"] = 1000.0,
    head_length_ratio: Annotated[float, Interval(gt=0, lt=1), "Fraction of `width` occupied by the arrowhead (rest is the shaft/tail)"] = 0.35,
    head_width_ratio: Annotated[float, Interval(gt=0, le=1), "Full width of the arrowhead as a fraction of `height` (1.0 = head spans the whole height)"] = 1.0,
    tail_width_ratio: Annotated[float, Interval(gt=0, lt=1), "Full width of the shaft/tail as a fraction of `height`"] = 0.4,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of width)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of height)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> Polygon:
    """Arrow pointing along +x. `head_width_ratio` must stay >= `tail_width_ratio` to look like a
    real arrowhead (not enforced -- an inverted ratio just produces a valid but odd dart/notch
    shape, left as a deliberate creative option rather than a hard validation error)."""
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))

    head_len = head_length_ratio * width
    head_w = head_width_ratio * height
    tail_w = tail_width_ratio * height
    neck_x = width / 2 - head_len

    pts = [
        (width / 2, 0.0),                 # tip
        (neck_x, head_w / 2),             # head shoulder, top
        (neck_x, tail_w / 2),             # neck, top
        (-width / 2, tail_w / 2),         # tail, top
        (-width / 2, -tail_w / 2),        # tail, bottom
        (neck_x, -tail_w / 2),            # neck, bottom
        (neck_x, -head_w / 2),            # head shoulder, bottom
    ]
    cx, cy = anchor_x * width, anchor_y * height
    poly = Polygon([(x + cx, y + cy) for x, y in pts])

    if plot:
        from geopandas import GeoSeries
        GeoSeries([poly]).plot(cmap="viridis", alpha=0.6)
    return poly

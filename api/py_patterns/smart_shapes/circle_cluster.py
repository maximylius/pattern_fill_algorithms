from math import pi, sin, cos
from typing import Annotated, Literal
from annotated_types import Gt, Ge
from shapely.geometry import Polygon, MultiPolygon
from shapely.ops import unary_union
from shapely.validation import make_valid
import numpy as np
from ..models.randomizer import Randomizer, resolveRandomizer
from ..param_preparation import apply_on_params
from .smart_shape_helpers import apply_geom_transforms, AppliesWhen


def _circle(cx: float, cy: float, r: float, n: int) -> Polygon:
    """Polygon approximation of a circle with a vertex exactly at angle 0 (the direction two circles touch in)."""
    a = np.linspace(0.0, 2.0 * pi, n, endpoint=False)
    return Polygon(np.column_stack([cx + r * np.cos(a), cy + r * np.sin(a)]))


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
def create_circle_cluster(
    mode: Annotated[Literal['intersection', 'union', 'hull', 'difference', 'crescent'], "How the circles combine: 'intersection' = the region inside all of them (vesica piscis, Reuleaux triangle); 'union' = everything covered by any (trefoil, quatrefoil); 'hull' = the convex hull (a stadium for two circles); 'difference' = the first circle minus all others (a crescent); 'crescent' = two circles where the second one's radius follows from the distance so that it reaches exactly to the first circle's edge"] = 'intersection',
    n: Annotated[int, Ge(2), "Number of circles, centred on the corners of a regular n-gon (two circles: left and right)", AppliesWhen('mode', ('intersection', 'union', 'hull', 'difference'))] = 2,
    distance: Annotated[float, Ge(0), "Distance between the centres of adjacent circles, as a fraction of the first circle's radius (1 = each circle passes through its neighbours' centres)"] = 1.0,
    radius_ratio: Annotated[float, Gt(0), "Radius of every circle after the first, relative to the first circle's radius (1 = all the same size)", AppliesWhen('mode', ('intersection', 'union', 'hull', 'difference'))] = 1.0,
    touch: Annotated[bool, "Crescent: on = the cut-out circle crosses the first circle's edge by a hair, which opens the ring into a true crescent; off = it stops a hair short, leaving a hairline-thin closed ring", AppliesWhen('mode', ('crescent',))] = False,
    center_circle: Annotated[bool, "Add a circle in the middle (as large as the circle through the outer centres' midpoints allows), so no gap opens between the circles when they are far apart", AppliesWhen('mode', ('union',))] = False,
    radius: Annotated[float, Gt(0), "Radius of the first circle"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of segments used to approximate each circle"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon | MultiPolygon":
    """A cluster of circles combined by intersection, union, convex hull or difference. All the former
    'intersection of circles' simple shapes are `mode='intersection'` with `distance=0.5`; the stadium is the
    hull of two circles; the crescent is two circles with the cut-out one tied to the distance."""
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))

    r0 = float(radius)
    step = distance * r0                             # distance between adjacent centres
    cx0, cy0 = anchor_x * r0, anchor_y * r0

    if mode == 'crescent' or (mode == 'difference' and n == 2):
        # First circle at the origin, the second shifted along +x: x1 >= x0, same y.
        r1 = radius_ratio * r0
        if mode == 'crescent':
            # The second circle's radius follows from the shift so that it reaches the first circle's edge.
            step = min(step, r0 * (1.0 - 1e-12))
            # A few ulps of the largest coordinate: x1 + r1 is then provably on the intended side of x0 + r0
            # even after rounding.
            margin = 4.0 * float(np.spacing(r0))
            r1 = max(r0 - step + (margin if touch else -margin), float(np.spacing(r0)))
        circles = [_circle(cx0, cy0, r0, n_segments), _circle(cx0 + step, cy0, r1, n_segments)]
    else:
        # Centres on a regular n-gon around the origin whose side is `step`; the first circle sits at the left.
        circum = step / (2.0 * sin(pi / n))
        circles = []
        for k in range(n):
            a = pi + 2.0 * pi * k / n
            r = r0 if k == 0 else radius_ratio * r0
            circles.append(_circle(cx0 + circum * np.cos(a), cy0 + circum * np.sin(a), r, n_segments))
        if center_circle and mode == 'union':
            circles.append(_circle(cx0, cy0, circum * cos(pi / n), n_segments))

    if mode == 'union':
        shape = unary_union(circles)
    elif mode == 'hull':
        shape = unary_union(circles).convex_hull
    elif mode in ('difference', 'crescent'):
        shape = circles[0].difference(unary_union(circles[1:]))
    else:
        shape = circles[0]
        for c in circles[1:]:
            shape = shape.intersection(c)
    if not shape.is_valid:
        shape = make_valid(shape)

    if plot:
        from geopandas import GeoSeries
        GeoSeries([shape]).plot(cmap="viridis", alpha=0.6)
    return shape

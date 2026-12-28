"""Classic closed curves, one generator each (heart, teardrop, egg, superellipse, lemniscate, limacon, hypocycloid,
epicycloid, rose, superformula, spiral). They share only the plumbing below: a curve is sampled into a polygon,
centred, and scaled so its larger dimension is 2 * radius; self-touching ones (rose, lemniscate) come out as
several parts."""
from fractions import Fraction
from typing import Annotated, Literal
from annotated_types import Gt, Ge, Interval
from shapely.affinity import translate
from shapely.geometry import Polygon, LineString
from shapely.ops import unary_union
from shapely.validation import make_valid
import numpy as np
from ..models.randomizer import Randomizer, resolveRandomizer
from ..param_preparation import apply_on_params
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts


def _polygonal(shape):
    """make_valid can return a collection with loose line pieces where parts only touch: keep the polygons."""
    if shape.geom_type in ('Polygon', 'MultiPolygon'):
        return shape
    polys = [g for g in getattr(shape, 'geoms', []) if g.geom_type in ('Polygon', 'MultiPolygon')]
    return unary_union(polys) if polys else shape


def _shape_from_curve(curve, radius, n_segments, turns=1):
    """Sample `curve(t) -> (x, y)` over `turns` full turns, then centre it and scale its larger dimension to 2 * radius."""
    t = np.linspace(0.0, 2.0 * np.pi * turns, max(8, n_segments * turns), endpoint=False)
    x, y = curve(t)
    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=float)
    ok = np.isfinite(x) & np.isfinite(y)
    x, y = x[ok], y[ok]
    span = max(float(np.ptp(x)), float(np.ptp(y)), 1e-12)
    k_scale = 2.0 * radius / span
    pts = np.column_stack([(x - (x.min() + x.max()) / 2) * k_scale, (y - (y.min() + y.max()) / 2) * k_scale])
    shape = Polygon(pts)
    return shape if shape.is_valid else _polygonal(make_valid(shape))


def _finish(shape, radius, anchor_x, anchor_y, seed, plot):
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    cx, cy = anchor_x * radius, anchor_y * radius
    if cx or cy:
        shape = translate(shape, cx, cy)
    if plot:
        from geopandas import GeoSeries
        GeoSeries([shape]).plot(cmap="viridis", alpha=0.6)
    return shape


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_heart(
    radius: Annotated[float, Gt(0), "Half the size of the heart's larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon":
    """The classic parametric heart (x = 16 sin^3 t, y = 13 cos t - 5 cos 2t - 2 cos 3t - cos 4t), point down."""
    shape = _shape_from_curve(
        # Negated: the formula's heart has its point at the top once y points down, as it does on the canvas.
        lambda t: (-16 * np.sin(t) ** 3, -(13 * np.cos(t) - 5 * np.cos(2 * t) - 2 * np.cos(3 * t) - np.cos(4 * t))),
        radius, n_segments)
    return _finish(shape, radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_teardrop(
    sharpness: Annotated[float, Gt(0), "How sharp the tail is (1 = classic teardrop, larger = longer and sharper)"] = 1.0,
    radius: Annotated[float, Gt(0), "Half the size of the larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon":
    """Teardrop curve (cos t, sin t * sin(t/2)^sharpness), tail up."""
    # The tail points up (the plain curve has it pointing right; turned a quarter turn to the left).
    shape = _shape_from_curve(lambda t: (np.sin(t) * np.sin(t / 2) ** sharpness, -np.cos(t)), radius, n_segments)
    return _finish(shape, radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_egg(
    skew: Annotated[float, Interval(ge=0, lt=1), "How much narrower one end is than the other (0 = an ellipse)"] = 0.2,
    radius: Annotated[float, Gt(0), "Half the size of the larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon":
    """Egg curve: x = cos t, y = sin t * (1 + skew * cos t)."""
    shape = _shape_from_curve(lambda t: (np.cos(t), np.sin(t) * (1 + skew * np.cos(t))), radius, n_segments)
    return _finish(shape, radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_superellipse(
    exponent: Annotated[float, Gt(0), "|x|^e + |y|^e = 1 (2 = ellipse, 4 = squircle, larger = closer to a square)"] = 4.0,
    radius: Annotated[float, Gt(0), "Half the size of the larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon":
    """Superellipse (Lame curve) |x|^e + |y|^e = 1."""
    e = 2.0 / exponent

    def curve(t):
        c, s = np.cos(t), np.sin(t)
        return np.sign(c) * np.abs(c) ** e, np.sign(s) * np.abs(s) ** e

    return _finish(_shape_from_curve(curve, radius, n_segments), radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_lemniscate(
    radius: Annotated[float, Gt(0), "Half the size of the larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon | MultiPolygon":
    """Lemniscate of Bernoulli (the infinity sign); its two loops meet in one point, so it comes out as two parts."""
    def curve(t):
        d = 1 + np.sin(t) ** 2
        return np.cos(t) / d, np.sin(t) * np.cos(t) / d

    return _finish(_shape_from_curve(curve, radius, n_segments), radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_limacon(
    loop: Annotated[float, Ge(0), "Size of the inner loop (0 = a circle, 1 = cardioid, below 1 = a dimple, above 1 = an inner loop)"] = 1.0,
    radius: Annotated[float, Gt(0), "Half the size of the larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon":
    """Limacon r = 1 - loop * cos(theta) (the cusp of a cardioid points the same way as the epicycloid one)."""
    def curve(t):
        r = 1 - loop * np.cos(t)
        return r * np.cos(t), r * np.sin(t)

    return _finish(_shape_from_curve(curve, radius, n_segments), radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_hypocycloid(
    cusps: Annotated[int, Ge(3), "Number of cusps (3 = deltoid, 4 = astroid)"] = 4,
    radius: Annotated[float, Gt(0), "Half the size of the larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon":
    """The path of a point on a circle rolling inside a larger one, with `cusps` pointed corners."""
    n = cusps
    shape = _shape_from_curve(lambda t: ((n - 1) * np.cos(t) + np.cos((n - 1) * t), (n - 1) * np.sin(t) - np.sin((n - 1) * t)),
                              radius, n_segments)
    return _finish(shape, radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_epicycloid(
    cusps: Annotated[int, Ge(1), "Number of cusps (1 = cardioid, 2 = nephroid)"] = 3,
    radius: Annotated[float, Gt(0), "Half the size of the larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon":
    """The path of a point on a circle rolling outside a fixed one, with `cusps` pointed corners."""
    n = cusps
    shape = _shape_from_curve(lambda t: ((n + 1) * np.cos(t) - np.cos((n + 1) * t), (n + 1) * np.sin(t) - np.sin((n + 1) * t)),
                              radius, n_segments)
    return _finish(shape, radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_rose(
    petals: Annotated[float, Gt(0), "The k in r = cos(k*theta); odd whole numbers give k petals, even ones 2k"] = 5.0,
    radius: Annotated[float, Gt(0), "Half the size of the larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon | MultiPolygon":
    """Rose (rhodonea) r = cos(k*theta); the petals meet in the centre, so it comes out as several parts."""
    def curve(t):
        r = np.cos(petals * t)
        return r * np.cos(t), r * np.sin(t)

    turns = Fraction(petals).limit_denominator(12).denominator
    return _finish(_shape_from_curve(curve, radius, n_segments, turns), radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_superformula(
    m: Annotated[float, Ge(0), "Rotational symmetry (number of lobes)"] = 5.0,
    n1: Annotated[float, Gt(0), "Overall roundness; smaller = more pinched"] = 2.0,
    n2: Annotated[float, Gt(0), "Shape of the lobes along the cosine axis"] = 7.0,
    n3: Annotated[float, Gt(0), "Shape of the lobes along the sine axis"] = 7.0,
    a: Annotated[float, Gt(0), "Scale of the cosine term (only the ratio a/b changes the outline)"] = 1.0,
    b: Annotated[float, Gt(0), "Scale of the sine term (only the ratio a/b changes the outline)"] = 1.0,
    radius: Annotated[float, Gt(0), "Half the size of the larger dimension"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points per turn used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon":
    """Gielis superformula r = (|cos(m*t/4)/a|^n2 + |sin(m*t/4)/b|^n3)^(-1/n1)."""
    def curve(t):
        r = (np.abs(np.cos(m * t / 4) / a) ** n2 + np.abs(np.sin(m * t / 4) / b) ** n3) ** (-1.0 / n1)
        return r * np.cos(t), r * np.sin(t)

    # Fractional symmetry counts need several turns before the curve closes.
    turns = Fraction(m if n2 == n3 else m / 2).limit_denominator(12).denominator
    return _finish(_shape_from_curve(curve, radius, n_segments, turns), radius, anchor_x, anchor_y, seed, plot)


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_spiral(
    spiral_type: Annotated[Literal['archimedean', 'logarithmic'], "Evenly spaced turns, or turns that grow geometrically"] = 'archimedean',
    turns: Annotated[float, Gt(0), "Number of turns"] = 3.0,
    thickness: Annotated[float, Interval(gt=0, lt=1), "Band thickness as a fraction of the radius"] = 0.08,
    radius: Annotated[float, Gt(0), "Outer radius of the spiral"] = 650.0,
    n_segments: Annotated[int, Ge(3), "Number of points per turn used to approximate the curve"] = 360,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of radius)"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of radius)"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> "Polygon":
    """A spiral line thickened into a band with round ends."""
    t = np.linspace(0.0, 2.0 * np.pi * turns, max(8, int(n_segments * turns)))
    if spiral_type == 'logarithmic':
        growth = 3.0 / (2.0 * np.pi * turns)
        rr = np.exp(growth * (t - t[-1]))
    else:
        rr = t / t[-1]
    line = LineString(np.column_stack([radius * rr * np.cos(t), radius * rr * np.sin(t)]))
    shape = line.buffer(max(thickness * radius / 2.0, 1e-9), cap_style='round')
    return _finish(shape, radius, anchor_x, anchor_y, seed, plot)

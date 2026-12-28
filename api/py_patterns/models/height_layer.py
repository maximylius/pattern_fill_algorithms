"""height_layer.py -- core data model + compositing for the Height Map / Distortion Layer system.
Full design writeup (motivation, the donut/sphere/hourglass discussion, the brush-painting and
3D-editor-bake authoring paths, the deferred perspective-projection step) lives in
`react-with-flask/ROADMAP_HEIGHTMAPS.md` -- kept close to that doc, same convention as
`channels.py` pointing back at its own ROADMAP entry.

A HeightLayer pairs a FOOTPRINT (a Shapely geometry -- reuses whatever polygon an existing shape/
smart-shape already produces, no separate mask/alpha concept needed) with a procedural
HeightFunction. Multiple HeightLayers stack top-to-bottom in a plain list; sampling a point walks
the stack top-down and returns the first layer whose footprint actually contains that point. This
is what makes a donut work with no extra machinery: the ring layer's footprint is an annulus (a
polygon with a hole), so points inside the hole simply aren't contained by it and fall through to
the ground layer underneath -- no second z-value at the same (x,y) ever needs to exist on one
layer. A sphere, by the same logic, needs only ONE dome/hemisphere layer for a top-down or
near-top-down view: the hidden underside is self-occluded, not a second surface to reveal (see the
ROADMAP doc's sphere-vs-donut discussion for why those two cases differ).
"""

from typing import Literal, Optional, Union

import numpy as np
import shapely
from shapely.affinity import rotate as _shapely_rotate, scale as _shapely_scale, translate as _shapely_translate
from shapely.geometry.base import BaseGeometry

from .inputs import SAFE_FUNCTIONS

HeightFnKind = Literal['constant', 'dome', 'ramp', 'noise', 'calc', 'stroke', 'grid']


class HeightFunction:
    """Base class -- evaluate() takes plain floats OR numpy arrays for x/y (every subclass here
    is written with numpy-friendly ops throughout, so a single implementation serves both the
    single-point `sample_height_field` and the vectorized `sample_height_field_grid` path)."""
    def __init__(self, kind: HeightFnKind):
        self.kind = kind

    def evaluate(self, x, y):
        raise NotImplementedError


class ConstantHeight(HeightFunction):
    """A flat plateau -- the trivial case, and the ground layer's usual choice."""
    def __init__(self, value: float = 0.0):
        super().__init__('constant')
        self.value = value

    def evaluate(self, x, y):
        return np.full_like(np.asarray(x, dtype=float), self.value) if isinstance(x, np.ndarray) else self.value


class DomeHeight(HeightFunction):
    """Radial bump centered at (center_x, center_y), peaking at `peak`, reaching 0 at `radius`.
    `profile` picks the falloff shape:
      - 'hemisphere': `peak * sqrt(max(0, 1 - d^2))` -- an actual sphere's cross-section, the
        "sphere" tip/profile from the ROADMAP discussion.
      - 'power': `peak * (1 - d)^exponent` -- exponent=1 is a plain cone, higher values flatten
        the top and steepen the drop near the rim; this is the "custom"-ish generic option when
        neither a true hemisphere nor a flat plateau fits.
    `d` is distance from center normalized by `radius`, clamped to [0, 1] (beyond `radius`, height
    is exactly 0 -- this does NOT by itself limit the layer's footprint, which is a separate
    polygon; a dome's natural circular footprint is exactly `radius` around its center for this
    reason, so the two agree at the edge)."""
    def __init__(self, center_x: float, center_y: float, radius: float, peak: float,
                 profile: Literal['hemisphere', 'power'] = 'hemisphere', exponent: float = 2.0):
        super().__init__('dome')
        self.center_x = center_x
        self.center_y = center_y
        self.radius = radius
        self.peak = peak
        self.profile = profile
        self.exponent = exponent

    def evaluate(self, x, y):
        x = np.asarray(x, dtype=float)
        y = np.asarray(y, dtype=float)
        d = np.hypot(x - self.center_x, y - self.center_y) / max(self.radius, 1e-9)
        d = np.clip(d, 0.0, 1.0)
        if self.profile == 'hemisphere':
            h = self.peak * np.sqrt(np.clip(1.0 - d * d, 0.0, 1.0))
        else:
            h = self.peak * np.power(1.0 - d, self.exponent)
        return h if h.ndim > 0 else float(h)


class RampHeight(HeightFunction):
    """A flat inclined plane: `h = slope_x * x + slope_y * y + offset`. The simplest non-flat
    height function -- mainly useful as a building block (e.g. tilting a whole layer) or a quick
    "ground slopes away" backdrop."""
    def __init__(self, slope_x: float = 0.0, slope_y: float = 0.0, offset: float = 0.0):
        super().__init__('ramp')
        self.slope_x = slope_x
        self.slope_y = slope_y
        self.offset = offset

    def evaluate(self, x, y):
        x = np.asarray(x, dtype=float)
        y = np.asarray(y, dtype=float)
        h = self.slope_x * x + self.slope_y * y + self.offset
        return h if h.ndim > 0 else float(h)


class GridHeight(HeightFunction):
    """A pre-baked rectangular grid of height samples, bilinearly interpolated -- the "arbitrary
    captured data" escape hatch, for a height field that didn't come from one of the procedural
    functions above at all. Direct use case: the 3D Editor's `HeightFieldCapture` (see
    `react-with-flask/ROADMAP_SDF_BLEND.md`) depth-peels a live 3D scene from a chosen viewpoint
    into a raw grid of numbers -- this is what lets that captured grid flow through the EXACT SAME
    layer-stack/compositing/pattern-warp pipeline every procedural layer already uses, as a `kind:
    'custom'` layer whose `heightFn` is `kind: 'grid'`, rather than inventing a second, parallel
    layer type. `origin`/`cell_size` describe where the grid sits and how large one cell is in
    world units -- same convention `SdfMeshGrid` used in the (now-removed) SDF-blend proof of
    concept before this pivot.

    Points outside the sampled grid's own bounds evaluate to 0 (flat/ground level) -- consistent
    with `ConstantHeight(0)`'s own "usual choice" for an unremarkable background, and simpler than
    extrapolating or erroring; a layer's `footprint` (a rectangle matching these same bounds, built
    by whichever caller constructs the spec) is what actually limits where this height function is
    ever queried in practice, this is just a defined, harmless fallback for right at/near that
    boundary during interpolation."""
    def __init__(self, data: list[list[float]], origin_x: float, origin_y: float, cell_size: float):
        super().__init__('grid')
        self.grid = np.asarray(data, dtype=float)
        if self.grid.ndim != 2:
            raise ValueError('grid heightFn "data" must be a 2D array (rows of equal-length rows)')
        self.origin_x = origin_x
        self.origin_y = origin_y
        self.cell_size = max(cell_size, 1e-9)

    def evaluate(self, x, y):
        x = np.asarray(x, dtype=float)
        y = np.asarray(y, dtype=float)
        ny, nx = self.grid.shape
        # Continuous (fractional) cell coordinates -- the integer part picks the surrounding 2x2
        # cell block, the fractional part is the bilinear blend weight within it.
        fx = (x - self.origin_x) / self.cell_size
        fy = (y - self.origin_y) / self.cell_size
        x0 = np.floor(fx).astype(np.int64)
        y0 = np.floor(fy).astype(np.int64)
        tx = fx - x0
        ty = fy - y0

        inside = (fx >= 0) & (fx <= nx - 1) & (fy >= 0) & (fy <= ny - 1)
        # Clamp indices so out-of-range lookups don't crash numpy -- `inside` masks their result to
        # 0 afterward regardless of whatever garbage value got looked up here.
        x0c = np.clip(x0, 0, nx - 1)
        x1c = np.clip(x0 + 1, 0, nx - 1)
        y0c = np.clip(y0, 0, ny - 1)
        y1c = np.clip(y0 + 1, 0, ny - 1)

        h00 = self.grid[y0c, x0c]
        h10 = self.grid[y0c, x1c]
        h01 = self.grid[y1c, x0c]
        h11 = self.grid[y1c, x1c]
        h0 = h00 * (1 - tx) + h10 * tx
        h1 = h01 * (1 - tx) + h11 * tx
        h = h0 * (1 - ty) + h1 * ty
        h = np.where(inside, h, 0.0)
        return h if isinstance(h, np.ndarray) and h.ndim > 0 else float(h)


def _fade(t):
    return t * t * t * (t * (t * 6 - 15) + 10)


def _lerp(a, b, t):
    return a + t * (b - a)


class NoiseHeight(HeightFunction):
    """Deterministic, seeded 2D Perlin (gradient) noise, tileable per-octave via a fixed
    permutation table (no external noise library exists in this codebase yet -- this is a
    self-contained, from-scratch implementation, standard "improved Perlin noise" gradient-lattice
    algorithm). `frequency` is cycles per world-unit (so a bigger `frequency` gives more, smaller
    bumps); `octaves` layers progressively higher-frequency, lower-amplitude copies on top for
    natural-looking detail (each octave doubles frequency and halves amplitude, the classic fBm
    convention); output is scaled to land in `[-amplitude, amplitude]` before adding `offset`."""
    def __init__(self, seed: int = 0, frequency: float = 0.005, amplitude: float = 100.0,
                 octaves: int = 3, offset: float = 0.0):
        super().__init__('noise')
        self.seed = seed
        self.frequency = frequency
        self.amplitude = amplitude
        self.octaves = max(1, int(octaves))
        self.offset = offset
        rng = np.random.RandomState(seed)
        perm = np.arange(256, dtype=np.int32)
        rng.shuffle(perm)
        self._perm = np.concatenate([perm, perm])  # duplicated to avoid wrap-around index checks
        angles = rng.uniform(0, 2 * np.pi, size=256)
        self._grad = np.stack([np.cos(angles), np.sin(angles)], axis=1)  # unit gradient vectors

    def _perlin(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        xi = np.floor(x).astype(np.int64) & 255
        yi = np.floor(y).astype(np.int64) & 255
        xf = x - np.floor(x)
        yf = y - np.floor(y)
        u = _fade(xf)
        v = _fade(yf)

        def grad_dot(hash_idx, dx, dy):
            g = self._grad[self._perm[hash_idx] & 255]
            return g[..., 0] * dx + g[..., 1] * dy

        aa = self._perm[xi] + yi
        ab = self._perm[xi] + yi + 1
        ba = self._perm[xi + 1] + yi
        bb = self._perm[xi + 1] + yi + 1

        n00 = grad_dot(aa, xf, yf)
        n10 = grad_dot(ba, xf - 1, yf)
        n01 = grad_dot(ab, xf, yf - 1)
        n11 = grad_dot(bb, xf - 1, yf - 1)

        x1 = _lerp(n00, n10, u)
        x2 = _lerp(n01, n11, u)
        return _lerp(x1, x2, v)

    def evaluate(self, x, y):
        x = np.asarray(x, dtype=float) * self.frequency
        y = np.asarray(y, dtype=float) * self.frequency
        total = np.zeros_like(x, dtype=float) if x.ndim > 0 else 0.0
        amp = 1.0
        amp_sum = 0.0
        freq_mult = 1.0
        for _ in range(self.octaves):
            total = total + amp * self._perlin(x * freq_mult, y * freq_mult)
            amp_sum += amp
            amp *= 0.5
            freq_mult *= 2.0
        normalized = total / max(amp_sum, 1e-9)  # roughly [-1, 1]
        h = normalized * self.amplitude + self.offset
        return h if isinstance(h, np.ndarray) and h.ndim > 0 else float(h)


class CalcHeight(HeightFunction):
    """A user-authored math expression over `x`/`y`, evaluated through the exact same
    `SAFE_FUNCTIONS`-namespaced `eval` mechanism `Calculation`/`_eval_objective` already use
    elsewhere in this codebase -- one eval mechanism reused everywhere rather than a third
    bespoke expression engine (matches the Optimizing-channel objective field's own reasoning,
    see CHANGELOG.md). No token-list structure here (unlike `CalcChannel`) since a height
    function's `x`/`y` namespace is a fixed, known shape -- the frontend's CalcPicker equivalent
    for this can still store/edit it as tokens and simply send the resulting expression string."""
    def __init__(self, expr: str):
        super().__init__('calc')
        self.expr = expr

    def evaluate(self, x, y):
        ns = {**SAFE_FUNCTIONS, 'x': x, 'y': y}
        result = eval(self.expr, {"__builtins__": None}, ns)
        return result


def _dist_to_polyline(x: np.ndarray, y: np.ndarray, points: list) -> np.ndarray:
    """Vectorized minimum distance from every (x, y) grid point to a polyline (a plain list of
    (px, py) pairs) -- distance-to-each-segment, clamped to the segment (not the infinite line),
    minimum across segments. Used by `StrokeHeight` to turn a brush stroke's centerline into a
    height PROFILE, the same way `DomeHeight` uses plain distance-from-a-point. O(len(points) *
    grid size); fine at this system's grid resolutions (a few hundred cells per axis at most, see
    `SvgHeightMapLayers.tsx`'s own resolution cap) and typical stroke point counts (tens to low
    hundreds after the frontend's own capture-distance thinning)."""
    x = np.asarray(x, dtype=float)
    y = np.asarray(y, dtype=float)
    min_d = np.full(x.shape, np.inf)
    for i in range(len(points) - 1):
        ax, ay = points[i]
        bx, by = points[i + 1]
        abx, aby = bx - ax, by - ay
        ab_len_sq = max(abx * abx + aby * aby, 1e-12)
        t = np.clip(((x - ax) * abx + (y - ay) * aby) / ab_len_sq, 0.0, 1.0)
        proj_x, proj_y = ax + t * abx, ay + t * aby
        d = np.hypot(x - proj_x, y - proj_y)
        min_d = np.minimum(min_d, d)
    return min_d


def _ellipse_tip_matrices(radius: float, tip_height_percent: float, tip_angle_deg: float):
    """Builds the forward/inverse linear maps between world space and "tip-normalized" space,
    where the brush tip's own elliptical cross-section (semi-axes `radius` x
    `radius * tip_height_percent/100`, rotated `tip_angle_deg` in world space) becomes a plain
    unit circle. Direct ask ("to change the tip size and height and angle", mirroring the real ink
    Brush tool's own `penScaleX`/`penScaleYPercent`/`tipAngle` pen-shape controls, which
    `StrokeHeight` had no equivalent of before -- every stroke was an isotropic circular tip).
    `L` maps unit-circle space -> world (unit circle -> the real ellipse); `Linv` is its inverse
    (world -> unit-circle space). Used two ways below: (1) `evaluate` transforms world (x, y) into
    unit-circle space via `Linv` BEFORE calling `_dist_to_polyline` -- since the ellipse is now a
    unit circle there, the returned Euclidean distance already IS `t` (no separate `/radius`
    division needed, unlike the old isotropic version). (2) `height_layers_from_spec`'s 'stroke'
    branch transforms the centerline into that same space via `Linv`, buffers by a plain unit
    circle (`radius=1`), then maps the resulting polygon back to world space via `L` -- exact
    because Minkowski sum commutes with linear maps (`L(A) ⊕ L(B) = L(A ⊕ B)` for linear
    `L`), so `worldline ⊕ ellipse = L(Linv(worldline) ⊕ unit_circle)` is not an
    approximation, just a change of basis. `tip_height_percent=100, tip_angle_deg=0` reduces `L`/
    `Linv` to a plain uniform `radius` scale -- exactly the old isotropic circular-tip behavior,
    so this is a strict generalization, not a behavior change for existing strokes."""
    a = max(radius, 1e-9)
    b = max(radius * (tip_height_percent / 100.0), 1e-9)
    theta = np.radians(tip_angle_deg)
    cos_t, sin_t = np.cos(theta), np.sin(theta)
    rot = np.array([[cos_t, -sin_t], [sin_t, cos_t]])
    scale = np.array([[a, 0.0], [0.0, b]])
    L = rot @ scale
    Linv = np.linalg.inv(L)
    return L, Linv


def _apply_2x2(mat: np.ndarray, x: np.ndarray, y: np.ndarray):
    """Vectorized `mat @ [x, y]` broadcast over arbitrary-shaped `x`/`y` arrays."""
    return mat[0, 0] * x + mat[0, 1] * y, mat[1, 0] * x + mat[1, 1] * y


def _elliptical_stroke_footprint(points: list, radius: float, tip_height_percent: float,
                                  tip_angle: float):
    """The footprint counterpart to `_ellipse_tip_matrices`/`StrokeHeight.evaluate`'s elliptical
    tip math, built by REUSING `shapely.affinity.rotate`/`scale` (the same primitives
    `shape_operations.py`'s own `ext_mirror`/etc. already use for this codebase's geometry
    transforms) rather than a hand-rolled polygon-coordinate transform: rotate the centerline by
    `-tip_angle` and scale it by `(1/a, 1/b)` to reach the same "tip-normalized" space
    `_ellipse_tip_matrices` maps world coordinates into (where the elliptical tip becomes a unit
    circle), buffer by a plain unit circle there, then apply the exact inverse (scale by `(a, b)`,
    rotate by `+tip_angle`) to map the result back to world space. Exact, not an approximation --
    Minkowski sum commutes with linear maps, so this really is `centerline ⊕ ellipse`, just
    computed via a change of basis where the ellipse is a circle."""
    a = max(radius, 1e-9)
    b = max(radius * (tip_height_percent / 100.0), 1e-9)
    line = shapely.LineString([tuple(p) for p in points])
    normalized = _shapely_scale(_shapely_rotate(line, -tip_angle, origin=(0, 0)),
                                 xfact=1.0 / a, yfact=1.0 / b, origin=(0, 0))
    buffered = normalized.buffer(1.0, quad_segs=16)
    return _shapely_rotate(_shapely_scale(buffered, xfact=a, yfact=b, origin=(0, 0)),
                            tip_angle, origin=(0, 0))


def _eval_curve(points: list, t) -> np.ndarray:
    """Direct ask ("for the custom height Profil: the best is to be able to let the user define a
    custom curve. From 100% to 0%. The user should be able adjust that line or curve freely"):
    evaluates a smooth curve through user-placed `(t, heightFraction)` control points at query
    parameter(s) `t`, via a uniform Catmull-Rom spline -- passes exactly through every control
    point (unlike a least-squares fit), stays smooth (C1) across segments, needs no separate
    tangent-handle UI the way a full bezier curve would (each point is just "drag me", matching
    the ask's own "adjust that line or curve freely" framing). `points` need only be sorted by
    `t` (the frontend `CurveEditor.ts` keeps them sorted as the user drags); duplicated/out-of-
    [0,1] `t` values are tolerated by clamping the query, not the control points themselves.
    Result is clamped to [0, 1] -- Catmull-Rom can slightly overshoot a control point's own y
    range on a sharp direction change, and an "active height fraction" overshooting negative would
    read as a spurious hole, overshooting past 1 as a spurious extra peak above the user's own max.
    """
    t = np.asarray(t, dtype=float)
    orig_shape = t.shape
    tf = np.atleast_1d(t).ravel().astype(float)
    pts = sorted(points, key=lambda p: p[0])
    xs = np.array([p[0] for p in pts], dtype=float)
    ys = np.array([p[1] for p in pts], dtype=float)
    n = len(pts)
    if n == 1:
        out = np.full_like(tf, ys[0])
    else:
        tf = np.clip(tf, xs[0], xs[-1])
        out = np.zeros_like(tf)
        for i in range(n - 1):
            x0, x1 = xs[i], xs[i + 1]
            seg_len = max(x1 - x0, 1e-12)
            # Last segment's own upper bound is inclusive (a query exactly at the final control
            # point's t must land in SOME segment's mask -- every other segment is exclusive on
            # its upper end so exactly-on-a-shared-boundary queries aren't double-counted).
            mask = (tf >= x0) & (tf <= x1) if i == n - 2 else (tf >= x0) & (tf < x1)
            if not np.any(mask):
                continue
            u = (tf[mask] - x0) / seg_len
            p0 = ys[i - 1] if i > 0 else ys[i]
            p1, p2 = ys[i], ys[i + 1]
            p3 = ys[i + 2] if i + 2 < n else ys[i + 1]
            u2 = u * u
            u3 = u2 * u
            out[mask] = 0.5 * ((2 * p1) + (-p0 + p2) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u2
                                + (-p0 + 3 * p1 - 3 * p2 + p3) * u3)
    out = np.clip(out, 0.0, 1.0)
    return out.reshape(orig_shape)


class StrokeHeight(HeightFunction):
    """A brush-painted stroke's height PROFILE, direct ask ("we need the height brush tool" --
    ROADMAP_HEIGHTMAPS.md's "brush-painted height authoring" authoring path): height is a function
    of distance from the stroke's own CENTERLINE (`points`, a plain polyline in world coords), not
    distance from a fixed point the way `DomeHeight` works -- the natural generalization of "a dome
    at a point" to "a ridge along a path". `profile` mirrors the existing Brush tool's own tip-shape
    convention (`ShapeToolbar.tsx`'s `tipShape`: circle/square/star/custom) as directly asked for:
      - 'flat': constant `peak` height everywhere within the tip's footprint of the centerline (a
        flat-topped ridge, like a square/flat pen tip).
      - 'hemisphere': `peak * sqrt(1 - t^2)` where `t` = normalized distance-to-centerline in the
        tip's own elliptical space (see `_ellipse_tip_matrices`) -- a rounded, dome-like
        cross-section (like a circular pen tip).
      - 'custom': a user expression over `t` (0 = centerline, 1 = the stroke's outer edge),
        evaluated through the same `SAFE_FUNCTIONS` mechanism `CalcHeight` uses.
      - 'curve': a user-editable curve (direct ask: "the best is to be able to let the user
        define a custom curve... adjust that line or curve freely") -- `curve_points`, a list of
        `(t, heightFraction)` control points running from `t=0` (centerline) to `t=1` (edge),
        evaluated via `_eval_curve`'s Catmull-Rom spline. The `CurveEditor.tsx` widget on the
        frontend edits this list directly with draggable points, no expression syntax involved.
    `tip_height_percent`/`tip_angle` (direct ask, mirroring the real Brush tool's own
    `penScaleYPercent`/`tipAngle` pen-shape controls) make the tip an anisotropic, rotatable
    ellipse instead of always a plain circle -- see `_ellipse_tip_matrices`'s own doc comment for
    the exact math. The footprint (where this layer is "present" at all) is a separate concern,
    built via the same elliptical Minkowski-sum trick in `height_layers_from_spec` below."""
    def __init__(self, points: list, radius: float, peak: float,
                 profile: Literal['flat', 'hemisphere', 'custom', 'curve'] = 'hemisphere',
                 custom_expr: Optional[str] = None,
                 tip_height_percent: float = 100.0, tip_angle: float = 0.0,
                 curve_points: Optional[list] = None):
        super().__init__('stroke')
        self.points = points
        self.radius = radius
        self.peak = peak
        self.profile = profile
        self.custom_expr = custom_expr
        self.tip_height_percent = tip_height_percent
        self.tip_angle = tip_angle
        self.curve_points = curve_points or [(0.0, 1.0), (1.0, 0.0)]

    def evaluate(self, x, y):
        x = np.asarray(x, dtype=float)
        y = np.asarray(y, dtype=float)
        if len(self.points) < 2:
            return np.full(x.shape, self.peak) if x.ndim > 0 else self.peak
        _, Linv = _ellipse_tip_matrices(self.radius, self.tip_height_percent, self.tip_angle)
        xt, yt = _apply_2x2(Linv, x, y)
        pts_t = [_apply_2x2(Linv, np.asarray(px, dtype=float), np.asarray(py, dtype=float)) for px, py in self.points]
        t = np.clip(_dist_to_polyline(xt, yt, pts_t), 0.0, 1.0)
        if self.profile == 'flat':
            h = np.full_like(t, self.peak)
        elif self.profile == 'custom':
            if not self.custom_expr:
                raise ValueError('custom stroke profile needs a non-empty "expr"')
            ns = {**SAFE_FUNCTIONS, 't': t}
            h = self.peak * eval(self.custom_expr, {"__builtins__": None}, ns)
        elif self.profile == 'curve':
            h = self.peak * _eval_curve(self.curve_points, t)
        else:  # 'hemisphere'
            h = self.peak * np.sqrt(np.clip(1.0 - t * t, 0.0, 1.0))
        return h if isinstance(h, np.ndarray) and h.ndim > 0 else float(h)


class HeightLayer:
    """`base_height` (direct ask: "each height layer could use some base height parameter that
    sets their default height") is a plain constant added on top of `height_fn`'s own output --
    lives HERE, on the layer itself, rather than on each individual HeightFunction, so it works
    uniformly regardless of which height function a layer uses (a dome sitting on a raised
    platform, a noise field's overall elevation, a flat ground layer's own level -- all the same
    mechanism, one place). Replaces the earlier preset-only `base_z`/`_offset` special-casing."""
    def __init__(self, id: str, footprint: BaseGeometry, height_fn: HeightFunction,
                 label: Optional[str] = None, base_height: float = 0.0,
                 offset_x: float = 0.0, offset_y: float = 0.0, rotation_deg: float = 0.0,
                 scale_x: float = 1.0, scale_y: float = 1.0):
        self.id = id
        self.footprint = footprint
        self.height_fn = height_fn
        self.label = label
        self.base_height = base_height
        # Direct ask ("the Strokes and inserted element shall get an outline and shall be
        # clickable and editable like our shapes (rotation, skew, resize)"): rather than teaching
        # every footprint-builder/HeightFunction kind its own rotate/scale/move logic, this single
        # generic transform lives on `HeightLayer` itself and is applied by INVERSE-transforming
        # every query point before it ever reaches `self.footprint`/`self.height_fn` -- the exact
        # same "map world coords into the shape's own untransformed local space" trick
        # `_ellipse_tip_matrices` already uses for the elliptical brush tip, just one level higher
        # (per-layer instead of per-tip). Pivoted at the ORIGINAL (untransformed) footprint's own
        # centroid, matching how this app's regular 2D shapes rotate/scale about their own
        # bounding-box center, not the world origin -- moving offset_x/offset_y then translates
        # that already-pivoted result, so "rotate in place, then also drag it elsewhere" composes
        # the way a user expects. `scale_x != scale_y` is the "skew" this was asked for: an
        # anisotropic scale sheared in by the rotation reads as a genuine skew/shear on screen,
        # not just a stretch along the original axes.
        c = footprint.centroid
        self._pivot = (c.x, c.y) if not footprint.is_empty else (0.0, 0.0)
        self.set_transform(offset_x, offset_y, rotation_deg, scale_x, scale_y)

    def set_transform(self, offset_x: float = 0.0, offset_y: float = 0.0, rotation_deg: float = 0.0,
                       scale_x: float = 1.0, scale_y: float = 1.0) -> None:
        """(Re)computes the inverse transform matrix used by `_to_local` -- called from `__init__`
        directly, and again by `height_layers_from_spec` for a spec's own `transform` field (kept
        as a separate settable method, not just constructor args, since the preset builders below
        each already have their own full positional-arg signature and threading 5 more optional
        params through every one of them would be a much bigger, less localized change than
        setting this once afterward in the one place that already applies `mask_geom` the same
        way)."""
        self.offset_x = offset_x
        self.offset_y = offset_y
        self.rotation_deg = rotation_deg
        self.scale_x = scale_x
        self.scale_y = scale_y
        self._has_transform = (offset_x != 0 or offset_y != 0 or rotation_deg != 0
                                or scale_x != 1 or scale_y != 1)
        if self._has_transform:
            theta = np.radians(-rotation_deg)
            cos_t, sin_t = np.cos(theta), np.sin(theta)
            # Inverse of rotate(rotation_deg) @ scale(scale_x, scale_y), applied around `_pivot`,
            # composed with undoing the `offset_x`/`offset_y` translation applied last.
            rot_inv = np.array([[cos_t, -sin_t], [sin_t, cos_t]])
            inv_sx = 1.0 / scale_x if scale_x != 0 else 1e9
            inv_sy = 1.0 / scale_y if scale_y != 0 else 1e9
            scale_inv = np.array([[inv_sx, 0.0], [0.0, inv_sy]])
            # Forward: world = offset + pivot + R(rotation) @ (S(scale) @ (local - pivot)) --
            # inverting means undoing R first, then S: M = S_inv @ R_inv (matrix product order
            # matters here: `M @ v = S_inv @ (R_inv @ v)`).
            self._inv_matrix = scale_inv @ rot_inv
        else:
            self._inv_matrix = None

    def _to_local(self, x, y):
        """World coordinates -> this layer's own untransformed local space (where `footprint`/
        `height_fn` were originally defined). Identity (returns `x, y` unchanged) when no
        transform is set -- the overwhelmingly common case -- so untransformed layers pay zero
        extra cost."""
        if not self._has_transform:
            return x, y
        px, py = self._pivot
        wx = np.asarray(x, dtype=float) - self.offset_x - px
        wy = np.asarray(y, dtype=float) - self.offset_y - py
        lx = self._inv_matrix[0, 0] * wx + self._inv_matrix[0, 1] * wy + px
        ly = self._inv_matrix[1, 0] * wx + self._inv_matrix[1, 1] * wy + py
        return lx, ly

    def contains(self, x: float, y: float) -> bool:
        lx, ly = self._to_local(x, y)
        return bool(self.footprint.contains(shapely.Point(lx, ly)))

    def contains_grid(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        """Vectorized counterpart to `contains` -- `sample_height_field_grid` uses this instead of
        calling `shapely.contains_xy(layer.footprint, ...)` directly, so a transformed layer's
        footprint test happens in the SAME local space its height function already evaluates in."""
        lx, ly = self._to_local(x, y)
        return shapely.contains_xy(self.footprint, lx, ly)

    def height_at(self, x: float, y: float) -> float:
        lx, ly = self._to_local(x, y)
        return float(self.height_fn.evaluate(lx, ly)) + self.base_height

    def height_at_grid(self, x, y):
        """Vectorized counterpart to `height_at` -- `sample_height_field_grid` uses this instead
        of calling `height_fn.evaluate` directly, so `base_height` applies on that path too."""
        lx, ly = self._to_local(x, y)
        h = self.height_fn.evaluate(lx, ly)
        return h + self.base_height

    def to_local_geom(self, geom: BaseGeometry) -> BaseGeometry:
        """WORLD-space geometry -> this layer's own local space -- the whole-geometry counterpart
        to `_to_local`'s per-point math, needed because a mask shape (direct ask: "the user shall
        be able to draw which parts of the height maps shall be active") is always drawn/stored in
        WORLD coordinates, but `self.footprint` lives in LOCAL space once this layer has its own
        transform. Intersecting a raw world-space mask against a rotated/moved layer's local
        footprint without this conversion would silently test the wrong coordinate space the
        moment BOTH features are used on the same layer together."""
        if not self._has_transform:
            return geom
        g = _shapely_translate(geom, xoff=-self.offset_x, yoff=-self.offset_y)
        g = _shapely_rotate(g, -self.rotation_deg, origin=self._pivot)
        inv_sx = 1.0 / self.scale_x if self.scale_x != 0 else 1e9
        inv_sy = 1.0 / self.scale_y if self.scale_y != 0 else 1e9
        return _shapely_scale(g, xfact=inv_sx, yfact=inv_sy, origin=self._pivot)

    def to_world_points(self, xs: np.ndarray, ys: np.ndarray) -> tuple:
        """Vectorized forward transform (local -> world) for plain point ARRAYS -- `world_footprint`
        above does the same forward math but only for a shapely geometry; this is the point-array
        counterpart `stroke_to_sweep_mesh`'s caller needs (a sweep mesh is built in local space,
        same as ordinary field sampling, then needs forward-transforming into world space for
        actual placement, unlike `_to_local`'s sampling use which never needs the forward direction
        at all)."""
        xs = np.asarray(xs, dtype=float)
        ys = np.asarray(ys, dtype=float)
        if not self._has_transform:
            return xs, ys
        px, py = self._pivot
        lx, ly = xs - px, ys - py
        sx, sy = lx * self.scale_x, ly * self.scale_y
        theta = np.radians(self.rotation_deg)
        cos_t, sin_t = np.cos(theta), np.sin(theta)
        rx = cos_t * sx - sin_t * sy
        ry = sin_t * sx + cos_t * sy
        return rx + px + self.offset_x, ry + py + self.offset_y

    def world_footprint(self) -> BaseGeometry:
        """The footprint as it actually sits in WORLD space (forward transform applied) -- used
        only for outline rendering/click-hit-testing on the frontend (`layerFootprints` in the
        `/api/height-layers/preview` response), never for sampling (which stays in local space via
        `_to_local` above, exact rather than round-tripping through a forward-then-inverse
        transform pair)."""
        if not self._has_transform:
            return self.footprint
        g = _shapely_scale(self.footprint, xfact=self.scale_x, yfact=self.scale_y, origin=self._pivot)
        g = _shapely_rotate(g, self.rotation_deg, origin=self._pivot)
        return _shapely_translate(g, xoff=self.offset_x, yoff=self.offset_y)


BlendMode = Literal['override', 'max', 'min', 'add']


def sample_height_field(layers: list[HeightLayer], x: float, y: float,
                         blend_mode: BlendMode = 'override') -> Optional[float]:
    """Single-point sample. Direct ask ("what happens when you draw a cross. is the intersection
    point always at max height or even additive - in the final version we would like to toggle
    between those modes"): `blend_mode` controls how OVERLAPPING layers combine at a point that
    more than one footprint covers --
      - 'override' (the original, still the default): top-to-bottom, first layer whose footprint
        contains (x, y) wins outright -- every other covering layer underneath is fully hidden
        there, same as a painter's-algorithm opaque stack.
      - 'max' / 'min': the tallest / shortest height among every layer that covers the point.
      - 'add': every covering layer's height SUMS together (two ridges crossing genuinely pile up).
    Returns None if NO layer covers this point at all, regardless of mode -- callers decide what
    "no height defined here" means for them (treat as 0, as transparent/no-op, etc.)."""
    if blend_mode == 'override':
        for layer in layers:
            if layer.contains(x, y):
                return layer.height_at(x, y)
        return None
    values = [layer.height_at(x, y) for layer in layers if layer.contains(x, y)]
    if not values:
        return None
    if blend_mode == 'max':
        return max(values)
    if blend_mode == 'min':
        return min(values)
    if blend_mode == 'add':
        return sum(values)
    raise ValueError(f'Unknown blend_mode: {blend_mode!r}')


def _circle(cx: float, cy: float, r: float, quad_segs: int = 64):
    return shapely.Point(cx, cy).buffer(r, quad_segs=quad_segs)


def _annulus(cx: float, cy: float, outer_r: float, inner_r: float, quad_segs: int = 64):
    outer = _circle(cx, cy, outer_r, quad_segs)
    inner = _circle(cx, cy, inner_r, quad_segs)
    return shapely.Polygon(outer.exterior, [inner.exterior])


# ---------------------------------------------------------------------------
# Out-of-the-box 3D primitive presets ("i want to have out of the box layers
# that are just simple 3d shapes like sphere, box, cylinder, cone, torus").
# Each returns one or more ready-to-stack HeightLayer(s), viewed top-down --
# every one of these is a genuine single-dome-or-flat-per-(x,y) case except
# the torus, which is exactly the donut/annulus scenario the compositing
# model was built around: the tube's own footprint has a hole, so the layer
# beneath it (typically the ground) shows through.
# ---------------------------------------------------------------------------

def preset_sphere(id: str, center_x: float, center_y: float, radius: float,
                   base_z: float = 0.0, label: Optional[str] = None) -> HeightLayer:
    """A sphere seen from directly above (or near-top-down) is just its upper hemisphere -- see
    this module's own docstring for why the hidden underside needs no second layer. `base_z`
    (e.g. a sphere sitting on a raised platform) is `HeightLayer.base_height`, not baked into the
    height function itself -- see that field's own doc comment."""
    footprint = _circle(center_x, center_y, radius)
    fn = DomeHeight(center_x, center_y, radius, peak=radius, profile='hemisphere')
    return HeightLayer(id, footprint, fn, label=label or 'Sphere', base_height=base_z)


def preset_box(id: str, center_x: float, center_y: float, half_width: float, half_depth: float,
               height: float, base_z: float = 0.0, label: Optional[str] = None) -> HeightLayer:
    """A rectangular block, flat-topped -- footprint is the box's own top-down outline."""
    footprint = shapely.box(center_x - half_width, center_y - half_depth,
                             center_x + half_width, center_y + half_depth)
    return HeightLayer(id, footprint, ConstantHeight(height), label=label or 'Box', base_height=base_z)


def preset_plane(id: str, center_x: float, center_y: float, half_width: float, half_depth: float,
                  base_z: float = 0.0, label: Optional[str] = None) -> HeightLayer:
    """Direct ask ("we also want to be able to insert a plane using rotations and sizes in the
    heightmap tool"): a flat rectangular slab, identical to `preset_box` but with a fixed height of
    0 instead of an authorable one -- the rectangle sits exactly at `base_z` (`HeightLayer.
    base_height`), and "rotation"/"size" both already come for free from the generic
    `HeightLayer.set_transform` every preset already supports (rotationDeg + scaleX/scaleY) plus
    `half_width`/`half_depth` themselves, with no new transform machinery needed for this preset."""
    footprint = shapely.box(center_x - half_width, center_y - half_depth,
                             center_x + half_width, center_y + half_depth)
    return HeightLayer(id, footprint, ConstantHeight(0.0), label=label or 'Plane', base_height=base_z)


def preset_cylinder(id: str, center_x: float, center_y: float, radius: float, height: float,
                     base_z: float = 0.0, label: Optional[str] = None) -> HeightLayer:
    """A flat-topped cylinder -- same circular footprint a cone/sphere would use, but a constant
    (not radial) height function, since the top face is flat all the way to the rim."""
    footprint = _circle(center_x, center_y, radius)
    return HeightLayer(id, footprint, ConstantHeight(height), label=label or 'Cylinder', base_height=base_z)


def preset_cone(id: str, center_x: float, center_y: float, radius: float, height: float,
                base_z: float = 0.0, label: Optional[str] = None) -> HeightLayer:
    """A cone, apex at the center -- the 'power' profile with exponent=1 IS a linear cone (see
    DomeHeight's own doc comment)."""
    footprint = _circle(center_x, center_y, radius)
    fn = DomeHeight(center_x, center_y, radius, peak=height, profile='power', exponent=1.0)
    return HeightLayer(id, footprint, fn, label=label or 'Cone', base_height=base_z)


def preset_torus(id_prefix: str, center_x: float, center_y: float, major_radius: float,
                  tube_radius: float, base_z: float = 0.0,
                  label: Optional[str] = None) -> list[HeightLayer]:
    """A torus -- unlike the other presets, genuinely needs the annulus/hole treatment: the tube's
    footprint is a ring (outer = major_radius + tube_radius, inner = major_radius - tube_radius),
    and its height across the tube's own cross-section is itself domed (peaking at the tube's own
    centerline, `major_radius` from center, falling to 0 -- then `base_z` on top, via
    `HeightLayer.base_height` -- at both the inner and outer edge of the ring) -- a true torus
    profile, not just a flat ring. Returns a single-layer list (not a bare HeightLayer) since a
    caller composing a scene needs to insert this ABOVE whatever ground layer should show through
    the hole -- this preset only builds the ring, it doesn't assume or create a ground layer
    itself."""
    outer_r = major_radius + tube_radius
    inner_r = max(major_radius - tube_radius, 1e-6)
    footprint = _annulus(center_x, center_y, outer_r, inner_r)

    def tube_height(x, y):
        x = np.asarray(x, dtype=float)
        y = np.asarray(y, dtype=float)
        dist_from_center = np.hypot(x - center_x, y - center_y)
        dist_from_tube_centerline = np.abs(dist_from_center - major_radius)
        t = np.clip(dist_from_tube_centerline / max(tube_radius, 1e-9), 0.0, 1.0)
        h = tube_radius * np.sqrt(np.clip(1.0 - t * t, 0.0, 1.0))
        return h if isinstance(h, np.ndarray) and h.ndim > 0 else float(h)

    return [HeightLayer(f'{id_prefix}_tube', footprint, _FunctionHeight(tube_height),
                         label=label or 'Torus', base_height=base_z)]


def stroke_to_sweep_mesh(stroke: 'StrokeHeight', base_height: float = 0.0,
                          cross_section_segments: int = 12, height_fn=None) -> dict:
    """Direct ask ("basically take the cross section: we have a height value... and basically each
    of those height points perfectly follow the path that is drawn... this way we maybe get around
    the sampling all together") -- builds an exact loft/sweep mesh for a stroke height layer
    straight from its own centerline + profile function, instead of sampling the height FIELD onto
    a grid and hoping the grid's cell boundaries happen to conform to the stroke's own footprint
    (the grid approach's real failure mode: a diagonal/curved footprint edge zig-zags along
    whichever grid cells end up fully covered, producing a visibly sawtoothed/spiky silhouette no
    amount of extra grid resolution fully removes -- see `buildHeightMapGeometryData` in
    `heightMapImport.ts`, the frontend counterpart this bypasses for stroke layers specifically).

    One cross-section RING of vertices per centerline point (`stroke.points`), each ring's own
    vertex heights found by calling `stroke.evaluate()` -- the EXACT SAME function the 2D height
    field itself uses -- at that vertex's own world (x, y), rather than duplicating the profile
    math here; this guarantees the mesh matches the field exactly, not merely approximates it.
    Consecutive rings connect into quads (a standard tube/loft mesh); each open end gets a plain
    triangle fan from that end's own centerline point (evaluated at its own peak height) so the
    mesh is watertight even for a 'flat' profile that doesn't taper to 0 at the tip's own edge.

    Ring orientation: tangent via central difference (one-sided at the two endpoints), cross-section
    axis is the LEFT-HAND perpendicular, scaled by `stroke.radius` -- matches `_ellipse_tip_matrices`
    only in spirit (a real elliptical/rotated tip's own axis isn't a plain perpendicular when
    `tip_angle != 0`; `stroke.evaluate()` still returns the geometrically CORRECT height for
    whatever world point is actually sampled, so an un-rotated ring still gets right heights, just
    not necessarily samples spread evenly across the tip's own true minor/major axes when angled --
    a cosmetic-only gap, not a correctness one, and not addressed in this first pass).

    KNOWN LIMITATION, deliberately not handled here (flagged, not silently dropped): a SHARP turn in
    the path can make adjacent rings overlap/self-intersect -- the exact problem `tunnel.py`'s
    fillet math was built to solve for a flat 2D buffer, not yet ported to this 3D ring-sweep case.
    Straight or gently-curved strokes are unaffected; a tight zig-zag may pinch/fold at the corner.

    Returns a plain `{"position": [...], "index": [...]}` dict, the exact same shape
    `buildHeightMapGeometryData` (heightMapImport.ts) produces -- (x, height, z) per vertex,
    matching that function's own "2D (x, y) -> world (X, Z), height -> world Y (up)" convention.
    Operates entirely in the stroke's own LOCAL space (pre any `HeightLayer` transform), same space
    `stroke.points`/`evaluate()` already use -- a caller applying a layer `transform` on top of this
    still needs to do so itself, same as `HeightLayer._to_local` does for ordinary field sampling.

    `height_fn` (direct follow-up ask: "i realize that the 3d version does not yet respect the
    overlap mode. is there an easy way to solve that?"): optional override for how a ring vertex's
    height is computed -- defaults to `stroke.evaluate(x, y) + base_height` (this stroke ALONE,
    the original behavior), but the sweep-mesh route passes a closure that instead samples the
    FULL layer stack via `sample_height_field_grid` with the composite's own `blendMode`, so
    overlapping strokes correctly ADD/MAX/MIN together instead of each stroke only ever reflecting
    its own isolated height. Deliberately does NOT solve 'override' mode's other half (making a
    covered stroke's geometry disappear entirely under a topmost one) -- that needs actual mesh
    trimming/boolean work, not just a different height value, and isn't attempted here.
    """
    if height_fn is None:
        height_fn = lambda x, y: stroke.evaluate(x, y) + base_height
    n = len(stroke.points)
    if n < 2:
        return {'position': [], 'index': []}
    pts = np.array(stroke.points, dtype=float)

    # BUG FIX (live catch: "hm but now i got the teeth back again" -- after the winding fix, a
    # DIFFERENT sawtooth reappeared, this time from noise, not a footprint/grid mismatch; a first
    # attempt only smoothed the ring TANGENT via an arc-length secant, which fixed a synthetic
    # symmetric-wobble test case but NOT a real capture -- the teeth were still visible live
    # afterward, because that fix left each ring's own BASE POSITION following the raw, still-noisy
    # centerline exactly. Real mouse input has sub-pixel jitter between consecutive captured
    # points; since every ring is centered on its own raw point, that jitter shows up directly as
    # position noise along both edges of the strip regardless of how well-oriented each ring is).
    # Fixed properly with a box-filter SMOOTH of the centerline POSITIONS themselves (not just
    # their derived tangent) over an arc-length window sized to `stroke.radius` -- the natural
    # scale at which position noise becomes visible against the cross-section width -- before
    # deriving anything from them; `stroke.evaluate()` still computes height against the ORIGINAL
    # unsmoothed centerline regardless of what world point is queried, so smoothing ring placement
    # never desyncs a ring's height from the real field, only makes its own position/orientation
    # less noisy.
    # BUG FIX follow-up (a plain unweighted box-filter average, tried first, still let a residual
    # sign-alternating bias through for noise near the point-sampling's own Nyquist frequency --
    # a symmetric box filter has a hard null only at EXACT window-length multiples of the noise
    # period, and the window's point COUNT here varies by one between neighboring rings due to
    # discrete `searchsorted` boundaries, reintroducing exactly that worst-case leakage; caught by
    # a synthetic perfectly-alternating test signal, the adversarial case for this specific filter
    # shape): a linearly-weighted (triangular) average instead -- points near `pts[i]` count fully,
    # points near the window edge taper to zero weight -- is a proper low-pass kernel with no such
    # blind spot, at the cost of a few more flops per ring (still O(n) overall, window size is
    # bounded by point density near `smooth_dist`, not by `n`).
    def _weighted_smooth_pass(points: np.ndarray, lengths: np.ndarray, dist: float) -> np.ndarray:
        out = np.zeros_like(points)
        for i in range(len(points)):
            lo = int(np.searchsorted(lengths, lengths[i] - dist, side='left'))
            hi = int(np.searchsorted(lengths, lengths[i] + dist, side='right'))
            hi = max(hi, lo + 1)
            d = np.abs(lengths[lo:hi] - lengths[i])
            weights = np.clip(1.0 - d / dist, 1e-6, None)
            out[i] = np.average(points[lo:hi], axis=0, weights=weights)
        return out

    seg_lens = np.linalg.norm(pts[1:] - pts[:-1], axis=1)
    cum_len = np.concatenate([[0.0], np.cumsum(seg_lens)])
    smooth_dist = max(stroke.radius, 1e-6)
    # Cascaded (applied twice): a single triangular pass already rejects most noise, but its
    # frequency response doesn't fully null right at the point-sampling's own Nyquist frequency
    # (caught by a synthetic PERFECTLY-alternating test signal -- the mathematically worst case for
    # any single linear filter of this shape). Running the same pass again squares that response,
    # pushing the residual at that exact frequency down further for cheap (still O(n) overall).
    smoothed_pts = _weighted_smooth_pass(_weighted_smooth_pass(pts, cum_len, smooth_dist), cum_len, smooth_dist)

    tangents = np.zeros_like(smoothed_pts)
    tangents[1:-1] = smoothed_pts[2:] - smoothed_pts[:-2]
    tangents[0] = smoothed_pts[1] - smoothed_pts[0]
    tangents[-1] = smoothed_pts[-1] - smoothed_pts[-2]
    lens = np.linalg.norm(tangents, axis=1, keepdims=True)
    lens[lens < 1e-9] = 1.0
    tangents /= lens
    normals = np.stack([-tangents[:, 1], tangents[:, 0]], axis=1)  # left-hand perpendicular
    pts = smoothed_pts  # ring centers now follow the smoothed path, not the raw captured one

    # BUG FIX (live catch: a dense/jittery stroke made the actual import request hang -- ~15s+ for
    # a 400-point stroke, confirmed via a direct timed request, not a real infinite loop):
    # `StrokeHeight.evaluate()` internally loops over every ONE of the stroke's own segments
    # (`_dist_to_polyline`) per call -- calling it once per individual mesh VERTEX (as this used to)
    # is O(n_verts * n_segments), which for a few-hundred-point stroke with a dozen-ish cross-
    # section samples per ring is easily millions of Python-level loop iterations. Batching every
    # vertex's (x, y) into ONE array and calling `evaluate()` a single time instead makes
    # `_dist_to_polyline`'s own inner loop run `n_segments` times TOTAL (each iteration vectorized
    # over every vertex at once via numpy), not `n_verts` times -- the same "call the vectorized
    # function once over an array" fix `sample_height_field_grid` already applies for the ordinary
    # per-cell height-field sampling, just extended to this ring-based construction too.
    ring_size = cross_section_segments + 1
    us = -1.0 + 2.0 * np.arange(ring_size) / cross_section_segments  # -1 (edge) .. 0 (center) .. 1
    all_wx = pts[:, 0:1] + normals[:, 0:1] * us[None, :] * stroke.radius  # (n, ring_size)
    all_wy = pts[:, 1:2] + normals[:, 1:2] * us[None, :] * stroke.radius
    all_h = height_fn(all_wx, all_wy)
    all_h = np.broadcast_to(all_h, all_wx.shape) if np.ndim(all_h) == 0 else all_h

    position: list = []
    for i in range(n):
        for j in range(ring_size):
            position.extend([float(all_wx[i, j]), float(all_h[i, j]), float(all_wy[i, j])])

    # BUG FIX (live catch: "i think it is the orientation of the surfaces... i can only see the
    # inside walls"): the winding here was copied from `buildHeightMapGeometryData`'s OWN quad
    # order verbatim without re-deriving it for this function's different local axes -- that other
    # function's "row"/"col" axes are literally world X/Z, where its own `[a, c, b, b, c, d]` order
    # happens to face +Y; here "row" (i, along `edge_i = c - a`, the path/tangent direction) and
    # "col" (j, along `edge_j = b - a`, the LEFT-HAND-normal/width direction) are a DIFFERENT pair
    # of axes, and `cross(edge_j, edge_i) = cross(normal, tangent)` for this left-hand-perpendicular
    # normal convention (`normals = (-tangent_y, tangent_x)`) works out to `tangent_x^2 +
    # tangent_y^2 = +1` in Y -- i.e. `(a, b, c)` (edges `b-a`, `c-a`) already faces +Y correctly,
    # the OPPOSITE winding from what got shipped. Confirmed live: a curved stroke rendered fully
    # backface (only its interior wall visible) before this fix.
    index: list = []
    for i in range(n - 1):
        for j in range(cross_section_segments):
            a = i * ring_size + j
            b, c, d = a + 1, a + ring_size, a + ring_size + 1
            index.extend([a, b, c, b, d, c])

    def add_cap(ring_i: int, flip: bool) -> None:
        base = ring_i * ring_size
        cx, cy = pts[ring_i]
        apex_h = float(height_fn(np.asarray(cx), np.asarray(cy)))
        apex = len(position) // 3
        position.extend([cx, apex_h, cy])
        for j in range(cross_section_segments):
            a, b = base + j, base + j + 1
            index.extend([apex, b, a] if flip else [apex, a, b])
    # Flips inverted to match the body winding fix above (same reasoning: each cap's own correct
    # fan direction is the OPPOSITE of whatever made the body correct, tuned against the body's old
    # -- now-fixed -- winding).
    add_cap(0, flip=False)
    add_cap(n - 1, flip=True)
    return {'position': position, 'index': index}


class _FunctionHeight(HeightFunction):
    """A raw Python callable as a HeightFunction -- used internally by presets (like `preset_torus`
    above) whose height shape isn't one of the named kinds above and isn't worth inventing a new
    public HeightFnKind for. Not part of the persisted/serializable model (a callable can't
    round-trip through JSON) -- presets are meant to be expanded into their constituent named
    HeightFunctions before persistence; this is a placeholder until that expansion is written."""
    def __init__(self, fn):
        super().__init__('constant')  # placeholder kind; not meant to be serialized as-is
        self._fn = fn

    def evaluate(self, x, y):
        return self._fn(x, y)


def sample_height_field_grid(layers: list[HeightLayer], xs: np.ndarray, ys: np.ndarray,
                              blend_mode: BlendMode = 'override') -> np.ndarray:
    """Vectorized grid version for real preview/export performance -- `xs`/`ys` are same-shaped
    numpy arrays (e.g. from `np.meshgrid`); avoids a Python-level per-point loop over `layers` for
    every one of a grid's potentially many thousands of sample points. Cells not covered by any
    layer come back as `np.nan` (the float equivalent of `sample_height_field`'s `None`), REGARDLESS
    of `blend_mode` -- see `sample_height_field`'s own doc comment for what each mode means."""
    xs = np.asarray(xs, dtype=float)
    ys = np.asarray(ys, dtype=float)
    if blend_mode == 'override':
        result = np.full(xs.shape, np.nan, dtype=float)
        resolved = np.zeros(xs.shape, dtype=bool)
        for layer in layers:
            remaining = ~resolved
            if not remaining.any():
                break
            covered = layer.contains_grid(xs, ys) & remaining
            if not covered.any():
                continue
            heights = layer.height_at_grid(xs, ys)
            heights = np.broadcast_to(heights, xs.shape) if np.ndim(heights) == 0 else heights
            result[covered] = heights[covered]
            resolved |= covered
        return result

    if blend_mode == 'add':
        acc = np.zeros(xs.shape, dtype=float)
    elif blend_mode == 'max':
        acc = np.full(xs.shape, -np.inf, dtype=float)
    elif blend_mode == 'min':
        acc = np.full(xs.shape, np.inf, dtype=float)
    else:
        raise ValueError(f'Unknown blend_mode: {blend_mode!r}')
    any_covered = np.zeros(xs.shape, dtype=bool)
    for layer in layers:
        covered = layer.contains_grid(xs, ys)
        if not covered.any():
            continue
        heights = layer.height_at_grid(xs, ys)
        heights = np.broadcast_to(heights, xs.shape) if np.ndim(heights) == 0 else heights
        if blend_mode == 'add':
            acc = np.where(covered, acc + heights, acc)
        elif blend_mode == 'max':
            acc = np.where(covered, np.maximum(acc, heights), acc)
        else:  # 'min'
            acc = np.where(covered, np.minimum(acc, heights), acc)
        any_covered |= covered
    return np.where(any_covered, acc, np.nan)


# ---------------------------------------------------------------------------
# Wire-format deserialization -- lets the frontend send a plain JSON layer
# stack (footprint as {exterior, holes} rings, same convention every other
# route in api.py already uses) and get back a real `HeightLayer` list.
# No serialization back to dict exists yet since nothing persists a height
# layer stack today -- add one alongside real persistence, not before it's
# needed (`api/db`'s own tables follow the same "add the column/table when
# the feature using it lands" convention already).
# ---------------------------------------------------------------------------

def _polygon_from_rings_dict(rings: dict):
    """Minimal, local equivalent of api.py's own `rings_to_polygon` (kept separate rather than
    imported -- api.py imports FROM py_patterns, never the other way, to avoid a circular
    import). Same wire format: `{"exterior": [[x,y],...], "holes": [[[x,y],...],...]}`."""
    exterior = rings.get('exterior', [])
    if not isinstance(exterior, list) or len(exterior) < 3:
        raise ValueError('footprint.exterior needs at least 3 points')
    holes = rings.get('holes', [])
    poly = shapely.Polygon(exterior, holes)
    return poly if poly.is_valid else poly.buffer(0)


def height_fn_from_dict(d: dict) -> HeightFunction:
    """Deserializes one `heightFn` spec: `{"kind": "constant"|"dome"|"ramp"|"noise"|"calc", ...}`.
    Field names match each class's own constructor kwargs (camelCase on the wire, matching this
    app's existing frontend/backend param-naming convention elsewhere -- e.g. `centerX` not
    `center_x`) -- translated below rather than renaming the Python classes' own kwargs, which
    stay snake_case like every other model in this codebase."""
    kind = d.get('kind')
    if kind == 'constant':
        return ConstantHeight(value=d.get('value', 0.0))
    if kind == 'dome':
        return DomeHeight(
            center_x=d.get('centerX', 0.0), center_y=d.get('centerY', 0.0),
            radius=d.get('radius', 100.0), peak=d.get('peak', 50.0),
            profile=d.get('profile', 'hemisphere'), exponent=d.get('exponent', 2.0),
        )
    if kind == 'ramp':
        return RampHeight(
            slope_x=d.get('slopeX', 0.0), slope_y=d.get('slopeY', 0.0), offset=d.get('offset', 0.0),
        )
    if kind == 'noise':
        return NoiseHeight(
            seed=d.get('seed', 0), frequency=d.get('frequency', 0.005),
            amplitude=d.get('amplitude', 100.0), octaves=d.get('octaves', 3),
            offset=d.get('offset', 0.0),
        )
    if kind == 'calc':
        expr = d.get('expr')
        if not expr:
            raise ValueError('calc heightFn needs a non-empty "expr"')
        return CalcHeight(expr)
    if kind == 'stroke':
        points = d.get('points')
        if not points or len(points) < 2:
            raise ValueError('stroke heightFn needs at least 2 "points"')
        return StrokeHeight(
            points=[tuple(p) for p in points], radius=d.get('radius', 50.0),
            peak=d.get('peak', 50.0), profile=d.get('profile', 'hemisphere'),
            custom_expr=d.get('expr'),
            tip_height_percent=d.get('tipHeightPercent', 100.0), tip_angle=d.get('tipAngle', 0.0),
            curve_points=[tuple(p) for p in d['curvePoints']] if d.get('curvePoints') else None,
        )
    if kind == 'grid':
        data = d.get('data')
        if not data:
            raise ValueError('grid heightFn needs a non-empty 2D "data" array')
        return GridHeight(
            data=data, origin_x=d.get('originX', 0.0), origin_y=d.get('originY', 0.0),
            cell_size=d.get('cellSize', 1.0),
        )
    raise ValueError(f'Unknown heightFn kind: {kind!r}')


_PRESET_BUILDERS = {
    'sphere': lambda p: [preset_sphere(
        p['id'], p.get('centerX', 0.0), p.get('centerY', 0.0), p.get('radius', 100.0),
        base_z=p.get('baseZ', 0.0), label=p.get('label'))],
    'box': lambda p: [preset_box(
        p['id'], p.get('centerX', 0.0), p.get('centerY', 0.0),
        p.get('halfWidth', 50.0), p.get('halfDepth', 50.0), p.get('height', 50.0),
        base_z=p.get('baseZ', 0.0), label=p.get('label'))],
    'plane': lambda p: [preset_plane(
        p['id'], p.get('centerX', 0.0), p.get('centerY', 0.0),
        p.get('halfWidth', 50.0), p.get('halfDepth', 50.0),
        base_z=p.get('baseZ', 0.0), label=p.get('label'))],
    'cylinder': lambda p: [preset_cylinder(
        p['id'], p.get('centerX', 0.0), p.get('centerY', 0.0),
        p.get('radius', 50.0), p.get('height', 50.0),
        base_z=p.get('baseZ', 0.0), label=p.get('label'))],
    'cone': lambda p: [preset_cone(
        p['id'], p.get('centerX', 0.0), p.get('centerY', 0.0),
        p.get('radius', 50.0), p.get('height', 100.0),
        base_z=p.get('baseZ', 0.0), label=p.get('label'))],
    'torus': lambda p: preset_torus(
        p['id'], p.get('centerX', 0.0), p.get('centerY', 0.0),
        p.get('majorRadius', 60.0), p.get('tubeRadius', 20.0),
        base_z=p.get('baseZ', 0.0), label=p.get('label')),
}


def height_layers_from_spec(spec: dict, mask_geom: Optional[BaseGeometry] = None) -> list[HeightLayer]:
    """Deserializes ONE entry of the frontend's layer-stack list into one or more `HeightLayer`s
    (a torus preset alone expands to a single ring layer -- see `preset_torus`'s own doc comment
    on why it doesn't create a ground layer itself). Two spec shapes:
      - Custom:  {"kind": "custom", "id", "label"?, "footprint": {...rings...}, "heightFn": {...}}
      - Preset:  {"kind": "preset", "preset": "sphere"|"box"|"cylinder"|"cone"|"torus"|"plane", "id",
                  "label"?, "centerX", "centerY", ...preset-specific params, "baseZ"?}

    `mask_geom` (direct ask: "the user shall be able to draw which parts of the height maps shall
    be active. ie drawing a shape and the height map is intersected with this shape(s)") -- an
    already-resolved shapely geometry (the caller, `api.py`'s route handler, is responsible for
    resolving a spec's own `mask` field -- a `ChainNodeData` tree referencing real 2D-editor
    shapes by id, same wire format/resolution pipeline `/api/chain/execute` already uses -- into
    this plain geometry BEFORE calling here; `height_layer.py` itself has no shape-registry/
    ShapeModule access, same "api.py imports FROM py_patterns, never the reverse" boundary
    `_polygon_from_rings_dict`'s own doc comment already established). When given, every branch's
    own computed footprint is additionally intersected with it -- literally "this layer is active
    wherever its own shape says it is AND wherever the mask shape(s) say it is", the same
    `shapely.intersection` op `ext_intersection` (shape_operations.py) already uses elsewhere in
    this codebase for shape-boolean ops, just called directly here (no Randomizer-arg wrapping
    needed against an already-concrete geometry)."""
    kind = spec.get('kind')
    if kind == 'preset':
        preset_name = spec.get('preset')
        builder = _PRESET_BUILDERS.get(preset_name)
        if builder is None:
            raise ValueError(f'Unknown preset: {preset_name!r}')
        layers = builder(spec)
    elif kind == 'custom':
        footprint = _polygon_from_rings_dict(spec['footprint'])
        height_fn = height_fn_from_dict(spec['heightFn'])
        layers = [HeightLayer(spec['id'], footprint, height_fn, label=spec.get('label'),
                               base_height=spec.get('baseHeight', 0.0))]
    elif kind == 'stroke':
        # Height Brush tool (direct ask: "we need the height brush tool") -- footprint is derived
        # from the SAME points/radius the height profile itself uses (`shapely`'s own
        # `LineString(...).buffer(radius)`, a standard rounded-cap thick-stroke polygon), not a
        # separately-specified `footprint` the way `custom` needs one -- a brush stroke's "where
        # this layer is present" and "what shape its cross-section is" are the same one gesture.
        points = spec.get('points')
        if not points or len(points) < 2:
            raise ValueError('stroke layer needs at least 2 "points"')
        radius = spec.get('radius', 50.0)
        tip_height_percent = spec.get('tipHeightPercent', 100.0)
        tip_angle = spec.get('tipAngle', 0.0)
        footprint = _elliptical_stroke_footprint(points, radius, tip_height_percent, tip_angle)
        height_fn = StrokeHeight(
            points=[tuple(p) for p in points], radius=radius, peak=spec.get('peak', 50.0),
            profile=spec.get('profile', 'hemisphere'), custom_expr=spec.get('expr'),
            tip_height_percent=tip_height_percent, tip_angle=tip_angle,
            curve_points=[tuple(p) for p in spec['curvePoints']] if spec.get('curvePoints') else None,
        )
        layers = [HeightLayer(spec['id'], footprint, height_fn, label=spec.get('label') or 'Brush Stroke',
                               base_height=spec.get('baseHeight', 0.0))]
    else:
        raise ValueError(f'Unknown layer spec kind: {kind!r}')

    # Direct ask ("the Strokes and inserted element shall get an outline and shall be clickable
    # and editable like our shapes (rotation, skew, resize)"): a spec's own `transform` field
    # (all optional, default identity) is applied to EVERY layer this spec produced -- plural for
    # torus, which expands to more than one -- via `set_transform`, not threaded through each
    # preset builder's own signature (see that method's own doc comment for why).
    transform = spec.get('transform')
    if transform:
        for layer in layers:
            layer.set_transform(
                offset_x=transform.get('offsetX', 0.0), offset_y=transform.get('offsetY', 0.0),
                rotation_deg=transform.get('rotationDeg', 0.0),
                scale_x=transform.get('scaleX', 1.0), scale_y=transform.get('scaleY', 1.0),
            )

    if mask_geom is not None:
        for layer in layers:
            # `mask_geom` is always WORLD-space (drawn on the 2D canvas) -- converted into this
            # layer's own local space FIRST (see `to_local_geom`'s own doc comment) so masking a
            # rotated/moved layer still tests the mask against the right coordinates.
            layer.footprint = shapely.intersection(layer.footprint, layer.to_local_geom(mask_geom))
    return layers


def height_layer_stack_from_specs(specs: list[dict], masks: Optional[dict] = None) -> list[HeightLayer]:
    """Deserializes a whole ordered layer stack (top-to-bottom, matching `specs`' own order) --
    the one entry point routes should call. `masks`, when given, is `{spec_id: shapely geometry}`
    -- already-resolved mask geometry per spec id (see `height_layers_from_spec`'s own doc comment
    on `mask_geom` for who resolves it and why it isn't resolved in this module)."""
    masks = masks or {}
    layers: list[HeightLayer] = []
    for spec in specs:
        layers.extend(height_layers_from_spec(spec, mask_geom=masks.get(spec.get('id'))))
    return layers


# The "Warp by Height Map" chain op (`shape_operations.py`'s `ext_warp_height_map`) needs an
# ALREADY-RESOLVED `list[HeightLayer]` stack per height-map-layer id at op-execution time, but
# `shape_operations.py` has no request/mask-resolution context of its own (masks reference real
# 2D-editor shapes by id, resolved via `_eval_chain_node` -- an api.py-only concern, per this
# module's own "api.py imports FROM py_patterns, never the reverse" boundary). Same "populate once
# per request, keyed by id, already-resolved" convention `channels.py`'s own
# `_current_reference_geoms_registry` already established for the identical shaped problem
# (Optimizing channel's reference-shape lookups) -- api.py's
# `set_current_height_layer_registry_from_request` builds this via `height_layer_stack_from_specs`
# (masks included) BEFORE evaluating any chain, so this module never needs mask-resolution logic
# of its own.
_current_height_layer_registry: dict[str, list[HeightLayer]] = {}


def set_current_height_layer_registry(registry: dict[str, list[HeightLayer]]) -> None:
    global _current_height_layer_registry
    _current_height_layer_registry = registry or {}


def get_height_layer_stack(height_map_layer_id: str) -> list[HeightLayer]:
    """A dangling/unset id (the request simply didn't send that height-map layer) returns an empty
    stack rather than raising -- same "degrade gracefully" convention `_build_reference_geoms`
    already follows for a dangling reference-shape id; `ext_warp_height_map` treats an empty stack
    as "no height data anywhere" (height 0 everywhere), which is a legitimate, harmless state."""
    return _current_height_layer_registry.get(height_map_layer_id, [])

from math import sin, cos, radians
from shapely.geometry import Polygon
from geopandas import GeoSeries
from ..randomizer import Randomizer, resolveRandomizer


def create_ngon(
    n: int = 6,
    angles: list = [],
    side_lengths: list = [],
    scale: float = 6.0,
    equilateral: bool = True,
    equiangular: bool = True,
    rotation: float = 0.0,
    center: tuple = (0.0, 0.0),
    parallel: bool = False,  # force opposite edges to be parallel (only for even n)
    plot: bool = False,
) -> Polygon:
    """
    Create an n-sided polygon (n-gon) from a flexible combination of angles
    and side lengths.

    The polygon is constructed by walking n edges. At each vertex the
    direction changes by the corresponding *exterior* (turning) angle. A
    positive angle turns left (counter-clockwise); for a convex polygon all
    turning angles are positive and sum to 360°. If the supplied angles do
    not sum to exactly 360° they are normalised proportionally.

    Inference rules
    ---------------
    The function infers as much as possible from the supplied inputs:

    - ``angles`` / ``side_lengths`` **not supplied or scalar** → equiangular /
      equilateral behaviour is used regardless of the flag value.  A scalar
      ``angles`` value is treated as a uniform angle (normalised to 360°/n);
      a scalar ``side_lengths`` value becomes a uniform length × ``scale``.
    - ``angles`` / ``side_lengths`` **list shorter than n** → missing values are
      filled in so the polygon closes (angles: remaining turn split equally;
      sides: padded with ``1.0`` × ``scale``).
    - ``angles`` / ``side_lengths`` **list longer than n** → truncated to ``n``.
    - When a list is supplied ``n`` is inferred from its length (the longer
      list wins when both are given).
    - ``equiangular=True`` / ``equilateral=True`` always override a supplied
      list, forcing uniform values.

    Parameters
    ----------
    n : int
        Number of sides. Ignored when ``angles`` or ``side_lengths`` is
        supplied as a sequence (n is then inferred from the sequence length).
    angles : list of float, Randomizer, or list of Randomizer, optional
        Exterior (turning) angles in degrees, length n. Only used when
        ``equiangular=False``; raises ``ValueError`` if omitted in that case.
    side_lengths : float, list of float, Randomizer, or list of Randomizer, optional
        Edge lengths before scaling, length n or a single float. Only used
        when ``equilateral=False``; raises ``ValueError`` if omitted in that
        case.
    scale : float or Randomizer
        Multiplier applied to all side lengths.
    equilateral : bool or Randomizer
        Force all sides to the same length (``scale``). Default True.
    equiangular : bool or Randomizer
        Force all turning angles to ``360/n``. Default True.
    rotation : float or Randomizer
        Initial heading in degrees (0 = East, counter-clockwise positive).
    center : tuple of (float, float) or Randomizer
        (x, y) position of the first vertex.
    parallel : bool
        If True and n is even, force opposite edges to be parallel by making
        each angle equal to its opposite angle (angles[i] == angles[i + n/2]).
        Only meaningful when ``equiangular=False``; ignored otherwise.
    plot : bool
        If True, render the polygon immediately with matplotlib.

    Returns
    -------
    Polygon
        A Shapely polygon with n vertices.

    Examples
    --------
    Regular hexagon:
    >>> create_ngon(n=6, scale=2.0)

    Equilateral but non-equiangular pentagon:
    >>> create_ngon(n=5, equiangular=False, angles=[60, 80, 70, 90, 60])

    Non-equilateral rectangle (equal angles, explicit sides):
    >>> create_ngon(equilateral=False, side_lengths=[1, 2, 1, 2])

    Fully custom quad:
    >>> create_ngon(equiangular=False, equilateral=False,
    ...             angles=[90, 90, 90, 90], side_lengths=[1, 2, 1, 2])

    Pentagon with random side lengths:
    >>> from py_patterns.randomizer import RandomizerUniform
    >>> create_ngon(n=5, equilateral=False,
    ...             side_lengths=[RandomizerUniform(0.8, 1.2) for _ in range(5)])
    """
    # --- resolve Randomizers ------------------------------------------------
    n            = resolveRandomizer(n)
    angles       = resolveRandomizer(angles)
    side_lengths = resolveRandomizer(side_lengths)
    scale        = resolveRandomizer(scale)
    equilateral  = resolveRandomizer(equilateral)
    equiangular  = resolveRandomizer(equiangular)
    rotation     = resolveRandomizer(rotation)
    center       = resolveRandomizer(center)
    parallel     = resolveRandomizer(parallel)
    plot     = resolveRandomizer(plot)

    # --- infer n from supplied list sequences --------------------------------
    # Scalars don't change n; only explicit lists do. Use the longer list when
    # both are supplied so that the shorter one can be padded below.
    _angle_list = angles if isinstance(angles, (list, tuple)) and len(angles) > 0 else None
    _side_list  = side_lengths if isinstance(side_lengths, (list, tuple)) and len(side_lengths) > 0 else None
    if _angle_list is not None or _side_list is not None:
        candidates = [len(s) for s in (_angle_list, _side_list) if s is not None]
        n = max(candidates)

    # --- resolve angles ------------------------------------------------------
    # Go equiangular when the flag says so, or when angles is not a list
    # (None → default, scalar → uniform regardless of equiangular flag).
    if equiangular or not isinstance(angles, (list, tuple)) or len(angles)==0:
        angles = [360.0 / n] * n
    else:
        angles = list(angles)
        if len(angles) < n:
            # distribute remaining turn equally among missing angles to close
            remaining = 360.0 - sum(angles)
            fill = n - len(angles)
            angles += [remaining / fill] * fill
        elif len(angles) > n:
            angles = angles[:n]
        angle_sum = sum(angles)
        if angle_sum != 0 and abs(angle_sum - 360.0) > 1e-6:
            angles = [a * 360.0 / angle_sum for a in angles]

    # --- enforce parallel opposite edges (even n only) ----------------------
    if parallel and n % 2 == 0:
        half = n // 2
        first_half = list(angles[:half])
        s = sum(first_half)
        if s != 0:
            first_half = [a * 180.0 / s for a in first_half]
        angles = first_half + list(first_half)

    # --- resolve side lengths ------------------------------------------------
    # Go equilateral when the flag says so, or when side_lengths is not a list
    # (None → scale, scalar → uniform regardless of equilateral flag).
    if equilateral or not isinstance(side_lengths, (list, tuple)) or len(side_lengths)==0:
        if isinstance(side_lengths, (int, float)):
            lengths = [float(side_lengths) * scale] * n
        else:
            lengths = [scale] * n
    else:
        side_lengths = list(side_lengths)
        if len(side_lengths) < n:
            # pad short lists with 1.0 (multiplied by scale below)
            side_lengths += [1.0] * (n - len(side_lengths))
        elif len(side_lengths) > n:
            side_lengths = side_lengths[:n]
        lengths = [l * scale for l in side_lengths]

    # --- build vertices by walking edges -------------------------------------
    x, y = center
    dir_rad = radians(rotation)
    pts = []

    for length, turn in zip(lengths, angles):
        pts.append((x, y))
        x += cos(dir_rad) * length
        y += sin(dir_rad) * length
        dir_rad += radians(turn)

    poly = Polygon(pts)

    if plot:
        GeoSeries([poly]).plot()

    return poly

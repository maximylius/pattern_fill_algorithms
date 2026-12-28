from typing import Annotated, List, Literal
from annotated_types import Gt, Ge
from shapely.geometry import Polygon, MultiPolygon
from shapely.ops import unary_union
import numpy as np
from ..models.randomizer import resolveRandomizer
from ..param_preparation import apply_on_params
from .smart_shape_helpers import apply_geom_transforms, AppliesWhen
from .ngon import create_ngon


def _as_list(v, default):
    if v is None:
        return list(default)
    if isinstance(v, (int, float)):
        return [float(v)]
    return [float(x) for x in v] or list(default)


def _equalize(first: list, second: list) -> tuple:
    """The two edges of a stripe pair carry the same number of touch points: the shorter list is filled up with the last entries of the
    longer one (a has 4, b has 2 -> b gets a's 3rd and 4th as well)."""
    if len(first) < len(second):
        first = first + second[len(first):]
    elif len(second) < len(first):
        second = second + first[len(second):]
    return first, second


def _with_settings(pairs: list, positions: list, widths: list, sync: bool, pair_settings, separate: bool = False, positions_b: list = None,
                   separate_widths: bool = False, widths_b: list = None) -> list:
    """Attaches the stripe positions/widths to each (a, b) side pair: the shared lists when synced (or when a pair has no own
    entry), else the pair's own entry of `pair_settings` ({'a-b': {'positions': [...], 'widths': [...]}}, a < b). The FIRST pair
    always uses the main lists (they are its own settings when not synced). A pair may have its own touch points on the second edge
    (`separate` / `positions_b` for the main lists, `'separate'` / `'positions_b'` in a pair's own entry); the two edges are then brought to
    the same count (`_equalize`). Widths work the same way (`separate_widths` / `widths_b`, `'separate_widths'` / `'widths_b'` per pair) but are
    cycled over the stripes, so the two lists need no equalizing. Result: (a, b, positions on a, positions on b, widths on a, widths on b)."""
    out = []
    for idx, (a, b) in enumerate(pairs):
        own = (pair_settings or {}).get(f'{min(a, b)}-{max(a, b)}') if (not sync and idx > 0) else None
        own = own if isinstance(own, dict) else {}
        pos_a = _as_list(own.get('positions'), positions)
        is_separate = bool(own.get('separate')) if own else bool(separate)
        b_source = own.get('positions_b') if own else positions_b
        if is_separate and b_source:
            pos_a, pos_b = _equalize(pos_a, _as_list(b_source, pos_a))
        else:
            pos_b = pos_a
        wid_a = _as_list(own.get('widths'), widths)
        is_sep_w = bool(own.get('separate_widths')) if own else bool(separate_widths)
        w_source = own.get('widths_b') if own else widths_b
        wid_b = _as_list(w_source, wid_a) if (is_sep_w and w_source) else wid_a
        out.append((a, b, pos_a, pos_b, wid_a, wid_b))
    return out


def _stripes_geometry(pts: list, pairs: list, width_mode: str, only_stripes: bool):
    """Each stripe joins the point at fraction t of side a to the point at the same fraction t of side b
    (b walked in reverse, so opposite sides don't cross). At each end the stripe is `width` wide along the
    side ('constant': as given; 'proportional': width * that side's own length), half on each side of the
    touch point. Widths cycle over the stripes of a pair. `pairs`: (a, b, positions on a, positions on b, widths on a, widths on b); a stripe joins the
    k-th touch point of a to the k-th of b."""
    n = len(pts)
    poly = Polygon(pts)
    sides = [(np.array(pts[i]), np.array(pts[(i + 1) % n])) for i in range(n)]

    def side_length(side_idx):
        p0, p1 = sides[side_idx]
        return float(np.hypot(*(p1 - p0)))

    def end(side_idx, t, w, reverse, ref_length=None):
        p0, p1 = sides[side_idx]
        if reverse:
            p0, p1 = p1, p0
        length = float(np.hypot(*(p1 - p0)))
        d = (p1 - p0) / length if length > 1e-12 else p1 - p0
        if width_mode == 'proportional':
            width = w * length
        elif width_mode in ('proportional_a', 'proportional_b') and ref_length is not None:
            width = w * ref_length
        else:
            width = w
        c = p0 + (p1 - p0) * t
        return c - d * width / 2, c + d * width / 2

    stripes = []
    for a, b, positions_a, positions_b, widths_a, widths_b in pairs:
        ref_length = side_length(a) if width_mode == 'proportional_a' else side_length(b) if width_mode == 'proportional_b' else None
        for k, (t_a, t_b) in enumerate(zip(positions_a, positions_b)):
            w_a = widths_a[k % len(widths_a)]
            w_b = widths_b[k % len(widths_b)]
            if w_a <= 0 and w_b <= 0:
                continue
            a0, a1 = end(a, t_a, max(w_a, 0.0), False, ref_length)
            b0, b1 = end(b, t_b, max(w_b, 0.0), True, ref_length)
            q = Polygon([a0, a1, b1, b0])
            if not q.is_valid:
                q = q.buffer(0)
            stripes.append(q)
    if not stripes:
        return Polygon() if only_stripes else poly
    s = unary_union(stripes).intersection(poly)
    return s if only_stripes else poly.difference(s)


def _parse_pairs(n: int, specs) -> list:
    pairs, seen = [], set()
    for spec in specs:
        try:
            a, b = (int(x) for x in str(spec).replace(',', '-').replace(' ', '').split('-')[:2])
        except ValueError:
            continue
        a, b = a % n, b % n
        key = (min(a, b), max(a, b))
        if a == b or key in seen:
            continue
        seen.add(key)
        pairs.append((a, b))
    return pairs


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
def create_striped_ngon(
    n: Annotated[int, Ge(3), "Number of sides"] = 5,
    scale: Annotated[float, Gt(0), "Global scaling factor of the polygon (same meaning as N-Sided Polygon's scale)"] = 1000.0,
    equiangular: Annotated[bool, "Force equal interior angles"] = True,
    angles: Annotated[List[float], "Custom interior angles"] = [],
    equilateral: Annotated[bool, "Force equal side lengths"] = True,
    side_lengths: Annotated[List[float], "Custom side lengths"] = [],
    parallel: Annotated[bool, "Force opposite sides to be parallel (even n only)"] = False,
    connections: Annotated[List[str], "Side pairs joined by stripes, written 'a-b' (side 0 = the bottom side, then counter-clockwise), e.g. '0-2'. Each pair counts once"] = ['0-2', '1-3'],
    sync_stripes: Annotated[bool, "On = every connected pair of sides uses the same positions and widths; off = the positions/widths below belong to the first connection and every other connection has its own (pair_settings)"] = False,
    positions: Annotated[List[float], "Where the stripes touch the sides, as a fraction (0..1) of the side length, e.g. 0.2, 0.4, 0.6, 0.8"] = [0.2, 0.4, 0.6, 0.8],
    separate_edges: Annotated[bool, "Off = a stripe touches both sides of a pair at the same fraction; on = the second side of the pair has its own touch points (positions_b), brought to the same count as the first (the shorter list is filled up with the last entries of the longer one)"] = False,
    positions_b: Annotated[List[float], "Touch points on the second side of each pair (fractions 0..1 of the side length)", AppliesWhen('separate_edges', (True,))] = [0.2, 0.4, 0.6, 0.8],
    widths: Annotated[List[float], "Stripe widths, cycled over the stripes (one value = all the same). 'constant': shape units; 'proportional': fraction of the side's own length"] = [0.05],
    separate_widths: Annotated[bool, "Off = a stripe has the same width at both sides of a pair; on = the second side has its own widths (widths_b), cycled over the stripes like the first"] = False,
    widths_b: Annotated[List[float], "Stripe widths on the second side of each pair, cycled over the stripes", AppliesWhen('separate_widths', (True,))] = [0.05],
    width_mode: Annotated[Literal['constant', 'proportional', 'proportional_a', 'proportional_b'], "'constant' = same width at both ends; 'proportional' = proportional to the length of the side each end touches (wider towards the longer side); 'proportional_a' / 'proportional_b' = proportional to the length of side a / side b of the pair, at both ends (so the stripe has the same width at both ends)"] = 'proportional',
    pair_settings: Annotated[dict, "Per side pair (when sync_stripes is off): {'a-b': {'positions': [...], 'widths': [...], 'separate': bool, 'positions_b': [...], 'separate_widths': bool, 'widths_b': [...]}}, a < b; a pair without an entry uses the main settings", AppliesWhen('sync_stripes', (False,))] = {'1-3': {'positions': [0.2, 0.5, 0.8], 'widths': [0.05, 0.1, 0.15]}},
    only_stripes: Annotated[bool, "True = the shape is only the stripes; False = everything but the stripes"] = False,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
) -> Polygon:
    """A polygon (built like N-Sided Polygon) cut by stripes joining pairs of its sides. The Trapezoid (half a regular hexagon) and
    the Even Polygon are presets of this generator (`shapePresets.ts`)."""
    n = max(3, int(n))
    base = create_ngon(n=n, scale=scale, equiangular=equiangular, angles=list(angles or []), equilateral=equilateral,
                       side_lengths=list(side_lengths or []), parallel=parallel)
    if isinstance(base, MultiPolygon):
        base = max(base.geoms, key=lambda g: g.area)
    pts = list(base.exterior.coords)[:-1]
    pairs = _with_settings(_parse_pairs(len(pts), connections or []), _as_list(positions, [0.5]), _as_list(widths, [0.05]), sync_stripes, pair_settings,
                          separate=separate_edges, positions_b=_as_list(positions_b, [0.5]),
                          separate_widths=separate_widths, widths_b=_as_list(widths_b, [0.05]))
    return _stripes_geometry(pts, pairs, width_mode, only_stripes)

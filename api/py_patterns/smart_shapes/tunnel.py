from math import radians, tan, cos, sin
from typing import Annotated, List, Literal
from annotated_types import Gt, Ge
from shapely.geometry import Polygon, LineString, MultiPolygon
import numpy as np
from ..models.randomizer import Randomizer, resolveRandomizer
from ..param_preparation import apply_on_params
from .smart_shape_helpers import apply_geom_transforms, apply_linear_cuts


def _unit(dx: float, dy: float) -> tuple[float, float]:
    n = (dx * dx + dy * dy) ** 0.5
    if n < 1e-12:
        return 0.0, 0.0
    return dx / n, dy / n


def _build_tunnel_centerline(segment_lengths: list, turn_angles_deg: list,
                              corner_style: str, corner_radius: float) -> list:
    """Turtle-walks the path from (0, 0) heading +x, turning by each `turn_angles_deg` entry
    between consecutive segments (positive = left/CCW). 'sharp' corners keep the raw walked
    vertex; 'smooth' corners replace it with a tangent-arc fillet of `corner_radius`, auto-
    shrunk to fit the REMAINING length of each adjacent segment (accounting for any earlier
    fillet at the other end of that same segment having already consumed some of it). Returns a
    flat list of (x, y) points -- the raw walked polyline for 'sharp', a mixed straight+arc
    polyline for 'smooth'.

    Fillet math (standard road/curve-design tangent formulas, not an approximation): for a
    turn of deflection angle `d` and fillet radius `r`, the tangent cutback length along each
    straight leg is `T = r * tan(d/2)`, and the circle center sits `D = r / cos(d/2)` from the
    original sharp vertex along the interior angle bisector -- both derived from the right
    triangle (vertex, tangent point, center), whose right angle sits at the tangent point since a
    circle's radius is always perpendicular to its own tangent line there."""
    n_segs = len(segment_lengths)
    points = [(0.0, 0.0)]
    heading = 0.0
    x, y = 0.0, 0.0
    corners = []  # (vertex_index_in_points, heading_in, heading_out, turn_rad)
    for i, seg_len in enumerate(segment_lengths):
        x, y = x + cos(heading) * seg_len, y + sin(heading) * seg_len
        points.append((x, y))
        if i < n_segs - 1:
            turn = radians(turn_angles_deg[i] if i < len(turn_angles_deg) else 0.0)
            corners.append((len(points) - 1, heading, heading + turn, turn))
            heading += turn

    if corner_style != 'smooth' or corner_radius <= 0:
        return points

    result = list(points)
    offset = 0  # net point-count change from replacements already applied, in walk order
    for vertex_idx, heading_in, heading_out, turn in corners:
        if abs(turn) < 1e-9:
            continue
        idx = vertex_idx + offset
        prev_pt, vertex_pt, next_pt = result[idx - 1], result[idx], result[idx + 1]
        seg_before_len = ((vertex_pt[0] - prev_pt[0]) ** 2 + (vertex_pt[1] - prev_pt[1]) ** 2) ** 0.5
        seg_after_len = ((next_pt[0] - vertex_pt[0]) ** 2 + (next_pt[1] - vertex_pt[1]) ** 2) ** 0.5
        u1 = (cos(heading_in), sin(heading_in))
        u2 = (cos(heading_out), sin(heading_out))
        half = abs(turn) / 2.0
        r = corner_radius
        tangent_len = r * tan(half) if half > 1e-9 else 0.0
        # Shrink the fillet if it would eat past (roughly) the midpoint of either REMAINING
        # adjacent segment length -- leaves room for that segment's own other end to fit its own
        # fillet too, so two nearby sharp turns don't fight over the same stretch of path.
        max_tangent = min(seg_before_len, seg_after_len) * 0.49
        if tangent_len > max_tangent and tangent_len > 1e-9:
            scale = max_tangent / tangent_len
            tangent_len *= scale
            r *= scale
        t1 = (vertex_pt[0] - u1[0] * tangent_len, vertex_pt[1] - u1[1] * tangent_len)
        t2 = (vertex_pt[0] + u2[0] * tangent_len, vertex_pt[1] + u2[1] * tangent_len)
        bx, by = _unit(u2[0] - u1[0], u2[1] - u1[1])
        center_dist = r / cos(half) if half > 1e-9 else 0.0
        center = (vertex_pt[0] + bx * center_dist, vertex_pt[1] + by * center_dist)
        start_angle = np.arctan2(t1[1] - center[1], t1[0] - center[0])
        end_angle = np.arctan2(t2[1] - center[1], t2[0] - center[0])
        sweep = end_angle - start_angle
        # `arctan2` wraps to (-pi, pi], which can flip the apparent short-way-around direction for
        # a turn steeper than 90 degrees -- re-normalize so the arc sweeps the SAME rotational
        # sense as the actual turn.
        if turn > 0 and sweep < 0:
            sweep += 2 * np.pi
        elif turn < 0 and sweep > 0:
            sweep -= 2 * np.pi
        # BUG FIX (live catch, found while chasing the mitre-spike artifact above): `arc_pts[0]`/
        # `arc_pts[-1]` are already exactly `t1`/`t2` (the arc is built FROM `start_angle`/
        # `end_angle`, which were computed FROM `t1`/`t2`'s own position relative to `center`) --
        # the old code additionally prepended/appended `t1`/`t2` explicitly, inserting a
        # duplicate, zero-length segment at both ends of every fillet.
        n_arc_pts = max(2, int(abs(np.degrees(sweep)) / 6) + 1)
        arc_pts = [
            (center[0] + r * cos(start_angle + sweep * (k / (n_arc_pts - 1))),
             center[1] + r * sin(start_angle + sweep * (k / (n_arc_pts - 1))))
            for k in range(n_arc_pts)
        ]
        result[idx:idx + 1] = arc_pts
        offset += len(arc_pts) - 1  # this corner replaced 1 point with len(arc_pts)
    return result


@apply_on_params(resolveRandomizer)
@apply_geom_transforms
@apply_linear_cuts(pivot='bbox')
def create_tunnel(
    width: Annotated[float, Gt(0), "Tunnel width (cross-section thickness), before rotation/scale"] = 300.0,
    style: Annotated[Literal['round', 'rectangular'], "'round' = rounded end caps and joins (a tube); 'rectangular' = flat end caps and mitred (sharp) corners (a corridor)"] = 'round',
    segment_lengths: Annotated[List[float], "Length of each straight stretch of the path, in walking order (at least 1 entry -- total path length is their sum)"] = [1000.0],
    turn_angles: Annotated[List[float], "Turn angle in degrees applied after each segment except the last (positive = turn left/CCW, negative = turn right/CW) -- needs len(segment_lengths)-1 entries; missing ones default to 0 (straight through)"] = [],
    corner_style: Annotated[Literal['sharp', 'smooth'], "How every turn renders: 'sharp' = a hard mitred corner, 'smooth' = a filleted arc of radius corner_radius"] = 'smooth',
    corner_radius: Annotated[float, Ge(0), "Fillet radius for 'smooth' corners, before rotation/scale -- automatically shrunk at any corner whose adjacent segments are too short to fit it"] = 150.0,
    anchor_x: Annotated[float, "Rigid whole-shape offset x, applied to the path's own start point"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y, applied to the path's own start point"] = 0.,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> Polygon:
    """A constant-width band following an adjustable turtle-graphics path -- direct ask ("we want
    another shape: a tunnel: a round version of it and a rectangular version of it. and we want to
    be able to adjust its path (turning left sharply, smoothly, at some point) and length. and we
    want to be able to modify its proportions and size"). The path is a sequence of straight
    `segment_lengths` connected by `turn_angles`, each corner either a hard 'sharp' mitre or a
    tangent-arc 'smooth' fillet (`corner_radius`, see `_build_tunnel_centerline`'s own doc comment
    for the exact tangent-length/curve-design math). Reuses `shapely`'s own
    `LineString(...).buffer(width/2, cap_style=..., join_style=...)` to turn that centerline into
    the actual tunnel polygon -- the SAME "buffer a centerline" mechanism the Height Brush's own
    stroke footprint already uses (`_elliptical_stroke_footprint`, height_layer.py), just with a
    multi-segment turtle-walked centerline instead of a raw captured mouse stroke. `style='round'`
    uses round caps/joins (an actual tube); `'rectangular'` uses flat caps + mitred joins (a
    corridor with square-cut ends). Whole-shape rotation/scale/skew/buffer come from
    `apply_geom_transforms` for free -- `scale_x`/`scale_y` there is exactly the "modify its
    proportions" ask (non-uniform scale stretches the tunnel's own width independently of its
    length, or vice versa)."""
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    if not segment_lengths:
        segment_lengths = [1000.0]

    centerline_pts = _build_tunnel_centerline(segment_lengths, turn_angles, corner_style, corner_radius)
    line = LineString([(x + anchor_x, y + anchor_y) for x, y in centerline_pts])

    if style == 'rectangular':
        cap_style = 2  # flat caps -- a square-ended corridor either way
        # BUG FIX (live catch: a smooth-cornered rectangular tunnel grew a huge spike at each
        # fillet): mitred joins are only well-behaved at genuinely SHARP, large-deflection
        # corners -- a 'smooth' corner_style's fillet is a densely-subdivided arc of many
        # near-STRAIGHT segments (~6 degrees apart), and mitre length blows up as the angle
        # between two segments approaches 0 (`1 / sin(deflection/2)`), turning each of those tiny
        # joints into a huge spike. Mitred joins only make sense when the centerline itself still
        # has real sharp vertices (`corner_style == 'sharp'`) -- a smoothed centerline joins round
        # instead, regardless of `style`, since there's no genuinely sharp vertex left to mitre.
        join_style = 2 if corner_style == 'sharp' else 1
    else:
        cap_style, join_style = 1, 1  # round caps, round joins -- an actual tube

    poly = line.buffer(width / 2, cap_style=cap_style, join_style=join_style)
    if isinstance(poly, MultiPolygon):
        # A very tight fillet radius combined with very short segments can occasionally
        # self-intersect into a MultiPolygon -- keep the largest piece rather than returning a
        # shape the rest of the pipeline (which expects a single Polygon) can't handle.
        poly = max(poly.geoms, key=lambda p: p.area)

    if plot:
        from geopandas import GeoSeries
        GeoSeries([poly]).plot(cmap="viridis", alpha=0.6)
    return poly

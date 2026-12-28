"""pattern_projection.py -- the actual "warp a 2D pattern using height data" step that
`ROADMAP_PATTERN_PROJECTION.md` calls Status: not started for its FULL form (a 3-way conformal/
equal-area/gore blend, backface culling on a real mesh, gore-seam clipPath masking). This module
implements the deliberately SIMPLER slice actually agreed on (see ROADMAP_SDF_BLEND.md's pipeline
discussion): for each point, look up its elevation from the existing Height Layer stack, then apply
ONE explicit perspective-camera projection -- steps 2-3 of that doc's own "suggested build order",
skipping the 3-way blend / backface culling / gore masking entirely (out of scope for this pass).

Pure vector math throughout -- no intermediate pixel/canvas rendering, matching the original ask.

A FULL, positionable/aimable perspective camera, not just a bare focal-distance number -- direct
follow-up ask ("Yes we want proper perspective just as we discussed"), after confirming this
camera is a genuinely SEPARATE concept from the 3D Editor's `HeightFieldCapture.viewpoint`
(orthographic, used only to flatten the real 3D scene into height data) -- this one is a real
perspective camera looking at the ALREADY-FLAT (x, y, height) space that flattening produced, can
be positioned/aimed anywhere (not just straight down), and belongs to the pattern-warp step, not
the 3D Editor's capture recipe. Lives on the height-map-layer/pattern-warp side per that same
conversation's own conclusion.
"""

import math

import numpy as np

from .height_layer import HeightLayer, BlendMode, sample_height_field_grid

DEFAULT_FOCAL_DISTANCE = 1000.0
# `None` -- no subdivision unless the caller opts in. A shape's existing vertices (e.g. a rigid
# lattice cell's own 4 corners) are enough ONLY where the height field is affine across that shape;
# a large cell spanning a genuinely curved/heterogeneous height region needs MORE sample points
# along its straight edges to actually follow that curvature once warped -- `project_points` itself
# already answers any (x, y) exactly, the gap is purely how many points we ask it about. Tunable, not
# a fixed constant, since "how curved is the underlying height field" varies per scene.
DEFAULT_MAX_SEGMENT_LENGTH = None
DEFAULT_CAMERA_DIRECTION = (0.0, 0.0, 1.0)
# `None` (not a fixed tuple) -- when the caller doesn't specify a position, it's derived from
# `focal_distance` itself as `(0, 0, -focal_distance)`, NOT a hardcoded constant. This matters: a
# camera sitting on the height axis below the origin, looking straight up through it, at EXACTLY
# `-focal_distance`, is what makes this reduce to the module's original simple formula
# (`screen_x = (x*D)/(height+D)`, see `project_points`'s own doc comment for the derivation) for
# ANY `focal_distance` value -- a fixed default position would only match that formula for one
# specific `focal_distance`, silently changing behavior for every other value a caller that never
# touches `camera_position` might still legitimately pass.
DEFAULT_CAMERA_POSITION = None


def _camera_basis(direction: tuple[float, float, float]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Forward/right/up unit vectors for an arbitrarily-aimed camera, from its own look direction
    alone -- same "pick a world-up reference, unless direction is nearly parallel to it, in which
    case use a different reference" construction `HeightFieldCaptureHandler.tsx` already uses for
    the (conceptually separate, but mathematically identical) problem of building a 2D sampling
    plane from a single direction vector. `(x, y, height)` here is just an abstract 3D coordinate
    triple for this camera's own purposes -- there's no inherent "up" axis in flat pattern space,
    this is purely a bookkeeping choice for the math, not a claim about which axis is "vertical"."""
    forward = np.asarray(direction, dtype=float)
    forward = forward / max(np.linalg.norm(forward), 1e-9)
    world_up = np.array([0.0, 1.0, 0.0]) if abs(forward[1]) <= 0.99 else np.array([1.0, 0.0, 0.0])
    right = np.cross(world_up, forward)
    right = right / max(np.linalg.norm(right), 1e-9)
    up = np.cross(forward, right)
    return forward, right, up


def project_points(
    xs: np.ndarray, ys: np.ndarray, layers: list[HeightLayer], focal_distance: float = DEFAULT_FOCAL_DISTANCE,
    camera_position: tuple[float, float, float] | None = DEFAULT_CAMERA_POSITION,
    camera_direction: tuple[float, float, float] = DEFAULT_CAMERA_DIRECTION,
    blend_mode: BlendMode = 'override',
    reference_height: float = 0.0,
) -> tuple[np.ndarray, np.ndarray]:
    """The actual math: for each (x, y), look up its height (0 where no layer covers it -- an
    unremarkable flat background, same convention `GridHeight`'s own out-of-bounds fallback and
    `ConstantHeight(0)`'s "usual choice" already established elsewhere in this module), forming a
    real 3D point `(x, y, height)`, then projects it through a genuine, arbitrarily-positioned/
    aimed perspective camera (standard pinhole-camera math): the point's position relative to the
    camera is resolved into the camera's own forward/right/up axes, `depth` is how far along
    `camera_direction` the point sits, and the final screen position scales the point's
    right/up-axis offsets by `focal_distance / depth` -- the closer a point is to the camera (along
    its view direction), the more its lateral offset gets magnified, exactly the "near things
    appear bigger" effect a real camera produces.

    With the default straight-down camera (position `(0, 0, -D)`, direction `(0, 0, 1)`), this
    reduces exactly to the module's original simple formula `screen_x = (x*D)/(height+D)`: `depth`
    becomes `height - (-D) = height + D`, and the right/up axes align with plain `x`/`y`. A custom
    `camera_position`/`camera_direction` generalizes this to a real, obliquely-aimed camera, per
    the direct ask ("Yes we want proper perspective just as we discussed") after confirming this
    camera is independent of the 3D Editor's own (orthographic) capture viewpoint.

    `depth` is clamped away from exactly zero (a point exactly ON the camera's own image plane,
    which would make the projection divide by zero/blow up) -- genuinely degenerate input, not a
    normal case; clamping to a tiny epsilon (preserving sign) avoids `inf`/`nan` propagating into
    the result rather than trying to define a "correct" answer for a point sitting exactly on the
    camera itself.

    `reference_height` (default 0.0) answers a real gap: with the plain formula, a point stays
    completely unchanged (scale factor exactly 1) only where the height field itself reads 0 --
    an implicit "true size" plane silently tied to wherever the height field's own zero level
    happens to sit, with no way to pick a different one. Subtracting `reference_height` from every
    sampled height before projecting moves that unchanged plane to wherever the caller says it
    should be (e.g. "elements sitting at height 40 keep their lattice size"), independent of the
    height field's own zero."""
    xs = np.asarray(xs, dtype=float)
    ys = np.asarray(ys, dtype=float)
    heights = sample_height_field_grid(layers, xs, ys, blend_mode=blend_mode)
    heights = np.nan_to_num(heights, nan=0.0) - reference_height

    if camera_position is None:
        camera_position = (0.0, 0.0, -focal_distance)
    return project_xyz(xs, ys, heights, focal_distance, camera_position, camera_direction)


def project_xyz(
    xs: np.ndarray, ys: np.ndarray, zs: np.ndarray, focal_distance: float,
    camera_position: tuple[float, float, float], camera_direction: tuple[float, float, float],
) -> tuple[np.ndarray, np.ndarray]:
    """The shared perspective-camera math behind `project_points` (height-field pipeline) AND
    `mesh_pattern_project.py`'s arbitrary-mesh pipeline -- takes REAL, already-known (x, y, z)
    triples directly (no height-field lookup involved) and projects them through the same
    positionable/aimable pinhole camera. Factored out here specifically so both pipelines share
    ONE camera implementation rather than two independently-maintained copies of the same math."""
    xs = np.asarray(xs, dtype=float)
    ys = np.asarray(ys, dtype=float)
    zs = np.asarray(zs, dtype=float)
    forward, right, up = _camera_basis(camera_direction)
    cx, cy, cz = camera_position
    vx = xs - cx
    vy = ys - cy
    vz = zs - cz

    depth = vx * forward[0] + vy * forward[1] + vz * forward[2]
    local_x = vx * right[0] + vy * right[1] + vz * right[2]
    local_y = vx * up[0] + vy * up[1] + vz * up[2]

    # Preserve sign while avoiding exact zero -- a point infinitesimally on either side of the
    # degenerate image plane should project consistently with its own side, not flip through zero.
    safe_depth = np.where(np.abs(depth) < 1e-6, np.copysign(1e-6, np.where(depth == 0, 1.0, depth)), depth)

    screen_x = local_x * focal_distance / safe_depth
    screen_y = local_y * focal_distance / safe_depth
    return screen_x, screen_y


def subdivide_point_sequence(points: list[list[float]], max_segment_length: float | None) -> list[list[float]]:
    """Inserts extra points along each straight edge of an already-flattened polyline/ring so no
    resulting segment exceeds `max_segment_length` -- the actual fix for "just taking the cell/shape
    vertices isn't enough" once a shape spans a heterogeneous height region: `project_points` already
    answers any individual (x, y) exactly, so adding more sample points along a straight edge is all
    that's needed to make that edge actually follow the surface's real curvature once warped, instead
    of cutting straight through it between two far-apart corners.

    Deliberately per-EDGE, not a global grid over the shape's bounding box: each inserted point sits
    exactly on the original straight line between its two neighbors, in that edge's own direction --
    this is naturally aware of the shape/cell's own rotation for free (a rotated lattice cell's edges
    get evenly-spaced points along their TRUE direction, not an axis-aligned approximation), with no
    separate rotation parameter needed.

    `max_segment_length` of `None` (or non-positive) is a no-op passthrough -- the original,
    un-subdivided points, unchanged -- preserving exact backward compatibility for every existing
    caller that never asks for subdivision."""
    if not max_segment_length or max_segment_length <= 0 or len(points) < 2:
        return [[float(p[0]), float(p[1])] for p in points]
    result: list[list[float]] = [[float(points[0][0]), float(points[0][1])]]
    for i in range(len(points) - 1):
        x0, y0 = points[i]
        x1, y1 = points[i + 1]
        seg_len = math.hypot(x1 - x0, y1 - y0)
        steps = max(1, math.ceil(seg_len / max_segment_length))
        for step in range(1, steps + 1):
            t = step / steps
            result.append([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t])
    return result


def project_point_sequences(
    sequences: list[list[list[float]]], layers: list[HeightLayer], focal_distance: float = DEFAULT_FOCAL_DISTANCE,
    camera_position: tuple[float, float, float] | None = DEFAULT_CAMERA_POSITION,
    camera_direction: tuple[float, float, float] = DEFAULT_CAMERA_DIRECTION,
    blend_mode: BlendMode = 'override',
    max_segment_length: float | None = DEFAULT_MAX_SEGMENT_LENGTH,
    reference_height: float = 0.0,
) -> list[list[list[float]]]:
    """Convenience wrapper for a PATTERN's actual shape -- a plain list of point-sequences (each a
    polyline/polygon-ring's own already-flattened `[[x, y], ...]` points, the SAME plain-list
    convention `_polygon_from_rings_dict`'s `exterior`/`holes` already use everywhere else in this
    module) rather than one flat array, since a real pattern sheet is many disjoint paths, not one
    polygon. Path LINEARIZATION (turning curved SVG path commands into a dense point chain before
    this runs) is deliberately NOT done here -- every existing caller in this codebase already
    hands geometry around as flattened point lists by the time it reaches backend processing (same
    convention as a shape's own `exterior` rings), so that preprocessing step is assumed to already
    be the caller's job, not reimplemented as a second, parallel SVG-path parser here.

    `max_segment_length`, when set, first runs each sequence through `subdivide_point_sequence` --
    see that function's own doc comment for why this (not a coarser per-cell/per-shape approximation)
    is the actual fix for a shape spanning a heterogeneous height region."""
    if not sequences:
        return []
    if max_segment_length:
        sequences = [subdivide_point_sequence(seq, max_segment_length) for seq in sequences]
    # Flatten every point across every sequence into ONE batch for `sample_height_field_grid`'s
    # vectorized path (a real win once patterns have thousands of points across many paths), then
    # split the projected results back into their original per-sequence shape.
    flat_xs: list[float] = []
    flat_ys: list[float] = []
    lengths: list[int] = []
    for seq in sequences:
        lengths.append(len(seq))
        for p in seq:
            flat_xs.append(p[0])
            flat_ys.append(p[1])

    screen_xs, screen_ys = project_points(
        np.array(flat_xs), np.array(flat_ys), layers, focal_distance, camera_position, camera_direction, blend_mode,
        reference_height,
    )

    result: list[list[list[float]]] = []
    offset = 0
    for length in lengths:
        seq_points = [[float(screen_xs[offset + i]), float(screen_ys[offset + i])] for i in range(length)]
        result.append(seq_points)
        offset += length
    return result


def warp_shapely_geometry(
    geom, layers: list[HeightLayer], focal_distance: float = DEFAULT_FOCAL_DISTANCE,
    camera_position: tuple[float, float, float] | None = DEFAULT_CAMERA_POSITION,
    camera_direction: tuple[float, float, float] = DEFAULT_CAMERA_DIRECTION,
    blend_mode: BlendMode = 'override',
    max_segment_length: float | None = DEFAULT_MAX_SEGMENT_LENGTH,
    reference_height: float = 0.0,
):
    """Warps a real Shapely `Polygon`/`MultiPolygon` in place via `project_point_sequences` --
    the shared implementation behind BOTH `shape_operations.py`'s `ext_warp_height_map` chain op
    (warps a shape's own rings) and `PatternModule._resolve_input_value`'s reactive/optimizing
    position sampling (warps a cell's geometry BEFORE measuring it, so a reactive/optimizing input
    reads the image/geometry at the location the element will actually end up after warping, not
    its rigid pre-warp lattice position -- direct ask: "the warped pattern elements to read out
    from the image layer the brightness... at the location where the Warped element is not where
    it would be in the rigid lattice"). One shared implementation keeps both consumers using
    IDENTICAL math, never two independent approximations that could silently disagree."""
    from shapely.geometry import Polygon, MultiPolygon

    def warp_polygon(poly):
        rings = [list(poly.exterior.coords)] + [list(hole.coords) for hole in poly.interiors]
        warped = project_point_sequences(
            rings, layers, focal_distance, camera_position, camera_direction,
            blend_mode=blend_mode, max_segment_length=max_segment_length, reference_height=reference_height,
        )
        return Polygon(warped[0], warped[1:])

    if isinstance(geom, MultiPolygon):
        return MultiPolygon([warp_polygon(p) for p in geom.geoms])
    if isinstance(geom, Polygon):
        return warp_polygon(geom)
    return geom

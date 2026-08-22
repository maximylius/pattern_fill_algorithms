"""Infer lattice generator parameters from a single polygon, interpreted as one lattice cell.

ROADMAP: "interpret a given polygon as a lattice cell and infer the lattice parameters
(assuming a regular lattice)." Vertex count picks the lattice family (3 -> triangular,
4 -> quad, 6 -> hex); the polygon is assumed to already be one well-formed cell of that
family's regular tiling (isoceles triangle / parallelogram-ish quad / hexagon roughly
symmetric about its centroid) -- this fits the generator's own parametric knobs
(scale/aspect_ratio/angles/rotation/anchor) to match the given vertices, it doesn't do a
general best-fit over irregular polygons.
"""
import numpy as np


def _rotation_of(vec):
    """Angle (degrees) of a 2D vector from the +x axis."""
    return float(np.degrees(np.arctan2(vec[1], vec[0])))


def _rotate(points, deg):
    rad = np.radians(deg)
    c, s = np.cos(rad), np.sin(rad)
    R = np.array([[c, -s], [s, c]])
    return points @ R.T


def _infer_trgl(pts):
    # The base is the edge whose two OTHER-vertex distances (i.e. the two remaining sides)
    # are most nearly equal -- that "apex" vertex is the one opposite the base.
    best_apex, best_diff = 0, None
    for apex in range(3):
        others = [i for i in range(3) if i != apex]
        d0 = np.linalg.norm(pts[apex] - pts[others[0]])
        d1 = np.linalg.norm(pts[apex] - pts[others[1]])
        diff = abs(d0 - d1)
        if best_diff is None or diff < best_diff:
            best_diff, best_apex = diff, apex

    apex = best_apex
    base_idx = [i for i in range(3) if i != apex]
    apex_pt = pts[apex]

    # The generator's single default cell always places the apex ABOVE the base (local
    # y = +h) -- try both base-vertex orderings and keep whichever gives that sign, so a
    # "mirrored" input triangle (apex below its base) still gets a correct rotation instead
    # of an inverted one (a 180 deg turn, not just a translation, is what fixes it).
    b0, b1 = pts[base_idx[0]], pts[base_idx[1]]
    base_vec = b1 - b0
    rotation = _rotation_of(base_vec)
    apex_local = _rotate((apex_pt - b0)[None, :], -rotation)[0]
    if apex_local[1] < 0:
        b0, b1 = b1, b0
        base_vec = b1 - b0
        rotation = _rotation_of(base_vec)
        apex_local = _rotate((apex_pt - b0)[None, :], -rotation)[0]

    scale = float(np.linalg.norm(base_vec))
    h = abs(float(apex_local[1]))

    expected_h = scale * np.sqrt(3) / 2
    aspect_ratio = expected_h / h if h > 1e-9 else 1.0

    # `create_trgl_lattice` pivots `rotation` around the bbox center of its (padded) node
    # grid, not this triangle's own centroid -- for a single default cell (angles=[0]) that
    # bbox reduces to this triangle's own bbox (b0=(0,0), b1=(scale,0), apex=(scale/2, +-h)
    # in the local unrotated frame), so match that exactly rather than the vertex centroid.
    local_pts = np.array([[0.0, 0.0], [scale, 0.0], apex_local])
    pivot_local = (local_pts.min(axis=0) + local_pts.max(axis=0)) / 2
    anchor = b0 + _rotate(pivot_local[None, :], rotation)[0] - pivot_local

    return {
        'lattice_type': 'trgl',
        'params': {
            'scale': scale,
            'aspect_ratio': float(aspect_ratio),
            'rotation': float(rotation % 360),
            'anchor_x': float(anchor[0]),
            'anchor_y': float(anchor[1]),
        },
    }


def _infer_quad(pts):
    v0, v1, v2, v3 = pts
    rotation = _rotation_of(v1 - v0)

    local = _rotate(pts - v0, -rotation)
    width = float(local[1][0] - local[0][0])
    height = float(local[2][1] - local[0][1])
    if abs(width) < 1e-9 or abs(height) < 1e-9:
        raise ValueError("Degenerate quad: zero width or height")

    shear = float(local[3][0] - local[0][0])
    aspect_ratio = width / height
    # The x shear from `angles` is scaled by scale*aspect_ratio while height is only scaled
    # by scale (aspect_ratio only multiplies the x axis) -- so recovering the source angle
    # needs shear/(height*aspect_ratio), not shear/height.
    angle_deg = float(np.degrees(np.arctan(shear / (height * aspect_ratio))))

    # `create_quad_lattice` pivots `rotation` around the bbox center of its scaled node
    # grid (== this quad's own bbox for a single default cell), not the vertex centroid.
    pivot_local = (local.min(axis=0) + local.max(axis=0)) / 2
    anchor = v0 + _rotate(pivot_local[None, :], rotation)[0] - pivot_local

    return {
        'lattice_type': 'quad',
        'params': {
            'widths': [1.0],
            'heights': [1.0],
            'scale': height,
            'aspect_ratio': width / height,
            'angles': [angle_deg],
            'angle_row': True,
            'rotation': float(rotation % 360),
            'anchor_x': float(anchor[0]),
            'anchor_y': float(anchor[1]),
        },
    }


def _infer_hex(pts):
    # For a single default cell, `create_hex_lattice`'s rotation pivot (bbox center of its
    # 6 vertices) coincides with the vertex centroid, since the regular vertex-angle layout
    # {180,120,60,0,300,240} deg is symmetric about the center -- so centroid doubles as
    # both the rotation pivot and the anchor target here.
    centroid = pts.mean(axis=0)
    vecs = pts - centroid

    # Regular layout uses vertex angles {180,120,60,0,300,240} deg (in that cyclic order) --
    # find the rotation offset whose predicted angles best match the polygon's actual vertex
    # angles (assumes the input traces vertices in that same cyclic order).
    base_angles = np.deg2rad([180, 120, 60, 0, 300, 240])
    angles_actual = np.arctan2(vecs[:, 1], vecs[:, 0])

    best_rotation, best_err = 0.0, None
    for start in range(6):
        ordered = np.roll(angles_actual, -start)
        rotation = float(np.degrees(ordered[0] - base_angles[0]))
        predicted = base_angles + np.radians(rotation)
        err = np.sum(np.abs(((ordered - predicted + np.pi) % (2 * np.pi)) - np.pi))
        if best_err is None or err < best_err:
            best_err, best_rotation = err, rotation

    # De-rotate into the generator's local frame: x offsets range over scale*{-1,-.5,.5,1,.5,-.5},
    # y offsets over scale*y_scale*{0,+-.866,0,-+.866} (y_scale = 1/aspect_ratio) -- so the max
    # |x| local offset IS scale directly, and the max |y| local offset gives aspect_ratio.
    local = _rotate(vecs, -best_rotation)
    scale = float(np.max(np.abs(local[:, 0])))
    y_extent = float(np.max(np.abs(local[:, 1])))
    expected_y_extent = scale * np.sqrt(3) / 2
    aspect_ratio = expected_y_extent / y_extent if y_extent > 1e-9 else 1.0

    return {
        'lattice_type': 'hex',
        'params': {
            'scale': scale,
            'aspect_ratio': float(aspect_ratio),
            'rotation': float(best_rotation % 360),
            'anchor_x': float(centroid[0]),
            'anchor_y': float(centroid[1]),
        },
    }


def infer_lattice_from_polygon(vertices):
    """vertices: list/array of (x, y) pairs forming one lattice cell (exterior ring, no
    repeated closing point). Returns {'lattice_type': 'trgl'|'quad'|'hex', 'params': {...}}
    with parameters for `create_trgl_lattice`/`create_quad_lattice`/`create_hex_lattice`
    respectively, chosen so the generator's default single cell reproduces this polygon.
    Raises ValueError for unsupported vertex counts."""
    pts = np.asarray(vertices, dtype=float)
    if pts.shape[0] > 0 and np.allclose(pts[0], pts[-1]):
        pts = pts[:-1]
    n = len(pts)

    if n == 3:
        return _infer_trgl(pts)
    elif n == 4:
        return _infer_quad(pts)
    elif n == 6:
        return _infer_hex(pts)
    else:
        raise ValueError(
            f"Unsupported vertex count {n}: only 3 (triangular lattice), 4 (quad lattice), "
            "or 6 (hex lattice) are supported"
        )

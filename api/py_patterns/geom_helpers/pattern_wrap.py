"""Wrapping geometry around a repeating cell, for the Pattern Draw mode.

A cell (a parallelogram or a centrally symmetric hexagon) tiles the plane by the two translations `t1`, `t2`. A drawing made on that
plane is the same pattern as the drawing "folded" into one cell: every part of it that lies in the cell shifted by `i*t1 + j*t2` is moved
back by that shift. That fold is `wrap_into_cell`; it is what lets a stroke that leaves the cell on one side come back in on the other,
for any lattice whose repeat unit is the given cell.
"""
import math
from shapely import affinity
from shapely.geometry import LineString, MultiLineString, GeometryCollection
from shapely.ops import unary_union
from shapely.prepared import prep

MAX_SHIFTS = 6000


def _lattice_coords(p, origin, t1, t2):
    """(i, j) with p - origin = i*t1 + j*t2."""
    det = t1[0] * t2[1] - t1[1] * t2[0]
    dx, dy = p[0] - origin[0], p[1] - origin[1]
    return (dx * t2[1] - dy * t2[0]) / det, (t1[0] * dy - t1[1] * dx) / det


def _shifts_touching(geom, cell, t1, t2):
    """The (i, j) such that `cell` shifted by i*t1 + j*t2 may overlap `geom` (bounding-box test in lattice coordinates, then exact)."""
    origin = cell.exterior.coords[0]
    gx0, gy0, gx1, gy1 = geom.bounds
    gc = [_lattice_coords(p, origin, t1, t2) for p in ((gx0, gy0), (gx1, gy0), (gx1, gy1), (gx0, gy1))]
    cc = [_lattice_coords(p, origin, t1, t2) for p in cell.exterior.coords]
    gi0, gi1 = min(c[0] for c in gc), max(c[0] for c in gc)
    gj0, gj1 = min(c[1] for c in gc), max(c[1] for c in gc)
    ci0, ci1 = min(c[0] for c in cc), max(c[0] for c in cc)
    cj0, cj1 = min(c[1] for c in cc), max(c[1] for c in cc)
    i_range = range(math.floor(gi0 - ci1) - 1, math.ceil(gi1 - ci0) + 2)
    j_range = range(math.floor(gj0 - cj1) - 1, math.ceil(gj1 - cj0) + 2)
    if len(i_range) * len(j_range) > MAX_SHIFTS:
        raise ValueError('The drawing spans too many cells to wrap.')
    return [(i, j) for i in i_range for j in j_range]


def wrap_into_cell(geom, cell, t1, t2):
    """Fold `geom` (polygons, or lines) into `cell`: every piece of it inside the cell shifted by i*t1 + j*t2 goes back by that shift.
    Returns the union of the folded pieces (an area geometry for polygons), or a list of line pieces for line input."""
    if geom.is_empty:
        return geom
    is_line = isinstance(geom, (LineString, MultiLineString))
    pieces = []
    for i, j in _shifts_touching(geom, cell, t1, t2):
        dx, dy = i * t1[0] + j * t2[0], i * t1[1] + j * t2[1]
        shifted_cell = affinity.translate(cell, dx, dy)
        if not geom.intersects(shifted_cell):
            continue
        part = geom.intersection(shifted_cell)
        if part.is_empty:
            continue
        pieces.append(affinity.translate(part, -dx, -dy))
    if is_line:
        lines = []
        for part in pieces:
            for g in (part.geoms if hasattr(part, 'geoms') else [part]):
                if isinstance(g, LineString) and len(g.coords) >= 2 and g.length > 1e-9:
                    lines.append(g)
        return lines
    if not pieces:
        return geom.__class__()
    merged = unary_union(pieces)
    # slivers from shared cell borders: keep only real area
    if hasattr(merged, 'geoms'):
        polys = [g for g in merged.geoms if g.geom_type == 'Polygon' and g.area > 1e-9]
        merged = unary_union(polys) if polys else merged.__class__()
    return merged

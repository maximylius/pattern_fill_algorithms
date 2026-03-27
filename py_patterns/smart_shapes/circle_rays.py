from shapely.geometry import Polygon, MultiPolygon, LineString
from shapely.affinity import translate, rotate
from geopandas import GeoSeries
from math import pi, sin, cos
from ..randomizer import Randomizer, resolveRandomizer
import numpy as np
from .curve_modifications import make_wiggly, tame_curve


def create_circle_rays(
        n:int=16,
        r_inner:float=0.1,        # fraction of r_outer [0, 1]
        r_outer:float=6.0,
        width=.05,
        regularity:Randomizer=None,
        inner_cntrd_rel:tuple=(0.,0.),
        wiggle_args:list=[],
        avoid_touch: bool = True,
        rotation:float=0,
        meld: bool = True,
        plot:bool=True
        )->MultiPolygon:
    
    # resolveRandomizer
    n               = resolveRandomizer(n)
    r_inner         = resolveRandomizer(r_inner)
    r_outer         = resolveRandomizer(r_outer)
    width           = resolveRandomizer(width)
    inner_cntrd_rel = resolveRandomizer(inner_cntrd_rel)
    wiggle_args     = resolveRandomizer(wiggle_args)
    avoid_touch     = resolveRandomizer(avoid_touch)
    rotation        = resolveRandomizer(rotation)
    meld            = resolveRandomizer(meld)
    plot            = resolveRandomizer(plot)
    if isinstance(regularity, Randomizer):
        step_sizes = resolveRandomizer(regularity)
        total_steps = sum(step_sizes)
        normalized_steps = [s / total_steps * 2 * pi for s in step_sizes]
        absolute_steps = [0] + [sum(normalized_steps[:i+1]) for i in range(n)]
    else:
        absolute_steps = [i * (2 * pi / n) for i in range(n + 1)]
        
    nc = max(n, 360)

    # Expand scalar width to per-ray list
    if not isinstance(width, (list, tuple)):
        width = [width] * n

    # Outer circle scaled by r_outer
    crcl = Polygon([
        (r_outer * sin((i+1)/nc * 2*pi), r_outer * cos((i+1)/nc * 2*pi))
        for i in range(nc)
    ])

    # Inner circle: r_inner is a fraction of r_outer, clamped to [0, r_outer)
    r_inner_actual = max(0.0, min(r_inner * r_outer, r_outer * 0.999))

    # Inner circle center offset — inner_cntrd_rel is (dx, dy) each in [-1, 1] * r_outer
    cx = inner_cntrd_rel[0] * r_outer
    cy = inner_cntrd_rel[1] * r_outer
    offset_dist = (cx**2 + cy**2) ** 0.5
    max_offset = r_outer - r_inner_actual
    if offset_dist > max_offset and offset_dist > 0:
        cx *= max_offset / offset_dist
        cy *= max_offset / offset_dist

    # Angular gaps between adjacent rays (length n)
    angular_gaps = [absolute_steps[i+1] - absolute_steps[i] for i in range(n)]

    # Build raw rectangle corners for each ray.
    # Rays originate from (cx, cy) and extend outward; crcl clips the outer end.
    raw_corners = []
    for i in range(n):
        w = width[i]
        a = absolute_steps[i]
        sin_off = cos(a)   # sin(a + pi/2)
        cos_off = -sin(a)  # cos(a + pi/2)
        ext = 2 * r_outer
        inner_left  = (cx - w * 0.5 * sin_off, cy - w * 0.5 * cos_off)
        inner_right = (cx + w * 0.5 * sin_off, cy + w * 0.5 * cos_off)
        outer_right = (cx + ext * sin(a) + w * 0.5 * sin_off, cy + ext * cos(a) + w * 0.5 * cos_off)
        outer_left  = (cx + ext * sin(a) - w * 0.5 * sin_off, cy + ext * cos(a) - w * 0.5 * cos_off)
        raw_corners.append((inner_left, inner_right, outer_right, outer_left))

    def build_ray_from_edges(left_line, right_line):
        return Polygon(list(left_line) + list(reversed(right_line))).buffer(0)

    if len(wiggle_args) > 0:
        # Apply make_wiggly independently to each radial (long) edge of every ray
        ray_edge_coords = []
        for il, ir, or_, ol in raw_corners:
            left_line  = make_wiggly([il, ol], *wiggle_args)
            right_line = make_wiggly([ir, or_], *wiggle_args)
            ray_edge_coords.append([left_line, right_line])

        rays = [build_ray_from_edges(*ec) for ec in ray_edge_coords]

        # Fix self-crossing edges within the same ray
        for _ in range(20):
            self_crossing = {
                i for i in range(n)
                if LineString(ray_edge_coords[i][0]).crosses(LineString(ray_edge_coords[i][1]))
            }
            if not self_crossing:
                break
            for idx in self_crossing:
                ray_edge_coords[idx][0] = tame_curve(ray_edge_coords[idx][0])
                ray_edge_coords[idx][1] = tame_curve(ray_edge_coords[idx][1])
                rays[idx] = build_ray_from_edges(*ray_edge_coords[idx])

        # Minimum inner radius so straight rays don't touch, +1%
        # At radius r adjacent rays touch when: r * angular_gap < (w_i + w_j) / 2
        r_min = max(
            (width[i] / 2 + width[(i+1) % n] / 2) / angular_gaps[i]
            for i in range(n)
        ) * 1.01

        crclInner_check = Polygon([
            (cx + r_min * sin((j+1)/nc * 2*pi), cy + r_min * cos((j+1)/nc * 2*pi))
            for j in range(nc)
        ])

        if avoid_touch:
            # Iteratively tame adjacent touching rays (outside crclInner_check only)
            for _ in range(20):
                rays_outside = [r.difference(crclInner_check) for r in rays]

                # right edge (1) of i touches left edge (0) of j=(i+1)
                tame_edges: dict[int, set] = {}
                for i in range(n):
                    j = (i + 1) % n
                    ri, rj = rays_outside[i], rays_outside[j]
                    if not ri.is_empty and not rj.is_empty and ri.intersects(rj):
                        tame_edges.setdefault(i, set()).add(1)
                        tame_edges.setdefault(j, set()).add(0)

                if not tame_edges:
                    break

                rebuild = set()
                for idx, edge_set in tame_edges.items():
                    for ei in edge_set:
                        ray_edge_coords[idx][ei] = tame_curve(ray_edge_coords[idx][ei])
                    rebuild.add(idx)
                for idx in rebuild:
                    rays[idx] = build_ray_from_edges(*ray_edge_coords[idx])

    else:
        rays = [Polygon([il, ir, or_, ol]) for il, ir, or_, ol in raw_corners]

    gs = GeoSeries(rays)
    gs = gs.intersection(crcl)

    if r_inner_actual > 0:
        crclInner = Polygon([
            (cx + r_inner_actual * sin((i+1)/nc * 2*pi),
             cy + r_inner_actual * cos((i+1)/nc * 2*pi))
            for i in range(nc)
        ])
        gs = gs.difference(crclInner)
        crcl = crcl.difference(crclInner)

    if plot:
        GeoSeries([rotate(geom, rotation, origin=(0,0)) for geom in gs]).plot(cmap='viridis', alpha=.5)
    if meld:
        poly = gs.union_all()
    else:
        poly = MultiPolygon(gs.geometry.values)
    
    poly = rotate(poly, rotation)
    return poly

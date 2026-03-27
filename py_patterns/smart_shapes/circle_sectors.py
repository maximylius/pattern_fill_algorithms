from shapely.geometry import Polygon, MultiPolygon, LineString
from shapely.affinity import translate, rotate
from geopandas import GeoSeries
from math import pi, sin, cos, ceil
from ..randomizer import Randomizer, resolveRandomizer
from .curve_modifications import make_wiggly, tame_curve


def create_circle_sectors(
        n: int = 16,
        r_inner: float = 0.1,        # fraction of r_outer [0, 1]
        r_outer: float = 6.0,
        every_nth: list = [2],
        keep_nth: bool = False,
        regularity: Randomizer = None,
        inner_cntrd_rel: tuple = (0., 0.),
        wiggle_args: list = [],
        rotation: float = 0.0,
        avoid_touch: bool = True,
        meld: bool = True,
        plot: bool = True
) -> MultiPolygon:
    
    # resolveRandomizer
    n               = resolveRandomizer(n)
    r_inner         = resolveRandomizer(r_inner)
    r_outer         = resolveRandomizer(r_outer)
    every_nth       = resolveRandomizer(every_nth)
    keep_nth        = resolveRandomizer(keep_nth)
    inner_cntrd_rel = resolveRandomizer(inner_cntrd_rel)
    wiggle_args     = resolveRandomizer(wiggle_args)
    avoid_touch     = resolveRandomizer(avoid_touch)
    rotation        = resolveRandomizer(rotation)
    meld            = resolveRandomizer(meld)
    plot            = resolveRandomizer(plot)
    if isinstance(regularity, Randomizer):
        random_step_sizes = resolveRandomizer(regularity)
        relative_steps = [0] + list(random_step_sizes.cumsum() / sum(random_step_sizes) * 2 * pi)
    else:
        relative_steps = [i / n * 2 * pi for i in range(n + 1)]

    nc = max(n, 360)

    # Outer circle scaled by r_outer
    crcl = Polygon([
        (r_outer * sin((i + 1) / nc * 2 * pi), r_outer * cos((i + 1) / nc * 2 * pi))
        for i in range(nc)
    ])

    # Inner radius as fraction of r_outer, clamped to [0, r_outer)
    r_inner_actual = max(0.0, min(r_inner * r_outer, r_outer * 0.999))

    # Inner circle center offset — each component of inner_cntrd_rel in [-1, 1] * r_outer
    cx = inner_cntrd_rel[0] * r_outer
    cy = inner_cntrd_rel[1] * r_outer
    offset_dist = (cx ** 2 + cy ** 2) ** 0.5
    max_offset = r_outer - r_inner_actual
    if offset_dist > max_offset and offset_dist > 0:
        cx *= max_offset / offset_dist
        cy *= max_offset / offset_dist

    ext = 2 * r_outer

    # Active segment indices after every_nth filtering
    if not every_nth:
        active_steps = [(relative_steps[i], relative_steps[i + 1]) for i in range(n)]
    elif keep_nth:
        active_steps = [
            (relative_steps[i], relative_steps[i + 1])
            for i in range(n)
            if any((i % nth) == 0 for nth in every_nth)
        ]
    else:
        active_steps = [
            (relative_steps[i], relative_steps[i + 1])
            for i in range(n)
            if not any((i % nth) == 0 for nth in every_nth)
        ]

    # n=1 (or any single full-circle step): skip degenerate triangle logic
    if len(active_steps) == 1 and abs(active_steps[0][1] - active_steps[0][0] - 2 * pi) < 1e-9:
        gs = GeoSeries([crcl])
    elif len(wiggle_args) > 0:
        def build_seg(left_line, right_line, ngl_start, ngl_stop):
            n_arc = max(3, ceil(abs(ngl_stop - ngl_start) / (2 * pi) * nc))
            outer_arc = [
                (cx + ext * sin(ngl_start + (ngl_stop - ngl_start) * k / n_arc),
                 cy + ext * cos(ngl_start + (ngl_stop - ngl_start) * k / n_arc))
                for k in range(n_arc + 1)
            ]
            coords = list(left_line) + outer_arc + list(reversed(right_line))
            return Polygon(coords).buffer(0)

        # Build wiggly edges for each segment: [left_line, right_line, ngl_start, ngl_stop]
        seg_edges = []
        segments = []
        for ngl_start, ngl_stop in active_steps:
            left_line = make_wiggly(
                [(cx, cy), (cx + ext * sin(ngl_start), cy + ext * cos(ngl_start))],
                *wiggle_args
            )
            right_line = make_wiggly(
                [(cx, cy), (cx + ext * sin(ngl_stop), cy + ext * cos(ngl_stop))],
                *wiggle_args
            )
            seg_edges.append([left_line, right_line, ngl_start, ngl_stop])
            segments.append(build_seg(left_line, right_line, ngl_start, ngl_stop))

        # Fix self-crossing edges within the same segment
        for _ in range(20):
            self_crossing = {
                i for i in range(len(segments))
                if LineString(seg_edges[i][0]).crosses(LineString(seg_edges[i][1]))
            }
            if not self_crossing:
                break
            for idx in self_crossing:
                seg_edges[idx][0] = tame_curve(seg_edges[idx][0])
                seg_edges[idx][1] = tame_curve(seg_edges[idx][1])
                segments[idx] = build_seg(*seg_edges[idx])

        # Adjacent segments share an edge (0 geometric gap), so r_min = r_inner_actual + 1%
        r_min = max(r_inner_actual, r_outer * 0.01) * 1.01

        crclInner_check = Polygon([
            (cx + r_min * sin((j + 1) / nc * 2 * pi), cy + r_min * cos((j + 1) / nc * 2 * pi))
            for j in range(nc)
        ])

        # Iteratively tame adjacent touching segments (outside crclInner_check only)
        if avoid_touch:
            for _ in range(20):
                segs_outside = [s.difference(crclInner_check) for s in segments]

                # Map each segment index to the specific edge indices that need taming:
                # right edge (1) of i touches left edge (0) of j=(i+1)
                tame_edges: dict[int, set] = {}
                for i in range(len(segments)):
                    j = (i + 1) % len(segments)
                    si, sj = segs_outside[i], segs_outside[j]
                    if not si.is_empty and not sj.is_empty and si.intersects(sj):
                        tame_edges.setdefault(i, set()).add(1)
                        tame_edges.setdefault(j, set()).add(0)

                if not tame_edges:
                    break

                rebuild = set()
                for idx, edge_set in tame_edges.items():
                    for ei in edge_set:
                        seg_edges[idx][ei] = tame_curve(seg_edges[idx][ei])
                    rebuild.add(idx)
                for idx in rebuild:
                    segments[idx] = build_seg(*seg_edges[idx])

        gs = GeoSeries(segments)
        gs = gs.intersection(crcl)

    else:
        slices = [
            Polygon([
                (cx, cy),
                (cx + ext * sin(ngl_start), cy + ext * cos(ngl_start)),
                (cx + ext * sin(ngl_stop), cy + ext * cos(ngl_stop))
            ])
            for ngl_start, ngl_stop in active_steps
        ]
        gs = GeoSeries(slices)
        gs = gs.intersection(crcl)

    if r_inner_actual > 0:
        crclInner = Polygon([
            (cx + r_inner_actual * sin((i + 1) / nc * 2 * pi),
             cy + r_inner_actual * cos((i + 1) / nc * 2 * pi))
            for i in range(nc)
        ])
        gs = gs.difference(crclInner)

    if plot:
        GeoSeries([rotate(geom, rotation, origin=(0, 0)) for geom in gs]).plot(cmap='viridis', alpha=.5)

    if meld:
        poly = gs.union_all()
    else:
        poly = MultiPolygon(gs.geometry.values)
    poly = rotate(poly, rotation)
    return poly

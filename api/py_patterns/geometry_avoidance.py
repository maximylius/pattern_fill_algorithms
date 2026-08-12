"""
geometry_avoidance.py
─────────────────────
Modify a set of geometries g1 so they avoid a fixed set of geometries g2.

Tuning parameter (0.0 – 1.0):
  0.0 → g1 unchanged
  1.0 → g1 has at least `min_gap_between` clearance from g2,
         and g1 shapes maintain at least `min_gap_within` from each other.

Optional convex decomposition mode:
  When use_convex_decomposition=True each g1 polygon is split into convex
  sub-polygons via Hertel-Mehlhorn before processing.  Sub-polygons that
  originated from the same source polygon do NOT avoid each other.
  Surviving sub-polygons are reassembled (unary_union) into one
  Polygon / MultiPolygon per original source polygon at the end.

Strategy per (sub-)polygon (in order of evaluation):
  1. Disappear  — if dropping the shape entirely costs less than keeping it,
                  mark it absent (contributes nothing to output).
  2. Erode      — subtract a dilated shadow of nearby repellers.
                  The shadow follows the repeller's exact silhouette,
                  as if that shape were scratched away from g1.
  3. Translate  — if proximity remains after erosion, slide away from the
                  repeller centroid.  Uses binary search bounded by an
                  auto-computed search_bound derived from bounding boxes.

Penalties (all costs are summed; lowest-cost option wins):
  erosion_penalty   : cost per unit² of area removed from original shape
  translate_penalty : cost per unit  of distance translated
  gap_penalty       : soft cost per unit² of area still within required gap
  disappear_penalty : cost per unit² of original area if shape is dropped

Iteration:
  Shapes already satisfying all gap conditions are skipped each pass.
  Stops when max change < convergence_tol or max_iter is reached.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import List, Optional, Tuple, Union

import numpy as np
from shapely.affinity import translate
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import unary_union, triangulate

AnyPoly = Union[Polygon, MultiPolygon]


# ─────────────────────────────────────────────────────────────────────────────
# Hertel-Mehlhorn convex decomposition
# ─────────────────────────────────────────────────────────────────────────────

def _is_convex(poly: Polygon, tol: float = 1e-8) -> bool:
    """Return True if polygon exterior is convex (within tolerance)."""
    coords = list(poly.exterior.coords)[:-1]
    n = len(coords)
    if n < 3:
        return True
    sign = None
    for i in range(n):
        ax, ay = coords[i]
        bx, by = coords[(i + 1) % n]
        cx, cy = coords[(i + 2) % n]
        cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        if abs(cross) < tol:
            continue
        s = 1 if cross > 0 else -1
        if sign is None:
            sign = s
        elif s != sign:
            return False
    return True


def _hertel_mehlhorn(polygon: Polygon) -> List[Polygon]:
    """
    Approximate convex decomposition via Hertel-Mehlhorn:
      1. Constrained Delaunay triangulation (shapely.ops.triangulate).
      2. Greedily merge adjacent triangles when the merged result is convex.
    Returns a list of convex Polygon pieces covering the original polygon.
    """
    tris = [t for t in triangulate(polygon) if polygon.buffer(1e-8).contains(t.centroid)]
    if not tris:
        return [polygon]

    pieces: List[Polygon] = list(tris)
    merged = True
    while merged:
        merged = False
        used = [False] * len(pieces)
        next_pieces: List[Polygon] = []
        for i in range(len(pieces)):
            if used[i]:
                continue
            current = pieces[i]
            for j in range(i + 1, len(pieces)):
                if used[j]:
                    continue
                if not current.touches(pieces[j]) and not current.intersects(pieces[j]):
                    continue
                candidate = unary_union([current, pieces[j]]).buffer(0)
                if (
                    isinstance(candidate, Polygon)
                    and not candidate.is_empty
                    and _is_convex(candidate)
                ):
                    current = candidate
                    used[j] = True
                    merged = True
            next_pieces.append(current)
            used[i] = True
        pieces = next_pieces

    return pieces


def _decompose(polygon: AnyPoly) -> List[Polygon]:
    """Decompose a Polygon or MultiPolygon into convex pieces."""
    if isinstance(polygon, MultiPolygon):
        pieces = []
        for p in polygon.geoms:
            pieces.extend(_hertel_mehlhorn(p))
        return pieces
    return _hertel_mehlhorn(polygon)


# ─────────────────────────────────────────────────────────────────────────────
# Configuration
# ─────────────────────────────────────────────────────────────────────────────

@dataclass
class AvoidanceConfig:
    """
    Parameters controlling avoidance behaviour.

    Attributes
    ----------
    tuning : float
        0.0 = no change, 1.0 = full gap clearance enforced.  Values between
        0 and 1 scale the required gap linearly.
    min_gap_between : float
        Target clearance between g1 shapes and g2 at tuning=1.0.
    min_gap_within : float
        Soft target clearance between *different* g1 source polygons.
        Sub-polygons from the same source polygon are exempt.
        Set to 0 to disable within-g1 avoidance.
    erosion_penalty : float
        Cost per unit² of area removed from a g1 shape by erosion.
    translate_penalty : float
        Cost per unit of translation distance.
    gap_penalty : float
        Soft cost per unit² of g1 area still within required gap after
        erosion + translation.
    disappear_penalty : float
        Cost per unit² of original area if the shape is dropped entirely.
        Set very high (e.g. 1e9) to forbid disappearance.
    max_iter : int
        Maximum number of full passes over all shapes.
    convergence_tol : float
        Stop early when the largest shape change (symmetric-difference area)
        falls below this value.
    use_convex_decomposition : bool
        If True, each g1 polygon is split into convex sub-polygons via
        Hertel-Mehlhorn before processing.  Sub-polygons from the same
        source do not avoid each other.  Output is reassembled per source.
    """
    tuning: float = 1.0
    min_gap_between: float = 1.0
    min_gap_within: float = 0.0
    erosion_penalty: float = 1.0
    translate_penalty: float = 2.0
    gap_penalty: float = 0.3
    disappear_penalty: float = 10.0
    max_iter: int = 20
    convergence_tol: float = 1e-6
    use_convex_decomposition: bool = False


# ─────────────────────────────────────────────────────────────────────────────
# Internal helpers
# ─────────────────────────────────────────────────────────────────────────────

def _auto_search_bound(g1: List[AnyPoly], g2: List[AnyPoly]) -> float:
    """
    Conservative upper bound on translation distance: diagonal of the
    combined bounding box of all g1 and g2 geometries.
    """
    all_geoms = [g for g in g1 + g2 if g is not None]
    if not all_geoms:
        return 1.0
    minx = min(g.bounds[0] for g in all_geoms)
    miny = min(g.bounds[1] for g in all_geoms)
    maxx = max(g.bounds[2] for g in all_geoms)
    maxy = max(g.bounds[3] for g in all_geoms)
    return float(np.hypot(maxx - minx, maxy - miny)) + 1.0


def _needs_work(shape: AnyPoly, repeller: AnyPoly, gap: float) -> bool:
    """True if shape violates the required gap from repeller."""
    return shape.distance(repeller) < gap - 1e-10


def _erode(
    shape: AnyPoly,
    repeller: AnyPoly,
    gap: float,
    cfg: AvoidanceConfig,
) -> Tuple[AnyPoly, float]:
    """
    Subtract dilated shadow of repeller from shape.
    Returns (result_shape, penalty_cost).
    If result is empty, returns original shape with 0 cost
    (let disappear/translate decide).
    """
    shadow = repeller.buffer(gap) if gap > 0 else repeller
    if not shape.intersects(shadow):
        return shape, 0.0
    eroded = shape.difference(shadow).buffer(0)
    if eroded.is_empty:
        return shape, 0.0
    area_lost = max(shape.area - eroded.area, 0.0)
    return eroded, cfg.erosion_penalty * area_lost


def _translate_away(
    shape: AnyPoly,
    repeller: AnyPoly,
    gap: float,
    cfg: AvoidanceConfig,
    search_bound: float,
) -> Tuple[AnyPoly, float]:
    """
    Translate shape away from repeller until distance >= gap.
    Direction: repeller centroid → shape centroid.
    Uses binary search in [needed, search_bound].
    """
    current_dist = shape.distance(repeller)
    needed = gap - current_dist
    if needed <= 0:
        return shape, 0.0

    cx2, cy2 = repeller.centroid.x, repeller.centroid.y
    cx1, cy1 = shape.centroid.x, shape.centroid.y
    dx, dy = cx1 - cx2, cy1 - cy2
    dist = np.hypot(dx, dy)
    if dist < 1e-12:
        dx, dy, dist = 1.0, 0.0, 1.0
    ux, uy = dx / dist, dy / dist

    lo = max(0.0, needed)
    hi = max(lo * 2, search_bound)

    for _ in range(48):
        mid = (lo + hi) / 2
        candidate = translate(shape, xoff=ux * mid, yoff=uy * mid)
        if candidate.distance(repeller) >= gap - cfg.convergence_tol:
            hi = mid
        else:
            lo = mid

    moved = translate(shape, xoff=ux * hi, yoff=uy * hi)
    return moved, cfg.translate_penalty * hi


def _gap_cost(shape: AnyPoly, repeller: AnyPoly, gap: float, cfg: AvoidanceConfig) -> float:
    """Soft penalty for area of shape still within `gap` of repeller."""
    if gap <= 0:
        return 0.0
    zone = repeller.buffer(gap)
    return cfg.gap_penalty * shape.intersection(zone).area


def _process_one(
    shape: AnyPoly,
    orig_area: float,
    repeller: AnyPoly,
    gap: float,
    cfg: AvoidanceConfig,
    search_bound: float,
) -> Optional[AnyPoly]:
    """
    Evaluate three options and return the one with lowest total penalty.
    Returns None if disappearing is cheapest.

    Options:
      A) Disappear entirely
      B) Translate only (no erosion)
      C) Erode first, then translate remainder
    """
    # ── Option A: disappear ───────────────────────────────────────────────
    cost_a = cfg.disappear_penalty * orig_area

    # ── Option B: translate only ──────────────────────────────────────────
    shape_b, tr_cost_b = _translate_away(shape, repeller, gap, cfg, search_bound)
    cost_b = tr_cost_b + _gap_cost(shape_b, repeller, gap, cfg)

    # ── Option C: erode → translate remainder ────────────────────────────
    eroded, erode_cost = _erode(shape, repeller, gap, cfg)
    if _needs_work(eroded, repeller, gap):
        shape_c, tr_cost_c = _translate_away(eroded, repeller, gap, cfg, search_bound)
    else:
        shape_c, tr_cost_c = eroded, 0.0
    cost_c = erode_cost + tr_cost_c + _gap_cost(shape_c, repeller, gap, cfg)

    best = min(cost_a, cost_b, cost_c)

    if best >= cost_a:
        return None
    if cost_b <= cost_c:
        return shape_b.buffer(0)
    return shape_c.buffer(0)


# ─────────────────────────────────────────────────────────────────────────────
# Public API
# ─────────────────────────────────────────────────────────────────────────────

def avoid_geometries(
    g1: List[AnyPoly],
    g2: List[AnyPoly],
    cfg: Optional[AvoidanceConfig] = None,
) -> List[Optional[AnyPoly]]:
    """
    Return a modified copy of g1 that avoids g2 (and optionally itself).

    Parameters
    ----------
    g1  : list of Polygon / MultiPolygon — shapes to modify
    g2  : list of Polygon / MultiPolygon — fixed repellers
    cfg : AvoidanceConfig                — tuning and penalty settings
                                           (defaults to AvoidanceConfig())

    Returns
    -------
    List of the same length as g1.  Each entry is a
    Polygon / MultiPolygon, or None if that source polygon disappeared.
    """
    if cfg is None:
        cfg = AvoidanceConfig()

    if cfg.tuning <= 0.0:
        return list(g1)

    gap_between  = cfg.tuning * cfg.min_gap_between
    gap_within   = cfg.tuning * cfg.min_gap_within
    g2_union     = unary_union(g2)
    search_bound = _auto_search_bound(g1, g2)

    # ── Build flat working list ───────────────────────────────────────────────
    # Each entry: (source_group_id, original_area_share, current_shape | None)
    # source_group_id is the index into g1; sub-polygons from the same source
    # share a group_id and are never treated as repellers to each other.

    if cfg.use_convex_decomposition:
        groups: List[List[AnyPoly]] = [_decompose(p) for p in g1]
    else:
        groups = [[p] for p in g1]

    flat: List[Tuple[int, float, Optional[AnyPoly]]] = []
    for gid, subpolys in enumerate(groups):
        src_area     = g1[gid].area
        total_sub    = sum(s.area for s in subpolys) or 1.0
        for sp in subpolys:
            share = src_area * (sp.area / total_sub)
            flat.append((gid, share, sp))

    n = len(flat)

    # ── Iterative solver ─────────────────────────────────────────────────────
    for _iteration in range(cfg.max_iter):
        max_change  = 0.0
        any_changed = False

        for i in range(n):
            gid_i, orig_area_i, shape_i = flat[i]
            if shape_i is None:
                continue

            # Build repeller: g2 always + other-group g1 shapes if gap_within>0
            repeller_parts = [g2_union]
            if gap_within > 0:
                others = [
                    flat[j][2]
                    for j in range(n)
                    if j != i
                    and flat[j][0] != gid_i
                    and flat[j][2] is not None
                ]
                if others:
                    repeller_parts.append(unary_union(others))

            repeller = unary_union(repeller_parts)

            # Effective gap: whichever is larger when within-g1 repeller present
            has_within = len(repeller_parts) > 1
            eff_gap = max(gap_between, gap_within) if has_within else gap_between

            if not _needs_work(shape_i, repeller, eff_gap):
                continue  # already satisfied — skip this shape this pass

            new_shape = _process_one(
                shape_i, orig_area_i, repeller, eff_gap, cfg, search_bound
            )

            change = (
                shape_i.symmetric_difference(new_shape).area
                if new_shape is not None
                else shape_i.area
            )
            max_change  = max(max_change, change)
            flat[i]     = (gid_i, orig_area_i, new_shape)
            any_changed = True

        if not any_changed or max_change < cfg.convergence_tol:
            break

    # ── Reassemble per source group ───────────────────────────────────────────
    result: List[Optional[AnyPoly]] = []
    for gid in range(len(g1)):
        survivors = [s for (g, _, s) in flat if g == gid and s is not None]
        if not survivors:
            result.append(None)
        else:
            result.append(unary_union(survivors).buffer(0))

    return result


# ─────────────────────────────────────────────────────────────────────────────
# Demo
# ─────────────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    from shapely.geometry import Polygon

    horiz = Polygon([(-3, 1), (3, 1), (3, 2), (-3, 2)])            # T crossbar
    vert  = Polygon([(-0.5, -3), (0.5, -3), (0.5, 1), (-0.5, 1)]) # T stem

    print("=== T-letter: stem avoiding crossbar ===")
    for t in [0.0, 0.25, 0.5, 0.75, 1.0]:
        cfg = AvoidanceConfig(
            tuning=t,
            min_gap_between=0.5,
            min_gap_within=0.0,
            erosion_penalty=1.0,
            translate_penalty=2.0,
            gap_penalty=0.3,
            disappear_penalty=10.0,
        )
        out = avoid_geometries([vert], [horiz], cfg)
        s = out[0]
        if s is None:
            print(f"  tuning={t:.2f}  DISAPPEARED")
        else:
            print(
                f"  tuning={t:.2f}  "
                f"dist_to_g2={s.distance(horiz):.4f}  "
                f"area={s.area:.4f}  "
                f"type={s.geom_type}"
            )

    print()
    print("=== Two g1 shapes avoiding each other (min_gap_within) ===")
    r1 = Polygon([(0, 0), (2, 0), (2, 2), (0, 2)])   # left square
    r2 = Polygon([(1.5, 0), (3.5, 0), (3.5, 2), (1.5, 2)])  # overlapping square
    blocker = Polygon([(10, 10), (11, 10), (11, 11), (10, 11)])  # far away g2

    for t in [0.0, 0.5, 1.0]:
        cfg = AvoidanceConfig(
            tuning=t,
            min_gap_between=0.1,
            min_gap_within=0.4,
            erosion_penalty=1.0,
            translate_penalty=1.5,
            disappear_penalty=20.0,
        )
        out = avoid_geometries([r1, r2], [blocker], cfg)
        s1, s2 = out[0], out[1]
        gap = s1.distance(s2) if (s1 and s2) else float("nan")
        print(
            f"  tuning={t:.2f}  "
            f"gap_between_g1={gap:.4f}  "
            f"s1={'GONE' if s1 is None else s1.geom_type}  "
            f"s2={'GONE' if s2 is None else s2.geom_type}"
        )

    print()
    print("=== Convex decomposition: non-convex stem ===")
    vert_nc = Polygon([
        (-0.5, -3), (0.5, -3), (0.5, 0),
        (0.3, 0), (0.3, 1), (-0.5, 1),
    ])
    for t in [0.0, 0.5, 1.0]:
        cfg = AvoidanceConfig(
            tuning=t,
            min_gap_between=0.5,
            erosion_penalty=1.0,
            translate_penalty=2.0,
            disappear_penalty=8.0,
            use_convex_decomposition=True,
        )
        out = avoid_geometries([vert_nc], [horiz], cfg)
        s = out[0]
        if s is None:
            print(f"  tuning={t:.2f}  DISAPPEARED")
        else:
            print(
                f"  tuning={t:.2f}  "
                f"dist_to_g2={s.distance(horiz):.4f}  "
                f"area={s.area:.4f}  "
                f"type={s.geom_type}"
            )

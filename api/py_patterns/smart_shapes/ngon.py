from math import sin, cos, radians, sqrt, atan2, pi
from shapely.affinity import translate
from geopandas import GeoSeries
import math
from ..models.randomizer import Randomizer, resolveRandomizer
from ..param_preparation import apply_on_params, validate_input, cycle_list, stretch_list
from ..geom_helpers.curve_modifications import make_artistic_curve_param_variants, make_artistic_curve
from .smart_shape_helpers import apply_geom_transforms
from typing import Annotated, List, Union
from annotated_types import Gt, Ge, Interval
from shapely.geometry import Polygon, LineString
from shapely import make_valid
from shapely.affinity import rotate
from shapely.ops import unary_union
import numpy as np

# ROADMAP (ngon cut-line UI mismatch): first-draft side channel carrying the pre-cut polygon's
# real bbox + cut pivot out of `create_ngon` to `SmartShape.build()`/api.py's generate route,
# without disturbing `apply_geom_transforms`'s existing Polygon/GroupedGeom-only return contract.
# Module-level rather than a return value on purpose -- see the call site's comment. Not
# concurrency-safe against overlapping requests; acceptable for a single-worker dev Flask process,
# flagged here if this ever needs to survive multi-worker/threaded serving.
_last_cut_meta: dict = {}

@apply_on_params(resolveRandomizer)
@apply_geom_transforms
# @validate_input
def create_ngon(
    n: Annotated[int, Ge(3), "Number of vertices"] = 4,
    scale: Annotated[float, Gt(0), "Global scaling factor"] = 1000.0,
    rings: Annotated[Union[float, List[float]], "Radial steps (0.0 to 1.0). Alternates between solid and gap from radius downwards. Add 1.0 twice to invert the outer ring (a single 1.0 is redundant with the implicit outer boundary and has no effect)"] = [],
    ring_keep_first: Annotated[bool, "Whether the ring sequence starts with a solid band (True, default) or a gap (False)"] = True,
    equiangular: Annotated[bool, "Force equal interior angles"] = False,
    angles: Annotated[List[float], "Custom interior angles"] = [],
    equilateral: Annotated[bool, "Force equal side lengths"] = False,
    side_lengths: Annotated[List[float], "Custom side lengths"] = [],
    parallel: Annotated[bool, "Force opposite sides to be parallel (even n only)"] = False,
    # Slicing logic (New)
    cuts: Annotated[Union[float, List[float]], "Linear cuts from 1.0 to 0.0 along the slicing axis"] = [],
    cut_angles: Annotated[Union[float, List[float]], "Individual angles for each cut axis"] = [0.0],
    cut_axis: Annotated[float, "Global rotation added on top of every cut_angles entry -- an independent axis for the whole cut assembly (ROADMAP: parity with circle_sectors' cut_axis, formerly circle_segments' slice_angle before that shape was consolidated into circle_sectors(n=1))"] = 0.0,
    keep_first: Annotated[bool, "Start with solid segment"] = True,
    # Geometry variations
    edge_wiggle: Annotated[dict, "Parameters for organic edge distortion"] = {},
    ring_wiggle: Annotated[dict, "Parameters for wiggly concentric rings"] = {}, 
    cut_wiggle: Annotated[dict, "Parameters for wiggly cuts"] = {},  
    avoid_touch: Annotated[bool, "Prevent edge self-intersection"] = True,
    concentric_offset_x: Annotated[float, "Relative center offset x (factor of scale)"] = 0.,
    concentric_offset_y: Annotated[float, "Relative center offset y (factor of scale)"] = 0.,
    clip: Annotated[bool, "Clip the result to the true outer polygon (the undistorted n-gon). When False, inner rings can extend beyond it if concentric_offset pushes their funnel point outside it -- same meaning as the circle-family shapes' clip argument"] = True,
    anchor_x: Annotated[float, "Rigid whole-shape offset x (factor of scale), applied on top of everything else"] = 0.,
    anchor_y: Annotated[float, "Rigid whole-shape offset y (factor of scale)"] = 0.,
    scale_x: Annotated[float, "Per-vertex step scaling along x, applied while building the vertex list (distinct from the whole-shape scale_x added by apply_geom_transforms)"] = 1.0,
    scale_y: Annotated[float, "Per-vertex step scaling along y (see scale_x)"] = 1.0,
    seed: Annotated[int, "Set seed to always realize the same geometry"] = None,
    plot: Annotated[bool, "Show a debug matplotlib plot of the result"] = False,
) -> Polygon:
    if isinstance(seed, (float, int)):
        np.random.seed(int(seed))
    # Frontend/legacy callers may still pass a stale non-dict (e.g. an old-schema list) for these
    # -- normalize once here so every len(...)>0 check downstream can't crash on `**a_list`.
    edge_wiggle = edge_wiggle if isinstance(edge_wiggle, dict) else {}
    ring_wiggle = ring_wiggle if isinstance(ring_wiggle, dict) else {}
    cut_wiggle = cut_wiggle if isinstance(cut_wiggle, dict) else {}
    # Captured before side_lengths gets padded with Nones below -- drives the unit-square fit
    # further down (see "3. Generate Vertices" section): only the fully-default, no-explicit-size
    # case (equiangular + nothing in side_lengths) gets auto-fit to a 1x1 bbox; an explicit
    # side_lengths (even partially specified) always keeps the user's own literal size intent.
    _fit_unit_square = equiangular and len(side_lengths) == 0
    center = (anchor_x * scale, anchor_y * scale)
    # ROADMAP (ngon cut-line UI mismatch, "recommended path (a)"): SmartShapeForm.tsx's cut-handle
    # overlay used to assume the cut axis spans a symmetric [-rTrue, rTrue] range around center, but
    # the real cut math below (`h_top = miny + cuts_list[i] * (maxy - miny)`) uses the pre-cut
    # polygon's OWN, possibly-asymmetric bbox. Stashed here (module-level, first-draft side channel
    # -- see smart_shape.py's build() and api.py's generate route for how this reaches the response)
    # so the frontend can replicate the exact same asymmetric formula instead of guessing a circle.
    _last_cut_meta.clear()
    levels = sorted(np.atleast_1d(rings).flatten().tolist(), reverse=True)
    # ROADMAP: outer ring is included by default; only suppressed when the caller explicitly
    # includes 1.0 in `rings` (an explicit check here, not the old accidental parity-drift from
    # a duplicate leading 1.0 -- that produced a degenerate 1.0-to-1.0 ring AND silently shifted
    # every other ring's solid/gap classification by one).
    if levels and levels[0] == 1.0:
        levels = levels[1:]
    r_points = [1.0] + levels + ([0.0] if not levels or levels[-1] > 0 else [])
    
    # 1. Resolve Angles and Side Lengths
    target_sum = (n - 2) * 180
    angles = (angles + [None] * n)[:n]
    side_lengths = (side_lengths + [None] * n)[:n]
    if equiangular:
        angles = [target_sum / n] * n
    else:
        known_sum = sum(a for a in angles if a is not None)
        undef_a = [i for i, a in enumerate(angles) if a is None]
        fill = (target_sum - known_sum) / len(undef_a) if undef_a else 0
        for i in undef_a: angles[i] = max(1.0, fill)
        s_total = sum(angles)
        angles = [a * target_sum / s_total for a in angles]
        
    if parallel and n % 2 == 0:
        half = n // 2
        for i in range(half):
            angles[i + half] = angles[i]
            if side_lengths[i] is not None: 
                side_lengths[i + half] = side_lengths[i]
            elif side_lengths[i + half] is not None: 
                side_lengths[i] = side_lengths[i + half]
                
    # 2. Solve Directions and Missing Sides
    world_dirs = [0.0]
    for i in range(n - 1):
        world_dirs.append(world_dirs[-1] + (180 - angles[(i + 1) % n]))
    undef_s = [i for i, s in enumerate(side_lengths) if s is None]
    if equilateral:
        # ROADMAP fix: toggling `equilateral` on with no side_lengths set changed the overall
        # scale of the shape -- this fallback used sin(pi/n) (~0.588 for n=5) when no explicit
        # side length exists, while the non-equilateral undefined-sides branch below settles on
        # 0.1 (a floored least-squares solve against an all-zero closure target -- the actual
        # tuned default base-length-as-a-fraction-of-scale, confirmed by the default n=4 square
        # coming out exactly 10x10 at scale=100, i.e. 0.1*100 per side). sin(pi/n) was ~5.9x too
        # large for n=5, reproduced directly: bbox grew from (8.1, 7.7) to (47.6, 45.2) purely
        # from toggling the checkbox. Use the same 0.1 default so toggling equilateral on/off
        # doesn't change the shape's size when no side length was explicitly configured.
        base = next((x for x in side_lengths if x is not None), 0.1)
        side_lengths = [base] * n
    elif undef_s:
        tx, ty = 0.0, 0.0
        for i in range(n):
            if i not in undef_s:
                tx += math.cos(math.radians(world_dirs[i])) * side_lengths[i]
                ty += math.sin(math.radians(world_dirs[i])) * side_lengths[i]
        # Need sum_{i in undef_s} L_i * unit_i == (-tx, -ty) for the polygon to actually close --
        # 2 equations, len(undef_s) unknowns, generally underdetermined for n > 2 free sides. The
        # old code collapsed this to a single uniform scalar (fill_val = gap/combined applied to
        # every undefined side identically), which only actually closes the polygon when the
        # undefined directions happen to be symmetric enough for a uniform length to work --
        # for an arbitrary custom `angles` list (the common case: angles given, side_lengths left
        # at their all-undefined default) this silently produced a NON-closing polygon, corrupting
        # the seam at the last vertex/vertex 0 (reported bug: "one angle is skipped making the
        # shape always irregular"). Solve the actual minimum-norm least-squares solution instead
        # (unique, well-defined, and exactly reduces to the old formula's intent for symmetric
        # cases) via the Moore-Penrose pseudoinverse.
        dirs_rad = [math.radians(world_dirs[i]) for i in undef_s]
        a_mat = np.array([[math.cos(d) for d in dirs_rad], [math.sin(d) for d in dirs_rad]])
        b_vec = np.array([-tx, -ty])
        solved = np.linalg.pinv(a_mat) @ b_vec
        for j, i in enumerate(undef_s):
            side_lengths[i] = max(0.1, float(solved[j]))
        
    # 3. Generate Vertices & Wiggle Logic (Vectorized Vertex Creation)
    if _fit_unit_square:
        # equiangular with no explicit side_lengths: rather than the old flat 0.1-of-scale
        # fallback (which made an octagon come out visibly bigger than a square at the same
        # `scale` -- bbox grew with n purely by accident), solve for the uniform side length that
        # makes the *actual* bbox (not just the circumradius, which only approximates it and drifts
        # with n/orientation) exactly 1x1 before the `scale` multiply. Two passes: build once at
        # side_length=1 to measure the real bbox, then rescale.
        w_rad_probe = np.radians(world_dirs)
        dx_probe = np.cos(w_rad_probe) * 1.0
        dy_probe = np.sin(w_rad_probe) * 1.0
        probe = np.zeros((n, 2))
        probe[1:, 0] = np.cumsum(dx_probe[:-1])
        probe[1:, 1] = np.cumsum(dy_probe[:-1])
        probe_span = probe.max(axis=0) - probe.min(axis=0)
        fit_side = 1.0 / max(float(probe_span[0]), float(probe_span[1]))
        side_lengths = [fit_side] * n
    s_arr = np.array(side_lengths) * scale
    w_rad = np.radians(world_dirs)
    
    dx_steps = np.cos(w_rad) * s_arr * scale_x
    dy_steps = np.sin(w_rad) * s_arr * scale_y
    
    pts_raw = np.zeros((n, 2))
    pts_raw[1:, 0] = np.cumsum(dx_steps[:-1])
    pts_raw[1:, 1] = np.cumsum(dy_steps[:-1])
    
    curr_center = (pts_raw.min(axis=0) + pts_raw.max(axis=0)) / 2
    pts = (pts_raw - curr_center) + np.array(center)
    
    if len(edge_wiggle) > 0:
        w_params = make_artistic_curve_param_variants(**edge_wiggle)(n)
        
        wild_edges = []
        straight_edges = []
        edges = [None] * n

        # 1. Schritt: Einmalig die Geometrie-Basen generieren (Maximale Performance)
        for i in range(n):
            p1 = pts[i]
            p2 = pts[(i + 1) % n]
            seg = [p1, p2]
            
            # Basen berechnen ('straightening' erfolgreich entfernt)
            edge_w = np.array(make_artistic_curve(seg, **w_params[i]))
            edge_s = np.array(make_artistic_curve(seg, **{**w_params[i], "amplitude": 0.0, "anchor_strictness": 1.0}))
            
            wild_edges.append(edge_w)
            straight_edges.append(edge_s)
            
            # Initialer Zustand (voll wackelig, t=0.0)
            edges[i] = edge_w

        t_factors = np.zeros(n)

        # 2. Schritt: Ultraschnelle Kollisions-Misch-Schleife
        max_iter = 20 if avoid_touch else 0
        for it in range(max_iter):
            colliding_indices = set()
            
            # Jede Kante gegen jede andere Kante prüfen (Kreuzungen finden)
            for i in range(n):
                for j in range(i + 1, n):
                    # Wenn es direkte Nachbarkanten sind, teilen sie sich eine Ecke.
                    # Wir ignorieren die Endpunkte beim Test, damit es an der gemeinsamen Ecke nicht zu Fehlalarmen kommt.
                    if j == (i + 1) % n or i == (j + 1) % n:
                        # Nachbarkanten: Schneiden sich, wenn sie sich abseits der gemeinsamen Ecke kreuzen
                        if LineString(edges[i][1:-1]).intersects(LineString(edges[j][1:-1])):
                            colliding_indices.add(i)
                            colliding_indices.add(j)
                    else:
                        # Nicht-Nachbarkanten: Dürfen sich überhaupt nicht berühren/schneiden
                        if LineString(edges[i]).intersects(LineString(edges[j])):
                            colliding_indices.add(i)
                            colliding_indices.add(j)
                            
            if not colliding_indices:
                break # Perfekt, keine Kante kreuzt eine andere!
                
            # t-Faktor berechnen basierend auf deinem Abklingverhalten (0.96**it)
            current_tame_value = (it + 1) / max_iter
            
            # NUR die exakt betroffenen Kanten linear zurück zur Geraden ziehen
            for i in colliding_indices:
                t_factors[i] = current_tame_value
                t = current_tame_value
                edge_w = wild_edges[i]
                edge_s = straight_edges[i]
                
                edges[i] = (1.0 - t) * edge_w + t * edge_s

        # 3. Schritt: Punkte nahtlos wieder für das Gesamtpolygon verketten
        # e[:-1] verhindert, dass der Endpunkt einer Kante doppelt gezählt wird (da er der Startpunkt der nächsten ist)
        pts = np.array([p for e in edges for p in e[:-1]])
    
    true_outer = Polygon(pts)
        # --- 3. CONCENTRIC RINGS LOGIC WITH ARTISTIC WIGGLE ---
    if len(levels) == 0 or (len(levels) == 1 and (1 <= levels[0] or levels[0] <= 0)):
        poly = true_outer
    else:
        (xmin, ymin), (xmax, ymax) = pts.min(axis=0), pts.max(axis=0)
        cpx = center[0] + (xmax - xmin) * concentric_offset_x
        cpy = center[1] + (ymax - ymin) * concentric_offset_y
        focus = np.array([cpx, cpy])
        
        # Precompute wild (fully wiggled) + straight (amplitude=0) vertex sets for every
        # radial level, then tame inner levels toward their straight form if they escape or
        # touch their outer neighbor -- same reactive taming loop circle_sectors.py uses for
        # its own ring_wiggle, generalized from circular arcs to n-gon edges.
        if len(ring_wiggle) > 0:
            w_params_rings = make_artistic_curve_param_variants(**ring_wiggle)(n)

        wild_level_coords = []
        straight_level_coords = []
        for i, s in enumerate(r_points):
            base_pts = s * (pts - focus) + focus
            if len(ring_wiggle) > 0 and s < 1.0:
                edges_w, edges_s = [], []
                for k in range(n):
                    pars = w_params_rings[k].copy()
                    if pars.get("seed") is not None:
                        pars["seed"] = pars["seed"] + (i * 100)
                    seg = (base_pts[k], base_pts[(k + 1) % n])
                    edges_w.append(make_artistic_curve(seg, **pars))
                    edges_s.append(make_artistic_curve(seg, **{**pars, "amplitude": 0.0, "anchor_strictness": 1.0}))
                w_coords = np.array([p for e in edges_w for p in e[:-1]])
                s_coords = np.array([p for e in edges_s for p in e[:-1]])
            else:
                w_coords = base_pts.copy()
                s_coords = base_pts.copy()
            wild_level_coords.append(w_coords)
            straight_level_coords.append(s_coords)

        t_factors_levels = np.zeros(len(r_points))
        max_iter = 20 if (avoid_touch and len(ring_wiggle) > 0) else 0
        for it in range(max_iter):
            intersections_found = False
            for i in range(len(r_points) - 1):
                poly_hi = Polygon(wild_level_coords[i])
                poly_lo = Polygon(wild_level_coords[i + 1])
                if not poly_hi.contains(poly_lo) or poly_hi.boundary.intersects(poly_lo.boundary):
                    intersections_found = True
                    current_tame_value = (it + 1) / max_iter
                    t_factors_levels[i + 1] = max(t_factors_levels[i + 1], current_tame_value)
                    t = t_factors_levels[i + 1]
                    wild_level_coords[i + 1] = (1.0 - t) * wild_level_coords[i + 1] + t * straight_level_coords[i + 1]
            if not intersections_found:
                break

        ring_geoms = []
        for i in range(len(r_points) - 1):
            if (i % 2 == 0) == ring_keep_first:
                band = make_valid(Polygon(wild_level_coords[i]))
                if r_points[i + 1] > 0:
                    band = band.difference(make_valid(Polygon(wild_level_coords[i + 1])))
                if not band.is_empty:
                    ring_geoms.append(band)

        poly = unary_union(ring_geoms) if ring_geoms else Polygon()
        if clip:
            poly = poly.intersection(true_outer)

    # --- 4. SLICING LOGIC WITH ARTISTIC CUT EDGES ---
    if cuts:
        cuts_list = sorted([cuts] if isinstance(cuts, (int, float)) else cuts, reverse=True)
        angles_list = cycle_list([cut_angles] if isinstance(cut_angles, (int, float)) else cut_angles, n=len(cuts_list))
        
        minx, miny, maxx, maxy = poly.bounds
        diag = math.sqrt((maxx-minx)**2 + (maxy-miny)**2) * 2
        _last_cut_meta.update(bbox=(minx, miny, maxx, maxy), center=center)
        from .smart_shape_helpers import cut_chords
        _last_cut_meta['chords'] = cut_chords(poly, center, [((miny + c * (maxy - miny)) - center[1], angles_list[k] + cut_axis) for k, c in enumerate(cuts_list)])
        
        if cuts_list[0] < 1.0: cuts_list.insert(0, 1.0)
        if cuts_list[-1] > 0.0: cuts_list.append(0.0)

        stripes = []
        # ROADMAP fix: this used to be `poly.centroid` -- for a shape with `rings` active and a
        # non-zero `concentric_offset`, `poly` (the ring-funneled result) has its own centroid
        # shifted toward the funnel point, NOT the shape's actual anchor -- confirmed directly
        # (anchor at (30,-20), poly.centroid at (28.48,-20) with concentric_offset_x=0.6). The
        # cut axis is meant to run through the shape's own anchor point (`center`), not wherever
        # the rings happen to be funneled toward.
        cut_pivot = center

        for i in range(len(cuts_list) - 1):
            if (i % 2 == 0) == keep_first:
                h_top = miny + cuts_list[i] * (maxy - miny)
                h_bottom = miny + cuts_list[i+1] * (maxy - miny)

                angle_top = angles_list[min(i, len(angles_list) - 1)]
                angle_bottom = angles_list[min(i + 1, len(angles_list) - 1)]
                
                # UPGRADE: Horizontale Trennlinien in zittrige Vektorketten aufbrechen
                if len(cut_wiggle) > 0:
                    # Wir spannen ein Liniensegment weit über das Polygon hinaus (-diag bis diag)
                    top_seg = [(-diag, h_top), (diag, h_top)]
                    bot_seg = [(-diag, h_bottom), (diag, h_bottom)]

                    pars_top = cut_wiggle.copy()
                    pars_bot = cut_wiggle.copy()
                    if pars_top.get("seed") is not None:
                        pars_top["seed"] = pars_top["seed"] + (i * 50)
                        pars_bot["seed"] = pars_bot["seed"] + (i * 50) + 25

                    top_w = np.array(make_artistic_curve(top_seg, **pars_top))
                    bot_w = np.array(make_artistic_curve(bot_seg, **pars_bot))
                    top_s = np.array(make_artistic_curve(top_seg, **{**pars_top, "amplitude": 0.0, "anchor_strictness": 1.0}))
                    bot_s = np.array(make_artistic_curve(bot_seg, **{**pars_bot, "amplitude": 0.0, "anchor_strictness": 1.0}))

                    current_top = top_w.copy()
                    current_bot = bot_w.copy()

                    # Reactive taming: prevent the top/bottom cut lines from crossing each other
                    # -- same pattern as circle_sectors.py's cut taming loop (apply_linear_cuts).
                    cut_max_iter = 20 if avoid_touch else 0
                    for cut_it in range(cut_max_iter):
                        if LineString(current_top).intersects(LineString(current_bot)):
                            t = (cut_it + 1) / cut_max_iter
                            current_top = (1.0 - t) * top_w + t * top_s
                            current_bot = (1.0 - t) * bot_w + t * bot_s
                        else:
                            break

                    # Boxen für die Schnitt-Halbräume aus den zittrigen Linien zusammensetzen
                    half_top = make_valid(Polygon(list(current_top) + [(diag, -diag), (-diag, -diag)]))
                    half_bottom = make_valid(Polygon([(-diag, diag), (diag, diag)] + list(current_bot)[::-1]))
                else:
                    # Klassischer, schnurgerader Fall
                    half_top = make_valid(Polygon([(-diag, h_top), (diag, h_top), (diag, -diag), (-diag, -diag)]))
                    half_bottom = make_valid(Polygon([(-diag, diag), (diag, diag), (diag, h_bottom), (-diag, h_bottom)]))
                
                # Rotationen der Schnitte (Dein Original-Konzept bleibt intakt)
                half_top = rotate(half_top, angle_top + cut_axis, origin=cut_pivot)
                half_bottom = rotate(half_bottom, angle_bottom + cut_axis, origin=cut_pivot)
                
                stripe = half_top.intersection(half_bottom)
                if not stripe.is_empty:
                    stripes.append(stripe)
                    
        if stripes:
            poly = poly.intersection(unary_union(stripes))
        else:
            poly = Polygon()

    if plot: 
        GeoSeries([poly]).plot(cmap="viridis", alpha=0.6)
    return poly


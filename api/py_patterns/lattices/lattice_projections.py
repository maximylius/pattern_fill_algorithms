"""
lattice_projections.py
======================
Functions to map Shapely geometries between arbitrary lattice cells.

Public API
----------
# geom -> UV  (normalise into the [0,1]^2 unit cell)
geom_to_uv_cartesian(geom, cell_polygon)
geom_to_uv_conformal(geom, cell_polygon)

# UV -> geom  (project unit-cell coordinates back to a target cell polygon)
uv_to_geom_cartesian(geom_uv, cell_polygon)
uv_to_geom_conformal(geom_uv, cell_polygon)

# Convenience end-to-end
transform_geom_cell_to_cell(geom, src_cell, dst_cell, proj_meth='cartesian')
"""

from __future__ import annotations
import numpy as np
from typing import Literal, Union
from shapely.geometry import Polygon, MultiPolygon
from shapely.ops import unary_union, transform as shp_transform
from shapely.affinity import scale as affine_scale, skew as affine_skew
from ..interpolate_poly import remove_collinear_points_np
GeomInput = Union[Polygon, MultiPolygon, list[Union[Polygon, MultiPolygon]]]


def apply_lattice_transforms(polys, scale_x=1.0, scale_y=1.0, skew_x=0.0, skew_y=0.0,
                              buffer=0.0, scale_origin='center', skew_origin='center'):
    """ROADMAP: lattice Transform group -- adds the pieces smart shapes' own Transform section
    has that lattices didn't (scale_x/scale_y, skew_x/skew_y, buffer), applied as a final
    post-hoc step over the flat list of already-built cell polygons, right before each
    generator's own return_type-specific reshaping. `rotation`/`anchor_x`/`anchor_y` stay each
    generator's own native params -- they already pivot correctly on the lattice's own center
    cell (rotation) or apply as a rigid final placement offset (anchor, fixed separately in
    api.py) -- only the missing knobs are added here, sharing shapely's own 'center'/'centroid'/
    (x,y) origin convention smart shapes' rotation_origin/scale_origin/skew_origin already use.
    Applied per-polygon (not on a unioned whole), so buffer/scale/skew act on each cell
    individually rather than merging touching cells into one blob."""
    if scale_x == 1 and scale_y == 1 and skew_x == 0 and skew_y == 0 and buffer == 0:
        return polys
    non_empty = [p for p in polys if p is not None and not p.is_empty]
    out = list(polys)
    if not non_empty:
        return out
    if skew_x != 0 or skew_y != 0 or scale_x != 1 or scale_y != 1:
        mp = MultiPolygon(non_empty)
        if skew_x != 0 or skew_y != 0:
            mp = affine_skew(mp, xs=skew_x, ys=skew_y, origin=skew_origin)
        if scale_x != 1 or scale_y != 1:
            mp = affine_scale(mp, xfact=scale_x, yfact=scale_y, origin=scale_origin)
        transformed = iter(mp.geoms)
        out = [(next(transformed) if (p is not None and not p.is_empty) else p) for p in polys]
    if buffer != 0:
        out = [(p.buffer(buffer) if (p is not None and not p.is_empty) else p) for p in out]
    return out

# --- 1. GLOBALE TRANSFORMATIONEN ---

# The curvature `warp_points` was last applied with (a lattice with `auto_curvature` computes it inside): read by the lattice builder, which holds a lock.
LAST_WARP_CURVATURE = [0.0]

def warp_points(pts, curvature):
    """
    Biegt flache Punkte auf einen Kreisbogen (Vektorisiert).
    pts: (N, 2) Array oder einzelner Punkt [x, y]
    """
    pts = np.atleast_2d(pts)
    if abs(curvature) < 1e-9: 
        return pts
    LAST_WARP_CURVATURE[0] = float(curvature)
    
    x, y = pts[:, 0], pts[:, 1]
    r_inv = 1 / curvature
    
    # Der x-Wert bestimmt den Winkel, der y-Wert den Radius-Offset
    angle = x * curvature
    radius = r_inv + y
    
    new_x = radius * np.sin(angle)
    new_y = radius * np.cos(angle) - r_inv
    return np.column_stack([new_x, new_y])

def rotate_points(pts, angle_rad, center=(0, 0)):
    """
    Rotiert Punkte um ein Zentrum (Vektorisiert).
    """
    pts = np.atleast_2d(pts)
    if abs(angle_rad) < 1e-9: 
        return pts
        
    c, s = np.cos(angle_rad), np.sin(angle_rad)
    rot_mat = np.array([[c, -s], [s, c]])
    
    # Verschieben -> Rotieren -> Zurückverschieben
    return (pts - center) @ rot_mat.T + center

def invert_warp(pts_world, curvature):
    """
    Hebt die Biegung auf (Welt-Raum -> Flacher Raum).
    """
    pts_world = np.atleast_2d(pts_world)
    if abs(curvature) < 1e-9: 
        return pts_world
        
    x, y = pts_world[:, 0], pts_world[:, 1]
    r_inv = 1 / curvature
    
    # Radius und Winkel aus kartesischen Koordinaten zurückrechnen
    # Wir addieren r_inv auf y, da das Zentrum des Kreises bei (0, -r_inv) liegt
    radius = np.sqrt(x**2 + (y + r_inv)**2)
    angle = np.arctan2(x, y + r_inv)
    
    return np.column_stack([angle / curvature, radius - r_inv])


import numpy as np

def _normalize_order(coords):
    """
    Sorts coordinates to a standard CCW order starting at the bottom-left.
    Matches Polygon([(0,0), (1,0), (1,1), (0,1)]) behavior.
    """
    center = np.mean(coords, axis=0)
    # Calculate angles relative to center
    angles = np.arctan2(coords[:, 1] - center[1], coords[:, 0] - center[0])
    
    # Bottom-left in a unit square is at 225 degrees (-3*pi/4)
    # Shifting by 3*pi/4 aligns the bottom-left point to 0 for sorting
    sort_idx = np.argsort((angles + 3 * np.pi / 4) % (2 * np.pi))
    return coords[sort_idx]

def get_uv_homography(pts_flat:np.ndarray, vertices:np.ndarray, preserve_rot: bool = False, clip: bool = False):
    """World -> UV via Projective Transformation (Best for Quads)."""
    
    if not preserve_rot:
        vertices = _normalize_order(vertices)

    # Standard UV targets (BL, BR, TR, TL)
    dst = np.array([[0,0], [1,0], [1,1], [0,1]], dtype=np.float64)
    
    A = []
    for i in range(4):
        x, y, u, v = vertices[i,0], vertices[i,1], dst[i,0], dst[i,1]
        A.append([-x, -y, -1, 0, 0, 0, x*u, y*u, u])
        A.append([0, 0, 0, -x, -y, -1, x*v, y*v, v])
    
    _, _, V = np.linalg.svd(np.array(A))
    H = V[-1].reshape(3, 3)
    
    pts_hom = np.column_stack([pts_flat, np.ones(len(pts_flat))])
    res_hom = pts_hom @ H.T
    uv = res_hom[:, :2] / res_hom[:, 2:3]
    
    return np.clip(uv, 0, 1) if clip else uv

def get_uv_radial(pts_flat:np.ndarray, vertices:np.ndarray, preserve_rot: bool = False, clip: bool = False):
    """World -> UV via Radial distance (Modular angles for consistency)."""
    center = np.mean(vertices, axis=0)
    d_pts = pts_flat - center
    dist = np.linalg.norm(d_pts, axis=1)
    angles = np.arctan2(d_pts[:, 1], d_pts[:, 0])
    
    f_rel = vertices - center
    f_angles = np.arctan2(f_rel[:, 1], f_rel[:, 0])
    
    if not preserve_rot:
        # Re-sort vertices to standard order
        vertices = _normalize_order(vertices)
        f_rel = vertices - center
        f_angles = np.arctan2(f_rel[:, 1], f_rel[:, 0])

    num_sides = len(vertices)
    uv_res = np.empty_like(pts_flat)
    
    for i in range(num_sides):
        a_start, a_end = f_angles[i], f_angles[(i + 1) % num_sides]
        diff_total = (a_end - a_start + np.pi) % (2 * np.pi) - np.pi
        diff_pts = (angles - a_start + np.pi) % (2 * np.pi) - np.pi
        
        mask = (diff_pts >= 0) & (diff_pts < diff_total + 1e-10) if diff_total > 0 else \
               (diff_pts <= 0) & (diff_pts > diff_total - 1e-10)
        
        if not np.any(mask): continue
        
        rel_a = diff_pts[mask] / diff_total
        r1, r2 = np.linalg.norm(vertices[i] - center), np.linalg.norm(vertices[(i + 1) % num_sides] - center)
        norm_r = (dist[mask] / ((1 - rel_a) * r1 + rel_a * r2)) * 0.5
        
        uv_res[mask, 0] = 0.5 + norm_r * np.cos(angles[mask])
        uv_res[mask, 1] = 0.5 + norm_r * np.sin(angles[mask])
        
    return np.clip(uv_res, 0, 1) if clip else uv_res

def get_uv_mvc(pts_flat:np.ndarray, vertices:np.ndarray, preserve_rot: bool = False, clip: bool = False):
    """World -> UV via Mean Value Coordinates (Handles concave/L-shapes)."""
    if not preserve_rot:
        vertices = _normalize_order(vertices)
    
    # Map vertices to 0-1 UV space based on their own bounding box
    v_min, v_max = vertices.min(axis=0), vertices.max(axis=0)
    uv_targets = (vertices - v_min) / np.where((v_max - v_min) == 0, 1, v_max - v_min)

    n_p, n_v = len(pts_flat), len(vertices)
    weights = np.zeros((n_p, n_v))
    d = vertices[None, :, :] - pts_flat[:, None, :]
    r = np.linalg.norm(d, axis=2)
    r = np.where(r < 1e-9, 1e-9, r)
    
    for i in range(n_v):
        i_prev, i_next = (i - 1) % n_v, (i + 1) % n_v
        def get_alpha(idx1, idx2):
            dot = np.sum(d[:, idx1, :] * d[:, idx2, :], axis=1)
            return np.arccos(np.clip(dot / (r[:, idx1] * r[:, idx2]), -1, 1))

        alpha_prev, alpha_next = get_alpha(i_prev, i), get_alpha(i, i_next)
        weights[:, i] = (np.tan(alpha_prev/2) + np.tan(alpha_next/2)) / r[:, i]

    sum_w = np.sum(weights, axis=1)[:, None]
    weights /= np.where(np.abs(sum_w) < 1e-9, 1e-9, sum_w)
    uv = weights @ uv_targets
    
    return np.clip(uv, 0, 1) if clip else uv
def get_safe_bounds(vertices: np.ndarray, eps: float = 1e-12):
    """Berechnet mins und spans, wobei flache Achsen minimal erweitert werden."""
    mins, maxs = vertices.min(axis=0), vertices.max(axis=0)
    spans = maxs - mins
    # Finde Achsen, die flach sind (span == 0)
    is_flat = spans <= 0
    # Erweitere nur die flachen Achsen minimal
    mins[is_flat] -= eps
    maxs[is_flat] += eps
    spans = maxs - mins
    
    return mins, spans

def get_uv_bounds(pts_flat:np.ndarray, vertices:np.ndarray, preserve_rot: bool = False, clip: bool = False, angle: float = 0.0, conserve:bool=True):
    mins, spans = get_safe_bounds(vertices)
    if conserve:
        max_span = np.max(spans)
        safe_max_span = max_span if max_span > 0 else 1.0
        uv = (pts_flat - mins) / spans
        offset = (1.0 - (spans / safe_max_span)) / 2.0
        uv += offset
        
    else:    
        # Zentriere die UVs optional, falls das Hexagon nicht quadratisch ist
        uv = (pts_flat - mins) / safe_max_span
    
    return np.clip(uv, 0, 1) if clip else uv 


import numpy as np

def map_uv_to_world_homography(uv:np.ndarray, vertices:np.ndarray):
    """Projective transformation for quadrilaterals (m=4)."""
    # Standard UV reference corners (matching our _normalize_order)
    src = np.array([[0,0], [1,0], [1,1], [0,1]], dtype=np.float64)
    
    # Solve for H (UV -> World)
    A = []
    for i in range(4):
        u, v, x, y = src[i, 0], src[i, 1], vertices[i, 0], vertices[i, 1]
        A.append([-u, -v, -1, 0, 0, 0, u*x, v*x, x])
        A.append([0, 0, 0, -u, -v, -1, u*y, v*y, y])
    
    _, _, V = np.linalg.svd(np.array(A))
    H = V[-1].reshape(3, 3)
    
    # Transform
    uv_hom = np.column_stack([uv, np.ones(len(uv))])
    world_hom = uv_hom @ H.T
    return world_hom[:, :2] / world_hom[:, 2:3]

def map_uv_to_world_generic(uv:np.ndarray, vertices:np.ndarray):
    """Generic bounding-box based remapping for N-gons and concave shapes."""
    v_min = vertices.min(axis=0)
    v_max = vertices.max(axis=0)
    size = v_max - v_min
    
    # Safe division: handle zero-width/height cases
    size = np.where(size == 0, 1e-9, size)
    
    # Forward map: UV (0..1) -> World (min..max)
    return v_min + uv * size

def map_uv_to_world_radial(uv: np.ndarray, vertices: np.ndarray):
    """Exact inverse of `get_uv_radial` (vertices in the order given, as `geom_to_uv` calls it): the UV offset from (0.5, 0.5) is isotropic,
    its length is half the distance from the cell centre relative to the cell's radius at that angle (interpolated between the two vertices
    of the sector, exactly as the forward map does). Without this inverse the radial forward map was undone by a bounding-box stretch, which
    is not isotropic for e.g. a hexagon (wider than high): the face element came out squashed, and a rotation in UV space (wallpaper groups
    p3, p6, ...) was no rigid rotation in the cell."""
    center = np.mean(vertices, axis=0)
    d = uv - 0.5
    ang = np.arctan2(d[:, 1], d[:, 0])
    rho = np.linalg.norm(d, axis=1)

    f_rel = vertices - center
    f_angles = np.arctan2(f_rel[:, 1], f_rel[:, 0])
    n = len(vertices)
    out = np.empty_like(uv)
    handled = np.zeros(len(uv), dtype=bool)
    for i in range(n):
        a_start, a_end = f_angles[i], f_angles[(i + 1) % n]
        diff_total = (a_end - a_start + np.pi) % (2 * np.pi) - np.pi
        diff_pts = (ang - a_start + np.pi) % (2 * np.pi) - np.pi
        mask = ((diff_pts >= 0) & (diff_pts < diff_total + 1e-10)) if diff_total > 0 else ((diff_pts <= 0) & (diff_pts > diff_total - 1e-10))
        mask &= ~handled
        if not np.any(mask):
            continue
        rel_a = diff_pts[mask] / diff_total
        r1, r2 = np.linalg.norm(vertices[i] - center), np.linalg.norm(vertices[(i + 1) % n] - center)
        dist = 2.0 * rho[mask] * ((1 - rel_a) * r1 + rel_a * r2)
        out[mask, 0] = center[0] + dist * np.cos(ang[mask])
        out[mask, 1] = center[1] + dist * np.sin(ang[mask])
        handled |= mask
    if not np.all(handled):  # on a sector border by rounding: fall back to the centre
        out[~handled] = center
    return out


def map_uv_to_world(uv:np.ndarray, vertices:np.ndarray, proj_meth:str='auto'):
    """
    Main Dispatcher for UV -> World transformation.
    uv: np.array (n, 2)
    vertices: np.array (m, 2)
    """
    m = len(vertices)
    
    if m == 4 and proj_meth in ['auto', 'homography']:
        return map_uv_to_world_homography(uv, vertices)
    else:
        # Radial and MVC logic inherently map to the shape's bbox in our UV functions
        return map_uv_to_world_generic(uv, vertices)

def map_uv_to_bounds(uv:np.ndarray, vertices:np.ndarray):
    """Fallback World -> UV by mapping to bounding box."""
    mins, spans = get_safe_bounds(vertices)
    max_span = np.max(spans)
    safe_max_span = max_span if max_span > 0 else 1.0
    
    # 1. Den UV-Offset wieder abziehen
    offset = (1.0 - (spans / safe_max_span)) / 2.0
    world = mins + (uv - offset) * safe_max_span
    return world

def transform_to_cell(points, target_params, origin_params=None, preserve_rot=False, clip=False, proj_meth: Literal['auto', 'homography', 'radial', 'mvc', 'bounds']='auto'):
    """
    Holistische Transformation für alle Gittertypen (Quad, Hex, etc.).
    
    points: (N, 2) Array (UV oder Welt-Koordinaten)
    target_params: Parameter der Zielzelle [x1, y1, ..., xn, yn, curvature]
    origin_params: (Optional) Parameter der Ursprungszelle für Reprojektion
    preserve_rot: Wenn True, wird die Orientierung des Inhalts an der Zelle ausgerichtet
    """
    points = np.atleast_2d(points)
    target_params
    # --- 1. NORMALISIERUNG IN DEN UV-RAUM (0-1) ---
    if origin_params is not None:
        curv_orig = origin_params[-1]
        # Welt -> Flach
        pts_flat = invert_warp(points, curv_orig)
        # Flach -> UV
        # Was hardcoded to [:8] (= exactly 4 vertices), silently truncating any origin cell with
        # more than 4 vertices to just its first 4 -- e.g. a hexagon origin (13 params: 6 verts +
        # curvature) lost 2 of its 6 vertices here, corrupting the encode step for every non-quad
        # origin cell. `target_params` a few lines below already uses the correct `[:-1]` (all
        # coords except the trailing curvature value) -- this now matches that convention.
        vertices = origin_params[:-1].reshape(-1, 2).astype(np.float64)

        if len(origin_params) == 9 or proj_meth == 'homography' or proj_meth == 'auto':
            points_uv = get_uv_homography(pts_flat, vertices, preserve_rot=preserve_rot, clip=clip)
        elif proj_meth == 'mvc':
            points_uv = get_uv_mvc(pts_flat, vertices, preserve_rot=preserve_rot, clip=clip)
        elif proj_meth == 'bounds':
            points_uv = map_uv_to_bounds(pts_flat, vertices)
        else:
            points_uv = get_uv_radial(pts_flat, vertices, preserve_rot=preserve_rot, clip=clip)
    else:
        points_uv = points

    # --- 2. OPTIONAL: ROTATION IM UV-RAUM ANPASSEN ---
    if preserve_rot:
        f_coords = target_params[:-1].reshape(-1, 2)
        # Winkel der Basis-Kante (Punkt 0 zu Punkt 1) berechnen
        edge_vec = f_coords[1] - f_coords[0]
        angle = np.arctan2(edge_vec[1], edge_vec[0])
        
        c, s = np.cos(angle), np.sin(angle)
        rot_mat = np.array([[c, -s], [s, c]])
        # Rotation um das UV-Zentrum (0.5, 0.5)
        points_uv = (points_uv - 0.5) @ rot_mat.T + 0.5

    # --- 3. UV -> ZIEL-WELT (FLACH) ---
    L_target = len(target_params)
    curv_target = target_params[-1]
    f_target = target_params[:-1].reshape(-1, 2)
    
    u, v = points_uv[:, 0], points_uv[:, 1]

    if L_target == 9:
        # BUG FIX (ROADMAP #25, "lattice reprojection mismatch"): this used to ALWAYS bilinear-
        # decode a quad target regardless of `proj_meth`, while the ENCODE step above (World->UV,
        # line ~334) already dispatches on `proj_meth` and defaults to the projective homography
        # (`get_uv_homography`) for 'auto'/'homography'. Projective and bilinear parameterizations
        # of a quad only agree at the four corners/edges, diverging in the interior for any
        # non-parallelogram cell -- confirmed as the actual source of the reported reprojection
        # mismatch. Fixed by making the decode side dispatch on `proj_meth` too, via the ALREADY-
        # CORRECT `map_uv_to_world_homography` (the true algebraic inverse of `get_uv_homography`,
        # already used elsewhere by `map_uv_to_world`/`transform_geom_cell_to_cell` for exactly
        # this) whenever the encode side would have used homography -- i.e. 'auto'/'homography',
        # which is also the default, so this is encode/decode-consistent for the common case with
        # no caller changes needed. 'mvc' has no implemented decode inverse (`get_uv_mvc` has no
        # counterpart) so it still falls back to bilinear here, same as before this fix -- not a
        # regression, since bilinear was already the only decode path available for it.
        if proj_meth in ('auto', 'homography'):
            p_flat = map_uv_to_world_homography(points_uv, f_target)
        else:
            f = f_target
            p_bot = f[0] * (1-u)[:, None] + f[1] * u[:, None]
            p_top = f[3] * (1-u)[:, None] + f[2] * u[:, None]
            p_flat = p_bot * (1-v)[:, None] + p_top * v[:, None]
    else:
        # Radiales Mapping für n-Ecke -- must mirror get_uv_radial's own per-vertex angular
        # segments exactly, not a uniform 2*pi/num_sides division. A uniform division silently
        # assumes every vertex sits evenly spaced around the center; get_uv_radial's forward
        # encode uses each vertex's REAL angle instead, so for any polygon that isn't perfectly
        # regular the two diverged -- confirmed empirically (up to full-shape-scale error
        # round-tripping an irregular quad through proj_meth='radial'). This block now uses the
        # same a_start/a_end/diff_total/diff_pts scheme get_uv_radial uses, so encode/decode are
        # true inverses of each other for any vertex layout.
        f_use = f_target if preserve_rot else _normalize_order(f_target)
        center = np.mean(f_use, axis=0)
        f_rel = f_use - center
        f_angles = np.arctan2(f_rel[:, 1], f_rel[:, 0])

        du, dv = u - 0.5, v - 0.5
        dist = np.sqrt(du**2 + dv**2) * 2
        angle = np.arctan2(dv, du)

        num_sides = len(f_use)
        p_flat = np.zeros_like(points_uv)
        for i in range(num_sides):
            a_start, a_end = f_angles[i], f_angles[(i + 1) % num_sides]
            diff_total = (a_end - a_start + np.pi) % (2 * np.pi) - np.pi
            diff_pts = (angle - a_start + np.pi) % (2 * np.pi) - np.pi

            mask = (diff_pts >= 0) & (diff_pts < diff_total + 1e-10) if diff_total > 0 else \
                   (diff_pts <= 0) & (diff_pts > diff_total - 1e-10)
            if not np.any(mask): continue

            alpha = diff_pts[mask] / diff_total
            edge_pt = (1 - alpha)[:, None] * f_use[i] + alpha[:, None] * f_use[(i + 1) % num_sides]
            p_flat[mask] = (1 - dist[mask])[:, None] * center + dist[mask][:, None] * edge_pt

    # --- 4. FINALES WARPING (BIEGUNG) ---
    # Nutzt die vektorisierte warp_points von oben
    return warp_points(p_flat, curv_target)

# --- 4. HELPER: CENTROIDS ---
def get_lattice_centroids(params):
    """Gibt die Mittelpunkte aller Zellen zurück."""
    mid_uv = np.array([[0.5, 0.5]])
    return np.array([transform_to_cell(mid_uv, p)[0] for p in params])

def permute_lattice_vertices(grid_nodes, iterations, weight_range, nrows, ncols):
    for _ in range(iterations):
        # Zufallswerte für alle inneren Knoten gleichzeitig
        a = np.random.uniform(*weight_range, size=(nrows-1, ncols-1, 1))
        b = np.random.uniform(*weight_range, size=(nrows-1, ncols-1, 1))
        
        # Vektorisierte Mittelwertbildung (Slicing)
        h_interp = grid_nodes[1:-1, :-2] * a + grid_nodes[1:-1, 2:] * (1 - a)
        v_interp = grid_nodes[:-2, 1:-1] * b + grid_nodes[2:, 1:-1] * (1 - b)
        
        grid_nodes[1:-1, 1:-1] = (h_interp + v_interp) / 2
    return grid_nodes

# --- SHADING & WIGGLE ---

def get_shading_progress(r, c, nrows, ncols, stype, origin, repeat):
    # Schutz vor Division durch Null
    if abs(repeat) < 1e-9: return 0.0
    
    # Koordinaten relativ zum Ursprung (origin ist Tuple)
    r_rel, c_rel = r - origin[0], c - origin[1]
    
    if stype == 'radial':
        dist = np.sqrt(r_rel**2 + c_rel**2)
        # repeat = Radius eines vollen Zyklus in Zellen-Einheiten
        return (dist / repeat) % 1.0
    
    else:
        angle_rad = np.radians(stype)
        # Projektion auf den Richtungsvektor
        proj = c_rel * np.cos(angle_rad) + r_rel * np.sin(angle_rad)
        
        # repeat = Anzahl der Zellen für einen vollen Zyklus
        # Jetzt bedeutet repeat=10: Alle 10 Spalten/Zeilen ein voller Verlauf
        return (proj / repeat) % 1.0



# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------

def _exterior_coords(poly: Polygon | MultiPolygon) -> np.ndarray:
    """Closed ring as (N+1, 2) array.

    Lattice cells are expected to be a single Polygon, but some lattice
    generators (e.g. cairo/hex) can hand back a MultiPolygon when a union
    leaves a sliver gap — fall back to the largest-area part so projection
    doesn't crash on `.exterior` not existing.
    """
    if isinstance(poly, MultiPolygon):
        poly = max(poly.geoms, key=lambda p: p.area)
    return np.array(poly.exterior.coords)


def _collect_coords(geom: Polygon | MultiPolygon) -> list[np.ndarray]:
    """Return list of (N,2) coord arrays for every ring (exterior + holes)."""
    rings: list[np.ndarray] = []
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else [geom]
    for p in polys:
        rings.append(np.array(p.exterior.coords))
        for hole in p.interiors:
            rings.append(np.array(hole.coords))
    return rings


def _rebuild(transformed_rings: list[np.ndarray],
             geom: Polygon | MultiPolygon) -> Polygon | MultiPolygon:
    """Reassemble rings back into the same Polygon / MultiPolygon topology."""
    polys = list(geom.geoms) if isinstance(geom, MultiPolygon) else [geom]
    idx = 0
    out_polys = []
    for p in polys:
        ext = transformed_rings[idx]; idx += 1
        holes = []
        for _ in p.interiors:
            holes.append(transformed_rings[idx]); idx += 1
        try:
            q = Polygon(ext, holes)
            q = q if q.is_valid else q.buffer(0)
            if not q.is_empty:
                out_polys.append(q)
        except Exception:
            pass
    if not out_polys:
        return Polygon()
    return out_polys[0] if len(out_polys) == 1 else unary_union(out_polys)


def _flatten(geom_input: GeomInput) -> list[Polygon | MultiPolygon]:
    if isinstance(geom_input, (Polygon, MultiPolygon)):
        return [geom_input]
    return list(geom_input)


# ---------------------------------------------------------------------------
# Dispatch: points and geometry
# ---------------------------------------------------------------------------

def _transform_pts(pts: np.ndarray, vertices: Polygon, *,
                   direction: Literal['to_uv', 'from_uv'],
                   proj_meth: Literal['auto', 'homography', 'radial', 'mvc', 'bounds']='auto',
                   preserve_rot:bool=True,
                   clip:bool=False
                   ) -> np.ndarray:
    # Map methods to functions
    mapping = {
        'radial': get_uv_radial if direction == 'to_uv' else map_uv_to_world_radial,
        'mvc': get_uv_mvc if direction == 'to_uv' else map_uv_to_world_generic,
        'homography': get_uv_homography if direction == 'to_uv' else map_uv_to_world_homography,
        'auto': get_uv_homography if direction == 'to_uv' else map_uv_to_world_homography,
        'bounds': get_uv_bounds if direction == 'to_uv' else map_uv_to_bounds,
    }

    # 1. Determine fallback for non-quads or unknown methods
    fallback = get_uv_mvc if direction == 'to_uv' else map_uv_to_world_generic
    if len(vertices) != 4:
        # Force a stable proj_meth for non-quads (MVC or Radial)
        selected_method = mapping.get(proj_meth, fallback)
        if selected_method == get_uv_homography:
            selected_method = get_uv_radial
        elif selected_method == map_uv_to_world_homography:
            selected_method = map_uv_to_world_radial  # inverse of the radial forward map above
    else:
        selected_method = mapping.get(proj_meth, fallback)
    if direction == 'to_uv':
        return selected_method(pts, vertices, preserve_rot=preserve_rot, clip=clip)
    else:
        return selected_method(pts, vertices)


def _remove_duplicate_coords(coords):
    if len(coords) < 2:
        return coords

    # 1. Maske für aufeinanderfolgende Duplikate (Vektorisiert)
    # np.not_equal + any ist schneller als !=
    mask = np.empty(len(coords), dtype=bool)
    mask[0] = True
    np.any(coords[1:] != coords[:-1], axis=1, out=mask[1:])
    
    # Filtern
    clean = coords[mask]
    
    # 2. Vergleich Start vs. Ende (nur wenn nötig)
    if len(clean) > 1 and np.array_equal(clean[0], clean[-1]):
        return clean[:-1]
        
    return clean

def _apply_to_geom(geom: Polygon | MultiPolygon, vertices: np.ndarray, *,
                   direction: Literal['to_uv', 'from_uv'],
                   proj_meth: Literal['auto', 'homography', 'radial', 'mvc', 'bounds']='auto',
                   preserve_rot:bool=True,
                   clip:bool=False,
                   ) -> Polygon | MultiPolygon:
    
    rings = _collect_coords(geom)
    out   = [_transform_pts(
        _remove_duplicate_coords(r), 
        vertices, 
        direction=direction, 
        proj_meth=proj_meth, preserve_rot=preserve_rot, clip=clip,
        ) for r in rings]
    return _rebuild(out, geom)


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------


def geom_to_uv(
        geom: GeomInput, 
        cell: Polygon, 
        proj_meth: Literal['auto', 'homography', 'radial', 'mvc', 'bounds']='auto',
        preserve_rot:bool=True,
        clip:bool=False,
    )->Union[Polygon, MultiPolygon, list[Union[Polygon, MultiPolygon]]]:
    """Map geometry from cell space to [0,1]^2 via bilinear/barycentric stretch."""
    items = _flatten(geom)
    vertices = _remove_duplicate_coords(remove_collinear_points_np(_exterior_coords(cell)))
    # print("type(vertices)",type(vertices),len(vertices),flush=True)
    results = [_apply_to_geom(g, vertices, direction='to_uv',
        proj_meth=proj_meth, preserve_rot=preserve_rot, clip=clip,
        ) for g in items]
    return results[0] if len(results) == 1 else results

def uv_to_geom(geom_uv: GeomInput, cell: Polygon,
        proj_meth: Literal['auto', 'homography', 'radial', 'mvc', 'bounds']='auto',)->Union[Polygon, MultiPolygon, list[Union[Polygon, MultiPolygon]]]:
    """Map geometry from uv space to cell with selected proj_meth"""

    items = _flatten(geom_uv)
    vertices = _remove_duplicate_coords(remove_collinear_points_np(_exterior_coords(cell)))
    # print("type(vertices)",type(vertices),len(vertices),flush=True)
    results = [_apply_to_geom(g, vertices, direction='from_uv', 
        proj_meth=proj_meth
        ) for g in items]
    return results[0] if len(results) == 1 else results
from .std_lattice import create_lattice_params,transform_to_cell, rotate_point, warp_point
from .trgl_lattice import create_trgl_lattice_params, transform_to_triangle_cell
from .hex_lattice import create_hex_lattice_params, transform_to_hex_cell
from .octa_sq_lattice import create_octa_sq_lattice_params, transform_to_octosquare_cell
from .kairo_lattice import create_kairo_lattice_params, transform_to_pentagon_cell

import numpy as np

# --- 1. GLOBALE TRANSFORMATIONEN ---

def invert_warp(pts_world, curvature):
    """Hebt die globale Biegung (Warp) auf (Welt -> Flach)."""
    if abs(curvature) < 1e-9: return pts_world
    x, y = pts_world[:, 0], pts_world[:, 1]
    r_y = 1 / curvature
    radius = np.sqrt(x**2 + (y + r_y)**2)
    angle = np.arctan2(x, y + r_y)
    return np.column_stack([angle / curvature, radius - r_y])

# --- 2. INVERSE TRANSFORMATIONEN (Welt -> UV) ---
def get_uv_bilinear(pts_flat, f_coords):
    """Welt (Flach) -> UV für Vierecke via Newton-Iteration."""
    f = f_coords.reshape(4, 2)
    # A=BL, B=BR-BL, C=TL-BL, D=BL-BR+TR-TL
    A, B, C, D = f[0], f[1]-f[0], f[3]-f[0], f[0]-f[1]+f[2]-f[3]
    uv = np.full_like(pts_flat, 0.5)
    for _ in range(3): # Konvergiert extrem schnell
        u, v = uv[:, 0], uv[:, 1]
        res = A + np.outer(u, B) + np.outer(v, C) + np.outer(u*v, D) - pts_flat
        fu, fv = B + np.outer(v, D), C + np.outer(u, D)
        det = fu[:, 0] * fv[:, 1] - fu[:, 1] * fv[:, 0]
        uv[:, 0] -= (res[:, 0] * fv[:, 1] - res[:, 1] * fv[:, 0]) / det
        uv[:, 1] -= (fu[:, 0] * res[:, 1] - fu[:, 1] * res[:, 0]) / det
    return np.clip(uv, 0, 1)

def get_uv_radial(pts_flat, p_coords):
    """Welt (Flach) -> UV für n-Ecke (Hex, Pentagon, Triangle)."""
    f = p_coords.reshape(-1, 2)
    center = np.mean(f, axis=0)
    d_pts = pts_flat - center
    dist = np.linalg.norm(d_pts, axis=1)
    angles = (np.arctan2(d_pts[:, 1], d_pts[:, 0]) + 2*np.pi) % (2*np.pi)
    
    num_sides = len(f)
    seg_size = 2 * np.pi / num_sides
    seg_idx = (angles // seg_size).astype(int)
    
    uv_res = np.empty_like(pts_flat)
    for i in range(num_sides):
        mask = (seg_idx == i)
        if not np.any(mask): continue
        # Max-Radius an Kante finden (Linear-Interp zwischen Ecken)
        rel_a = (angles[mask] % seg_size) / seg_size
        r1, r2 = np.linalg.norm(f[i]-center), np.linalg.norm(f[(i+1)%num_sides]-center)
        norm_r = (dist[mask] / ((1-rel_a)*r1 + rel_a*r2)) * 0.5
        uv_res[mask, 0] = 0.5 + norm_r * np.cos(angles[mask])
        uv_res[mask, 1] = 0.5 + norm_r * np.sin(angles[mask])
    return np.clip(uv_res, 0, 1)

# --- 3. UNIVERSELLE REPROJEKTION ---
def transform_to_cell(points, target_params, origin_params=None):
    """Projiziert Punkte (UV oder Welt) in eine Zielzelle aller Gittertypen."""
    points = np.atleast_2d(points)
    
    # SCHRITT 1: Punkte in UV-Raum (0-1) normalisieren
    if origin_params is not None:
        pts_flat = invert_warp(points, origin_params[-1])
        L = len(origin_params)
        if L == 9: points_uv = get_uv_bilinear(pts_flat, origin_params[:8])
        else:      points_uv = get_uv_radial(pts_flat, origin_params[:-1])
    else:
        points_uv = points

    # SCHRITT 2: UV -> Ziel-Welt
    L_target = len(target_params)
    curv = target_params[-1]
    f = target_params[:-1].reshape(-1, 2)
    center = np.mean(f, axis=0)
    num_sides = len(f)
    
    u, v = points_uv[:, 0], points_uv[:, 1]
    du, dv = u - 0.5, v - 0.5
    dist = np.sqrt(du**2 + dv**2) * 2
    angle = (np.arctan2(dv, du) + 2*np.pi) % (2*np.pi)
    
    # Radiale Transformation (funktioniert für fast alle Typen außer Quad)
    if L_target != 9:
        seg_size = 2 * np.pi / num_sides
        s_idx = (angle // seg_size).astype(int)
        p_flat = np.zeros_like(points_uv)
        for i in range(num_sides):
            m = (s_idx == i)
            if not np.any(m): continue
            alpha = (angle[m] % seg_size) / seg_size
            edge_pt = (1-alpha)[:,None] * f[i] + alpha[:,None] * f[(i+1)%num_sides]
            p_flat[m] = (1-dist[m])[:,None] * center + dist[m][:,None] * edge_pt
    else:
        # Spezielle Bilineare Transformation für Quads
        p_bot = f[0] * (1-u)[:,None] + f[1] * u[:,None]
        p_top = f[3] * (1-u)[:,None] + f[2] * u[:,None]
        p_flat = p_bot * (1-v)[:,None] + p_top * v[:,None]

    return warp_point(p_flat, curv)

# --- 4. HELPER: CENTROIDS ---
def get_lattice_centroids(params):
    """Gibt die Mittelpunkte aller Zellen zurück."""
    mid_uv = np.array([[0.5, 0.5]])
    return np.array([transform_to_cell(mid_uv, p)[0] for p in params])



    



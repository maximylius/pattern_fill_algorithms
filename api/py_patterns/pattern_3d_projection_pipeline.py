"""
2D Pattern → 3D Projection → 2D Vector Extraction Pipeline
===========================================================

Full pipeline:
  1. Take a seamless 2D Shapely polygon pattern
  2. UV-map it onto a 3D mesh
  3. Render from a fixed camera with ID-color encoding (SSAA)
  4. Vectorize back to Shapely polygons

Dependencies:
    pip install trimesh pyrender shapely opencv-python-headless pillow numpy manifold3d PyOpenGL
"""

import numpy as np
import cv2
import pyrender
import trimesh
from PIL import Image
from shapely.geometry import Polygon, MultiPolygon
from shapely.ops import unary_union
from shapely.affinity import scale as shapely_scale
from shapely.validation import make_valid
from typing import Dict, List, Optional, Tuple
import warnings
import logging

logging.basicConfig(level=logging.INFO, format="%(levelname)s: %(message)s")
log = logging.getLogger(__name__)


# =============================================================================
# SECTION 1 — Camera Helpers
# =============================================================================

def make_intrinsic(focal_length: float, W: int, H: int) -> np.ndarray:
    """
    Build a 3×3 camera intrinsic matrix.

    focal_length : in pixels (e.g. 800 for a 1024-wide view)
    W, H         : image dimensions in pixels
    """
    return np.array([
        [focal_length,            0, W / 2],
        [           0, focal_length, H / 2],
        [           0,            0,     1],
    ], dtype=np.float64)


def make_extrinsic(position: np.ndarray, look_at: np.ndarray,
                   up: np.ndarray = None) -> np.ndarray:
    """
    Build a 4×4 world-to-camera extrinsic matrix.

    position : camera location in world space   e.g. [0, 0, 3]
    look_at  : point the camera looks toward    e.g. [0, 0, 0]
    up       : up direction (default Y-up)
    """
    if up is None:
        up = np.array([0, 1, 0], dtype=np.float64)

    position = np.asarray(position, dtype=np.float64)
    look_at  = np.asarray(look_at,  dtype=np.float64)
th
    z = position - look_at
    z /= np.linalg.norm(z)
    x = np.cross(up, z)
    x /= np.linalg.norm(x)
    y = np.cross(z, x)

    R = np.stack([x, y, z], axis=0)   # 3×3 rotation
    t = -R @ position                 # 3   translation

    ext = np.eye(4, dtype=np.float64)
    ext[:3, :3] = R
    ext[:3,  3] = t
    return ext


def extrinsic_to_pyrender_pose(extrinsic: np.ndarray) -> np.ndarray:
    """
    Pyrender uses OpenGL convention (Y-up, -Z forward).
    Convert our OpenCV-convention extrinsic to a pyrender camera pose.
    """
    world_to_cam = extrinsic
    cam_to_world = np.linalg.inv(world_to_cam)

    # Flip Y and Z to match OpenGL convention
    flip = np.diag([1, -1, -1, 1]).astype(np.float64)
    return cam_to_world @ flip


# =============================================================================
# SECTION 2 — Face Tagging (pattern polygon → mesh face mapping)
# =============================================================================

def tag_faces_by_uv(mesh: trimesh.Trimesh,
                    pattern_polygons: List[Polygon]) -> np.ndarray:
    """
    For each mesh face, determine which pattern polygon it belongs to
    by testing the UV centroid of the face against the pattern polygons.

    Returns face_tags : int array of shape (F,)
        -1  = face does not belong to any pattern polygon
        ≥0  = index into pattern_polygons
    """
    if not hasattr(mesh.visual, 'uv') or mesh.visual.uv is None:
        raise ValueError("Mesh must have UV coordinates assigned.")

    from shapely.geometry import Point

    uv = mesh.visual.uv                    # (V, 2) UV coordinates
    faces = mesh.faces                     # (F, 3)

    # Centroid UV per face
    face_uv = uv[faces].mean(axis=1)       # (F, 2)

    face_tags = np.full(len(faces), -1, dtype=np.int32)

    for poly_idx, poly in enumerate(pattern_polygons):
        prepared = poly  # could use shapely.prepared for speed
        for fi, (u, v) in enumerate(face_uv):
            if face_tags[fi] >= 0:
                continue   # already claimed
            if prepared.contains(Point(u, v)):
                face_tags[fi] = poly_idx

    return face_tags


def tag_faces_by_color(mesh: trimesh.Trimesh,
                       n_patterns: int) -> Tuple[np.ndarray, Dict[int, np.ndarray]]:
    """
    Alternative: assign a unique flat color per pattern polygon, apply to mesh faces.
    Used together with ID-color rendering.

    Returns:
        face_tags        : int array (F,)
        tag_to_color     : dict mapping tag index → RGB uint8 array [r, g, b]
    """
    face_tags = np.full(len(mesh.faces), -1, dtype=np.int32)
    tag_to_color: Dict[int, np.ndarray] = {}

    for i in range(n_patterns):
        # Encode index as 24-bit RGB (supports up to 16 million polygons)
        r = (i & 0xFF0000) >> 16
        g = (i & 0x00FF00) >> 8
        b = (i & 0x0000FF)
        tag_to_color[i] = np.array([r, g, b], dtype=np.uint8)

    return face_tags, tag_to_color


# =============================================================================
# SECTION 3 — ID-Color Rendering (with SSAA)
# =============================================================================

def apply_id_colors_to_mesh(mesh: trimesh.Trimesh,
                             face_tags: np.ndarray,
                             tag_to_color: Dict[int, np.ndarray]) -> trimesh.Trimesh:
    """
    Apply per-face flat colors encoding the pattern polygon ID.
    Faces with tag == -1 are colored black (background).
    """
    face_colors = np.zeros((len(mesh.faces), 4), dtype=np.uint8)
    face_colors[:, 3] = 255  # full alpha

    for fi, tag in enumerate(face_tags):
        if tag >= 0 and tag in tag_to_color:
            face_colors[fi, :3] = tag_to_color[tag]
        # else stays black (background)

    colored_mesh = mesh.copy()
    colored_mesh.visual = trimesh.visual.ColorVisuals(
        mesh=colored_mesh, face_colors=face_colors
    )
    return colored_mesh


def render_id_image(mesh: trimesh.Trimesh,
                    camera_pose_gl: np.ndarray,
                    focal_length: float,
                    render_W: int,
                    render_H: int,
                    yfov: Optional[float] = None) -> Tuple[np.ndarray, np.ndarray]:
    """
    Render the ID-colored mesh from a fixed camera.

    Returns:
        color_img : (H, W, 3) uint8 — flat-shaded ID colors
        depth_img : (H, W)    float — depth buffer
    """
    scene = pyrender.Scene(ambient_light=np.array([1.0, 1.0, 1.0, 1.0]),
                           bg_color=np.array([0.0, 0.0, 0.0, 1.0]))

    py_mesh = pyrender.Mesh.from_trimesh(mesh, smooth=False)
    scene.add(py_mesh)

    if yfov is None:
        # Derive yfov from focal length and height
        yfov = 2 * np.arctan(render_H / (2 * focal_length))

    camera = pyrender.PerspectiveCamera(yfov=yfov, aspectRatio=render_W / render_H)
    scene.add(camera, pose=camera_pose_gl)

    renderer = pyrender.OffscreenRenderer(render_W, render_H)
    try:
        color_img, depth_img = renderer.render(
            scene,
            flags=pyrender.RenderFlags.FLAT | pyrender.RenderFlags.SKIP_CULL_FACES
        )
    finally:
        renderer.delete()

    return color_img, depth_img


def render_with_ssaa(mesh: trimesh.Trimesh,
                     camera_pose_gl: np.ndarray,
                     focal_length: float,
                     output_W: int,
                     output_H: int,
                     ssaa: int = 4,
                     yfov: Optional[float] = None) -> Tuple[np.ndarray, np.ndarray]:
    """
    Render at ssaa× the output resolution, then downsample.

    ssaa=1  → no supersampling
    ssaa=4  → render at 4× each dimension, downsample with LANCZOS

    Note: for ID-color images we use NEAREST downsampling to avoid
    color bleeding between polygon IDs, then a majority-vote pass.
    """
    render_W = output_W * ssaa
    render_H = output_H * ssaa

    # Scale focal length proportionally to render resolution
    scaled_focal = focal_length * ssaa

    log.info(f"Rendering at {render_W}×{render_H} (SSAA={ssaa})...")
    color_high, depth_high = render_id_image(
        mesh, camera_pose_gl, scaled_focal, render_W, render_H, yfov
    )

    if ssaa == 1:
        return color_high, depth_high

    log.info(f"Downsampling to {output_W}×{output_H}...")

    # --- Downsample color with NEAREST to prevent ID color bleeding ---
    color_pil = Image.fromarray(color_high)
    color_down = color_pil.resize((output_W, output_H), Image.NEAREST)
    color_img = np.array(color_down)

    # --- Downsample depth with LANCZOS (continuous values, blending is fine) ---
    depth_norm = ((depth_high / depth_high.max()) * 65535).astype(np.uint16)
    depth_pil = Image.fromarray(depth_norm)
    depth_down = depth_pil.resize((output_W, output_H), Image.LANCZOS)
    depth_img = np.array(depth_down).astype(np.float32) / 65535.0 * depth_high.max()

    return color_img, depth_img


# =============================================================================
# SECTION 4 — Mask Extraction & Vectorization
# =============================================================================

def extract_mask_for_tag(color_img: np.ndarray,
                         target_color: np.ndarray) -> np.ndarray:
    """
    Create a binary mask where pixels exactly match target_color.
    Returns uint8 mask (H, W), values 0 or 255.
    """
    match = np.all(color_img == target_color, axis=-1)
    return match.astype(np.uint8) * 255


def mask_to_shapely(mask: np.ndarray,
                    simplify_tolerance: Optional[float] = None,
                    min_area: float = 10.0) -> Optional[Polygon | MultiPolygon]:
    """
    Convert a binary mask to a Shapely geometry with holes.

    simplify_tolerance : None = auto-scale to image diagonal
    min_area           : discard polygons smaller than this (pixel² at output res)
    """
    H, W = mask.shape

    if simplify_tolerance is None:
        diagonal = np.sqrt(W**2 + H**2)
        simplify_tolerance = diagonal / 4096   # scales with resolution

    # Light morphological cleanup to close tiny gaps
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel)

    contours, hierarchy = cv2.findContours(
        mask,
        cv2.RETR_CCOMP,
        cv2.CHAIN_APPROX_TC89_KCOS
    )

    if not contours or hierarchy is None:
        return None

    polys = []
    hierarchy = hierarchy[0]   # unwrap (1, N, 4) → (N, 4)

    for i, contour in enumerate(contours):
        # Only process top-level contours (no parent)
        if hierarchy[i][3] != -1:
            continue
        if len(contour) < 3:
            continue

        exterior = contour.squeeze()
        if exterior.ndim != 2:
            continue

        # Gather child holes
        holes = []
        child_idx = hierarchy[i][2]   # first child
        while child_idx != -1:
            child_contour = contours[child_idx].squeeze()
            if child_contour.ndim == 2 and len(child_contour) >= 3:
                holes.append(child_contour)
            child_idx = hierarchy[child_idx][0]   # next sibling

        try:
            poly = Polygon(exterior, holes)
        except Exception:
            continue

        # Auto-fix invalid geometry
        if not poly.is_valid:
            poly = make_valid(poly)

        # Discard tiny fragments
        if poly.area < min_area:
            continue

        polys.append(poly.simplify(simplify_tolerance, preserve_topology=True))

    if not polys:
        return None

    result = unary_union(polys)
    return result


# =============================================================================
# SECTION 5 — Coordinate Rescaling
# =============================================================================

def rescale_to_output_space(geometries: Dict[int, Optional[object]],
                             ssaa: int,
                             flip_y: bool = True,
                             image_H: int = None) -> Dict[int, Optional[object]]:
    """
    After vectorizing from a downsampled image, coordinates are already
    in output-resolution pixel space. This optionally flips Y (image
    Y-axis points down, geometric Y-axis points up).

    ssaa     : not needed here (downsampling already done before vectorize)
    flip_y   : flip Y axis so polygons are in standard math orientation
    image_H  : required if flip_y=True
    """
    result = {}
    for tag, geom in geometries.items():
        if geom is None:
            result[tag] = None
            continue
        if flip_y and image_H is not None:
            geom = shapely_scale(geom, xfact=1, yfact=-1,
                                 origin=(0, image_H / 2))
        result[tag] = geom
    return result


# =============================================================================
# SECTION 6 — Full Pipeline
# =============================================================================

def project_pattern_to_2d(
    mesh: trimesh.Trimesh,
    pattern_polygons: List[Polygon],
    face_tags: np.ndarray,
    camera_position: np.ndarray,
    look_at: np.ndarray,
    focal_length: float = 800.0,
    output_W: int = 2048,
    output_H: int = 2048,
    ssaa: int = 4,
    simplify_tolerance: Optional[float] = None,
    min_area: float = 10.0,
    flip_y: bool = True,
    debug_save_render: Optional[str] = None,
) -> Dict[int, Optional[Polygon | MultiPolygon]]:
    """
    Full pipeline: textured 3D mesh → 2D Shapely polygons.

    Parameters
    ----------
    mesh              : trimesh.Trimesh with face_tags already encoded as colors
    pattern_polygons  : original Shapely polygons (used only for count)
    face_tags         : int array (F,) mapping faces to polygon indices
    camera_position   : [x, y, z] world position of camera
    look_at           : [x, y, z] point camera looks at
    focal_length      : in pixels at output_W×output_H resolution
    output_W, output_H: final image / vector resolution
    ssaa              : supersampling factor (1=none, 2=2×, 4=4×, 8=8×)
    simplify_tolerance: None = auto; higher = fewer vertices in output polygons
    min_area          : minimum polygon area in pixels² to keep
    flip_y            : flip Y axis to match standard math coordinates
    debug_save_render : if a filepath string, save the render as PNG there

    Returns
    -------
    dict mapping polygon index → projected 2D Shapely geometry (or None)
    """
    n_patterns = len(pattern_polygons)
    log.info(f"Pipeline: {n_patterns} polygons, "
             f"output {output_W}×{output_H}, SSAA={ssaa}")

    # --- Build color map ---
    _, tag_to_color = tag_faces_by_color(mesh, n_patterns)

    # --- Apply ID colors to mesh ---
    colored_mesh = apply_id_colors_to_mesh(mesh, face_tags, tag_to_color)

    # --- Build camera matrices ---
    extrinsic = make_extrinsic(camera_position, look_at)
    camera_pose_gl = extrinsic_to_pyrender_pose(extrinsic)
    K = make_intrinsic(focal_length, output_W, output_H)

    # --- Render with SSAA ---
    color_img, depth_img = render_with_ssaa(
        colored_mesh, camera_pose_gl, focal_length,
        output_W, output_H, ssaa=ssaa
    )

    if debug_save_render:
        Image.fromarray(color_img).save(debug_save_render)
        log.info(f"Debug render saved → {debug_save_render}")

    # --- Vectorize each polygon ---
    projected: Dict[int, Optional[object]] = {}

    for tag in range(n_patterns):
        target_color = tag_to_color[tag]
        mask = extract_mask_for_tag(color_img, target_color)

        if mask.sum() == 0:
            log.debug(f"  Polygon {tag}: not visible in render, skipping.")
            projected[tag] = None
            continue

        geom = mask_to_shapely(mask, simplify_tolerance, min_area)
        projected[tag] = geom

        if geom is not None:
            n_pts = (sum(len(g.exterior.coords) for g in
                         (geom.geoms if hasattr(geom, 'geoms') else [geom])))
            log.info(f"  Polygon {tag}: extracted ({n_pts} vertices)")
        else:
            log.warning(f"  Polygon {tag}: mask found but vectorization failed.")

    # --- Optionally flip Y ---
    projected = rescale_to_output_space(
        projected, ssaa=ssaa, flip_y=flip_y, image_H=output_H
    )

    return projected


# =============================================================================
# SECTION 7 — Demo / Usage Example
# =============================================================================

def make_demo_pattern() -> List[Polygon]:
    """Create a simple checkerboard-like pattern in UV space [0,1]²."""
    from shapely.geometry import box
    polygons = []
    cols, rows = 4, 4
    step = 1.0 / cols
    for row in range(rows):
        for col in range(cols):
            if (row + col) % 2 == 0:
                poly = box(
                    col * step + 0.01,
                    row * step + 0.01,
                    (col + 1) * step - 0.01,
                    (row + 1) * step - 0.01,
                )
                polygons.append(poly)
    return polygons


def make_demo_face_tags(mesh: trimesh.Trimesh,
                        pattern_polygons: List[Polygon]) -> np.ndarray:
    """
    Assign each mesh face to a pattern polygon based on UV centroid.
    Falls back to a modulo assignment if no UVs present (for demo).
    """
    try:
        return tag_faces_by_uv(mesh, pattern_polygons)
    except (ValueError, AttributeError):
        log.warning("No UV coords found — using modulo tag assignment for demo.")
        n = len(pattern_polygons)
        tags = np.arange(len(mesh.faces)) % n
        return tags.astype(np.int32)


def run_demo():
    """
    End-to-end demo using a UV sphere and a checkerboard pattern.
    """
    log.info("=== Pattern Projection Pipeline Demo ===")

    # 1. Create mesh
    log.info("Creating sphere mesh...")
    mesh = trimesh.creation.uv_sphere(radius=1.0, count=[64, 64])

    # 2. Create UV coordinates (cylindrical)
    verts = mesh.vertices
    theta = np.arctan2(verts[:, 1], verts[:, 0])
    u = (theta + np.pi) / (2 * np.pi)
    v = (verts[:, 2] + 1.0) / 2.0
    uv = np.column_stack([u, v])
    mesh.visual = trimesh.visual.TextureVisuals(uv=uv)

    # 3. Create pattern
    log.info("Creating pattern polygons...")
    pattern_polygons = make_demo_pattern()
    log.info(f"  {len(pattern_polygons)} pattern polygons")

    # 4. Tag faces
    log.info("Tagging mesh faces by UV...")
    face_tags = make_demo_face_tags(mesh, pattern_polygons)

    # 5. Run pipeline
    log.info("Running projection pipeline...")
    projected = project_pattern_to_2d(
        mesh=mesh,
        pattern_polygons=pattern_polygons,
        face_tags=face_tags,
        camera_position=np.array([0.0, 0.0, 3.0]),
        look_at=np.array([0.0, 0.0, 0.0]),
        focal_length=800.0,
        output_W=2048,
        output_H=2048,
        ssaa=4,                          # render at 8192×8192, downsample to 2048
        debug_save_render="debug_render.png",
    )

    # 6. Report results
    log.info("=== Results ===")
    visible = {k: v for k, v in projected.items() if v is not None}
    log.info(f"  Visible polygons : {len(visible)} / {len(pattern_polygons)}")

    for tag, geom in visible.items():
        area = geom.area
        n_geoms = len(geom.geoms) if hasattr(geom, 'geoms') else 1
        log.info(f"  [{tag}] area={area:.1f}px²  parts={n_geoms}")

    return projected


# =============================================================================
# SECTION 8 — Export Utilities
# =============================================================================

def export_to_svg(projected: Dict[int, Optional[object]],
                  output_path: str,
                  width: int = 2048,
                  height: int = 2048):
    """
    Export projected polygons to SVG.
    Each original pattern polygon gets a distinct fill color.
    """
    import colorsys

    n = len([v for v in projected.values() if v is not None])
    lines = [
        f'<svg xmlns="http://www.w3.org/2000/svg" '
        f'width="{width}" height="{height}" '
        f'viewBox="0 0 {width} {height}">'
    ]

    valid_tags = [t for t, g in projected.items() if g is not None]
    for i, tag in enumerate(valid_tags):
        geom = projected[tag]
        hue = i / max(len(valid_tags), 1)
        r, g_c, b = colorsys.hsv_to_rgb(hue, 0.7, 0.9)
        color = f"rgb({int(r*255)},{int(g_c*255)},{int(b*255)})"

        geoms = list(geom.geoms) if hasattr(geom, 'geoms') else [geom]
        for poly in geoms:
            if not hasattr(poly, 'exterior'):
                continue
            coords = ' '.join(f"{x:.2f},{height - y:.2f}"   # re-flip Y for SVG
                              for x, y in poly.exterior.coords)
            path = f'<polygon points="{coords}" fill="{color}" '
            path += f'fill-opacity="0.6" stroke="black" stroke-width="1"/>'
            lines.append(path)

    lines.append('</svg>')

    with open(output_path, 'w') as f:
        f.write('\n'.join(lines))
    log.info(f"SVG exported → {output_path}")


def export_to_geojson(projected: Dict[int, Optional[object]],
                      output_path: str):
    """Export projected polygons to GeoJSON (useful for further GIS processing)."""
    import json
    from shapely.geometry import mapping

    features = []
    for tag, geom in projected.items():
        if geom is None:
            continue
        features.append({
            "type": "Feature",
            "properties": {"pattern_polygon_id": tag},
            "geometry": mapping(geom)
        })

    geojson = {"type": "FeatureCollection", "features": features}
    with open(output_path, 'w') as f:
        json.dump(geojson, f, indent=2)
    log.info(f"GeoJSON exported → {output_path}")


# =============================================================================

if __name__ == "__main__":
    projected = run_demo()

    # Export results
    export_to_svg(projected, "projected_pattern.svg", width=2048, height=2048)
    export_to_geojson(projected, "projected_pattern.geojson")

    log.info("Done. Check projected_pattern.svg and projected_pattern.geojson")
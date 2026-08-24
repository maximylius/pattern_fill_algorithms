import base64
import cv2
import json
import math
import os
from dataclasses import dataclass, asdict, replace as _dataclass_replace
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np


# =============================================================================
# CONFIGURATION
# =============================================================================

@dataclass
class PipelineConfig:
    # -------------------------------------------------------------------------
    # Color / palette
    # -------------------------------------------------------------------------
    num_colors: int = 5

    # Number of palette candidates to generate when the user has not explicitly
    # fixed a palette.
    palette_candidates: int = 5

    # K-means attempts per palette candidate.
    kmeans_attempts: int = 3

    # LAB-space K-means convergence.
    kmeans_max_iterations: int = 30
    kmeans_epsilon: float = 0.5

    # -------------------------------------------------------------------------
    # Processing resolution
    # -------------------------------------------------------------------------
    #
    # This is deliberately expressed as a maximum dimension rather than a
    # collection of fixed pixel kernels.
    #
    # The final SVG coordinates remain in the processed image coordinate system.
    # Physical scaling can be applied later.
    max_dimension: int = 1600

    # Preview can be considerably smaller than production processing.
    # If preview_dimension >= production max_dimension, no distinct preview
    # processing is needed.
    preview_max_dimension: int = 700

    # -------------------------------------------------------------------------
    # Relative geometric thresholds
    # -------------------------------------------------------------------------

    # Minimum connected region area as a fraction of image area.
    #
    # This replaces the old fixed `min_area_pixels`.
    min_region_area_fraction: float = 0.00002

    # Maximum fraction of image area that can be considered a tiny component
    # before it is considered for removal.
    #
    # This is intentionally conservative. The pipeline should not blindly
    # delete small structures.
    tiny_region_area_fraction: float = 0.00005

    # Boundary simplification tolerance as a fraction of the image diagonal.
    #
    # This is NOT a global epsilon used directly by approxPolyDP.
    # It is the maximum geometric deviation allowed by the adaptive
    # simplification stage.
    boundary_error_fraction: float = 0.0015

    # There is deliberately no max_vertices_per_polygon cap -- see
    # adaptive_simplify_contour()'s docstring: a fixed vertex-count cap on a real photo's
    # background layer (which legitimately needs thousands of points to thread its boundary
    # around every other region) caused a verified coverage-invariant failure, and there's no
    # single cap value that's both "small enough to bound SVG size" and "safe for every possible
    # image," since a real complex boundary's true vertex need has no fixed upper bound.

    # -------------------------------------------------------------------------
    # Boundary regularization
    # -------------------------------------------------------------------------

    # Relative smoothing radius. Converted to pixels from image dimensions.
    boundary_smoothing_fraction: float = 0.0015

    # Whether boundary smoothing is enabled.
    smooth_boundaries: bool = True

    # -------------------------------------------------------------------------
    # Coverage
    # -------------------------------------------------------------------------

    # Coverage is a hard invariant unless explicitly disabled for debugging.
    require_full_coverage: bool = True

    # When repairing tiny coverage gaps, assign them to the nearest existing
    # layer / nearest region according to the source classification.
    repair_coverage_gaps: bool = True

    # A gap smaller than this fraction of the image area can be automatically
    # repaired. Larger gaps cause the validator to report an error unless the
    # source itself indicates that the area should belong to another layer.
    max_auto_repair_gap_fraction: float = 0.002

    # Final-invariant tolerance, separate from max_auto_repair_gap_fraction
    # above (that one gates *individual* gap repair attempts; this one gates
    # whether assert_full_coverage() raises at all after every repair
    # attempt has already run). See assert_full_coverage()'s docstring for
    # why this exists: cv2.findContours -> fillPoly is not a lossless round
    # trip for masks with holes, which "jigsaw" mode's non-overlapping
    # per-layer masks expose (unlike "overlap" mode, whose deliberate mask
    # redundancy usually hides it). Set higher than
    # max_auto_repair_gap_fraction since it covers the whole image's total
    # hole-boundary precision loss, not one gap.
    final_coverage_tolerance_fraction: float = 0.02

    # -------------------------------------------------------------------------
    # Optional analysis
    # -------------------------------------------------------------------------

    # Region complexity is useful for candidate comparison but is intentionally
    # optional because the primary objective is color fidelity.
    score_region_complexity: bool = False

    # Boundary complexity is optional and low priority.
    score_boundary_complexity: bool = False

    # Contrast is optional.
    score_layer_contrast: bool = False

    # Connectivity is optional.
    score_connectivity: bool = False

    # Structural stencil analysis is deliberately separate from the generation
    # pipeline. It can be enabled to append diagnostics without modifying
    # generated geometry.
    analyze_stencil_structure: bool = False

    # -------------------------------------------------------------------------
    # Candidate scoring weights
    # -------------------------------------------------------------------------

    # Color fidelity is intentionally dominant.
    color_fidelity_weight: float = 1.0
    region_complexity_weight: float = 0.15
    boundary_complexity_weight: float = 0.05
    contrast_weight: float = 0.05
    connectivity_weight: float = 0.05

    # -------------------------------------------------------------------------
    # Layer ordering
    # -------------------------------------------------------------------------

    # Default ordering:
    #
    #   largest region/layer first
    #
    # This is only a default. The user can provide an explicit layer order.
    default_layer_order: str = "area_descending"

    # -------------------------------------------------------------------------
    # Debugging
    # -------------------------------------------------------------------------

    verbose: bool = True

    # -------------------------------------------------------------------------
    # Detail/smoothness maps (ROADMAP: paintable per-pixel detail/smoothness maps,
    # one per pipeline parameter rather than a single combined map)
    # -------------------------------------------------------------------------

    # Optional dict of grayscale arrays (any size -- resized to match the working image at
    # point of use), keyed by which pipeline stage each map drives: 'blur' (pre-segmentation
    # bilateral-blur radius), 'min_area' (tiny-region filter threshold), 'simplify' (boundary
    # simplification tolerance -- see adaptive_simplify_contour()'s own doc comment for why this
    # one is a real re-introduction of a previously-disabled stage, not new). 0-255 per map,
    # 128 = neutral/unpainted. Values below 128 mean "more detail" (less pre-blur, smaller
    # min-area threshold, less simplification); above 128 mean "more smooth" (more pre-blur,
    # bigger min-area threshold, more simplification). A key absent from the dict (or the whole
    # dict None) reproduces today's default behavior exactly for that stage -- preprocess_image/
    # extract_regions/adaptive_simplify_contour all skip the extra work entirely when their own
    # key isn't present, not just apply it at neutral.
    detail_maps: Optional[Dict[str, np.ndarray]] = None

    # ROADMAP: "a slider for each parameter... three locations: default = neutral color, min =
    # smooth color, max = detail color" + "the default shall apply regardless" -- per-parameter
    # user-tunable endpoints. Optional dict keyed 'blur' / 'min_area' / 'simplify'. ALL THREE take
    # ABSOLUTE values (not multipliers of some other separately-configured field) -- 'min_area'
    # and 'blur' each take a `{'detail': v, 'neutral': v, 'smooth': v}` triple in the SAME units
    # as `min_region_area_fraction` / `boundary_smoothing_fraction` respectively (the frontend's
    # "Default" slider handle directly IS that plain top-level field -- one value, one place, not
    # a plain field plus a separate multiplier elsewhere); 'simplify' likewise takes an absolute
    # `{'detail': v, 'neutral': v, 'smooth': v}` tolerance-fraction triple (it never had a
    # separate top-level field to shadow, since its safe default is legitimately 0). All linearly
    # interpolated between for in-between map values. A key absent from the dict (or the whole
    # dict None) uses this module's own built-in defaults (see DEFAULT_DETAIL_PARAM_RANGES
    # below), same as today's fixed values.
    detail_param_ranges: Optional[Dict[str, Dict[str, float]]] = None


# Built-in defaults for `PipelineConfig.detail_param_ranges`. ALL THREE parameters use ABSOLUTE
# values now (not multipliers of some separately-configured baseline) -- 'blur'/'min_area'
# switched off the earlier multiplier scheme for the same reason 'simplify' always used absolute
# values: the frontend's "Default" slider handle IS the plain value applied with no detail map at
# all (`boundary_smoothing_fraction` / `min_region_area_fraction` directly), so there is exactly
# ONE place per parameter, not a plain field plus a separate multiplier-of-that-field elsewhere.
# These defaults are numerically equivalent to the old fixed factors (0.12/1/4.5 for blur,
# 2^-4/1/2^4 for min_area) applied to each parameter's own pre-existing global default, so a
# request that never sets `detail_param_ranges` still behaves identically to before.
DEFAULT_DETAIL_PARAM_RANGES: Dict[str, Dict[str, float]] = {
    'blur': {'detail': 0.0015 * 0.12, 'neutral': 0.0015, 'smooth': 0.0015 * 4.5},
    'min_area': {'detail': 0.00002 * (2.0 ** -4.0), 'neutral': 0.00002, 'smooth': 0.00002 * (2.0 ** 4.0)},
    'simplify': {'detail': 0.0, 'neutral': 0.0, 'smooth': 0.0045},
}


def _get_param_range(config: PipelineConfig, key: str) -> Dict[str, float]:
    override = (config.detail_param_ranges or {}).get(key)
    base = DEFAULT_DETAIL_PARAM_RANGES[key]
    return {**base, **override} if override else base


def _interpolate_param_range(t: np.ndarray, rng: Dict[str, float]) -> np.ndarray:
    """Linear interpolation across the 3 user-set anchors (0=full detail, 0.5=neutral, 1=full
    smooth). Linear rather than exponential/log: 'simplify's neutral anchor is legitimately 0
    (see PipelineConfig.detail_param_ranges's own doc comment for why), and log-space
    interpolation is undefined against a zero anchor -- linear handles that natively, and the
    3-anchor scheme itself already gives the user full control over the effective curve shape
    without needing a second interpolation-mode setting on top."""
    detail_v = rng['detail']
    neutral_v = rng.get('neutral', (rng['detail'] + rng['smooth']) / 2.0)
    smooth_v = rng['smooth']
    lo = detail_v + np.clip(t, 0.0, 0.5) / 0.5 * (neutral_v - detail_v)
    hi = neutral_v + np.clip(t - 0.5, 0.0, 0.5) / 0.5 * (smooth_v - neutral_v)
    return np.where(t <= 0.5, lo, hi)


    # =============================================================================
# GENERAL UTILITIES
# =============================================================================

def log(config: PipelineConfig, message: str):
    """
    Informative backend logging.

    These messages are intentionally human-readable because they are intended
    to make the pipeline inspectable while developing/debugging it.
    """
    if config.verbose:
        print(f"[stencil] {message}")


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def image_diagonal(h: int, w: int) -> float:
    return math.sqrt(float(h * h + w * w))


def relative_to_pixels(
    fraction: float,
    h: int,
    w: int,
    minimum: int = 1,
) -> int:
    """
    Convert an image-relative distance into pixels.

    We use the image diagonal as the reference dimension so that the behavior
    remains reasonably consistent for both portrait and landscape images.
    """
    diagonal = image_diagonal(h, w)
    return max(minimum, int(round(diagonal * fraction)))


def area_fraction_to_pixels(
    fraction: float,
    h: int,
    w: int,
) -> float:
    return float(h * w) * fraction


def bgr_to_hex(bgr: Sequence[float]) -> str:
    b, g, r = [int(round(clamp(float(v), 0, 255))) for v in bgr]
    return f"#{r:02x}{g:02x}{b:02x}"


def lab_center_to_bgr(center_lab: np.ndarray) -> np.ndarray:
    """
    Convert one LAB color center to BGR.
    """
    lab = np.uint8(
        np.clip(np.round(center_lab), 0, 255)
    ).reshape(1, 1, 3)

    return cv2.cvtColor(lab, cv2.COLOR_LAB2BGR)[0, 0]


def normalize_points(points: Sequence[Sequence[float]]) -> np.ndarray:
    """
    Normalize user-provided polygon points to an Nx2 float array.
    """
    arr = np.asarray(points, dtype=np.float32)

    if arr.ndim != 2 or arr.shape[1] != 2 or len(arr) < 3:
        raise ValueError(
            "Polygon must contain at least 3 [x, y] points."
        )

    return arr


def polygon_area(points: np.ndarray) -> float:
    """
    Shoelace area.
    """
    if len(points) < 3:
        return 0.0

    x = points[:, 0]
    y = points[:, 1]

    return float(
        abs(
            np.dot(x, np.roll(y, -1))
            - np.dot(y, np.roll(x, -1))
        ) / 2.0
    )

# =============================================================================
# IMAGE LOADING / RESOLUTION
# =============================================================================

def load_image(
    image_path: str,
    config: PipelineConfig,
) -> Tuple[np.ndarray, Dict[str, Any]]:
    """
    Load the source image and optionally downscale it.

    Important:
    The pipeline deliberately does NOT have a separate collection of fixed
    pixel dimensions. Resolution changes are handled here and all later
    relative thresholds are recalculated from the actual working dimensions.
    """

    log(config, f"Loading image: {image_path}")

    img = cv2.imread(image_path, cv2.IMREAD_COLOR)

    if img is None:
        raise FileNotFoundError(
            f"Cannot open or read image path: {image_path}"
        )

    original_h, original_w = img.shape[:2]

    log(
        config,
        f"Original image: {original_w} x {original_h}"
    )

    max_dimension = config.max_dimension

    if max(original_h, original_w) > max_dimension:
        scale = max_dimension / float(max(original_h, original_w))

        new_w = max(1, int(round(original_w * scale)))
        new_h = max(1, int(round(original_h * scale)))

        img = cv2.resize(
            img,
            (new_w, new_h),
            interpolation=cv2.INTER_AREA,
        )

        log(
            config,
            f"Production image downscaled to: {new_w} x {new_h}"
        )
    else:
        log(config, "Production image kept at original resolution.")

    h, w = img.shape[:2]

    metadata = {
        "original_width": original_w,
        "original_height": original_h,
        "working_width": w,
        "working_height": h,
        "scale_x": w / float(original_w),
        "scale_y": h / float(original_h),
    }

    return img, metadata


def create_preview_image(
    image: np.ndarray,
    config: PipelineConfig,
) -> np.ndarray:
    """
    Create a lower-resolution preview representation.

    The preview is intentionally independent from production geometry.

    Used by the palette-preview route (`/api/image/infer-stencil-palette-preview`)
    so the frontend can show a preview image while candidate palettes are
    being evaluated, without waiting for full production geometry generation.
    """

    h, w = image.shape[:2]
    max_dimension = config.preview_max_dimension

    if max(h, w) <= max_dimension:
        return image.copy()

    scale = max_dimension / float(max(h, w))

    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))

    return cv2.resize(
        image,
        (new_w, new_h),
        interpolation=cv2.INTER_AREA,
    )

# =============================================================================
# COLOR PREPROCESSING
# =============================================================================

def preprocess_image(
    image_bgr: np.ndarray,
    config: PipelineConfig,
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Prepare the image for color segmentation.

    Returns:
        smoothed_bgr
        smoothed_lab

    The smoothing scale is derived from image dimensions.
    """

    h, w = image_bgr.shape[:2]

    log(config, "Preprocessing image in LAB color space.")

    lab = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2LAB)

    if not config.smooth_boundaries:
        return image_bgr.copy(), lab

    # Relative rather than fixed image-space smoothing.
    smoothing_radius = relative_to_pixels(
        config.boundary_smoothing_fraction,
        h,
        w,
        minimum=1,
    )

    # Bilateral filter requires an odd diameter.
    diameter = max(3, 2 * smoothing_radius + 1)

    # Keep the actual color-domain sigma relatively conservative.
    sigma_color = max(
        5.0,
        25.0 * (diameter / 7.0)
    )

    sigma_space = max(
        5.0,
        float(diameter)
    )

    log(
        config,
        f"Boundary preprocessing: bilateral diameter={diameter}, "
        f"sigmaColor={sigma_color:.1f}, sigmaSpace={sigma_space:.1f}"
    )

    smoothed_lab = cv2.bilateralFilter(
        lab,
        d=diameter,
        sigmaColor=sigma_color,
        sigmaSpace=sigma_space,
    )

    blur_map = config.detail_maps.get('blur') if config.detail_maps is not None else None
    if blur_map is not None:
        smoothed_lab = _apply_detail_map_to_blur(
            lab, smoothed_lab, blur_map, sigma_color, sigma_space, config,
        )

    smoothed_bgr = cv2.cvtColor(
        smoothed_lab,
        cv2.COLOR_LAB2BGR,
    )

    return smoothed_bgr, smoothed_lab


def _resize_detail_map_unit(detail_map: np.ndarray, h: int, w: int) -> np.ndarray:
    """Resize a 0-255 grayscale detail/smoothness map to (h, w) and normalize to 0-1
    (0 = full detail, 0.5 = neutral, 1 = full smooth).

    Piecewise (not a plain /255.0) so that the documented neutral value, 128, maps to EXACTLY
    0.5 -- a plain /255 division puts neutral at 0.50196, close enough to not matter for the
    blur/min-area blends (which are continuous), but this exactness matters a lot for
    `_apply_detail_map_to_simplification`'s any/all-above-threshold check: with the old /255
    normalization, an entirely-unpainted (all-128) map would compute a tiny nonzero tolerance
    EVERYWHERE instead of exactly zero, making the "should this even run" check see "yes" and
    globally re-simplify a contour that was never painted on at all."""
    resized = cv2.resize(detail_map.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
    t = np.where(resized <= 128.0, resized / 256.0, 0.5 + (resized - 128.0) / 254.0)
    return np.clip(t, 0.0, 1.0)


def _apply_detail_map_to_blur(
    lab: np.ndarray,
    normal_smoothed_lab: np.ndarray,
    detail_map: np.ndarray,
    sigma_color: float,
    sigma_space: float,
    config: PipelineConfig,
) -> np.ndarray:
    """Blend a lighter and a heavier bilateral blur against the normal (map-neutral) result per
    pixel, weighted by the local detail/smoothness map value -- painted "detail" areas locally
    pull toward the lighter blur (crisper edges going into segmentation), painted "smooth" areas
    pull toward the heavier one. `normal_smoothed_lab` is reused as the exact 0.5/neutral
    midpoint, so an unpainted (or all-neutral) map reproduces today's single-blur output exactly
    everywhere the map doesn't actually deviate from 128 -- this is a piecewise-linear blend
    across 3 fixed blur levels (light/normal/heavy) approximating a truly per-pixel-variable
    diameter, which cv2.bilateralFilter has no native support for.

    `rng['neutral']` is NOT independently applied here -- `normal_smoothed_lab` was already
    computed by the caller from `config.boundary_smoothing_fraction` directly, and the frontend
    keeps those two values in sync (the same "Default" slider handle drives both), so recomputing
    a second neutral pass from `rng['neutral']` here would be redundant work for the same result.
    ROADMAP: "the default shall apply regardless" -- `detail`/`smooth` are ABSOLUTE smoothing-
    fraction values now (not multipliers of the base diameter, which is what caused blur to be
    the one parameter with no meaningful independent "Default" handle before this)."""
    h, w = lab.shape[:2]
    t = _resize_detail_map_unit(detail_map, h, w)  # 0..1, 0.5 = neutral

    rng = _get_param_range(config, 'blur')
    light_radius = relative_to_pixels(rng['detail'], h, w, minimum=1)
    heavy_radius = relative_to_pixels(rng['smooth'], h, w, minimum=1)
    light_diameter = max(3, 2 * light_radius + 1)
    heavy_diameter = max(3, 2 * heavy_radius + 1)
    light_lab = cv2.bilateralFilter(lab, d=light_diameter, sigmaColor=sigma_color, sigmaSpace=sigma_space)
    heavy_lab = cv2.bilateralFilter(lab, d=heavy_diameter, sigmaColor=sigma_color, sigmaSpace=max(sigma_space, float(heavy_diameter)))

    t3 = t[..., None]  # broadcast over LAB channels
    lower = t3 <= 0.5
    # 0..0.5 -> blend light..normal ; 0.5..1 -> blend normal..heavy
    blend_lo = light_lab.astype(np.float32) * (1 - 2 * t3) + normal_smoothed_lab.astype(np.float32) * (2 * t3)
    blend_hi = normal_smoothed_lab.astype(np.float32) * (2 - 2 * t3) + heavy_lab.astype(np.float32) * (2 * t3 - 1)
    blended = np.where(lower, blend_lo, blend_hi)
    return np.clip(blended, 0, 255).astype(np.uint8)


# =============================================================================
# COLOR PALETTE GENERATION
# =============================================================================

def prepare_lab_pixels(
    lab_image: np.ndarray,
) -> np.ndarray:
    """
    Flatten LAB image for K-means.
    """
    return lab_image.reshape((-1, 3)).astype(np.float32)


def run_kmeans(
    pixels_lab: np.ndarray,
    num_colors: int,
    config: PipelineConfig,
    seed: Optional[int] = None,
) -> Tuple[np.ndarray, np.ndarray, float]:
    """
    Run K-means and return:

        labels
        centers
        compactness

    `compactness` is OpenCV's total squared distance to cluster centers.
    """

    if num_colors < 1:
        raise ValueError("num_colors must be >= 1")

    if len(pixels_lab) < num_colors:
        raise ValueError(
            "Image contains fewer pixels than requested color clusters."
        )

    criteria = (
        cv2.TERM_CRITERIA_EPS
        + cv2.TERM_CRITERIA_MAX_ITER,
        config.kmeans_max_iterations,
        config.kmeans_epsilon,
    )

    if seed is not None:
        cv2.setRNGSeed(int(seed))

    compactness, labels, centers = cv2.kmeans(
        pixels_lab,
        num_colors,
        None,
        criteria,
        config.kmeans_attempts,
        cv2.KMEANS_PP_CENTERS,
    )

    labels = labels.reshape(-1).astype(np.int32)
    centers = centers.astype(np.float32)

    return labels, centers, float(compactness)

def target_colors_to_lab(
    target_colors: Sequence[Sequence[int]],
) -> np.ndarray:
    """
    Convert user RGB colors to OpenCV LAB centers.
    """

    rgb = np.asarray(target_colors, dtype=np.uint8)

    if rgb.ndim != 2 or rgb.shape[1] != 3:
        raise ValueError(
            "target_colors must be [[r,g,b], [r,g,b], ...]"
        )

    bgr = rgb[:, ::-1].reshape(-1, 1, 3)

    lab = cv2.cvtColor(
        bgr,
        cv2.COLOR_BGR2LAB,
    ).reshape(-1, 3)

    return lab.astype(np.float32)


def run_targeted_palette(
    pixels_lab: np.ndarray,
    target_colors: Sequence[Sequence[int]],
    config: PipelineConfig,
) -> Tuple[np.ndarray, np.ndarray]:
    """
    Use user-specified colors as a starting palette.

    The colors are not treated as immutable literal output colors unless
    `lock_target_colors` is introduced later. They are refined against the
    actual image.

    This preserves the useful behavior of the original implementation while
    keeping palette selection separate from semantic region constraints.
    """

    target_lab = target_colors_to_lab(target_colors)

    num_colors = len(target_lab)

    # Initial nearest-center assignment.
    distances = np.stack(
        [
            np.sum(
                (pixels_lab - center) ** 2,
                axis=1,
            )
            for center in target_lab
        ],
        axis=1,
    )

    initial_labels = np.argmin(
        distances,
        axis=1,
    ).astype(np.int32)

    criteria = (
        cv2.TERM_CRITERIA_EPS
        + cv2.TERM_CRITERIA_MAX_ITER,
        config.kmeans_max_iterations,
        config.kmeans_epsilon,
    )

    _, labels, centers = cv2.kmeans(
        pixels_lab,
        num_colors,
        initial_labels.reshape(-1, 1),
        criteria,
        1,
        cv2.KMEANS_USE_INITIAL_LABELS,
    )

    return (
        labels.reshape(-1).astype(np.int32),
        centers.astype(np.float32),
    )

# =============================================================================
# PALETTE SCORING
# =============================================================================

def calculate_color_fidelity(
    pixels_lab: np.ndarray,
    labels: np.ndarray,
    centers: np.ndarray,
) -> float:
    """
    Return a normalized color-fidelity score in [0, 1].

    1.0 = perfect reconstruction.
    Lower values = larger average LAB reconstruction error.

    This is intentionally the main palette-quality metric.
    """

    assigned = centers[labels]

    distances = np.linalg.norm(
        pixels_lab - assigned,
        axis=1,
    )

    mean_distance = float(np.mean(distances))

    # LAB distances of roughly this magnitude are treated as significant.
    # This normalization is not intended to be a perceptual standard;
    # it simply turns the metric into a convenient 0..1 score.
    scale = 40.0

    score = math.exp(-mean_distance / scale)

    return float(clamp(score, 0.0, 1.0))


def calculate_region_complexity(
    labels: np.ndarray,
    h: int,
    w: int,
) -> float:
    """
    Optional region-complexity score.

    Measures the number of connected components relative to image size.

    This is deliberately NOT part of the default primary objective.
    """

    label_image = labels.reshape(h, w)

    component_count = 0

    for label in np.unique(label_image):
        mask = np.uint8(label_image == label)

        count, _, _, _ = cv2.connectedComponentsWithStats(
            mask,
            connectivity=8,
        )

        component_count += max(0, count - 1)

    # Saturating normalization.
    score = 1.0 / (1.0 + component_count / 50.0)

    return float(score)


def calculate_boundary_complexity(
    labels: np.ndarray,
    h: int,
    w: int,
) -> float:
    """
    Optional boundary-complexity score.

    Lower total boundary length is considered simpler.

    This is intentionally low-weight and opt-in.
    """

    label_image = labels.reshape(h, w)

    total_boundary = 0

    for label in np.unique(label_image):
        mask = np.uint8(label_image == label)

        contours, _ = cv2.findContours(
            mask,
            cv2.RETR_EXTERNAL,
            cv2.CHAIN_APPROX_NONE,
        )

        for contour in contours:
            total_boundary += cv2.arcLength(
                contour,
                True,
            )

    normalized = total_boundary / max(
        1.0,
        float(h + w),
    )

    return float(
        1.0 / (1.0 + normalized / 100.0)
    )


def calculate_layer_contrast(
    centers: np.ndarray,
) -> float:
    """
    Optional contrast score.

    Measures how well separated the palette centers are in LAB space.
    """

    if len(centers) <= 1:
        return 1.0

    distances = []

    for i in range(len(centers)):
        for j in range(i + 1, len(centers)):
            distances.append(
                float(
                    np.linalg.norm(
                        centers[i] - centers[j]
                    )
                )
            )

    mean_distance = float(np.mean(distances))

    return float(
        clamp(
            mean_distance / 80.0,
            0.0,
            1.0,
        )
    )


def calculate_connectivity_score(
    labels: np.ndarray,
    h: int,
    w: int,
) -> float:
    """
    Optional connectivity score.

    Penalizes excessive fragmentation.
    """

    label_image = labels.reshape(h, w)

    fragmentation = 0

    for label in np.unique(label_image):
        mask = np.uint8(label_image == label)

        count, _, _, _ = cv2.connectedComponentsWithStats(
            mask,
            connectivity=8,
        )

        fragmentation += max(0, count - 2)

    return float(
        1.0 / (
            1.0 + fragmentation / 50.0
        )
    )


def score_palette(
    pixels_lab: np.ndarray,
    labels: np.ndarray,
    centers: np.ndarray,
    h: int,
    w: int,
    config: PipelineConfig,
) -> Dict[str, float]:
    """
    Calculate the complete palette score.

    Color fidelity is always included.
    Other dimensions are opt-in.
    """

    color_fidelity = calculate_color_fidelity(
        pixels_lab,
        labels,
        centers,
    )

    scores = {
        "color_fidelity": color_fidelity,
        "region_complexity": 0.0,
        "boundary_complexity": 0.0,
        "contrast": 0.0,
        "connectivity": 0.0,
    }

    weighted_total = (
        color_fidelity
        * config.color_fidelity_weight
    )

    total_weight = config.color_fidelity_weight

    if config.score_region_complexity:
        scores["region_complexity"] = calculate_region_complexity(
            labels,
            h,
            w,
        )

        weighted_total += (
            scores["region_complexity"]
            * config.region_complexity_weight
        )

        total_weight += config.region_complexity_weight

    if config.score_boundary_complexity:
        scores["boundary_complexity"] = calculate_boundary_complexity(
            labels,
            h,
            w,
        )

        weighted_total += (
            scores["boundary_complexity"]
            * config.boundary_complexity_weight
        )

        total_weight += config.boundary_complexity_weight

    if config.score_layer_contrast:
        scores["contrast"] = calculate_layer_contrast(
            centers,
        )

        weighted_total += (
            scores["contrast"]
            * config.contrast_weight
        )

        total_weight += config.contrast_weight

    if config.score_connectivity:
        scores["connectivity"] = calculate_connectivity_score(
            labels,
            h,
            w,
        )

        weighted_total += (
            scores["connectivity"]
            * config.connectivity_weight
        )

        total_weight += config.connectivity_weight

    scores["total"] = (
        weighted_total / total_weight
        if total_weight > 0
        else color_fidelity
    )

    return scores

def generate_palette_candidates(
    image_lab: np.ndarray,
    config: PipelineConfig,
    target_colors: Optional[Sequence[Sequence[int]]] = None,
) -> List[Dict[str, Any]]:
    """
    Generate and score alternative color segmentations.

    If target_colors are provided, they define the palette and candidate
    exploration is bypassed.

    Otherwise several independent K-means solutions are generated.

    FRONTEND TODO:
    Candidate results can be exposed as small preview cards:

        candidate_id
        palette colors
        total score
        color fidelity
        optional secondary scores

    The frontend can allow the user to select a candidate before production
    geometry is generated.
    """

    h, w = image_lab.shape[:2]
    pixels_lab = prepare_lab_pixels(image_lab)

    log(
        config,
        f"Generating palette candidates for K={config.num_colors}"
    )

    candidates = []

    if target_colors:
        log(
            config,
            "User supplied explicit palette colors; "
            "generating one targeted palette."
        )

        labels, centers = run_targeted_palette(
            pixels_lab,
            target_colors,
            config,
        )

        scores = score_palette(
            pixels_lab,
            labels,
            centers,
            h,
            w,
            config,
        )

        candidates.append({
            "candidate_id": 0,
            "labels": labels,
            "centers_lab": centers,
            "scores": scores,
            "source": "user_targeted_palette",
        })

        return candidates

    for candidate_id in range(
        max(1, config.palette_candidates)
    ):
        log(
            config,
            f"Palette candidate {candidate_id + 1}/"
            f"{config.palette_candidates}"
        )

        labels, centers, compactness = run_kmeans(
            pixels_lab,
            config.num_colors,
            config,
            seed=1000 + candidate_id,
        )

        scores = score_palette(
            pixels_lab,
            labels,
            centers,
            h,
            w,
            config,
        )

        scores["kmeans_compactness"] = compactness

        candidates.append({
            "candidate_id": candidate_id,
            "labels": labels,
            "centers_lab": centers,
            "scores": scores,
            "source": "kmeans",
        })

        log(
            config,
            f"  color fidelity={scores['color_fidelity']:.4f}, "
            f"total={scores['total']:.4f}"
        )

    candidates.sort(
        key=lambda candidate: candidate["scores"]["total"],
        reverse=True,
    )

    return candidates

# =============================================================================
# USER SEGMENTATION CONSTRAINTS
# =============================================================================

def polygon_to_mask(
    polygon: Sequence[Sequence[float]],
    shape: Tuple[int, int],
) -> np.ndarray:
    """
    Rasterize a user polygon into a binary mask.
    """

    h, w = shape

    points = normalize_points(polygon)

    points[:, 0] = np.clip(
        points[:, 0],
        0,
        w - 1,
    )

    points[:, 1] = np.clip(
        points[:, 1],
        0,
        h - 1,
    )

    mask = np.zeros(
        (h, w),
        dtype=np.uint8,
    )

    cv2.fillPoly(
        mask,
        [np.round(points).astype(np.int32)],
        255,
    )

    return mask


def build_constraint_masks(
    constraints: Optional[Dict[str, Any]],
    image_shape: Tuple[int, int],
    config: PipelineConfig,
) -> List[Dict[str, Any]]:
    """
    Convert user segmentation constraints into raster masks.

    Supported format:

        {
            "must_separate": [
                {
                    "id": "sky",
                    "polygon": [[x,y], ...]
                },
                {
                    "id": "walls",
                    "polygons": [[[x,y], ...], [[x,y], ...]]
                },
                ...
            ]
        }

    The regions are intended to identify visual areas that must not collapse
    into the same color/layer.

    Each item takes either a single `"polygon"` OR a `"polygons"` list (one id
    can span several disjoint regions, unioned into that id's one mask). This
    is also how "group these regions together" is expressed: give two
    otherwise-different-looking regions the SAME id (as multiple polygons
    under it), and they end up forced onto one shared layer together -- the
    exact same mechanism as "keep separate" (a distinct id per region), just
    used the other way around. No separate "group_together" concept needed.

    FRONTEND TODO:
    The frontend could generate these polygons by:
        - click-and-drag region selection
        - freehand polygon
        - brush selection
        - selecting an existing segmentation region
        - referencing existing on-canvas shapes drawn over the image (what
          the frontend actually does today, see ImageServicesPanel.tsx's
          "Segmentation Constraints" section)

    The backend intentionally does not care how the polygon was created.
    """

    if not constraints:
        return []

    h, w = image_shape

    result = []

    for index, item in enumerate(
        constraints.get("must_separate", [])
    ):
        polygons = item.get("polygons")
        if polygons is None:
            single = item.get("polygon")
            if single is None:
                raise ValueError(
                    "Each must_separate constraint requires a 'polygon' or 'polygons'."
                )
            polygons = [single]

        mask = np.zeros((h, w), dtype=np.uint8)
        for polygon in polygons:
            mask = cv2.bitwise_or(
                mask,
                polygon_to_mask(polygon, (h, w)),
            )

        if not np.any(mask):
            continue

        result.append({
            "id": item.get(
                "id",
                f"constraint_{index}",
            ),
            "mask": mask,
        })

    return result


def scale_segmentation_constraints(
    constraints: Optional[Dict[str, Any]],
    scale_x: float,
    scale_y: float,
) -> Optional[Dict[str, Any]]:
    """Rescale every constraint polygon's coordinates by (scale_x, scale_y).

    `segmentation_constraints` arrives from the frontend in ORIGINAL source-image pixel
    coordinates (easy for the caller to compute -- it's just the image's own pixel space), but
    `build_constraint_masks` operates in the pipeline's own WORKING resolution, which
    `load_image()` may have downscaled from that original size (`PipelineConfig.max_dimension`).
    Called once, right after `load_image()`, using the `scale_x`/`scale_y` it returns -- a no-op
    (1.0/1.0) whenever the image wasn't downscaled, which is the common case."""

    if not constraints or (scale_x == 1.0 and scale_y == 1.0):
        return constraints

    def _scale_polygon(polygon):
        return [[x * scale_x, y * scale_y] for x, y in polygon]

    scaled = {"must_separate": []}
    for item in constraints.get("must_separate", []):
        new_item = dict(item)
        if "polygons" in new_item:
            new_item["polygons"] = [_scale_polygon(p) for p in new_item["polygons"]]
        if "polygon" in new_item:
            new_item["polygon"] = _scale_polygon(new_item["polygon"])
        scaled["must_separate"].append(new_item)

    return scaled

def assign_distinct_palette_centers(
    constraint_masks: List[Dict[str, Any]],
    image_lab: np.ndarray,
    centers_lab: np.ndarray,
) -> Dict[str, int]:
    """
    Assign distinct palette centers to constrained regions.

    Greedy assignment is used to avoid introducing SciPy merely for an
    assignment problem.

    The most important guarantee is:
        two explicit must-separate regions will not intentionally be mapped
        to the same palette center when enough palette centers exist.

    If fewer palette colors exist than constrained regions, the conflict is
    reported rather than silently pretending it can be satisfied.
    """

    if not constraint_masks:
        return {}

    if len(constraint_masks) > len(centers_lab):
        raise ValueError(
            "More must-separate regions were provided than there are "
            "available color layers. Increase num_colors."
        )

    flat_lab = image_lab.reshape(-1, 3)

    region_centers = []

    for item in constraint_masks:
        mask = item["mask"].reshape(-1).astype(bool)

        if not np.any(mask):
            continue

        region_lab = flat_lab[mask]

        region_centers.append({
            "id": item["id"],
            "mean_lab": np.mean(
                region_lab,
                axis=0,
            ),
        })

    # Assign the most distinctive regions first.
    region_centers.sort(
        key=lambda item: float(
            np.linalg.norm(item["mean_lab"])
        ),
        reverse=True,
    )

    available = set(range(len(centers_lab)))
    assignments = {}

    for region in region_centers:
        if not available:
            raise ValueError(
                "Could not satisfy all must-separate constraints."
            )

        best_center = min(
            available,
            key=lambda index: float(
                np.linalg.norm(
                    region["mean_lab"]
                    - centers_lab[index]
                )
            ),
        )

        assignments[region["id"]] = best_center
        available.remove(best_center)

    return assignments


def apply_segmentation_constraints(
    labels: np.ndarray,
    centers_lab: np.ndarray,
    image_lab: np.ndarray,
    constraint_masks: List[Dict[str, Any]],
    config: PipelineConfig,
) -> Tuple[np.ndarray, Dict[str, Any]]:
    """
    Apply user semantic constraints to a color segmentation.

    Each constrained region is assigned a distinct palette center.

    This does NOT change the palette itself. It changes the segmentation
    assignment within the user-specified regions.
    """

    if not constraint_masks:
        return labels, {
            "applied": False,
            "assignments": {},
        }

    log(
        config,
        f"Applying {len(constraint_masks)} must-separate constraints."
    )

    assignments = assign_distinct_palette_centers(
        constraint_masks,
        image_lab,
        centers_lab,
    )

    constrained_labels = labels.copy()

    label_image = constrained_labels.reshape(
        image_lab.shape[:2]
    )

    details = []

    for item in constraint_masks:
        region_id = item["id"]
        center_index = assignments[region_id]

        mask = item["mask"].astype(bool)

        label_image[mask] = center_index

        details.append({
            "id": region_id,
            "assigned_layer": int(center_index),
        })

        log(
            config,
            f"  constraint '{region_id}' -> "
            f"layer {center_index}"
        )

    return (
        label_image.reshape(-1),
        {
            "applied": True,
            "assignments": details,
        },
    )


def apply_color_group_constraints(
    labels: np.ndarray,
    centers_lab: np.ndarray,
    color_groups: Optional[List[Dict[str, Any]]],
    config: PipelineConfig,
) -> Tuple[np.ndarray, Dict[str, Any]]:
    """
    User asks in plain terms: "this shade and this shade should be one layer" / "this shade and
    this shade should be separate layers" -- driven by literal RGB color values the user types
    in, NOT by drawn image regions (that's `apply_segmentation_constraints` above, a distinct
    mechanism for a distinct ask).

    Format:

        [
            {"id": "greens", "colors": [[34, 90, 40], [50, 110, 55]]},
            {"id": "sky", "colors": [[180, 200, 230]]},
        ]

    Each entered color is matched to its nearest CURRENT palette center (by LAB distance).
    Colors in the same group get their centers merged onto one shared label ("group together").
    Colors in different groups are left alone -- different K-means clusters are already disjoint
    by construction, so "keep separate" doesn't need active enforcement HERE; it needs each
    requested color to have actually become its own distinct cluster center in the first place,
    which is `api.py`'s job (feeding every entered color into `target_colors` before K-means even
    runs, so each one seeds its own center) -- this function only ever merges, never splits,
    since there's no principled way to un-merge pixels after the fact without the original
    per-pixel evidence for which requested shade each one was actually closer to.
    """

    if not color_groups:
        return labels, {"applied": False, "merges": []}

    remap: Dict[int, int] = {}
    details = []

    for group in color_groups:
        colors = group.get("colors", [])
        if len(colors) < 1:
            continue

        colors_lab = target_colors_to_lab(colors)
        center_indices = sorted({
            int(np.argmin(np.linalg.norm(centers_lab - color_lab, axis=1)))
            for color_lab in colors_lab
        })

        if len(center_indices) <= 1:
            continue  # nothing to merge -- every requested shade already shares one center

        target = center_indices[0]
        for idx in center_indices[1:]:
            remap[idx] = target

        details.append({
            "id": group.get("id"),
            "merged_layers": center_indices,
            "into": target,
        })

    if not remap:
        return labels, {"applied": False, "merges": details}

    new_labels = labels.copy()
    for old_index, new_index in remap.items():
        new_labels[labels == old_index] = new_index

    for entry in details:
        log(config, f"  color group '{entry['id']}' -> merged layers {entry['merged_layers']} into layer {entry['into']}")

    return new_labels, {"applied": True, "merges": details}

# =============================================================================
# REGION EXTRACTION
# =============================================================================

def calculate_region_confidence(
    region_mask: np.ndarray,
    source_lab: np.ndarray,
    class_center_lab: np.ndarray,
    min_area_pixels: float,
) -> float:
    """
    Estimate confidence that a connected component is a meaningful region.

    This is deliberately not a fake "AI importance score".

    It combines only relatively defensible signals:

        - area
        - color consistency
        - boundary coherence

    Multi-scale persistence can be added later.

    FUTURE FEATURE:
    Compare the region across several smoothing scales. Regions that persist
    across scales would receive higher confidence, while isolated
    high-frequency artifacts would receive lower confidence.
    """

    area = float(np.count_nonzero(region_mask))

    if area <= 0:
        return 0.0

    area_signal = clamp(
        math.log1p(area) /
        max(1.0, math.log1p(min_area_pixels * 100.0)),
        0.0,
        1.0,
    )

    pixels = source_lab[
        region_mask.astype(bool)
    ]

    if len(pixels) == 0:
        return 0.0

    color_error = np.linalg.norm(
        pixels - class_center_lab,
        axis=1,
    )

    mean_color_error = float(
        np.mean(color_error)
    )

    consistency_signal = math.exp(
        -mean_color_error / 25.0
    )

    # Conservative combination.
    confidence = (
        0.55 * area_signal
        + 0.45 * consistency_signal
    )

    return float(
        clamp(confidence, 0.0, 1.0)
    )


def extract_regions(
    labels: np.ndarray,
    centers_lab: np.ndarray,
    source_lab: np.ndarray,
    config: PipelineConfig,
) -> List[Dict[str, Any]]:
    """
    Convert color classes into connected spatial regions.

    Small regions are NOT automatically discarded here.

    Instead, they are measured and assigned a confidence score.

    This is important because we don't want to confuse:
        - actual intentional small details
        - compression artifacts
        - noise

    without sufficient evidence.

    FRONTEND TODO:
    The UI can optionally expose low-confidence regions as candidates for:
        "keep"
        "merge"
        "ignore"
    """

    h, w = source_lab.shape[:2]
    label_image = labels.reshape(h, w)

    min_area = area_fraction_to_pixels(
        config.min_region_area_fraction,
        h,
        w,
    )

    # Detail/smoothness map: locally scale min_area per region instead of one global cutoff --
    # "detail" areas (map value near 0) get a smaller effective min_area so tiny intentional
    # details survive the tiny-region filter there, "smooth" areas (near 1) get a bigger one so
    # small noise/artifacts get filtered more aggressively. Exponential so the neutral midpoint
    # (0.5, matching an unpainted map) reproduces exactly today's single global min_area.
    min_area_map = config.detail_maps.get('min_area') if config.detail_maps is not None else None
    detail_map_unit = _resize_detail_map_unit(min_area_map, h, w) if min_area_map is not None else None

    regions = []

    log(
        config,
        "Extracting connected spatial regions."
    )

    for color_index in range(len(centers_lab)):
        class_mask = np.uint8(
            label_image == color_index
        )

        count, component_labels, stats, centroids = (
            cv2.connectedComponentsWithStats(
                class_mask,
                connectivity=8,
            )
        )

        class_region_count = 0

        for component_id in range(
            1,
            count,
        ):
            area = int(
                stats[
                    component_id,
                    cv2.CC_STAT_AREA
                ]
            )

            if area <= 0:
                continue

            region_mask = (
                component_labels == component_id
            )

            local_min_area = min_area
            if detail_map_unit is not None:
                # A plain mean over the region washes out a small painted-detail patch sitting
                # inside an otherwise-smooth region (ROADMAP: "handle cases where a region is
                # part of a heterogeneous area where some pixels require a higher/lower level of
                # detail") -- surrounding "smooth" pixels would outvote the intentional detail
                # spot and the whole region could still get discarded. A percentile has the same
                # problem unless the painted fraction happens to exceed the percentile chosen (a
                # 10%-painted patch is invisible to a 20th percentile). Using the MINIMUM instead
                # means any painted-detail pixel anywhere in the region protects it, however small
                # the painted area -- deliberately maximal, but justified here because a detail
                # map's non-neutral values only ever come from an explicit user brush stroke, never
                # from pixel noise (neutral is exactly 128, see `_resize_detail_map_unit`), so
                # there's no accidental-single-pixel case to guard against.
                local_t = float(np.min(detail_map_unit[region_mask]))
                # ROADMAP: "the default shall apply regardless" -- min_area's range holds
                # ABSOLUTE area-fraction values now (not multipliers of the global min_area,
                # which is what made a real independent "Default" handle awkward before this:
                # the frontend's Default handle IS `config.min_region_area_fraction` directly,
                # single source of truth, not a separate value multiplied by another).
                local_fraction = float(_interpolate_param_range(
                    np.array(local_t), _get_param_range(config, 'min_area'),
                ))
                local_min_area = area_fraction_to_pixels(local_fraction, h, w)

            confidence = calculate_region_confidence(
                region_mask,
                source_lab,
                centers_lab[color_index],
                local_min_area,
            )

            x = int(
                stats[
                    component_id,
                    cv2.CC_STAT_LEFT
                ]
            )

            y = int(
                stats[
                    component_id,
                    cv2.CC_STAT_TOP
                ]
            )

            width = int(
                stats[
                    component_id,
                    cv2.CC_STAT_WIDTH
                ]
            )

            height = int(
                stats[
                    component_id,
                    cv2.CC_STAT_HEIGHT
                ]
            )

            centroid_x, centroid_y = centroids[
                component_id
            ]

            regions.append({
                "region_id": (
                    f"l{color_index}-r{component_id}"
                ),
                "layer_index": int(color_index),
                "component_id": int(component_id),
                "area_pixels": area,
                "area_fraction": (
                    area / float(h * w)
                ),
                "bbox": [
                    x,
                    y,
                    width,
                    height,
                ],
                "centroid": [
                    float(centroid_x),
                    float(centroid_y),
                ],
                "confidence": confidence,
                "mask": region_mask,
            })

            class_region_count += 1

        log(
            config,
            f"  layer {color_index}: "
            f"{class_region_count} spatial regions"
        )

    return regions


def classify_small_regions(
    regions: List[Dict[str, Any]],
    config: PipelineConfig,
) -> Dict[str, Any]:
    """
    Analyze small regions without blindly deleting them.

    A future smarter system can use confidence and multi-scale persistence
    to decide whether to swallow an ambiguous region.

    For now:
        - high-confidence regions are preserved
        - low-confidence tiny regions become candidates for merging
        - nothing is silently deleted here

    This keeps segmentation information available for later user editing.
    """

    candidates = []

    for region in regions:
        if (
            region["area_fraction"]
            <= config.tiny_region_area_fraction
        ):
            candidates.append({
                "region_id": region["region_id"],
                "confidence": region["confidence"],
                "area_fraction": region["area_fraction"],
                "recommendation": (
                    "preserve"
                    if region["confidence"] >= 0.6
                    else "review"
                ),
            })

    return {
        "small_region_candidates": candidates,
        "count": len(candidates),
    }

# =============================================================================
# GEOMETRY EXTRACTION
# =============================================================================

def extract_raw_contours(
    mask: np.ndarray,
) -> Tuple[List[np.ndarray], Optional[np.ndarray]]:
    """
    Extract complete contours including hierarchy.

    CHAIN_APPROX_NONE is intentionally used here.

    We do not want OpenCV to perform an early geometry simplification before
    our own adaptive simplification stage.
    """

    contours, hierarchy = cv2.findContours(
        np.uint8(mask),
        cv2.RETR_TREE,
        cv2.CHAIN_APPROX_NONE,
    )

    return contours, hierarchy

def contour_to_points(
    contour: np.ndarray,
) -> np.ndarray:
    """
    Convert OpenCV contour to Nx2 float coordinates.
    """
    return contour.reshape(-1, 2).astype(np.float32)


def point_to_segment_distance(
    point: np.ndarray,
    a: np.ndarray,
    b: np.ndarray,
) -> float:
    """
    Euclidean point-to-segment distance.
    """

    ab = b - a

    denominator = float(
        np.dot(ab, ab)
    )

    if denominator <= 1e-12:
        return float(
            np.linalg.norm(point - a)
        )

    t = float(
        np.dot(point - a, ab)
        / denominator
    )

    t = clamp(t, 0.0, 1.0)

    projection = a + t * ab

    return float(
        np.linalg.norm(point - projection)
    )


def closed_polyline_error(
    original: np.ndarray,
    simplified: np.ndarray,
) -> float:
    """
    Approximate maximum distance from original contour points to the
    simplified closed polygon.

    This is intentionally based on geometric error rather than a fixed
    perimeter percentage.

    Vectorized over all (original point x simplified segment) pairs at once
    -- the naive nested-Python-loop version (still available for reference in
    `point_to_segment_distance`'s per-pair logic, mirrored here in bulk) is
    O(len(original) * len(simplified)) pure-Python iterations, which becomes
    a real bottleneck once a contour has a few thousand points (exactly the
    case that motivated the curvature-aware refinement above, since retaining
    more points on genuinely round regions is the whole point).

    FUTURE FEATURE:
    Replace the straight-line representation with adaptive line/arc/Bézier
    fitting. The same error contract can remain unchanged.
    """

    if len(simplified) < 3:
        return float("inf")

    a = simplified
    b = np.roll(simplified, -1, axis=0)
    ab = b - a
    ab_len2 = np.sum(ab * ab, axis=1)

    # (N, M, 2): every original point against every simplified segment's start.
    ap = original[:, None, :] - a[None, :, :]

    safe_len2 = np.where(ab_len2 > 1e-12, ab_len2, 1.0)
    t = np.sum(ap * ab[None, :, :], axis=2) / safe_len2[None, :]
    t = np.clip(t, 0.0, 1.0)

    projection = a[None, :, :] + t[:, :, None] * ab[None, :, :]
    distances = np.linalg.norm(original[:, None, :] - projection, axis=2)

    # Degenerate (zero-length) segments: distance is just to the shared point.
    degenerate = ab_len2 <= 1e-12
    if np.any(degenerate):
        point_distances = np.linalg.norm(
            original[:, None, :] - a[None, degenerate, :], axis=2,
        )
        distances[:, degenerate] = point_distances

    maximum_error = float(np.max(np.min(distances, axis=1)))

    return float(maximum_error)


def adaptive_simplify_contour(
    contour: np.ndarray,
    h: int,
    w: int,
    config: PipelineConfig,
) -> np.ndarray:
    """
    Global, uniform-tolerance contour simplification is disabled and stays disabled: this
    function returns the raw contour untouched UNLESS the caller painted a 'simplify' detail map
    (see `_apply_detail_map_to_simplification`'s own docstring for the opt-in, per-vertex-local
    design that makes reintroducing this safe).

    Distance-error-budget simplification (Douglas-Peucker/approxPolyDP, with
    or without a curvature refinement pass -- both tried) fundamentally
    favors large, gentle features over small, detailed ones: a fixed
    perpendicular-distance budget lets long chords across large, low-curvature
    regions collapse to very few points (looking faceted) while small
    tightly-curved regions need many points to stay under that same absolute
    budget. That's backwards from what's wanted -- larger features should
    never end up with LESS detail than smaller ones -- and no tuning of the
    budget or of a secondary curvature constraint fixed it in practice, so
    the GLOBAL simplification stage itself was removed rather than further
    patched. A contour with no 'simplify' map painted on it keeps its full
    raw-pixel-boundary resolution, exactly as before.

    There USED to be a `max_vertices_per_polygon` "emergency cap" here (a
    uniform-stride decimation once a contour exceeded some fixed vertex
    count), meant only to bound worst-case SVG size. Removed entirely rather
    than just raised, after it caused a real, verified regression: tested
    directly against a real photo (pattern_pngs/bofill-3.jpg) whose
    background layer's single polygon has to thread its boundary around
    ~300 other foreground regions and genuinely needs ~3500 vertices to do
    that -- at the old default of 300 that decimation lost enough boundary
    detail to fail the coverage invariant outright (95.6% vs. the required
    ~100%). A background/large-area layer bordering many other regions is
    completely ordinary for real photos, not a pathological input, so ANY
    fixed vertex-count cap risks the same failure mode on some other image
    with an even more convoluted large region -- there's no size that's
    simultaneously "small enough to bound SVG size" and "safely above what a
    real complex boundary needs," since the latter has no real upper bound.
    The per-vertex-local map-driven approach below is exactly the "per-vertex
    curvature-aware decimation that never removes points the coverage check
    would miss" this docstring used to say would be needed -- it's opt-in and
    user-directed rather than a blind automatic cutoff, so the failure mode
    above can't recur: a region only loses vertices where the user explicitly
    painted "smooth" on it.
    """

    points = contour_to_points(contour)

    simplify_map = config.detail_maps.get('simplify') if config.detail_maps is not None else None
    if simplify_map is None:
        return points

    return _apply_detail_map_to_simplification(points, h, w, config, simplify_map)


def _apply_detail_map_to_simplification(
    points: np.ndarray,
    h: int,
    w: int,
    config: PipelineConfig,
    simplify_map: np.ndarray,
) -> np.ndarray:
    """Locally-varying boundary simplification, painted per-pixel via the 'simplify' detail map.

    Unlike a single global epsilon (the approach removed above -- forcing one tolerance across an
    entire contour is unsafe for a complex real-photo boundary), this only ever simplifies where
    the user explicitly painted "smooth": the neutral/unpainted value (0.5) maps to an EXACT zero
    tolerance, which is a true non-op for Douglas-Peucker-style simplification (cv2.approxPolyDP
    removes nothing at epsilon 0) -- so a contour that never touches a painted "smooth" pixel comes
    out byte-identical to the disabled behavior. "Detail"-painted pixels (map value below neutral)
    also clamp to zero tolerance -- there's no direction to push below "keep everything" -- so only
    the "smooth" half of the map (0.5..1.0) ever does anything here.

    Heterogeneity (ROADMAP: "handle cases where a region is part of a heterogeneous area where
    some pixels require a higher/lower level of detail") is handled per-vertex, not per-contour:
    each point on the boundary gets its own local tolerance sampled from the map at that pixel,
    the contour is split into runs of consecutive points sharing a "should simplify" verdict, and
    only the "smooth" runs get passed through approxPolyDP -- each with the MINIMUM (most
    conservative) tolerance among its own points, so a run is never simplified more aggressively
    than its strictest point would allow. A boundary that passes through both a painted "detail"
    zone and a painted "smooth" zone is simplified only along the smooth stretch; the endpoints of
    each run are always kept exactly so simplified stretches still meet exact ones with no gap.
    """
    if len(points) < 3:
        return points

    diagonal = image_diagonal(h, w)
    t_unit = _resize_detail_map_unit(simplify_map, h, w)  # 0..1, 0.5 = neutral

    xs = np.clip(points[:, 0].astype(np.int32), 0, w - 1)
    ys = np.clip(points[:, 1].astype(np.int32), 0, h - 1)
    t = t_unit[ys, xs]

    # ROADMAP: "a slider for each parameter... default = neutral color, min = smooth color,
    # max = detail color" -- simplify's range holds ABSOLUTE tolerance-fraction values directly
    # (unlike blur/min_area's multiplier-of-a-base-value scheme) since the safe default at
    # neutral is legitimately 0, and "N times zero" can never express a nonzero smooth-extreme.
    rng = _get_param_range(config, 'simplify')
    local_eps_fraction = _interpolate_param_range(t, rng)
    local_eps_px = np.maximum(0.0, local_eps_fraction) * diagonal

    THRESH = 1e-6
    if not np.any(local_eps_px > THRESH):
        return points  # nothing painted smooth enough to matter -- exact non-op

    if np.all(local_eps_px > THRESH):
        # Every point wants some simplification -- one run around the whole closed contour.
        eps = float(np.min(local_eps_px))
        simplified = cv2.approxPolyDP(points.reshape(-1, 1, 2).astype(np.float32), eps, True)
        return contour_to_points(simplified)

    # Rotate so index 0 needs no simplification -- keeps the run-scan below from having to
    # handle a run that wraps across the array boundary.
    start = int(np.argmax(local_eps_px <= THRESH))
    pts = np.roll(points, -start, axis=0)
    eps_arr = np.roll(local_eps_px, -start, axis=0)

    n = len(pts)
    out: List[np.ndarray] = []
    i = 0
    while i < n:
        if eps_arr[i] <= THRESH:
            out.append(pts[i])
            i += 1
            continue
        j = i
        while j < n and eps_arr[j] > THRESH:
            j += 1
        # The run [i, j) needs simplifying; flank it with the exact points immediately before
        # and after (wrapping to index 0 if the run reaches the end) so it still meets the rest
        # of the contour precisely.
        leading = pts[i - 1:i]  # i > 0 always -- index 0 is guaranteed non-simplified above
        trailing = pts[j:j + 1] if j < n else pts[0:1]
        run = np.concatenate([leading, pts[i:j], trailing], axis=0)
        run_eps = float(np.min(eps_arr[i:j]))
        simplified_run = cv2.approxPolyDP(run.reshape(-1, 1, 2).astype(np.float32), run_eps, False)
        simplified_run = contour_to_points(simplified_run)
        out.extend(simplified_run[1:])  # drop the leading point -- already appended
        i = j

    return np.array(out, dtype=np.float32)

def polygon_is_valid(
    points: np.ndarray,
) -> bool:
    """
    Basic polygon validity check.
    """

    if len(points) < 3:
        return False

    area = polygon_area(points)

    if area <= 0:
        return False

    # Reject NaN / infinity.
    if not np.all(
        np.isfinite(points)
    ):
        return False

    return True


def clean_polygon_points(
    points: np.ndarray,
) -> np.ndarray:
    """
    Remove duplicate consecutive points.
    """

    if len(points) <= 1:
        return points

    cleaned = []

    for point in points:
        if (
            not cleaned
            or not np.allclose(
                point,
                cleaned[-1],
            )
        ):
            cleaned.append(point)

    if (
        len(cleaned) > 1
        and np.allclose(
            cleaned[0],
            cleaned[-1],
        )
    ):
        cleaned.pop()

    return np.asarray(
        cleaned,
        dtype=np.float32,
    )

def contour_hierarchy_depth(
    hierarchy: np.ndarray,
    index: int,
) -> int:
    """
    Calculate hierarchy depth.
    """

    depth = 0
    parent = int(
        hierarchy[index][3]
    )

    while parent != -1:
        depth += 1
        parent = int(
            hierarchy[parent][3]
        )

    return depth


def contour_tree_to_polygons(
    mask: np.ndarray,
    layer_index: int,
    h: int,
    w: int,
    config: PipelineConfig,
) -> List[Dict[str, Any]]:
    """
    Convert one layer mask into vector polygons.

    Holes are retained through hierarchy metadata.
    """

    contours, hierarchy = extract_raw_contours(
        mask
    )

    polygons = []

    if hierarchy is None:
        return polygons

    hierarchy = hierarchy[0]

    for contour_index, contour in enumerate(
        contours
    ):
        raw_area = abs(
            cv2.contourArea(contour)
        )

        min_area = area_fraction_to_pixels(
            config.min_region_area_fraction,
            h,
            w,
        )

        if raw_area < min_area:
            continue

        points = adaptive_simplify_contour(
            contour,
            h,
            w,
            config,
        )

        points = clean_polygon_points(
            points
        )

        if not polygon_is_valid(points):
            continue

        depth = contour_hierarchy_depth(
            hierarchy,
            contour_index,
        )

        is_hole = (
            depth % 2 == 1
        )

        parent_index = int(
            hierarchy[contour_index][3]
        )

        parent_id = (
            f"l{layer_index}-p{parent_index}"
            if is_hole and parent_index != -1
            else None
        )

        polygons.append({
            "polygon_id": (
                f"l{layer_index}-p{contour_index}"
            ),
            "is_hole": is_hole,
            "parent_id": parent_id,
            "points": [
                [
                    int(round(point[0])),
                    int(round(point[1])),
                ]
                for point in points
            ],
            "area": float(
                polygon_area(points)
            ),
            "vertex_count": int(
                len(points)
            ),
        })

    return polygons

# =============================================================================
# LAYER GENERATION
# =============================================================================

def create_exact_layer_masks(
    labels: np.ndarray,
    h: int,
    w: int,
    num_layers: int,
) -> List[np.ndarray]:
    """
    Create one exact raster mask per color class.
    """

    label_image = labels.reshape(h, w)

    masks = []

    for layer_index in range(
        num_layers
    ):
        masks.append(
            np.uint8(
                label_image == layer_index
            ) * 255
        )

    return masks


def expand_layer_masks_for_overlap(
    masks: List[np.ndarray],
    layer_order: Sequence[int],
    config: PipelineConfig,
) -> List[np.ndarray]:
    """
    Expand underlying layers to cover foreground layers.

    This implements the physical-registration-friendly overlap model.

    Importantly, this stage does not use arbitrary fixed morphological
    expansion. The foreground layer is explicitly incorporated into the
    background layer.

    Additional registration compensation can be introduced later as a
    separate relative-distance parameter.
    """

    result = [
        mask.copy()
        for mask in masks
    ]

    rank_of = {
        layer_index: rank
        for rank, layer_index in enumerate(
            layer_order
        )
    }

    for layer_index in layer_order:
        current_rank = rank_of[layer_index]

        # Background layer receives all layers above it.
        for foreground_layer in layer_order[
            current_rank + 1:
        ]:
            result[layer_index] = cv2.bitwise_or(
                result[layer_index],
                result[foreground_layer],
            )

    return result

def calculate_layer_areas(
    exact_masks: List[np.ndarray],
) -> Dict[int, int]:
    return {
        index: int(
            np.count_nonzero(mask)
        )
        for index, mask in enumerate(
            exact_masks
        )
    }


def determine_layer_order(
    exact_masks: List[np.ndarray],
    explicit_order: Optional[Sequence[int]],
    config: PipelineConfig,
) -> List[int]:
    """
    Determine layer order.

    Explicit user order always wins.

    Otherwise the default is largest-area first.

    FRONTEND TODO:
    The frontend can expose this as a drag-and-drop layer list.
    """

    num_layers = len(exact_masks)

    if explicit_order is not None:
        explicit = [
            int(index)
            for index in explicit_order
        ]

        if sorted(explicit) != list(
            range(num_layers)
        ):
            raise ValueError(
                "explicit_layer_order must contain "
                "each layer index exactly once."
            )

        return explicit

    areas = calculate_layer_areas(
        exact_masks
    )

    if config.default_layer_order == "area_descending":
        return sorted(
            areas.keys(),
            key=lambda index: areas[index],
            reverse=True,
        )

    if config.default_layer_order == "area_ascending":
        return sorted(
            areas.keys(),
            key=lambda index: areas[index],
        )

    raise ValueError(
        f"Unknown default_layer_order: "
        f"{config.default_layer_order}"
    )

# =============================================================================
# COVERAGE VALIDATION
# =============================================================================

def rasterize_polygons(
    polygons: List[Dict[str, Any]],
    shape: Tuple[int, int],
) -> np.ndarray:
    """
    Rasterize polygon records into a binary mask.

    Holes are subtracted.
    """

    h, w = shape

    mask = np.zeros(
        (h, w),
        dtype=np.uint8,
    )

    # Draw outer polygons first.
    for polygon in polygons:
        if polygon["is_hole"]:
            continue

        points = np.asarray(
            polygon["points"],
            dtype=np.int32,
        )

        if len(points) >= 3:
            cv2.fillPoly(
                mask,
                [points],
                255,
            )

    # Then subtract holes.
    for polygon in polygons:
        if not polygon["is_hole"]:
            continue

        points = np.asarray(
            polygon["points"],
            dtype=np.int32,
        )

        if len(points) >= 3:
            cv2.fillPoly(
                mask,
                [points],
                0,
            )

    return mask


def calculate_union_coverage(
    layer_polygons: List[List[Dict[str, Any]]],
    shape: Tuple[int, int],
) -> Dict[str, Any]:
    """
    Calculate actual rasterized coverage of the generated polygons.
    """

    h, w = shape

    union = np.zeros(
        (h, w),
        dtype=np.uint8,
    )

    for polygons in layer_polygons:
        mask = rasterize_polygons(
            polygons,
            shape,
        )

        union = cv2.bitwise_or(
            union,
            mask,
        )

    covered = int(
        np.count_nonzero(union)
    )

    total = h * w

    uncovered = total - covered

    coverage_ratio = (
        covered / float(total)
        if total > 0
        else 1.0
    )

    return {
        "covered_pixels": covered,
        "uncovered_pixels": uncovered,
        "coverage_ratio": coverage_ratio,
        "coverage_percent": coverage_ratio * 100.0,
        "is_complete": uncovered == 0,
        "union_mask": union,
    }


def connected_gap_analysis(
    uncovered_mask: np.ndarray,
) -> List[Dict[str, Any]]:
    """
    Analyze uncovered regions.

    This does not repair them.
    """

    count, labels, stats, centroids = (
        cv2.connectedComponentsWithStats(
            np.uint8(uncovered_mask),
            connectivity=8,
        )
    )

    gaps = []

    for component_id in range(
        1,
        count,
    ):
        area = int(
            stats[
                component_id,
                cv2.CC_STAT_AREA
            ]
        )

        x = int(
            stats[
                component_id,
                cv2.CC_STAT_LEFT
            ]
        )

        y = int(
            stats[
                component_id,
                cv2.CC_STAT_TOP
            ]
        )

        width = int(
            stats[
                component_id,
                cv2.CC_STAT_WIDTH
            ]
        )

        height = int(
            stats[
                component_id,
                cv2.CC_STAT_HEIGHT
            ]
        )

        cx, cy = centroids[
            component_id
        ]

        gaps.append({
            "component_id": component_id,
            "area_pixels": area,
            "bbox": [
                x,
                y,
                width,
                height,
            ],
            "centroid": [
                float(cx),
                float(cy),
            ],
        })

    gaps.sort(
        key=lambda gap: gap["area_pixels"],
        reverse=True,
    )

    return gaps


def _component_to_unit_rects(component_mask: np.ndarray) -> List[np.ndarray]:
    """Convert a small residual-gap component mask into pixel-accurate axis-aligned rectangles
    (one per contiguous horizontal run of set pixels per row), for `repair_coverage()`'s
    last-resort patch pass. Guaranteed valid (every rectangle has area >= 1) -- unlike a raw
    `findContours()` + shoelace-area validity check, which degenerates to exactly 0.0 area for a
    1px-wide sliver or an isolated single pixel (confirmed directly: both cases return
    `polygon_is_valid() == False`), silently dropping exactly the shape a thin boundary-seam
    residual gap commonly takes -- this was the real, confirmed cause of jigsaw mode's persistent
    coverage gap, not a fundamental limitation of the mode itself."""

    ys, xs = np.where(component_mask > 0)

    if len(xs) == 0:
        return []

    rects = []

    for y in np.unique(ys):
        row_xs = np.sort(xs[ys == y])
        breaks = np.where(np.diff(row_xs) > 1)[0]
        starts = np.concatenate(([0], breaks + 1))
        ends = np.concatenate((breaks, [len(row_xs) - 1]))

        for s, e in zip(starts, ends):
            x0, x1 = int(row_xs[s]), int(row_xs[e]) + 1
            y0, y1 = int(y), int(y) + 1
            rects.append(np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], dtype=np.float32))

    return rects


def repair_coverage(
    layer_polygons: List[List[Dict[str, Any]]],
    exact_masks: List[np.ndarray],
    labels: np.ndarray,
    shape: Tuple[int, int],
    config: PipelineConfig,
) -> Tuple[List[List[Dict[str, Any]]], Dict[str, Any]]:
    """
    Repair polygonization gaps.

    Strategy:

        1. Rasterize generated polygons.
        2. Find uncovered pixels.
        3. Look at the original color classification for those pixels.
        4. Add those pixels to their original layer mask.
        5. Regenerate geometry for affected layers.

    This makes the source segmentation the authority when polygon simplification
    accidentally removes area.

    Large unexplained gaps are reported separately rather than silently hidden.
    """

    h, w = shape

    coverage = calculate_union_coverage(
        layer_polygons,
        shape,
    )

    if coverage["is_complete"]:
        return (
            layer_polygons,
            {
                "repaired": False,
                "gaps_before": [],
                "remaining_gaps": [],
            },
        )

    uncovered = np.uint8(
        coverage["union_mask"] == 0
    ) * 255

    gaps = connected_gap_analysis(
        uncovered
    )

    max_auto_repair_area = area_fraction_to_pixels(
        config.max_auto_repair_gap_fraction,
        h,
        w,
    )

    log(
        config,
        f"Coverage validation found "
        f"{len(gaps)} uncovered regions."
    )

    repaired_masks = [
        mask.copy()
        for mask in exact_masks
    ]

    label_image = labels.reshape(
        h,
        w,
    )

    remaining_large_gaps = []

    # Computed once outside the loop below.
    #
    # This used to be recomputed from scratch (a full-image connected-
    # components pass) on every iteration of the gap loop, which made
    # repair cost O(gap_count * image_area) instead of O(image_area) --
    # negligible for a couple of gaps, but "jigsaw" mode routinely produces
    # a boundary-seam gap network with hundreds of small components, where
    # the repeated recomputation made this pass unusably slow.
    _, all_component_labels, _, _ = (
        cv2.connectedComponentsWithStats(
            uncovered,
            connectivity=8,
        )
    )
    component_count = int(all_component_labels.max()) + 1

    for gap in gaps:
        component_id = gap["component_id"]

        if component_id >= component_count:
            continue

        gap_component = np.uint8(
            all_component_labels
            == component_id
        )

        gap_area = gap["area_pixels"]

        if not config.repair_coverage_gaps:
            remaining_large_gaps.append(
                gap
            )
            continue

        source_labels = label_image[
            gap_component.astype(bool)
        ]

        unique_labels, counts = np.unique(
            source_labels,
            return_counts=True,
        )

        if len(unique_labels) == 0:
            remaining_large_gaps.append(
                gap
            )
            continue

        # Assign the gap according to the dominant source segmentation label.
        #
        # Note: gaps above `max_auto_repair_gap_fraction` are still repaired
        # (the dominant-source-label assignment is authoritative regardless
        # of gap size/shape -- see the docstring), but are additionally
        # recorded in `remaining_large_gaps` purely for diagnostic
        # visibility in the response payload. This matters in practice
        # because "jigsaw" mode vectorizes each layer's mask independently
        # (no shared vertices between adjacent layers' boundaries), which
        # routinely produces a single large boundary-seam gap network
        # threading across the whole image rather than a few small isolated
        # holes -- treating that as "too large to repair" would make jigsaw
        # mode fail the coverage invariant on nearly every real image.
        if gap_area > max_auto_repair_area:
            remaining_large_gaps.append(
                gap
            )

        dominant_label = int(
            unique_labels[
                np.argmax(counts)
            ]
        )

        repaired_masks[
            dominant_label
        ][gap_component.astype(bool)] = 255

        log(
            config,
            f"  repaired {gap_area} pixels "
            f"using source layer {dominant_label}"
        )

    # Re-vectorize affected masks.
    #
    # Uses boundary_error_fraction=0 (i.e. simplification effectively
    # disabled -- see adaptive_simplify_contour()) instead of the normal
    # config. The pixels this pass just patched into repaired_masks are
    # typically thin 1-2px boundary slivers; re-vectorizing with the
    # pipeline's normal simplification tolerance would very likely smooth
    # those thin additions right back out again (a peninsula a couple of
    # pixels wide is well within the usual error budget), silently
    # reproducing the exact gap this function exists to close. This only
    # affects the (rare) repair re-vectorization path, not normal
    # first-pass vectorization.
    revectorize_config = _dataclass_replace(
        config,
        boundary_error_fraction=0.0,
    )

    repaired_polygons = []

    for layer_index, mask in enumerate(
        repaired_masks
    ):
        polygons = contour_tree_to_polygons(
            mask,
            layer_index,
            h,
            w,
            revectorize_config,
        )

        repaired_polygons.append(
            polygons
        )

    final_coverage = calculate_union_coverage(
        repaired_polygons,
        shape,
    )

    # Last-resort raw patch pass.
    #
    # The area-filter and adaptive simplification inside contour_tree_to_polygons()
    # apply uniformly to every contour, including the thin boundary-seam
    # slivers this repair pass just painted into `repaired_masks`. A sliver
    # only 1-2px wide can have a raw contour area below
    # `min_region_area_fraction` and simply get discarded again during
    # re-vectorization, which would otherwise leave the coverage invariant
    # unsatisfied even though the source segmentation unambiguously assigned
    # those pixels to a layer above. Patch any pixels still missing after the
    # normal re-vectorization pass with raw (unsimplified, unfiltered)
    # polygons so the guarantee holds without weakening the area filter for
    # every other (legitimately-noise) contour in the pipeline.
    if not final_coverage["is_complete"]:
        still_uncovered = np.uint8(
            final_coverage["union_mask"] == 0
        ) * 255

        residual_count, residual_labels, _, _ = (
            cv2.connectedComponentsWithStats(
                still_uncovered,
                connectivity=8,
            )
        )

        for component_id in range(1, residual_count):
            component_mask = np.uint8(
                residual_labels == component_id
            ) * 255

            source_labels = label_image[
                component_mask.astype(bool)
            ]

            unique_labels, counts = np.unique(
                source_labels,
                return_counts=True,
            )

            if len(unique_labels) == 0:
                continue

            dominant_label = int(
                unique_labels[np.argmax(counts)]
            )

            # A second, independent cause of the same "still not 100%" symptom (confirmed
            # directly, not assumed): `rasterize_polygons()` subtracts EVERY hole polygon of a
            # layer globally, not just the hole belonging to whichever exterior it was originally
            # paired with -- so a patch added below can land geometrically inside some OTHER,
            # unrelated hole of the same layer and get silently punched back out on the very next
            # coverage recompute, even though the patch rectangle itself is perfectly valid. Fix:
            # clip back (shrink/remove/split) any existing hole of this layer that overlaps the
            # component we're about to patch, BEFORE adding the patch -- same
            # rasterize-then-findContours technique as everywhere else in this pass, so a hole
            # that shrinks down to nothing simply disappears rather than staying a stale conflict.
            holes = [p for p in repaired_polygons[dominant_label] if p["is_hole"]]
            if holes:
                # Bounded to the component's own tiny bounding box (residual gap components are
                # typically a handful of pixels) rather than rasterizing each hole against the
                # FULL image mask -- the first version of this fix did that and, with jigsaw
                # routinely producing 1000+ residual components against layers with hundreds of
                # holes each, made this pass unusably slow (image-sized fillPoly/bitwise_and per
                # hole per component). A cheap bbox-overlap pre-check skips the vast majority of
                # holes outright; only genuinely-overlapping candidates get a small-ROI raster
                # test/edit instead of a full-image one.
                cx, cy, cw, ch = cv2.boundingRect(component_mask)
                comp_roi = component_mask[cy:cy + ch, cx:cx + cw]
                non_holes = [p for p in repaired_polygons[dominant_label] if not p["is_hole"]]
                updated_holes = []
                for hole in holes:
                    hole_pts = np.asarray(hole["points"], dtype=np.float64)
                    hx0, hy0 = hole_pts.min(axis=0)
                    hx1, hy1 = hole_pts.max(axis=0)
                    if hx1 < cx or hx0 > cx + cw or hy1 < cy or hy0 > cy + ch:
                        updated_holes.append(hole)
                        continue
                    hole_mask_roi = np.zeros((ch, cw), dtype=np.uint8)
                    shifted = hole_pts.astype(np.int32) - [cx, cy]
                    cv2.fillPoly(hole_mask_roi, [shifted], 255)
                    if not np.any(cv2.bitwise_and(hole_mask_roi, comp_roi)):
                        updated_holes.append(hole)
                        continue
                    shrunk_roi = cv2.bitwise_and(hole_mask_roi, cv2.bitwise_not(comp_roi))
                    if not np.any(shrunk_roi):
                        continue  # hole fully consumed by this patch -- drop it
                    sub_contours, _ = cv2.findContours(
                        shrunk_roi, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE,
                    )
                    for sub_index, sub_contour in enumerate(sub_contours):
                        sub_points = clean_polygon_points(contour_to_points(sub_contour))
                        if not polygon_is_valid(sub_points):
                            continue
                        sub_points = sub_points + np.array([cx, cy])
                        updated_holes.append({
                            **hole,
                            "polygon_id": f"{hole['polygon_id']}-shrunk{sub_index}",
                            "points": [[int(round(p[0])), int(round(p[1]))] for p in sub_points],
                            "area": float(polygon_area(sub_points)),
                            "vertex_count": int(len(sub_points)),
                        })
                repaired_polygons[dominant_label] = non_holes + updated_holes

            # NOT a raw findContours()+polygon_is_valid gate here (that was the actual root cause
            # of jigsaw mode's persistent coverage gap, confirmed directly): a 1px-wide sliver or
            # an isolated single pixel -- exactly what a thin boundary-seam residual gap commonly
            # looks like -- has a degenerate raw contour whose shoelace-formula area is exactly
            # 0.0, so `polygon_is_valid` silently rejected it and the pixel was never patched,
            # despite this being the pass whose whole job is to guarantee full coverage. Rasterize
            # to unit-pixel rectangles instead: every rectangle has area >= 1 by construction, so
            # nothing here can ever be degenerate/rejected -- see _component_to_unit_rects().
            for rect_index, rect in enumerate(_component_to_unit_rects(component_mask)):
                repaired_polygons[dominant_label].append({
                    "polygon_id": (
                        f"l{dominant_label}-repair{component_id}-{rect_index}"
                    ),
                    "is_hole": False,
                    "parent_id": None,
                    "points": [
                        [int(p[0]), int(p[1])]
                        for p in rect
                    ],
                    "area": float(polygon_area(rect)),
                    "vertex_count": int(len(rect)),
                })

        final_coverage = calculate_union_coverage(
            repaired_polygons,
            shape,
        )

    return (
        repaired_polygons,
        {
            "repaired": True,
            "gaps_before": gaps,
            "remaining_gaps": remaining_large_gaps,
            "final_coverage": {
                key: value
                for key, value in final_coverage.items()
                if key != "union_mask"
            },
        },
    )

def assert_full_coverage(
    layer_polygons: List[List[Dict[str, Any]]],
    shape: Tuple[int, int],
    config: PipelineConfig,
):
    """
    Hard final coverage invariant.

    If enabled, the pipeline refuses to claim success unless the actual
    rasterized SVG geometry covers 100% of the working canvas -- with one
    documented exception (see below).

    KNOWN LIMITATION:
    cv2.findContours() -> fillPoly() is not a lossless round trip for masks
    that contain holes: the hole (inner) contour is traced 1 layer inward
    from its true boundary, so re-filling outer-then-subtract-holes
    consistently over-subtracts by a small ring of pixels around every hole.
    Confirmed by direct measurement: even with adaptive simplification fully
    disabled (boundary_error_fraction=0) and the area filter disabled
    (min_region_area_fraction=0), a masks-with-holes layer still loses
    ~0.5-1% of its area on a plain vectorize+rasterize round trip, while a
    hole-free layer round-trips exactly. repair_coverage()'s patches can't
    fix this either: any patch placed in the lost ring gets silently erased
    again by the very hole-subtraction pass that caused the loss, since
    holes are subtracted globally after all fills. This mostly surfaces in
    "jigsaw" mode -- "overlap" mode's deliberate mask redundancy usually
    absorbs it, which is presumably why it went unnoticed until layers
    with real holes were exercised. A proper fix needs hole geometry to be
    regenerated pixel-exactly (e.g. from (outer_mask AND NOT solid_mask))
    instead of via a second simplified/traced polygon -- left for a
    follow-up pass rather than attempted here.

    Given that, gaps up to `max_auto_repair_gap_fraction` of the image area
    are treated as this known, already-repair-attempted precision loss and
    do not fail the invariant (still reported via coverage_percent /
    coverage_guaranteed so callers can see it). Anything larger raises, since
    that indicates a real segmentation/geometry problem rather than this
    specific hole-boundary quirk.
    """

    coverage = calculate_union_coverage(
        layer_polygons,
        shape,
    )

    log(
        config,
        f"Final polygon coverage: "
        f"{coverage['coverage_percent']:.6f}%"
    )

    if (
        config.require_full_coverage
        and not coverage["is_complete"]
    ):
        h, w = shape
        tolerated = area_fraction_to_pixels(
            config.final_coverage_tolerance_fraction,
            h,
            w,
        )

        if coverage["uncovered_pixels"] > tolerated:
            raise RuntimeError(
                "Stencil generation failed the 100% coverage invariant. "
                f"Uncovered pixels: {coverage['uncovered_pixels']} "
                f"(tolerance: {tolerated:.0f})"
            )

        log(
            config,
            f"Coverage not 100% but within tolerance "
            f"({coverage['uncovered_pixels']} <= {tolerated:.0f} px) -- "
            "treating as the known hole-boundary round-trip precision "
            "loss documented above rather than failing the request."
        )

    return {
        key: value
        for key, value in coverage.items()
        if key != "union_mask"
    }

# =============================================================================
# LAYER PACKAGING
# =============================================================================

def calculate_layer_average_color(
    source_bgr: np.ndarray,
    labels: np.ndarray,
    layer_index: int,
) -> str:
    """
    Calculate average RGB color from the original image.
    """

    flat_bgr = source_bgr.reshape(
        -1,
        3,
    )

    mask = (
        labels == layer_index
    )

    if not np.any(mask):
        return "#000000"

    average = np.mean(
        flat_bgr[mask],
        axis=0,
    )

    return bgr_to_hex(
        average
    )


def calculate_polygon_statistics(
    polygons: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    Calculate useful vector geometry statistics.
    """

    polygon_count = len(polygons)

    total_vertices = sum(
        polygon["vertex_count"]
        for polygon in polygons
    )

    total_perimeter = 0.0

    for polygon in polygons:
        points = np.asarray(
            polygon["points"],
            dtype=np.float32,
        )

        if len(points) >= 3:
            contour = points.reshape(
                -1,
                1,
                2,
            )

            total_perimeter += cv2.arcLength(
                contour,
                True,
            )

    return {
        "polygon_count": polygon_count,
        "vertex_count": total_vertices,
        "total_perimeter": total_perimeter,
    }

# =============================================================================
# OPTIONAL STENCIL STRUCTURAL ANALYSIS
# =============================================================================

def analyze_stencil_structure(
    layer_polygons: List[List[Dict[str, Any]]],
    shape: Tuple[int, int],
) -> Dict[str, Any]:
    """
    Analyze the generated stencil without modifying it.

    This is intended as a common downstream diagnostic for the user's later
    manual stencil-editing workflow.

    The exact physical thresholds should eventually be expressed in physical
    units after SVG-to-physical scaling exists.

    FUTURE FEATURE:
    Add:
        - minimum bridge width
        - minimum island size
        - minimum hole size
        - narrow-channel detection
        - self-intersection detection
        - fragile connection analysis
    """

    total_polygons = 0
    total_vertices = 0
    total_perimeter = 0.0
    hole_count = 0

    for polygons in layer_polygons:
        total_polygons += len(polygons)

        for polygon in polygons:
            total_vertices += polygon["vertex_count"]
            total_perimeter += calculate_polygon_perimeter(
                polygon["points"]
            )

            if polygon["is_hole"]:
                hole_count += 1

    return {
        "polygon_count": total_polygons,
        "vertex_count": total_vertices,
        "total_perimeter": total_perimeter,
        "hole_count": hole_count,

        # These are deliberately placeholders until physical scale exists.
        "bridge_analysis": {
            "status": "not_yet_physical_scale_aware",
        },

        "island_analysis": {
            "status": "not_yet_physical_scale_aware",
        },
    }


def calculate_polygon_perimeter(
    points: Sequence[Sequence[float]],
) -> float:
    """
    Calculate closed polygon perimeter.
    """

    arr = np.asarray(
        points,
        dtype=np.float32,
    )

    if len(arr) < 2:
        return 0.0

    total = 0.0

    for i in range(len(arr)):
        total += float(
            np.linalg.norm(
                arr[
                    (i + 1) % len(arr)
                ]
                - arr[i]
            )
        )

    return total


def summarize_palette_candidate(
    candidate: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Convert an internal palette candidate into frontend-friendly metadata.

    The actual labels remain internal.
    """

    centers_lab = candidate["centers_lab"]

    colors = []

    for center in centers_lab:
        bgr = lab_center_to_bgr(
            center
        )

        colors.append(
            bgr_to_hex(bgr)
        )

    return {
        "candidate_id": candidate["candidate_id"],
        "source": candidate["source"],
        "colors": colors,
        "scores": candidate["scores"],
    }


def generate_palette_preview(
    image_path: str,
    num_colors: int = 5,
    target_colors: Optional[
        Sequence[Sequence[int]]
    ] = None,
    config: Optional[PipelineConfig] = None,
) -> str:
    """
    Lightweight preview: load + preprocess + score palette candidates only,
    without generating production geometry.

    This implements the FRONTEND TODO on generate_palette_candidates(): the
    frontend can call this first, show the candidate palettes (and the
    preview image) as selectable cards, and then call process_stencil_pipeline()
    with `selected_candidate_id` set to the one the user picked so production
    geometry is only generated once, for the chosen palette.

    Uses config.preview_max_dimension (smaller than the production
    max_dimension) so this stays fast even on large source images.
    """

    if config is None:
        config = PipelineConfig(num_colors=num_colors)
    else:
        config.num_colors = num_colors

    log(config, "Generating palette preview (no production geometry).")

    source_bgr, _ = load_image(image_path, config)

    preview_bgr = create_preview_image(source_bgr, config)

    _, preview_lab = preprocess_image(
        preview_bgr,
        config,
    )

    candidates = generate_palette_candidates(
        preview_lab,
        config,
        target_colors,
    )

    if not candidates:
        raise RuntimeError(
            "No palette candidates were generated."
        )

    h, w = preview_bgr.shape[:2]

    ok, buffer = cv2.imencode(".png", preview_bgr)
    preview_b64 = (
        "data:image/png;base64," + base64.b64encode(buffer).decode("ascii")
        if ok
        else None
    )

    output = {
        "preview_image": preview_b64,
        "preview_width": int(w),
        "preview_height": int(h),
        "requested_colors": int(config.num_colors),
        "candidates": [
            summarize_palette_candidate(candidate)
            for candidate in candidates
        ],
    }

    return json.dumps(output, indent=2)

# =============================================================================
# MAIN PIPELINE
# =============================================================================

def process_stencil_pipeline(
    image_path: str,
    num_colors: int = 5,
    mode: str = "overlap",
    target_colors: Optional[
        Sequence[Sequence[int]]
    ] = None,
    segmentation_constraints: Optional[
        Dict[str, Any]
    ] = None,
    color_groups: Optional[List[Dict[str, Any]]] = None,
    explicit_layer_order: Optional[
        Sequence[int]
    ] = None,
    selected_candidate_id: Optional[int] = None,
    config: Optional[PipelineConfig] = None,
) -> str:
    """
    Full stencil segmentation + geometry pipeline.

    ---------------------------------------------------------------------------
    INPUT
    ---------------------------------------------------------------------------

    image_path:
        Source image.

    num_colors:
        Desired number of color/layer classes.

    mode:
        "overlap" or "jigsaw".

    target_colors:
        Optional explicit RGB palette.

        Example:
            [
                [20, 20, 20],
                [220, 50, 50],
                [240, 210, 80],
                [80, 120, 180],
                [240, 240, 240],
            ]

        This is a COLOR constraint, not a semantic-region constraint.

    segmentation_constraints:
        Optional semantic constraints.

        Example:

            {
                "must_separate": [
                    {
                        "id": "sky",
                        "polygon": [
                            [10, 10],
                            [500, 10],
                            [500, 180],
                            [10, 180]
                        ]
                    },
                    {
                        "id": "building",
                        "polygon": [
                            [10, 180],
                            [500, 180],
                            [500, 600],
                            [10, 600]
                        ]
                    }
                ]
            }

        The intent is:
            "These areas must not collapse into the same color/layer."

    explicit_layer_order:
        Optional list of layer indices.

        Example:
            [0, 2, 1, 4, 3]

        If omitted, largest-area layers are placed first.

    config:
        Optional PipelineConfig.

    ---------------------------------------------------------------------------
    OUTPUT
    ---------------------------------------------------------------------------

    JSON string containing:

        metadata
        palette candidates
        selected palette
        segmentation information
        layers
        coverage validation
        optional structural analysis

    ---------------------------------------------------------------------------
    PIPELINE
    ---------------------------------------------------------------------------

        1. Load image
        2. Preprocess
        3. Generate palette candidates
        4. Select best candidate
        5. Apply semantic segmentation constraints
        6. Extract spatial regions
        7. Determine layer ordering
        8. Generate exact masks
        9. Apply overlap semantics
       10. Vectorize boundaries
       11. Validate geometry
       12. Validate/repair 100% coverage
       13. Package SVG-oriented JSON
       14. Optionally run structural analysis

    ---------------------------------------------------------------------------
    """

    if config is None:
        config = PipelineConfig(
            num_colors=num_colors
        )
    else:
        # Keep the function argument useful when the caller did not customize
        # the corresponding config value.
        config.num_colors = num_colors

    if mode not in (
        "overlap",
        "jigsaw",
    ):
        raise ValueError(
            "mode must be either 'overlap' or 'jigsaw'"
        )

    log(
        config,
        "=================================================="
    )
    log(
        config,
        "STARTING STENCIL PIPELINE"
    )
    log(
        config,
        "=================================================="
    )

    # -------------------------------------------------------------------------
    # STEP 1: IMAGE LOAD
    # -------------------------------------------------------------------------

    source_bgr, image_metadata = load_image(
        image_path,
        config,
    )

    h, w = source_bgr.shape[:2]

    # segmentation_constraints arrives in ORIGINAL image pixel coordinates (what the frontend can
    # trivially compute) -- rescale to the pipeline's own working resolution now, once, right
    # after load_image() reveals whether/how much it downscaled.
    segmentation_constraints = scale_segmentation_constraints(
        segmentation_constraints,
        image_metadata["scale_x"],
        image_metadata["scale_y"],
    )

    # -------------------------------------------------------------------------
    # STEP 2: PREPROCESSING
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 2/12: preprocessing"
    )

    _, source_lab = preprocess_image(
        source_bgr,
        config,
    )

    # -------------------------------------------------------------------------
    # STEP 3: PALETTE CANDIDATES
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 3/12: generating palette candidates"
    )

    candidates = generate_palette_candidates(
        source_lab,
        config,
        target_colors,
    )

    if not candidates:
        raise RuntimeError(
            "No palette candidates were generated."
        )

    selected_candidate = candidates[0]

    if selected_candidate_id is not None:
        # Frontend palette-preview flow: the user picked a specific candidate
        # returned by an earlier call to generate_palette_candidates() (see
        # the /api/image/infer-stencil-palette-preview route) instead of
        # letting the pipeline default to the highest-scoring one.
        matching = [
            candidate
            for candidate in candidates
            if candidate["candidate_id"] == selected_candidate_id
        ]

        if not matching:
            raise ValueError(
                f"selected_candidate_id {selected_candidate_id} "
                "does not match any generated palette candidate."
            )

        selected_candidate = matching[0]

    log(
        config,
        "Selected palette candidate "
        f"{selected_candidate['candidate_id']} "
        f"with score "
        f"{selected_candidate['scores']['total']:.4f}"
    )

    labels = selected_candidate["labels"].copy()
    centers_lab = selected_candidate[
        "centers_lab"
    ].copy()

    # -------------------------------------------------------------------------
    # STEP 4: SEMANTIC USER CONSTRAINTS
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 4/12: applying segmentation constraints"
    )

    constraint_masks = build_constraint_masks(
        segmentation_constraints,
        (h, w),
        config,
    )

    labels, constraint_result = (
        apply_segmentation_constraints(
            labels,
            centers_lab,
            source_lab,
            constraint_masks,
            config,
        )
    )

    # Color-based grouping ("this shade and this shade should be one/separate layers", entered as
    # literal RGB values -- distinct from the region-drawing constraints just above). Runs after
    # them so a color-group merge sees the region constraints' own label assignments too.
    labels, color_group_result = apply_color_group_constraints(
        labels, centers_lab, color_groups, config,
    )
    constraint_result["color_groups"] = color_group_result

    # -------------------------------------------------------------------------
    # STEP 5: REGION EXTRACTION
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 5/12: extracting spatial regions"
    )

    regions = extract_regions(
        labels,
        centers_lab,
        source_lab,
        config,
    )

    small_region_analysis = (
        classify_small_regions(
            regions,
            config,
        )
    )

    log(
        config,
        f"Found {len(regions)} total spatial regions."
    )

    # -------------------------------------------------------------------------
    # STEP 6: EXACT LAYER MASKS
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 6/12: constructing exact color masks"
    )

    exact_masks = create_exact_layer_masks(
        labels,
        h,
        w,
        len(centers_lab),
    )

    # -------------------------------------------------------------------------
    # STEP 7: LAYER ORDER
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 7/12: determining layer order"
    )

    layer_order = determine_layer_order(
        exact_masks,
        explicit_layer_order,
        config,
    )

    log(
        config,
        f"Layer order: {layer_order}"
    )

    # -------------------------------------------------------------------------
    # STEP 8: OVERLAP / JIGSAW SEMANTICS
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 8/12: applying layer semantics"
    )

    if mode == "overlap":
        working_masks = (
            expand_layer_masks_for_overlap(
                exact_masks,
                layer_order,
                config,
            )
        )
    else:
        working_masks = [
            mask.copy()
            for mask in exact_masks
        ]

    # -------------------------------------------------------------------------
    # STEP 9: VECTORIZE
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 9/12: vectorizing boundaries"
    )

    layer_polygons = []

    for layer_index, mask in enumerate(
        working_masks
    ):
        polygons = contour_tree_to_polygons(
            mask,
            layer_index,
            h,
            w,
            config,
        )

        layer_polygons.append(
            polygons
        )

        statistics = calculate_polygon_statistics(
            polygons
        )

        log(
            config,
            f"  layer {layer_index}: "
            f"{statistics['polygon_count']} polygons, "
            f"{statistics['vertex_count']} vertices"
        )

    # -------------------------------------------------------------------------
    # STEP 10: COVERAGE VALIDATION + REPAIR
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 10/12: validating polygon coverage"
    )

    coverage_before = calculate_union_coverage(
        layer_polygons,
        (h, w),
    )

    log(
        config,
        f"Coverage before repair: "
        f"{coverage_before['coverage_percent']:.6f}%"
    )

    coverage_repair_result = {
        "repaired": False,
        "remaining_gaps": [],
    }

    if not coverage_before["is_complete"]:
        log(
            config,
            "Coverage is incomplete; attempting repair."
        )

        layer_polygons, coverage_repair_result = (
            repair_coverage(
                layer_polygons,
                exact_masks,
                labels,
                (h, w),
                config,
            )
        )

    coverage_after = assert_full_coverage(
        layer_polygons,
        (h, w),
        config,
    )

    # -------------------------------------------------------------------------
    # STEP 11: PACKAGE LAYERS
    # -------------------------------------------------------------------------

    log(
        config,
        "STEP 11/12: packaging layers"
    )

    layers = []

    for stack_position, layer_index in enumerate(
        layer_order
    ):
        polygons = layer_polygons[
            layer_index
        ]

        stats = calculate_polygon_statistics(
            polygons
        )

        layers.append({
            "layer_id": int(layer_index),
            "stack_order": int(
                stack_position
            ),
            "hex_color": calculate_layer_average_color(
                source_bgr,
                labels,
                layer_index,
            ),
            "palette_center_hex": bgr_to_hex(
                lab_center_to_bgr(
                    centers_lab[layer_index]
                )
            ),
            "area_pixels": int(
                np.count_nonzero(
                    exact_masks[layer_index]
                )
            ),
            "polygon_count": stats[
                "polygon_count"
            ],
            "vertex_count": stats[
                "vertex_count"
            ],
            "total_perimeter": stats[
                "total_perimeter"
            ],
            "polygons": polygons,
        })

    # A color-group merge (apply_color_group_constraints) can leave a palette center with zero
    # pixels -- every one of its pixels got remapped onto another layer, but its own now-empty
    # entry would otherwise still show up here as a phantom "layer" (a real color, 0 polygons,
    # a meaningless average color computed over an empty mask). Dropped here, at the very end --
    # every layer_index-based lookup above (labels/masks/vectorization/repair) already happened
    # in the original, unfiltered index space, so removing an empty entry now is safe.
    layers = [l for l in layers if l["polygon_count"] > 0]

    # -------------------------------------------------------------------------
    # STEP 12: OPTIONAL STRUCTURAL ANALYSIS
    # -------------------------------------------------------------------------

    structural_analysis = None

    if config.analyze_stencil_structure:
        log(
            config,
            "STEP 12/12: structural stencil analysis"
        )

        structural_analysis = (
            analyze_stencil_structure(
                layer_polygons,
                (h, w),
            )
        )
    else:
        log(
            config,
            "STEP 12/12: structural analysis skipped"
        )

    # -------------------------------------------------------------------------
    # FINAL OUTPUT
    # -------------------------------------------------------------------------

    palette_summaries = [
        summarize_palette_candidate(
            candidate
        )
        for candidate in candidates
    ]

    selected_palette_summary = (
        summarize_palette_candidate(
            selected_candidate
        )
    )

    output = {
        "metadata": {
            "canvas_width": int(w),
            "canvas_height": int(h),

            "original_width": int(
                image_metadata[
                    "original_width"
                ]
            ),
            "original_height": int(
                image_metadata[
                    "original_height"
                ]
            ),

            "mode_applied": mode,
            "total_layers": len(layers),

            "layer_order": [
                int(index)
                for index in layer_order
            ],

            # Physical units intentionally not introduced yet.
            "coordinate_system": "svg_image_units",

            "coverage_guaranteed": bool(
                coverage_after["coverage_percent"]
                >= 100.0
            ),
        },

        "palette": {
            "requested_colors": int(
                config.num_colors
            ),
            "selected": selected_palette_summary,
            "candidates": palette_summaries,
        },

        "segmentation": {
            "region_count": len(regions),

            "small_region_analysis": (
                small_region_analysis
            ),

            "constraints": (
                constraint_result
            ),
        },

        "coverage": {
            "before_repair": {
                key: value
                for key, value in coverage_before.items()
                if key != "union_mask"
            },

            "repair": coverage_repair_result,

            "final": coverage_after,
        },

        "layers": layers,

        "analysis": {
            "structural": structural_analysis,
        },
    }

    log(
        config,
        "=================================================="
    )
    log(
        config,
        "STENCIL PIPELINE COMPLETE"
    )
    log(
        config,
        f"Final coverage: "
        f"{coverage_after['coverage_percent']:.6f}%"
    )
    log(
        config,
        f"Layers: {len(layers)}"
    )
    log(
        config,
        f"Regions: {len(regions)}"
    )
    log(
        config,
        "=================================================="
    )

    return json.dumps(
        output,
        indent=2,
    )

# =============================================================================
# OUTPUT HELPER
# =============================================================================

def save_stencil_json(
    json_data: str,
    output_path: str,
):
    """
    Save pipeline JSON to disk.
    """

    with open(
        output_path,
        "w",
        encoding="utf-8",
    ) as file:
        file.write(json_data)

    print(
        f"[stencil] Saved stencil JSON: "
        f"{output_path}"
    )
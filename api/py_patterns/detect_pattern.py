import cv2
import numpy as np
from scipy.ndimage import center_of_mass
from scipy.signal import fftconvolve
from skimage.feature import peak_local_max

def preprocess_color_aware(image_path_or_array):
    """
    Prepare a color-aware periodicity representation.

    Returns:
        original_bgr:
            Original image, unchanged apart from loading.

        structural_map:
            Float32 2D map emphasizing spatially repeating structure.

    The structural map is deliberately NOT an edge map.
    It combines high-pass information from luminance and chroma channels.
    """

    if isinstance(image_path_or_array, np.ndarray):
        img = image_path_or_array.copy()
    else:
        img = cv2.imread(image_path_or_array)
        if img is None:
            raise FileNotFoundError(
                f"Bild konnte nicht geladen werden: {image_path_or_array}"
            )

    if img.ndim != 3 or img.shape[2] != 3:
        raise ValueError("Expected a BGR color image with shape (H, W, 3).")

    # ---------------------------------------------------------
    # 1. Mild denoising.
    #
    # Avoid a strong bilateral filter because it can change the
    # relative structure of small repeated motifs.
    # ---------------------------------------------------------
    denoised = cv2.GaussianBlur(img, (0, 0), sigmaX=0.8)

    # ---------------------------------------------------------
    # 2. Convert to Lab.
    #
    # L  = luminance
    # a/b = chromatic information
    #
    # This allows patterns that repeat primarily through color
    # rather than luminance to remain detectable.
    # ---------------------------------------------------------
    lab = cv2.cvtColor(denoised, cv2.COLOR_BGR2LAB).astype(np.float32)

    channels = []

    for c in range(3):
        channel = lab[:, :, c]

        # Remove very-low-frequency illumination/background drift.
        sigma = max(3.0, min(img.shape[:2]) / 30.0)

        low_frequency = cv2.GaussianBlur(
            channel,
            (0, 0),
            sigmaX=sigma,
            sigmaY=sigma,
        )

        high_pass = channel - low_frequency

        # Robust normalization.
        median = np.median(high_pass)
        mad = np.median(np.abs(high_pass - median))

        scale = 1.4826 * mad

        if scale < 1e-6:
            scale = np.std(high_pass)

        if scale < 1e-6:
            scale = 1.0

        high_pass = (high_pass - median) / scale

        # Prevent a single extreme color channel from dominating.
        high_pass = np.clip(high_pass, -6.0, 6.0)

        channels.append(high_pass)

    # ---------------------------------------------------------
    # 3. Combine luminance and chroma.
    #
    # L gets somewhat more weight, but chroma remains important.
    # ---------------------------------------------------------
    structural_map = (
        0.60 * channels[0]
        + 0.20 * channels[1]
        + 0.20 * channels[2]
    )

    # Remove residual global mean.
    structural_map -= structural_map.mean()

    # Normalize to a convenient float range.
    std = structural_map.std()

    if std > 1e-8:
        structural_map /= std

    return img, structural_map.astype(np.float32)

def preprocess_color_aware(image_path_or_array):
    """
    Prepare a color-aware periodicity representation.

    Returns:
        original_bgr:
            Original image, unchanged apart from loading.

        structural_map:
            Float32 2D map emphasizing spatially repeating structure.

    The structural map is deliberately NOT an edge map.
    It combines high-pass information from luminance and chroma channels.
    """

    if isinstance(image_path_or_array, np.ndarray):
        img = image_path_or_array.copy()
    else:
        img = cv2.imread(image_path_or_array)
        if img is None:
            raise FileNotFoundError(
                f"Bild konnte nicht geladen werden: {image_path_or_array}"
            )

    if img.ndim != 3 or img.shape[2] != 3:
        raise ValueError("Expected a BGR color image with shape (H, W, 3).")

    # ---------------------------------------------------------
    # 1. Mild denoising.
    #
    # Avoid a strong bilateral filter because it can change the
    # relative structure of small repeated motifs.
    # ---------------------------------------------------------
    denoised = cv2.GaussianBlur(img, (0, 0), sigmaX=0.8)

    # ---------------------------------------------------------
    # 2. Convert to Lab.
    #
    # L  = luminance
    # a/b = chromatic information
    #
    # This allows patterns that repeat primarily through color
    # rather than luminance to remain detectable.
    # ---------------------------------------------------------
    lab = cv2.cvtColor(denoised, cv2.COLOR_BGR2LAB).astype(np.float32)

    channels = []

    for c in range(3):
        channel = lab[:, :, c]

        # Remove very-low-frequency illumination/background drift.
        sigma = max(3.0, min(img.shape[:2]) / 30.0)

        low_frequency = cv2.GaussianBlur(
            channel,
            (0, 0),
            sigmaX=sigma,
            sigmaY=sigma,
        )

        high_pass = channel - low_frequency

        # Robust normalization.
        median = np.median(high_pass)
        mad = np.median(np.abs(high_pass - median))

        scale = 1.4826 * mad

        if scale < 1e-6:
            scale = np.std(high_pass)

        if scale < 1e-6:
            scale = 1.0

        high_pass = (high_pass - median) / scale

        # Prevent a single extreme color channel from dominating.
        high_pass = np.clip(high_pass, -6.0, 6.0)

        channels.append(high_pass)

    # ---------------------------------------------------------
    # 3. Combine luminance and chroma.
    #
    # L gets somewhat more weight, but chroma remains important.
    # ---------------------------------------------------------
    structural_map = (
        0.60 * channels[0]
        + 0.20 * channels[1]
        + 0.20 * channels[2]
    )

    # Remove residual global mean.
    structural_map -= structural_map.mean()

    # Normalize to a convenient float range.
    std = structural_map.std()

    if std > 1e-8:
        structural_map /= std

    return img, structural_map.astype(np.float32)

def get_subpixel_peak(corr_map, approx_y, approx_x):
    """
    Estimate a local correlation maximum to sub-pixel precision.

    Uses only positive values in a 3x3 neighborhood so that negative
    correlation values cannot pull the centroid away from the peak.
    """

    h, w = corr_map.shape

    if (
        approx_y <= 0
        or approx_y >= h - 1
        or approx_x <= 0
        or approx_x >= w - 1
    ):
        return float(approx_x), float(approx_y)

    neighborhood = corr_map[
        approx_y - 1 : approx_y + 2,
        approx_x - 1 : approx_x + 2,
    ].astype(np.float64)

    # Shift so that the local minimum is zero.
    neighborhood = neighborhood - neighborhood.min()

    # If effectively flat, don't attempt subpixel fitting.
    total = neighborhood.sum()

    if total < 1e-12:
        return float(approx_x), float(approx_y)

    offset_y, offset_x = center_of_mass(neighborhood)

    exact_y = approx_y + (offset_y - 1.0)
    exact_x = approx_x + (offset_x - 1.0)

    return float(exact_x), float(exact_y)

def normalized_autocorrelation(image):
    """
    Compute a normalized 2D autocorrelation map.

    The center pixel corresponds to zero displacement.

    Unlike a raw autocorrelation, each displacement is normalized
    by the energy of the two overlapping image regions. This makes
    correlation values much more comparable at different distances.

    Returns:
        corr:
            Float32 normalized correlation map in approximately [-1, 1].

        center_y, center_x:
            Coordinates of the zero-displacement position.
    """

    img = np.asarray(image, dtype=np.float64)

    if img.ndim != 2:
        raise ValueError("normalized_autocorrelation expects a 2D array.")

    # Remove global mean.
    img = img - img.mean()

    h, w = img.shape

    # Full correlation gives an unambiguous coordinate system:
    #
    # displacement dy = -(h-1) ... +(h-1)
    # displacement dx = -(w-1) ... +(w-1)
    #
    numerator = fftconvolve(
        img,
        img[::-1, ::-1],
        mode="full",
    )

    # Binary support mask.
    mask = np.ones((h, w), dtype=np.float64)

    # Energy of the first overlapping region.
    energy_a = fftconvolve(
        img * img,
        mask[::-1, ::-1],
        mode="full",
    )

    # Energy of the second overlapping region.
    energy_b = fftconvolve(
        mask,
        (img * img)[::-1, ::-1],
        mode="full",
    )

    denominator = np.sqrt(
        np.maximum(energy_a, 0.0)
        * np.maximum(energy_b, 0.0)
    )

    corr = np.zeros_like(numerator, dtype=np.float64)

    valid = denominator > 1e-10
    corr[valid] = numerator[valid] / denominator[valid]

    corr = np.clip(corr, -1.0, 1.0)

    center_y = h - 1
    center_x = w - 1

    return corr.astype(np.float32), center_y, center_x


def extract_raw_vectors(
    structural_map,
    max_peaks=80,
    min_correlation=0.25,
):
    """
    Extract candidate translation vectors from normalized autocorrelation.

    The returned vectors are displacement vectors in pixel coordinates:

        (vx, vy)

    together with their normalized correlation strength.

    No attempt is made here to decide which vectors are primitive.
    That decision belongs to the lattice scoring stage.
    """

    corr, center_y, center_x = normalized_autocorrelation(
        structural_map
    )

    h, w = structural_map.shape

    # ---------------------------------------------------------
    # Ignore a neighborhood around zero displacement.
    #
    # Otherwise local image smoothness can dominate the result.
    # ---------------------------------------------------------
    min_period = max(
        6,
        int(round(min(h, w) * 0.015)),
    )

    yy, xx = np.indices(corr.shape)

    distance_from_center = np.sqrt(
        (yy - center_y) ** 2
        + (xx - center_x) ** 2
    )

    valid_mask = distance_from_center >= min_period

    # Correlation has to be genuinely positive.
    valid_mask &= corr >= min_correlation

    # Do not allow the correlation map boundary to dominate.
    border_y = max(2, int(0.01 * h))
    border_x = max(2, int(0.01 * w))

    valid_mask[:border_y, :] = False
    valid_mask[-border_y:, :] = False
    valid_mask[:, :border_x] = False
    valid_mask[:, -border_x:] = False

    # ---------------------------------------------------------
    # Peak separation should scale with image dimensions.
    # ---------------------------------------------------------
    peak_distance = max(
        4,
        int(round(min(h, w) * 0.01)),
    )

    peaks = peak_local_max(
        corr,
        min_distance=peak_distance,
        threshold_abs=min_correlation,
        num_peaks=max_peaks,
        exclude_border=False,
        labels=valid_mask.astype(np.uint8),
    )

    raw_vectors = []

    for peak_y, peak_x in peaks:
        exact_x, exact_y = get_subpixel_peak(
            corr,
            int(peak_y),
            int(peak_x),
        )

        vx = exact_x - center_x
        vy = exact_y - center_y

        dist = float(np.hypot(vx, vy))

        if dist < min_period:
            continue

        intensity = float(
            corr[int(peak_y), int(peak_x)]
        )

        raw_vectors.append(
            (
                float(vx),
                float(vy),
                dist,
                intensity,
            )
        )

    # Strongest first.
    raw_vectors.sort(
        key=lambda x: x[3],
        reverse=True,
    )

    return (
        corr,
        center_y,
        center_x,
        raw_vectors,
    )

def filter_redundant_vectors(
    raw_vectors,
    angular_tolerance_deg=8.0,
    relative_length_tolerance=0.08,
):
    """
    Remove near-duplicate displacement vectors without attempting to
    guess primitive vectors.

    Important:
        This function deliberately does NOT replace v with v/2.

    Harmonic relationships are handled later when complete 2D lattice
    candidates are evaluated.
    """

    kept = []

    for candidate in raw_vectors:
        vx, vy, dist, intensity = candidate

        angle = np.degrees(
            np.arctan2(vy, vx)
        )

        is_duplicate = False

        for existing in kept:
            evx, evy, edist, eintensity = existing

            eangle = np.degrees(
                np.arctan2(evy, evx)
            )

            # Compare orientation modulo 180 degrees because +v and -v
            # represent the same translation axis.
            angle_difference = abs(
                ((angle - eangle + 90.0) % 180.0) - 90.0
            )

            length_difference = abs(dist - edist) / max(
                dist,
                edist,
                1e-9,
            )

            if (
                angle_difference < angular_tolerance_deg
                and length_difference < relative_length_tolerance
            ):
                is_duplicate = True

                # Keep the stronger correlation.
                if intensity > eintensity:
                    kept.remove(existing)
                    kept.append(candidate)

                break

        if not is_duplicate:
            kept.append(candidate)

    kept.sort(
        key=lambda x: x[3],
        reverse=True,
    )

    return kept

def translation_ncc(image, dx, dy):
    """
    Normalized cross-correlation between an image and a translated
    version of itself.

    Positive dx:
        compare image[:, :-dx] with image[:, dx:]

    Positive dy:
        compare image[:-dy, :] with image[dy:, :]

    Works for arbitrary 2D translation vectors by rounding to pixels.
    """

    img = np.asarray(image, dtype=np.float64)

    h, w = img.shape[:2]

    dx = int(round(dx))
    dy = int(round(dy))

    if dx == 0 and dy == 0:
        return 1.0

    if abs(dx) >= w or abs(dy) >= h:
        return -1.0

    # Determine overlap.
    x0a = max(0, -dx)
    x1a = min(w, w - dx)

    y0a = max(0, -dy)
    y1a = min(h, h - dy)

    x0b = x0a + dx
    x1b = x1a + dx

    y0b = y0a + dy
    y1b = y1a + dy

    a = img[
        y0a:y1a,
        x0a:x1a,
    ]

    b = img[
        y0b:y1b,
        x0b:x1b,
    ]

    if a.size < 64 or b.size < 64:
        return -1.0

    a = a - a.mean()
    b = b - b.mean()

    denominator = np.sqrt(
        np.sum(a * a)
        * np.sum(b * b)
    )

    if denominator < 1e-12:
        return -1.0

    return float(
        np.sum(a * b) / denominator
    )

def score_lattice_candidate(
    validation_map,
    v1,
    v2,
):
    """
    Score a complete 2D lattice candidate.

    We test:
        v1
        v2
        v1 + v2
        v1 - v2

    A genuine lattice should produce strong translation agreement
    across all of these relationships.

    Returns a dictionary containing both the score and diagnostics.
    """

    v1 = np.asarray(v1, dtype=np.float64)
    v2 = np.asarray(v2, dtype=np.float64)

    l1 = float(np.linalg.norm(v1))
    l2 = float(np.linalg.norm(v2))

    if l1 < 1e-6 or l2 < 1e-6:
        return None

    area = abs(
        float(
            np.cross(v1, v2)
        )
    )

    if area < 1.0:
        return None

    c1 = translation_ncc(
        validation_map,
        v1[0],
        v1[1],
    )

    c2 = translation_ncc(
        validation_map,
        v2[0],
        v2[1],
    )

    cp = translation_ncc(
        validation_map,
        v1[0] + v2[0],
        v1[1] + v2[1],
    )

    cm = translation_ncc(
        validation_map,
        v1[0] - v2[0],
        v1[1] - v2[1],
    )

    correlations = np.array(
        [c1, c2, cp, cm],
        dtype=np.float64,
    )

    # Negative correlations are evidence against the lattice.
    clipped = np.clip(
        correlations,
        -1.0,
        1.0,
    )

    # Mean quality.
    mean_corr = float(clipped.mean())

    # The weakest translation is important:
    # an accidental pair can have two strong vectors but fail badly
    # for their combinations.
    min_corr = float(clipped.min())

    # Robust score: reward strong average AND penalize weak links.
    score = (
        0.65 * mean_corr
        + 0.35 * min_corr
    )

    return {
        "score": float(score),
        "mean_translation_corr": mean_corr,
        "min_translation_corr": min_corr,
        "corr_v1": float(c1),
        "corr_v2": float(c2),
        "corr_v1_plus_v2": float(cp),
        "corr_v1_minus_v2": float(cm),
        "area": area,
    }

def classify_lattice_type(length_v1, length_v2, angle):
    """Hilfsfunktion: Bestimmt den geometrischen Gittertyp anhand der Vektoren."""
    is_equal_length = np.isclose(length_v1, length_v2, rtol=0.06)
    is_orthogonal = np.isclose(angle, 90.0, atol=3.0)
    is_hexagonal = np.isclose(angle, 60.0, atol=3.0) or np.isclose(
        angle, 120.0, atol=3.0
    )

    if is_equal_length and is_orthogonal:
        return "Square Lattice"
    elif not is_equal_length and is_orthogonal:
        return "Rectangular Lattice"
    elif is_equal_length and is_hexagonal:
        return "Hexagonal (Honeycomb) Lattice"
    elif is_equal_length and not is_orthogonal and not is_hexagonal:
        return "Rhombic (Diamond) Lattice"
    else:
        return "Oblique (Skewed Parallelogram) Lattice"


def generate_and_score_candidates(
    primitive_vectors,
    validation_map,
    max_candidates=30,
):
    """
    Build 2D lattice candidates from correlation vectors and rank them
    by actual image translation consistency.

    The previous implementation used correlation_strength /
    vector_length as the main score. This version instead evaluates
    whether the proposed lattice actually reproduces the image.
    """

    candidates = []

    num_vectors = len(primitive_vectors)

    for i in range(num_vectors):
        vx1, vy1, dist1, intens1 = primitive_vectors[i]

        v1 = np.array(
            [vx1, vy1],
            dtype=np.float64,
        )

        for j in range(i + 1, num_vectors):
            vx2, vy2, dist2, intens2 = primitive_vectors[j]

            v2 = np.array(
                [vx2, vy2],
                dtype=np.float64,
            )

            # -------------------------------------------------
            # Reject almost-collinear vectors.
            # -------------------------------------------------
            cross = abs(
                np.cross(v1, v2)
            )

            area = cross

            if area < 0.02 * dist1 * dist2:
                continue

            # -------------------------------------------------
            # Calculate the smaller geometric angle.
            # -------------------------------------------------
            cosine = np.dot(v1, v2) / (
                dist1 * dist2
            )

            cosine = np.clip(
                cosine,
                -1.0,
                1.0,
            )

            angle = np.degrees(
                np.arccos(cosine)
            )

            if angle > 90.0:
                angle = 180.0 - angle

            # -------------------------------------------------
            # Validate actual image repetition.
            # -------------------------------------------------
            validation = score_lattice_candidate(
                validation_map,
                v1,
                v2,
            )

            if validation is None:
                continue

            # -------------------------------------------------
            # We want the smallest genuinely repeating cell,
            # but only AFTER translation quality has been proven.
            #
            # This is deliberately a weak size penalty.
            # -------------------------------------------------
            image_area = (
                validation_map.shape[0]
                * validation_map.shape[1]
            )

            normalized_area = (
                area / max(image_area, 1)
            )

            # Mild preference for smaller cells.
            size_penalty = np.exp(
                -3.0 * normalized_area
            )

            final_score = (
                validation["score"]
                * (0.85 + 0.15 * size_penalty)
            )

            candidates.append(
                {
                    "v1": v1,
                    "v2": v2,

                    "length_v1": round(
                        dist1,
                        2,
                    ),

                    "length_v2": round(
                        dist2,
                        2,
                    ),

                    "angle": round(
                        angle,
                        1,
                    ),

                    "lattice_type":
                        classify_lattice_type(
                            dist1,
                            dist2,
                            angle,
                        ),

                    "confidence_score":
                        float(final_score),

                    "translation_score":
                        float(validation["score"]),

                    "mean_translation_corr":
                        float(
                            validation[
                                "mean_translation_corr"
                            ]
                        ),

                    "min_translation_corr":
                        float(
                            validation[
                                "min_translation_corr"
                            ]
                        ),

                    "corr_v1":
                        float(
                            validation["corr_v1"]
                        ),

                    "corr_v2":
                        float(
                            validation["corr_v2"]
                        ),

                    "corr_v1_plus_v2":
                        float(
                            validation[
                                "corr_v1_plus_v2"
                            ]
                        ),

                    "corr_v1_minus_v2":
                        float(
                            validation[
                                "corr_v1_minus_v2"
                            ]
                        ),

                    "cell_area":
                        float(area),
                }
            )

    # ---------------------------------------------------------
    # Strongest candidates first.
    # ---------------------------------------------------------
    candidates.sort(
        key=lambda x: x["confidence_score"],
        reverse=True,
    )

    # ---------------------------------------------------------
    # Remove genuinely equivalent lattice bases.
    #
    # Area alone is NOT sufficient.
    # We compare the two lengths and angle as well.
    # ---------------------------------------------------------
    unique_candidates = []

    for candidate in candidates:

        duplicate = False

        c_area = candidate["cell_area"]
        c_l1 = candidate["length_v1"]
        c_l2 = candidate["length_v2"]
        c_angle = candidate["angle"]

        for existing in unique_candidates:

            e_area = existing["cell_area"]
            e_l1 = existing["length_v1"]
            e_l2 = existing["length_v2"]
            e_angle = existing["angle"]

            area_similar = np.isclose(
                c_area,
                e_area,
                rtol=0.04,
            )

            lengths_similar = (
                (
                    np.isclose(
                        c_l1,
                        e_l1,
                        rtol=0.04,
                    )
                    and
                    np.isclose(
                        c_l2,
                        e_l2,
                        rtol=0.04,
                    )
                )
                or
                (
                    np.isclose(
                        c_l1,
                        e_l2,
                        rtol=0.04,
                    )
                    and
                    np.isclose(
                        c_l2,
                        e_l1,
                        rtol=0.04,
                    )
                )
            )

            angle_similar = np.isclose(
                c_angle,
                e_angle,
                atol=2.5,
            )

            if (
                area_similar
                and lengths_similar
                and angle_similar
            ):
                duplicate = True
                break

        if not duplicate:
            unique_candidates.append(candidate)

        if len(unique_candidates) >= max_candidates:
            break

    return unique_candidates

def seam_quality_for_vector(
    validation_map,
    v,
    max_axis_samples=4,
):
    """
    Evaluate how uniformly the image reproduces under a translation.

    Returns:
        mean_corr
        corr_uniformity
        seam_quality

    This operates on the periodicity/validation representation rather
    than the raw gradient image.
    """

    img = np.asarray(
        validation_map,
        dtype=np.float64,
    )

    h, w = img.shape[:2]

    dx = int(round(v[0]))
    dy = int(round(v[1]))

    if dx == 0 and dy == 0:
        return None

    if abs(dx) >= w or abs(dy) >= h:
        return None

    # ---------------------------------------------------------
    # Compute overlap.
    # ---------------------------------------------------------
    x0a = max(0, -dx)
    x1a = min(w, w - dx)

    y0a = max(0, -dy)
    y1a = min(h, h - dy)

    x0b = x0a + dx
    x1b = x1a + dx

    y0b = y0a + dy
    y1b = y1a + dy

    a = img[
        y0a:y1a,
        x0a:x1a,
    ]

    b = img[
        y0b:y1b,
        x0b:x1b,
    ]

    if a.shape[0] < 16 or a.shape[1] < 16:
        return None

    # ---------------------------------------------------------
    # Whole-overlap correlation.
    # ---------------------------------------------------------
    whole_corr = translation_ncc(
        img,
        dx,
        dy,
    )

    # ---------------------------------------------------------
    # Spatial block correlations.
    # ---------------------------------------------------------
    n = max(
        1,
        min(
            max_axis_samples,
            a.shape[0] // 16,
            a.shape[1] // 16,
        ),
    )

    block_corrs = []

    for by in range(n):
        for bx in range(n):

            yy0 = by * a.shape[0] // n
            yy1 = (by + 1) * a.shape[0] // n

            xx0 = bx * a.shape[1] // n
            xx1 = (bx + 1) * a.shape[1] // n

            block_a = a[
                yy0:yy1,
                xx0:xx1,
            ]

            block_b = b[
                yy0:yy1,
                xx0:xx1,
            ]

            if (
                block_a.shape[0] < 8
                or block_a.shape[1] < 8
            ):
                continue

            aa = block_a - block_a.mean()
            bb = block_b - block_b.mean()

            denom = np.sqrt(
                np.sum(aa * aa)
                * np.sum(bb * bb)
            )

            if denom > 1e-12:
                block_corrs.append(
                    float(
                        np.sum(aa * bb)
                        / denom
                    )
                )

    if not block_corrs:
        return {
            "mean_corr": round(
                float(whole_corr),
                3,
            ),
            "corr_uniformity": None,
            "seam_quality": "unknown",
        }

    block_corrs = np.asarray(
        block_corrs,
        dtype=np.float64,
    )

    mean_block = float(
        block_corrs.mean()
    )

    std_block = float(
        block_corrs.std()
    )

    # More stable than 1 - std / mean.
    uniformity = 1.0 - (
        std_block / max(
            abs(mean_block),
            1e-6,
        )
    )

    uniformity = float(
        np.clip(
            uniformity,
            0.0,
            1.0,
        )
    )

    # ---------------------------------------------------------
    # Classification.
    # ---------------------------------------------------------
    if (
        whole_corr >= 0.85
        and uniformity >= 0.80
    ):
        label = "excellent"

    elif (
        whole_corr >= 0.70
        and uniformity >= 0.65
    ):
        label = "good"

    elif (
        whole_corr >= 0.50
        and uniformity >= 0.45
    ):
        label = "uneven"

    else:
        label = "poor"

    return {
        "mean_corr": round(
            float(whole_corr),
            3,
        ),
        "corr_uniformity": round(
            uniformity,
            3,
        ),
        "seam_quality": label,
    }

def run_lattice_pipeline(
    image_path_or_array,
    seam_quality_top_n=5,
):
    """
    End-to-end lattice detection pipeline.

    Returns a ranked list of candidate 2D lattices.
    """

    # ---------------------------------------------------------
    # 1. Load and construct periodicity representation.
    # ---------------------------------------------------------
    original_img, structural_map = (
        preprocess_color_aware(
            image_path_or_array
        )
    )

    # ---------------------------------------------------------
    # 2. Extract normalized autocorrelation peaks.
    # ---------------------------------------------------------
    (
        corr_map,
        cy,
        cx,
        raw_vectors,
    ) = extract_raw_vectors(
        structural_map,
        max_peaks=80,
        min_correlation=0.25,
    )

    # ---------------------------------------------------------
    # 3. Remove only near-duplicate vectors.
    #
    # Do NOT attempt to halve vectors here.
    # ---------------------------------------------------------
    candidate_vectors = (
        filter_redundant_vectors(
            raw_vectors
        )
    )

    # ---------------------------------------------------------
    # 4. Build and actually validate 2D lattices.
    #
    # Use the periodicity representation for validation because
    # it is robust to overall illumination.
    # ---------------------------------------------------------
    final_candidates = (
        generate_and_score_candidates(
            candidate_vectors,
            validation_map=structural_map,
            max_candidates=30,
        )
    )

    # ---------------------------------------------------------
    # 5. Compute seam quality for the best candidates.
    # ---------------------------------------------------------
    for candidate in final_candidates[
        :seam_quality_top_n
    ]:

        candidate[
            "seam_quality_v1"
        ] = seam_quality_for_vector(
            structural_map,
            candidate["v1"],
        )

        candidate[
            "seam_quality_v2"
        ] = seam_quality_for_vector(
            structural_map,
            candidate["v2"],
        )

    return final_candidates

def candidates_to_json(
    candidates,
    max_candidates=5,
):
    """
    Convert lattice candidates into JSON-safe Python objects.
    """

    out = []

    for cand in candidates[:max_candidates]:

        out.append(
            {
                "v1": [
                    float(cand["v1"][0]),
                    float(cand["v1"][1]),
                ],

                "v2": [
                    float(cand["v2"][0]),
                    float(cand["v2"][1]),
                ],

                "length_v1": float(
                    cand["length_v1"]
                ),

                "length_v2": float(
                    cand["length_v2"]
                ),

                "angle": float(
                    cand["angle"]
                ),

                "lattice_type":
                    cand["lattice_type"],

                "confidence_score":
                    float(
                        cand["confidence_score"]
                    ),

                "translation_score":
                    float(
                        cand["translation_score"]
                    ),

                "mean_translation_corr":
                    float(
                        cand[
                            "mean_translation_corr"
                        ]
                    ),

                "min_translation_corr":
                    float(
                        cand[
                            "min_translation_corr"
                        ]
                    ),

                "corr_v1":
                    float(
                        cand["corr_v1"]
                    ),

                "corr_v2":
                    float(
                        cand["corr_v2"]
                    ),

                "corr_v1_plus_v2":
                    float(
                        cand[
                            "corr_v1_plus_v2"
                        ]
                    ),

                "corr_v1_minus_v2":
                    float(
                        cand[
                            "corr_v1_minus_v2"
                        ]
                    ),

                "cell_area":
                    float(
                        cand["cell_area"]
                    ),

                "seam_quality_v1":
                    cand.get(
                        "seam_quality_v1"
                    ),

                "seam_quality_v2":
                    cand.get(
                        "seam_quality_v2"
                    ),
            }
        )

    return out

def crop_to_tile(image, v1, v2, origin=None):
    """Roadmap LOW item "auto-crop to the minimal repeating extent" -- given a chosen candidate's
    two periodicity vectors (v1/v2, pixel units, as returned by run_lattice_pipeline/
    candidates_to_json), crops the image down to the axis-aligned bounding box of one tile
    parallelogram spanned by those vectors, anchored at `origin` (image pixel coords).

    v1/v2 define a (possibly skewed/rhombic) parallelogram, not necessarily an axis-aligned
    rectangle -- this crops to its bounding box (the smallest axis-aligned rectangle that
    contains the whole tile), not the parallelogram itself, since an actual non-rectangular crop
    isn't representable as a plain image region. For an orthogonal lattice (v1 ⟂ v2, the common
    case) the bounding box already IS the exact tile; for a sheared lattice it will include a bit
    of the neighboring tile beyond the parallelogram's own two slanted edges. Also NOT attempted
    here (documented, not hidden): picking a "clean seam" origin automatically -- this always
    anchors at the given `origin` (or the image's own top-left corner if omitted) rather than
    searching for the position `seam_quality_for_vector` would score best, since that search is a
    separate, unbuilt piece of work.

    Args:
        image: decoded BGR image array (np.ndarray), same convention as preprocess_color_aware.
        v1, v2: the two periodicity vectors, each [dx, dy] in pixels -- a detected periodicity
            vector and its negation describe the same lattice, so either sign is a legitimate
            input here (the detector doesn't normalize direction).
        origin: [x, y] pixel anchor for the tile's own local origin. When omitted, it's NOT
            simply (0, 0) -- a lattice vector can legitimately point in any direction (left/up
            just as validly as right/down), and anchoring a negative-pointing vector's tile at
            the image's top-left corner would place the whole parallelogram off-image, always
            returning None. Instead the default origin is chosen so the tile's own bounding box
            starts flush at the image's (0, 0): the corner among {0, v1, v2, v1+v2} with the most
            negative x/y is shifted to sit at the origin, which reduces to the image's top-left
            corner exactly when v1/v2 both point positive (the previous, narrower behavior) and
            generalizes correctly to any sign combination.

    Returns: the cropped sub-image (np.ndarray), or None if the computed crop region has zero
    area (e.g. v1/v2 are both (anti)parallel, a degenerate "lattice" with no real 2D extent) or
    doesn't overlap the image at all.
    """
    h, w = image.shape[:2]
    if origin is not None:
        ox, oy = origin
    else:
        raw_corners = np.array([[0.0, 0.0], v1, v2, [v1[0] + v2[0], v1[1] + v2[1]]])
        ox, oy = -raw_corners[:, 0].min(), -raw_corners[:, 1].min()
    corners = np.array([
        [ox, oy],
        [ox + v1[0], oy + v1[1]],
        [ox + v2[0], oy + v2[1]],
        [ox + v1[0] + v2[0], oy + v1[1] + v2[1]],
    ])
    x0, y0 = corners[:, 0].min(), corners[:, 1].min()
    x1, y1 = corners[:, 0].max(), corners[:, 1].max()

    # Clip to image bounds, rounding outward so the crop never loses part of the requested tile
    # to a truncation-towards-zero rounding artifact.
    cx0 = max(0, int(np.floor(x0)))
    cy0 = max(0, int(np.floor(y0)))
    cx1 = min(w, int(np.ceil(x1)))
    cy1 = min(h, int(np.ceil(y1)))

    if cx1 <= cx0 or cy1 <= cy0:
        return None
    return image[cy0:cy1, cx0:cx1]


# ==========================================
# TEST-AUSFÜHRUNG
# ==========================================
if __name__ == "__main__":

    IMAGE_PATH = "wallpaper_sample.jpg"

    try:

        print(
            "⏳ Analysiere Musterstruktur..."
        )

        candidates = run_lattice_pipeline(
            IMAGE_PATH
        )

        print(
            f"\n📊 "
            f"{len(candidates)} "
            f"Gitter-Kandidaten gefunden."
        )

        print("-" * 70)

        for idx, cand in enumerate(
            candidates[:5]
        ):

            print(
                f"🥇 Kandidat #{idx + 1}"
            )

            print(
                f" -> Score: "
                f"{cand['confidence_score']:.4f}"
            )

            print(
                f" -> Translation score: "
                f"{cand['translation_score']:.4f}"
            )

            print(
                f" -> Typ: "
                f"{cand['lattice_type']}"
            )

            print(
                f" -> Vektor 1: "
                f"[{cand['v1'][0]:.2f}, "
                f"{cand['v1'][1]:.2f}] "
                f"({cand['length_v1']} px)"
            )

            print(
                f" -> Vektor 2: "
                f"[{cand['v2'][0]:.2f}, "
                f"{cand['v2'][1]:.2f}] "
                f"({cand['length_v2']} px)"
            )

            print(
                f" -> Winkel: "
                f"{cand['angle']}°"
            )

            print(
                f" -> NCC(v1): "
                f"{cand['corr_v1']:.3f}"
            )

            print(
                f" -> NCC(v2): "
                f"{cand['corr_v2']:.3f}"
            )

            print(
                f" -> NCC(v1+v2): "
                f"{cand['corr_v1_plus_v2']:.3f}"
            )

            print(
                f" -> NCC(v1-v2): "
                f"{cand['corr_v1_minus_v2']:.3f}"
            )

            print("-" * 70)

    except Exception as e:

        print(
            f"\n❌ Pipeline-Fehler: {e}"
        )
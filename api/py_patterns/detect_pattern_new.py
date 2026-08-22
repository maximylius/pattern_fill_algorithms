import cv2
import numpy as np
from scipy.signal import fftconvolve
from skimage.feature import peak_local_max


def local_translation_ncc(
    image,
    dx,
    dy,
    x0,
    y0,
    width,
    height,
):
    """
    Compare a local patch with the corresponding patch displaced by
    (dx, dy).

    Crucially, this never searches for a better local alignment.
    The supplied translation is tested exactly as proposed.
    """

    image = np.asarray(image, dtype=np.float32)
    h, w = image.shape

    x0 = float(x0)
    y0 = float(y0)

    x1 = x0 + float(dx)
    y1 = y0 + float(dy)

    # Both patches must be completely inside the image.
    if (
        x0 < 0
        or y0 < 0
        or x0 + width >= w
        or y0 + height >= h
        or x1 < 0
        or y1 < 0
        or x1 + width >= w - 1
        or y1 + height >= h - 1
    ):
        return None

    source = image[
        int(round(y0)):int(round(y0)) + height,
        int(round(x0)):int(round(x0)) + width,
    ]

    map_x = (
        np.arange(width, dtype=np.float32)[None, :]
        + x1
    )
    map_y = (
        np.arange(height, dtype=np.float32)[:, None]
        + y1
    )

    map_x = np.broadcast_to(
        map_x,
        (height, width)
    )

    map_y = np.broadcast_to(
        map_y,
        (height, width)
    )

    shifted = cv2.remap(
        image,
        map_x.astype(np.float32),
        map_y.astype(np.float32),
        interpolation=cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_REFLECT_101,
    )

    a = source.astype(np.float64)
    b = shifted.astype(np.float64)

    a -= a.mean()
    b -= b.mean()

    denominator = np.sqrt(
        np.sum(a * a) *
        np.sum(b * b)
    )

    if denominator < 1e-12:
        return 0.0

    return float(
        np.sum(a * b) / denominator
    )

def default_patch_size(length, h, w):
    """The "how big a patch should we compare" formula, factored out so validate_lattice() can
    compute ONE shared patch size (from v1/v2's own lengths) and hand it to every one of its four
    directional checks (v1, v2, v1+v2, v1-v2) explicitly, instead of each direction picking its
    own size from its own length. That per-vector sizing was a real bug, not just a design
    tradeoff: a diagonal like v1+v2 is longer than v1/v2 themselves, so it always got a BIGGER
    patch, which leaves less room for robust_translation_error's sample grid to fit away from the
    image's outer edge -- systematically penalizing the diagonal checks (more edge-adjacent
    samples, where a synthetic/real tiled image stops being perfectly periodic) purely because of
    their own length, not because of any real evidence they're a worse periodicity. Confirmed
    live: the TRUE minimal tile of a perfectly-tiled, noise-free synthetic test image lost to a
    larger/sheared candidate for exactly this reason before this fix."""
    return int(
        np.clip(
            1.5 * length,
            24,
            0.30 * min(h, w),
        )
    )


_STRATIFIED_PERMUTATION_5 = [0, 2, 4, 1, 3]


def _stratified_unit_square_samples(n=5):
    """Deterministic Latin-Hypercube-style `n x n` sample positions in the unit square
    [0,1)x[0,1), replacing a plain evenly-spaced grid (`np.linspace` on both axes independently).
    Every row AND every column of the n x n block gets exactly one sample (like a Latin square),
    but each sample's position within its cell is offset by a deterministic permutation instead
    of sitting dead-center on a perfectly regular lattice.

    This matters specifically because the subject being sampled is often itself perfectly
    regular (a tiled/repeating pattern): a plain evenly-spaced grid can land every single sample
    on the same relative phase of the repeat unit (e.g. always the top-left corner of each tile),
    systematically over/under-representing whatever that one phase looks like instead of actually
    covering the tile's interior. The permutation-jittered layout only degrades to the regular
    grid's blind spot in each cell individually, not across the whole sample set.

    Falls back to a plain jittered (cell-center) grid for n != 5, since only the 5-permutation is
    defined here -- samples_per_axis is 5 everywhere in this module today, kept general only so a
    future caller isn't silently broken by passing a different n."""
    if n == 5:
        perm = _STRATIFIED_PERMUTATION_5
    else:
        perm = list(range(n))
    points = []
    for r in range(n):
        for c in range(n):
            norm_r = (r + (perm[c] + 0.5) / n) / n
            norm_c = (c + (perm[r] + 0.5) / n) / n
            points.append((norm_r, norm_c))
    return points


def robust_translation_error(
    structural,
    v,
    samples_per_axis=5,
    percentile=85.0,
    patch_size=None,
):
    """
    Test one proposed translation at MANY locations.

    We deliberately do NOT choose the best origin.

    A genuine periodic translation should work throughout the image.
    Local artifacts such as watermarks therefore cannot make a bad
    translation look good simply because one location happens to fit.

    The upper percentile is important because we care about the
    worst parts of the proposed tiling, not merely its average quality.

    `patch_size`: use this exact patch size instead of deriving one from `v`'s own length -- see
    `default_patch_size`'s docstring for why a caller validating several related vectors together
    (validate_lattice's v1/v2/v1+v2/v1-v2) needs to pass the SAME size to all of them rather than
    letting each pick its own.

    Sample positions are chosen via `_stratified_unit_square_samples` (deterministic
    Latin-Hypercube-style jitter) rather than a plain evenly-spaced grid, and — same as before —
    are only ever chosen from the region where BOTH the source and shifted patches fit entirely
    inside the image (x_min/x_max/y_min/y_max below); no sample ever reads pixels beyond the
    image's actual bounds.
    """

    h, w = structural.shape

    vx = float(v[0])
    vy = float(v[1])

    length = np.hypot(vx, vy)

    if length < 4:
        return None

    # Patch size should contain enough structure to distinguish
    # genuine periodicity from accidental local similarity.
    patch = int(patch_size) if patch_size is not None else default_patch_size(length, h, w)

    patch = min(
        patch,
        h - 2,
        w - 2,
    )

    if patch < 12:
        return None

    # x/y locations where BOTH observations fit inside the image -- every sample position drawn
    # from this range, so neither patch ever reads pixels beyond the image's real bounds.
    x_min = max(0.0, -vx)
    y_min = max(0.0, -vy)

    x_max = min(
        w - patch,
        w - patch - vx,
    )

    y_max = min(
        h - patch,
        h - patch - vy,
    )

    if x_max <= x_min or y_max <= y_min:
        return None

    errors = []

    for norm_y, norm_x in _stratified_unit_square_samples(samples_per_axis):

        x0 = x_min + norm_x * (x_max - x_min)
        y0 = y_min + norm_y * (y_max - y_min)

        correlation = local_translation_ncc(
            structural,
            vx,
            vy,
            x0,
            y0,
            patch,
            patch,
        )

        if correlation is None:
            continue

        errors.append(
            1.0 - np.clip(
                correlation,
                -1.0,
                1.0,
            )
        )

    if len(errors) < 3:
        return None

    errors = np.asarray(
        errors,
        dtype=np.float64,
    )

    return {
        "mean": float(np.mean(errors)),
        "median": float(np.median(errors)),
        "upper": float(
            np.percentile(
                errors,
                percentile,
            )
        ),
        "worst": float(np.max(errors)),
        "errors": errors,
    }


def lattice_geometry(v1, v2):
    """
    Calculate geometric properties of a candidate lattice basis.
    """

    v1 = np.asarray(v1, dtype=np.float64)
    v2 = np.asarray(v2, dtype=np.float64)

    l1 = np.linalg.norm(v1)
    l2 = np.linalg.norm(v2)

    if l1 < 1e-8 or l2 < 1e-8:
        return None

    cosine = np.dot(v1, v2) / (l1 * l2)
    cosine = np.clip(cosine, -1.0, 1.0)

    raw_angle = np.degrees(
        np.arccos(cosine)
    )

    # 60° and 120° describe the same lattice geometry.
    angle = min(
        raw_angle,
        180.0 - raw_angle,
    )

    area = abs(
        np.cross(v1, v2)
    )

    length_difference = (
        abs(l1 - l2)
        / max((l1 + l2) / 2.0, 1e-8)
    )

    angle1 = np.degrees(
        np.arctan2(v1[1], v1[0])
    ) % 180.0

    angle2 = np.degrees(
        np.arctan2(v2[1], v2[0])
    ) % 180.0

    # How close is either vector to horizontal or vertical?
    axis_error = min(
        abs(((angle1 - 0.0 + 90) % 180) - 90),
        abs(((angle1 - 90.0 + 90) % 180) - 90),
        abs(((angle2 - 0.0 + 90) % 180) - 90),
        abs(((angle2 - 90.0 + 90) % 180) - 90),
    )

    return {
        "length_v1": float(l1),
        "length_v2": float(l2),
        "angle": float(angle),
        "raw_angle": float(raw_angle),
        "area": float(area),
        "length_difference": float(
            length_difference
        ),
        "axis_error": float(axis_error),
    }

def classify_lattice(geometry, v1=None, v2=None):
    """
    Classify only when the geometry genuinely supports the class.

    There is intentionally no preference score here.

    Hexagonal classification additionally requires |v1 - v2| to also match
    the other two edge lengths (within the same `equal_lengths` tolerance)
    when v1/v2 are supplied -- angle~=60deg and |v1|~=|v2| alone only
    describes a rhombus with a 60deg corner, not a true hexagonal/honeycomb
    lattice, which needs all three edges of the implied equilateral
    triangle (v1, v2, v1-v2) to be equal length. Falls back to the
    v1/v2-less angle+length check (previous behavior) when the raw vectors
    aren't supplied.
    """

    angle = geometry["angle"]
    equal_lengths = (
        geometry["length_difference"] <= 0.06
    )

    orthogonal = (
        abs(angle - 90.0) <= 4.0
    )

    hexagonal_angle = (
        abs(angle - 60.0) <= 4.0
    )

    hexagonal = False
    if equal_lengths and hexagonal_angle:
        if v1 is not None and v2 is not None:
            diff_length = float(
                np.linalg.norm(
                    np.asarray(v1, dtype=np.float64)
                    - np.asarray(v2, dtype=np.float64)
                )
            )
            avg_length = (
                geometry["length_v1"] + geometry["length_v2"]
            ) / 2.0
            third_side_error = abs(
                diff_length - avg_length
            ) / max(avg_length, 1e-8)
            hexagonal = third_side_error <= 0.06
        else:
            hexagonal = True

    if equal_lengths and orthogonal:
        return "Square Lattice"

    if orthogonal:
        return "Rectangular Lattice"

    if hexagonal:
        return "Hexagonal Lattice"

    if equal_lengths:
        return "Rhombic Lattice"

    return "Oblique Lattice"

def validate_lattice(
    structural,
    v1,
    v2,
    samples_per_axis=5,
):
    """
    Validate the complete lattice.

    We test:
        v1
        v2
        v1 + v2
        v1 - v2

    A pair of unrelated autocorrelation peaks will often fail one
    of the latter two tests.

    All four directions share ONE patch size (derived from v1/v2's own lengths, not the
    diagonals') -- see default_patch_size's docstring for why: v1+v2/v1-v2 are longer than v1/v2
    themselves, so letting each direction pick its own length-scaled patch size systematically
    disadvantaged the diagonal checks (bigger patch -> less room for samples away from the
    image's edge -> more edge-degraded samples), which could make a perfectly valid minimal tile
    lose to a larger/sheared candidate on no real evidence at all.
    """

    v1 = np.asarray(v1, dtype=np.float64)
    v2 = np.asarray(v2, dtype=np.float64)

    h, w = structural.shape
    shared_patch = default_patch_size(
        max(float(np.hypot(*v1)), float(np.hypot(*v2))),
        h, w,
    )

    translations = {
        "v1": v1,
        "v2": v2,
        "v1_plus_v2": v1 + v2,
        "v1_minus_v2": v1 - v2,
    }

    diagnostics = {}

    for name, vector in translations.items():

        result = robust_translation_error(
            structural,
            vector,
            samples_per_axis=samples_per_axis,
            patch_size=shared_patch,
        )

        if result is None:
            return None

        diagnostics[name] = result

    # The median measures general quality.
    median_error = np.mean([
        d["median"]
        for d in diagnostics.values()
    ])

    # The upper percentile measures the "bad parts" of the tiling.
    upper_error = np.mean([
        d["upper"]
        for d in diagnostics.values()
    ])

    # Explicit worst case.
    worst_error = max([
        d["worst"]
        for d in diagnostics.values()
    ])

    # Deliberately give substantial weight to the upper tail.
    reconstruction_error = (
        0.40 * median_error
        + 0.45 * upper_error
        + 0.15 * worst_error
    )

    return {
        "diagnostics": diagnostics,
        "median_error": float(median_error),
        "upper_error": float(upper_error),
        "worst_error": float(worst_error),
        "reconstruction_error": float(
            reconstruction_error
        ),
    }


def _boundary_discontinuity_single(
    structural,
    direction,
    strip_width,
):
    """One strip-width sample for boundary_discontinuity() below -- factored out so multiple
    widths can be averaged (see that function's own docstring for why)."""

    h, w = structural.shape

    if direction == "horizontal":

        width = min(
            strip_width,
            max(1, w // 4),
        )

        a = structural[:, :width]
        b = structural[:, w - width:]

    elif direction == "vertical":

        height = min(
            strip_width,
            max(1, h // 4),
        )

        a = structural[:height, :]
        b = structural[h - height:, :]

    else:
        raise ValueError(
            "direction must be 'horizontal' or 'vertical'"
        )

    a = a.astype(np.float64)
    b = b.astype(np.float64)

    a -= a.mean()
    b -= b.mean()

    denominator = np.sqrt(
        np.sum(a * a)
        * np.sum(b * b)
    )

    if denominator < 1e-12:
        return None

    correlation = (
        np.sum(a * b)
        / denominator
    )

    return float(
        1.0 - np.clip(
            correlation,
            -1.0,
            1.0,
        )
    )


def boundary_discontinuity(
    structural,
    direction,
    strip_widths=(3, 6, 10),
):
    """
    Estimate the discontinuity already present in the ORIGINAL
    uncut image.

    This gives us the reference:

        artificial tile seam
        versus
        natural image boundary

    A candidate whose seams are much worse than the original
    boundary should be penalized.

    Averages over several strip widths (previously a single fixed 4px
    strip) -- a single strip position/width is an easy target for a noisy
    or atypically busy edge to give a misleading "natural boundary"
    baseline that every candidate's own seam quality then gets compared
    against; a handful of widths sampled together is a sturdier estimate
    at essentially the same cost (this is O(strip_width * min(h,w)) work,
    trivial next to the per-candidate validation cost).
    """

    errors = [
        e for e in (
            _boundary_discontinuity_single(structural, direction, width)
            for width in strip_widths
        )
        if e is not None
    ]

    if not errors:
        return 0.0

    return float(np.mean(errors))


def candidate_evidence_score(
    candidate,
    natural_boundary_error,
):
    """
    Calculate the actual image-evidence score.

    LOWER IS BETTER.

    Geometry type receives NO bonus here.

    Therefore:
        a bad square lattice cannot beat a good oblique lattice
        merely because it is square.
    """

    reconstruction = (
        candidate["reconstruction_error"]
    )

    seam = candidate["seam_error"]

    # Compare artificial seams against the original PNG boundary.
    boundary_ratio = (
        seam
        / max(
            natural_boundary_error,
            1e-4,
        )
    )

    # No penalty if the artificial seam is approximately as good
    # as the natural image boundary.
    excess_boundary = max(
        0.0,
        boundary_ratio - 1.0,
    )

    # Reconstruction is the dominant criterion.
    score = (
        reconstruction
        + 0.30 * seam
        + 0.20 * excess_boundary
    )

    return (
        float(score),
        float(boundary_ratio),
    )

def lattice_preference(lattice_type):
    """
    Preference ordering requested for otherwise-equivalent solutions.

    IMPORTANT:
    This value must NOT be added directly to the reconstruction score.
    """

    return {
        "Square Lattice": 4,
        "Rectangular Lattice": 3,
        "Hexagonal Lattice": 2,
        "Rhombic Lattice": 1,
        "Oblique Lattice": 0,
    }.get(lattice_type, 0)


def _assign_confidence_scores(ranked):
    """Confidence is explicitly a WITHIN-THIS-IMAGE relative ranking signal (see
    ImageServicesPanel.tsx's own tooltip: "Ranks candidates against each other for this image
    only"), not an absolute probability. Min-max normalizing `tiled_reconstruction_error` (the
    population-bias-corrected whole-image score, see score_candidates_tiled) across the actual
    ranked batch (best candidate -> 1.0, worst candidate in this batch -> 0.0) delivers exactly
    that, and is far more discriminative than an earlier `1 / (1 + error)` attempt: for any
    reasonably periodic image, the raw error sits in a narrow range that `1/(1+x)` squashes to
    ~0.99-0.9999 for EVERY candidate -- indistinguishable to a user, and the frontend's
    `.toExponential()` display rendered all of them as the same "1.0e+0" (fixed alongside this,
    see ImageServicesPanel.tsx)."""

    if not ranked:
        return

    scores = [c["tiled_reconstruction_error"] for c in ranked]
    lo, hi = min(scores), max(scores)
    spread = hi - lo

    for c in ranked:
        if spread < 1e-12:
            c["confidence_score"] = 1.0
        else:
            c["confidence_score"] = float(
                1.0 - (c["tiled_reconstruction_error"] - lo) / spread
            )


def _bilinear_sample(image, xs, ys):
    """Vectorized bilinear sampling of `image` (2D float array) at floating-point (xs, ys)
    coordinates (both 1D arrays, same length). Coordinates are clamped to stay within the array
    bounds -- never reads outside `image`."""

    h, w = image.shape

    xs = np.clip(xs, 0.0, w - 1 - 1e-6)
    ys = np.clip(ys, 0.0, h - 1 - 1e-6)

    x0 = np.floor(xs).astype(np.int64)
    y0 = np.floor(ys).astype(np.int64)
    x1 = np.clip(x0 + 1, 0, w - 1)
    y1 = np.clip(y0 + 1, 0, h - 1)

    wx = xs - x0
    wy = ys - y0

    Ia = image[y0, x0]
    Ib = image[y0, x1]
    Ic = image[y1, x0]
    Id = image[y1, x1]

    return (
        Ia * (1 - wx) * (1 - wy)
        + Ib * wx * (1 - wy)
        + Ic * (1 - wx) * wy
        + Id * wx * wy
    )


def _shared_origin_pool(h, w, n=3):
    """A FIXED set of candidate tile-anchor points, decided once per image, independent of any
    specific candidate vector -- shared across every candidate so the per-pixel/per-origin
    population baselines below are actually comparable to each other (a per-candidate-only origin
    choice would mean no two candidates' baselines overlap enough to be meaningfully combined).
    `n=3` (9 origins) is deliberately modest, not the 25 used elsewhere in this module -- each one
    now costs a full-image prediction (see _tiled_prediction_error), not a small patch NCC, so the
    per-origin cost is much higher; this is a tunable tradeoff, not a hard requirement."""

    samples = _stratified_unit_square_samples(n)
    return [(x * (w - 1), y * (h - 1)) for (y, x) in samples]


def _valid_tile_placement(origin, v1, v2, h, w):
    """Try the 4 sign combinations of (v1, v2) anchored at `origin`, returning the first pair
    whose bounding box fits entirely inside the image -- "anchor as the outward-most corner,
    grow inward" (this session's design discussion), rather than a fixed corner convention that
    would silently reject perfectly valid placements near an edge. Returns None if no orientation
    fits (the tile is simply too big to place with this origin at all)."""

    ox, oy = origin

    for sx, sy in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
        a1 = np.array([v1[0] * sx, v1[1] * sy])
        a2 = np.array([v2[0] * sx, v2[1] * sy])
        corners = np.array([[0.0, 0.0], a1, a2, a1 + a2])
        xs = ox + corners[:, 0]
        ys = oy + corners[:, 1]
        if xs.min() >= 0 and xs.max() <= w - 1 and ys.min() >= 0 and ys.max() <= h - 1:
            return a1, a2

    return None


def _tiled_prediction_error(structural, origin, v1, v2):
    """The core of this session's population-corrected scoring redesign: predicts EVERY pixel of
    `structural` by wrapping the single tile anchored at `origin` (spanned by v1, v2) across the
    whole image -- not a small patch-pair comparison, the entire image at once. For any pixel q,
    its lattice cell (i, j) relative to `origin` is found by decomposing (q - origin) into
    fractional (v1, v2)-basis coordinates and flooring; the fractional remainder maps back to a
    position inside the source tile, which is bilinearly sampled from `structural` itself (the
    tile's own content IS just the image at `origin`, no separate copy needed). This uses
    essentially the whole image as evidence for every candidate, regardless of vector length --
    directly eliminating the length-dependent precision bias small-patch NCC had (a small tile
    used to mean a small, noisy patch; here every candidate's tile still gets tested against
    ~the entire image).

    Returns (error, outside_mask): `error` is the per-pixel |predicted - actual| map:
    `outside_mask` is True for every pixel that is NOT part of the source tile's own (i,j)=(0,0)
    cell (only those pixels are a genuine test of the prediction, not a trivial self-match)."""

    h, w = structural.shape

    yy, xx = np.indices((h, w))
    points = np.stack([xx.ravel(), yy.ravel()], axis=1).astype(np.float64)

    M = np.array([[v1[0], v2[0]], [v1[1], v2[1]]], dtype=np.float64)
    Minv = np.linalg.inv(M)

    rel = points - np.array(origin, dtype=np.float64)
    ab = rel @ Minv.T
    ij = np.floor(ab)
    frac = ab - ij
    local_xy = frac @ M.T
    sample_xy = np.array(origin, dtype=np.float64) + local_xy

    predicted = _bilinear_sample(
        structural, sample_xy[:, 0], sample_xy[:, 1]
    ).reshape(h, w)

    error = np.abs(predicted - structural)

    is_source_cell = (
        (np.abs(ij[:, 0]) < 0.5)
        & (np.abs(ij[:, 1]) < 0.5)
    )
    outside_mask = (~is_source_cell).reshape(h, w)

    return error, outside_mask


def _shrunk_mean_zero_correction(sums, counts, shrink_k=5.0):
    """Turns raw {key: error_sum} / {key: count} population accumulators into a mean-zero,
    shrinkage-corrected map: {key: correction}. Two things this deliberately does, both from this
    session's design discussion:

    1. MEAN-ZERO: the global (count-weighted) average of the raw per-key baselines is subtracted
       back out of every individual baseline, so applying this correction can only reallocate
       relative differences between keys -- it can never shift every candidate's score up or down
       uniformly. A key with no data at all gets a correction of exactly 0 (genuinely neutral,
       not "average" -- there's nothing to say about it).
    2. SHRINKAGE: a key backed by very few observations has its correction pulled toward 0
       (proportionally to count / (count + shrink_k)) rather than trusted at full strength -- a
       key that only happens to get tested a handful of times (e.g. a corner origin only ever
       reachable by very large vectors, or a pixel only ever predicted by a couple of candidates)
       would otherwise get a noisy, unreliable correction applied with full confidence.
    """

    baseline = {}
    for key, total in sums.items():
        n = counts.get(key, 0)
        if n > 0:
            baseline[key] = total / n

    if not baseline:
        return {}

    weights = np.array([counts[k] for k in baseline])
    values = np.array([baseline[k] for k in baseline])
    global_mean = float(np.average(values, weights=weights))

    correction = {}
    for key, val in baseline.items():
        n = counts[key]
        shrink = n / (n + shrink_k)
        correction[key] = shrink * (val - global_mean)

    return correction


def score_candidates_tiled(structural, candidates, origin_pool, min_coverage_px=100):
    """Scores every candidate via _tiled_prediction_error against a SHARED origin pool, then
    applies population-based source-side (per-origin) and target-side (per-pixel) bias
    correction before producing each candidate's final `tiled_reconstruction_error` (lower is
    better) -- see this session's design discussion for the full reasoning: a shared pool (not
    per-candidate-chosen origins) is what makes the per-pixel/per-origin baselines comparable
    across candidates at all; a defective SOURCE tile (used as the reference) drags down
    everything it predicts, which the per-origin correction targets; a defective TARGET region
    (hard to match no matter who predicts into it, e.g. a real image defect) drags down whoever's
    prediction happens to land there, which the per-pixel correction targets; both corrections are
    mean-zero and shrunk toward 0 for low-sample-size keys (see _shrunk_mean_zero_correction).

    Mutates and returns `candidates` -- entries that couldn't be scored at all (no origin in the
    shared pool produces a valid, sufficiently-covered placement -- possible for a very large
    vector pair) are dropped, since there is nothing to rank them against.
    """

    h, w = structural.shape

    pixel_error_sum = np.zeros((h, w))
    pixel_error_count = np.zeros((h, w))
    origin_error_sum = {}
    origin_error_count = {}

    per_candidate_records = []

    for cand in candidates:
        v1, v2 = cand["v1"], cand["v2"]
        records = []
        for oi, origin in enumerate(origin_pool):
            placement = _valid_tile_placement(origin, v1, v2, h, w)
            if placement is None:
                continue
            a1, a2 = placement
            error, mask = _tiled_prediction_error(structural, origin, a1, a2)
            n_valid = int(mask.sum())
            if n_valid < min_coverage_px:
                continue
            mean_err = float(error[mask].mean())
            records.append((oi, error, mask, mean_err))
            pixel_error_sum[mask] += error[mask]
            pixel_error_count[mask] += 1
            origin_error_sum[oi] = origin_error_sum.get(oi, 0.0) + mean_err
            origin_error_count[oi] = origin_error_count.get(oi, 0) + 1
        per_candidate_records.append((cand, records))

    pixel_correction = np.zeros((h, w))
    valid = pixel_error_count > 0
    if valid.any():
        with np.errstate(invalid="ignore", divide="ignore"):
            pixel_baseline = np.where(valid, pixel_error_sum / np.maximum(pixel_error_count, 1), 0.0)
        global_pixel_mean = float(np.average(pixel_baseline[valid], weights=pixel_error_count[valid]))
        shrink_w = pixel_error_count / (pixel_error_count + 5.0)
        pixel_correction[valid] = shrink_w[valid] * (pixel_baseline[valid] - global_pixel_mean)

    origin_correction = _shrunk_mean_zero_correction(origin_error_sum, origin_error_count)

    scored = []
    for cand, records in per_candidate_records:
        if not records:
            continue
        corrected_means = []
        for oi, error, mask, mean_err in records:
            corrected_map = error - pixel_correction - origin_correction.get(oi, 0.0)
            corrected_means.append(float(corrected_map[mask].mean()))
        cand["tiled_reconstruction_error"] = float(np.mean(corrected_means))
        cand["tiled_reconstruction_error_raw"] = float(np.mean([r[3] for r in records]))
        cand["tiled_num_origins_used"] = len(records)
        scored.append(cand)

    return scored


def rank_candidates(
    candidates,
    structural,
):
    """
    Rank candidates using:

    1. Actual reconstruction quality -- now `tiled_reconstruction_error`, the population-bias-
       corrected, whole-image prediction score (see score_candidates_tiled), which replaced the
       small-patch-NCC-based `evidence_score` this session (that approach had a real,
       length-dependent precision bias: a short candidate vector got a small, noisy patch while a
       long one got a big, statistically stable one, systematically favoring larger/harmonic
       candidates over the true minimal tile regardless of correctness -- confirmed live against
       multiple synthetic test images during this session's design discussion).
    2. ONLY THEN:
         square > rectangular > hexagonal > rhombic > oblique
    3. Axis alignment as a further tie-breaker.
    4. Finally prefer smaller cells (the whole point of biasing toward the minimal tile).

    The geometry preference is therefore a soft preference rather than a large numerical bonus.
    """

    if not candidates:
        return []

    origin_pool = _shared_origin_pool(*structural.shape)
    candidates = score_candidates_tiled(structural, candidates, origin_pool)

    if not candidates:
        return []

    candidates.sort(key=lambda c: c["tiled_reconstruction_error"])

    ranked = []

    while candidates:

        best = candidates.pop(0)

        tied = [best]
        remaining = []

        # Only candidates within 3% of the best score are considered genuinely equivalent.
        for candidate in candidates:

            relative_difference = (
                candidate["tiled_reconstruction_error"]
                - best["tiled_reconstruction_error"]
            ) / max(
                abs(best["tiled_reconstruction_error"]),
                1e-8,
            )

            if relative_difference <= 0.03:
                tied.append(candidate)
            else:
                remaining.append(candidate)

        # NOW geometry preference is allowed.
        tied.sort(
            key=lambda c: (
                -lattice_preference(
                    c["lattice_type"]
                ),

                # Among same lattice classes, prefer axis alignment.
                c["geometry"]["axis_error"],

                # Finally prefer smaller cells.
                c["geometry"]["area"],
            )
        )

        ranked.extend(tied)

        candidates = remaining

    best_error = max(
        ranked[0]["tiled_reconstruction_error"],
        1e-8,
    )

    _assign_confidence_scores(ranked)

    for candidate in ranked:

        candidate["is_close_to_best"] = (
            candidate["tiled_reconstruction_error"]
            <= best_error * 1.03
        )

    return ranked


def _quick_reject(structural, v1, v2, patch):
    """Single-sample, single-direction cheap pre-check tried before the full 4-direction x
    25-sample validate_lattice() call -- tests v1 and v2 once each, centered on the image, with a
    generous threshold. Only ever used to REJECT obviously-bad pairs cheaply; anything that
    passes (the common case for a genuinely periodic pair) still goes through the exact same full
    validation as before, this never substitutes for it."""

    h, w = structural.shape
    cy = h / 2.0 - patch / 2.0
    cx = w / 2.0 - patch / 2.0

    for v in (v1, v2):
        corr = local_translation_ncc(
            structural, float(v[0]), float(v[1]), cx, cy, patch, patch,
        )
        if corr is not None and corr < 0.3:
            return True

    return False


def _build_candidate(structural, v1, v2):
    """Validate one (v1, v2) basis and build its full candidate dict, or return None if it fails
    any check. Factored out of generate_lattice_candidates so reduce_to_primitive() can re-run
    the EXACT same validation on a reduced basis, not a lighter-weight approximation of it --
    a reduced candidate has to clear the same bar the original did, not just "look plausible"."""

    geometry = lattice_geometry(v1, v2)

    if geometry is None:
        return None

    # Reject almost-collinear vectors.
    sine = (
        geometry["area"]
        / max(
            geometry["length_v1"]
            * geometry["length_v2"],
            1e-8,
        )
    )

    if sine < 0.12:
        return None

    # Reject implausibly enormous fundamental cells.
    h, w = structural.shape

    if geometry["area"] > 0.45 * h * w:
        return None

    # Cheap single-sample pre-check before paying for the full 4-direction x 25-sample
    # validate_lattice() call below -- with ~100 autocorrelation peaks there can be ~5000
    # candidate pairs, and validate_lattice is by far the most expensive step per pair (up to 100
    # patch comparisons, each a cv2.remap call). A single center-of-image sample per vector is
    # only ever used to REJECT obviously-bad pairs (generous threshold, not tuned to decide
    # anything on its own) -- anything that passes still goes through the exact same full
    # validation, unchanged.
    quick_patch = default_patch_size(
        max(geometry["length_v1"], geometry["length_v2"]), h, w
    )
    if _quick_reject(structural, v1, v2, quick_patch):
        return None

    validation = validate_lattice(
        structural,
        v1,
        v2,
        samples_per_axis=5,
    )

    if validation is None:
        return None

    lattice_type = classify_lattice(
        geometry,
        v1,
        v2,
    )

    # v1/v2's own reconstruction diagnostics were already computed inside validate_lattice()
    # above (as part of testing v1/v2/v1+v2/v1-v2 together) -- reusing them here instead of
    # calling robust_translation_error() a second time for the same vectors cuts the per-candidate
    # cost of this, the single most expensive step in the whole pipeline, by roughly half.
    seam_v1 = validation["diagnostics"]["v1"]
    seam_v2 = validation["diagnostics"]["v2"]

    seam_error = 0.5 * (
        seam_v1["upper"]
        + seam_v2["upper"]
    )

    return {
        "v1": v1,
        "v2": v2,
        "geometry": geometry,
        "lattice_type": lattice_type,

        "reconstruction_error": (
            validation[
                "reconstruction_error"
            ]
        ),

        "seam_error": float(
            seam_error
        ),

        "validation": validation,

        "seam_v1": seam_v1,
        "seam_v2": seam_v2,
    }


def reduce_to_primitive(
    structural,
    v,
    reference_error,
    max_divisor=6,
    tolerance=0.08,
):
    """If `v` is actually a harmonic (integer multiple) of a smaller true periodicity, find and
    return the smallest valid sub-multiple instead.

    This matters because a harmonic is ITSELF a legitimate periodicity -- translating by 2v also
    maps a v-periodic pattern onto itself, just as validly as v does -- so without this step
    there was no reason for the ranking to prefer the true minimal tile over 2x/3x/... of it, and
    in practice it didn't: confirmed live, a synthetic 40px-tiled test image was detected as a
    160px (4x harmonic) candidate, since the larger patch happened to average out noise slightly
    better than the true tile.

    Tests divisors from `max_divisor` down to 2 (largest reduction first) via the same
    reconstruction test any candidate vector is held to (`robust_translation_error`), and accepts
    the FIRST (= smallest resulting vector) sub-multiple whose error is within `tolerance` of
    `reference_error` -- the already-validated quality of `v` itself, not an arbitrary absolute
    cutoff, so a sub-multiple only "wins" by being a genuinely comparable periodicity, not by
    clearing some fixed bar that noise could also clear on a weak/low-contrast image.
    """

    best = v

    for d in range(max_divisor, 1, -1):

        candidate_v = np.asarray(v, dtype=np.float64) / d
        length = np.hypot(candidate_v[0], candidate_v[1])

        if length < 4:
            continue

        result = robust_translation_error(
            structural,
            candidate_v,
            samples_per_axis=5,
        )

        if result is not None and result["upper"] <= reference_error + tolerance:
            best = candidate_v
            break

    return best


def generate_lattice_candidates(
    translation_candidates,
    structural,
    max_candidates=150,
    reduce_to_primitive_vectors=True,
):
    """
    Pair autocorrelation translations into candidate lattice bases.

    The important difference from a simple peak-pairing approach is
    that every basis is subsequently validated as an ENTIRE lattice.

    `max_candidates`: raised from an earlier 50 -- with the old small-patch-NCC scoring, the true
    minimal tile could rank well outside the top 50 by that (biased) metric and get truncated
    away before the fairer scoring pass (score_candidates_tiled, in rank_candidates) ever saw it
    -- confirmed live this session. The new scoring pass is real work per surviving candidate
    (a full-image prediction per shared origin, not a small patch), so this cap still matters for
    cost, just needs to be generous enough not to discard the answer before it's even evaluated
    fairly.

    `reduce_to_primitive_vectors`: after a pair validates, try replacing each of v1/v2 with its
    smallest valid sub-multiple (see reduce_to_primitive()'s own docstring) before keeping the
    candidate -- biases the whole pipeline towards the minimal repeating tile instead of an
    arbitrary harmonic of it. Exposed as a flag mainly so tests can turn it off to exercise the
    un-reduced path directly.
    """

    vectors = [
        candidate["v"]
        for candidate in translation_candidates
    ]

    candidates = []

    for i in range(len(vectors)):

        for j in range(i + 1, len(vectors)):

            v1 = vectors[i].copy()
            v2 = vectors[j].copy()

            candidate = _build_candidate(structural, v1, v2)

            if candidate is not None:
                candidates.append(candidate)

    # Keep only geometrically distinct candidates (pre-reduction geometry -- cheap, and keeps the
    # O(peaks^2) raw-candidate volume down to at most max_candidates BEFORE the comparatively
    # expensive primitive-vector reduction below runs on any of them, rather than after: reduction
    # was originally applied to every raw pair, which for a realistic ~100-peak image meant paying
    # its cost (up to 2*(max_divisor-1) extra robust_translation_error calls per candidate) up to
    # ~5000 times instead of at most max_candidates times -- confirmed live, this cut a ~130s
    # detection down to a few seconds on a 320x400 test image with no change in the result).
    candidates.sort(
        key=lambda c: (
            c["reconstruction_error"],
            c["seam_error"],
        )
    )

    unique = []

    for candidate in candidates:

        duplicate = any(
            _bases_equivalent_geometry(candidate["geometry"], existing["geometry"])
            for existing in unique
        )

        if not duplicate:
            unique.append(candidate)

        if len(unique) >= max_candidates:
            break

    if not reduce_to_primitive_vectors:
        return unique

    reduced_candidates = []

    for candidate in unique:

        v1, v2 = candidate["v1"], candidate["v2"]

        r1 = reduce_to_primitive(
            structural, v1, candidate["seam_v1"]["upper"]
        )
        r2 = reduce_to_primitive(
            structural, v2, candidate["seam_v2"]["upper"]
        )

        if not (
            np.allclose(r1, v1)
            and np.allclose(r2, v2)
        ):
            reduced = _build_candidate(structural, r1, r2)
            if reduced is not None:
                candidate = reduced

        reduced_candidates.append(candidate)

    # Re-dedup: reduction can collapse two previously-distinct raw candidates onto the exact same
    # minimal lattice (e.g. two different harmonics of the same true tile).
    reduced_candidates.sort(
        key=lambda c: (
            c["reconstruction_error"],
            c["seam_error"],
        )
    )

    final = []

    for candidate in reduced_candidates:

        duplicate = any(
            _bases_equivalent_geometry(candidate["geometry"], existing["geometry"])
            for existing in final
        )

        if not duplicate:
            final.append(candidate)

    return final

def _bases_equivalent_geometry(a, b):
    """Compare two ALREADY-COMPUTED lattice_geometry() dicts for equivalence -- the geometry the
    dedup loop in generate_lattice_candidates() already has on hand for every candidate, so this
    avoids recomputing lattice_geometry() from scratch on every pairwise dedup comparison
    (previously bases_equivalent() took raw v1/v2/w1/w2 and recomputed both geometries on every
    single call, redundant work at up to O(max_candidates^2) frequency)."""

    if a is None or b is None:
        return False

    lengths_a = sorted([
        a["length_v1"],
        a["length_v2"],
    ])

    lengths_b = sorted([
        b["length_v1"],
        b["length_v2"],
    ])

    if not (
        np.isclose(
            lengths_a[0],
            lengths_b[0],
            rtol=0.04,
        )
        and
        np.isclose(
            lengths_a[1],
            lengths_b[1],
            rtol=0.04,
        )
    ):
        return False

    if abs(
        a["angle"] - b["angle"]
    ) > 2.5:
        return False

    if not np.isclose(
        a["area"],
        b["area"],
        rtol=0.05,
    ):
        return False

    return True


def bases_equivalent(
    v1,
    v2,
    w1,
    w2,
):
    """Determine whether two candidates represent essentially the same lattice geometry, from raw
    vectors. Prefer `_bases_equivalent_geometry()` directly when both `lattice_geometry()` dicts
    are already on hand (e.g. inside generate_lattice_candidates' own dedup loop) -- this
    recomputes both from scratch, kept as the raw-vector entry point for other callers/tests."""

    return _bases_equivalent_geometry(
        lattice_geometry(v1, v2),
        lattice_geometry(w1, w2),
    )

def load_image(image_path_or_array):
    """
    Load an image from a path or accept an already-loaded numpy array.
    """

    if isinstance(image_path_or_array, np.ndarray):
        image = image_path_or_array.copy()
    else:
        image = cv2.imread(
            str(image_path_or_array),
            cv2.IMREAD_COLOR,
        )

    if image is None:
        raise FileNotFoundError(
            f"Could not load image: {image_path_or_array}"
        )

    if image.ndim != 3 or image.shape[2] != 3:
        raise ValueError(
            "Expected a 3-channel BGR color image."
        )

    return image

def preprocess_image(image):
    """
    Convert the image into a structural representation.

    The high-pass filtering reduces the influence of:
      - illumination gradients
      - large-scale backgrounds
      - some watermark-like structures

    The resulting image is what the periodicity detector operates on.
    """

    image = image.astype(np.uint8)

    blurred = cv2.GaussianBlur(
        image,
        (0, 0),
        sigmaX=0.8,
        sigmaY=0.8,
    )

    lab = cv2.cvtColor(
        blurred,
        cv2.COLOR_BGR2LAB,
    ).astype(np.float32)

    h, w = image.shape[:2]

    sigma = max(
        3.0,
        min(h, w) / 30.0,
    )

    components = []

    for i in range(3):

        channel = lab[:, :, i]

        low_frequency = cv2.GaussianBlur(
            channel,
            (0, 0),
            sigmaX=sigma,
            sigmaY=sigma,
        )

        high_frequency = (
            channel - low_frequency
        )

        median = np.median(
            high_frequency
        )

        mad = np.median(
            np.abs(
                high_frequency - median
            )
        )

        scale = max(
            1e-6,
            1.4826 * mad,
        )

        high_frequency = np.clip(
            (
                high_frequency - median
            ) / scale,
            -6.0,
            6.0,
        )

        components.append(
            high_frequency
        )

    # Luminance gets most of the weight.
    structural = (
        0.60 * components[0]
        + 0.20 * components[1]
        + 0.20 * components[2]
    )

    structural -= structural.mean()

    std = structural.std()

    if std > 1e-8:
        structural /= std

    return structural.astype(
        np.float32
    )

def deduplicate_translation_candidates(
    candidates,
    angle_tolerance_deg=7.0,
    length_tolerance=0.07,
):
    """
    Remove essentially duplicate autocorrelation peaks.

    Harmonics such as v and 2v are deliberately retained because
    they can be useful when determining the primitive lattice.
    """

    kept = []

    for candidate in candidates:

        v = candidate["v"]

        length = candidate["length"]

        angle = np.degrees(
            np.arctan2(
                v[1],
                v[0],
            )
        )

        duplicate = False

        for other in kept:

            ov = other["v"]

            other_length = (
                other["length"]
            )

            other_angle = np.degrees(
                np.arctan2(
                    ov[1],
                    ov[0],
                )
            )

            angular_difference = abs(
                (
                    angle
                    - other_angle
                    + 90.0
                ) % 180.0
                - 90.0
            )

            relative_length_difference = (
                abs(
                    length
                    - other_length
                )
                / max(
                    length,
                    other_length,
                    1e-9,
                )
            )

            if (
                angular_difference
                < angle_tolerance_deg
                and
                relative_length_difference
                < length_tolerance
            ):
                duplicate = True
                break

        if not duplicate:
            kept.append(candidate)

    return kept

def _sliding_full_overlap_sum(energy):
    """Equivalent to `scipy.signal.fftconvolve(energy, np.ones_like(energy), mode="full")` but
    computed via an integral image (summed-area table) in O(HW) instead of an FFT convolution --
    exact (not an approximation), since convolving with a uniform (all-ones) kernel is just a sum
    over a shrinking overlap rectangle at each shift, which a summed-area table answers in O(1)
    per query. Verified numerically identical (< 1e-12 abs diff) against the FFT version across
    multiple random shapes before this replaced it -- see the accompanying test suite."""

    h, w = energy.shape

    sat = np.zeros((h + 1, w + 1), dtype=np.float64)
    sat[1:, 1:] = np.cumsum(np.cumsum(energy, axis=0), axis=1)

    u = np.arange(2 * h - 1)
    v = np.arange(2 * w - 1)

    r0 = np.maximum(0, u - h + 1)
    r1 = np.minimum(h - 1, u) + 1
    c0 = np.maximum(0, v - w + 1)
    c1 = np.minimum(w - 1, v) + 1

    R1 = r1[:, None]
    R0 = r0[:, None]
    C1 = c1[None, :]
    C0 = c0[None, :]

    return sat[R1, C1] - sat[R0, C1] - sat[R1, C0] + sat[R0, C0]


def normalized_autocorrelation(image):
    """
    Calculate the full normalized autocorrelation of a 2D image.

    The two energy (denominator) terms are a uniform-kernel convolution -- i.e. a sliding sum,
    not a genuine general-purpose convolution -- so they're computed via `_sliding_full_overlap_sum`
    (an O(HW) integral-image lookup) instead of `fftconvolve` against a ones kernel; only the
    numerator (a real cross-correlation) still needs the FFT. Cuts this function from 3 FFT
    convolutions down to 1 (~3x faster on realistic image sizes, benchmarked), with the energy
    terms now exact rather than merely close (previously subject to FFT round-off same as the
    numerator; the integral-image version is a plain running sum, no floating-point convolution
    error at all).
    """

    image = np.asarray(
        image,
        dtype=np.float64,
    )

    image = image - image.mean()

    h, w = image.shape

    numerator = fftconvolve(
        image,
        image[::-1, ::-1],
        mode="full",
    )

    energy = image * image
    energy_a = _sliding_full_overlap_sum(energy)
    # energy_b = fftconvolve(ones, energy[::-1, ::-1], mode="full"); by convolution commutativity
    # and the uniform-kernel symmetry _sliding_full_overlap_sum relies on, that's exactly
    # energy_a's own result mirrored on both axes -- see the test suite's numerical check against
    # the original FFT-based computation for both terms.
    energy_b = energy_a[::-1, ::-1]

    denominator = np.sqrt(
        np.maximum(energy_a, 0)
        * np.maximum(energy_b, 0)
    )

    correlation = np.zeros_like(
        numerator
    )

    valid = denominator > 1e-10

    correlation[valid] = (
        numerator[valid]
        / denominator[valid]
    )

    correlation = np.clip(
        correlation,
        -1.0,
        1.0,
    )

    return (
        correlation.astype(
            np.float32
        ),
        h - 1,
        w - 1,
    )

def subpixel_peak(
    correlation,
    y,
    x,
):
    """
    Refine an autocorrelation peak using a 3x3
    intensity-weighted centroid.
    """

    h, w = correlation.shape

    if (
        y <= 0
        or y >= h - 1
        or x <= 0
        or x >= w - 1
    ):
        return (
            float(x),
            float(y),
        )

    patch = correlation[
        y - 1:y + 2,
        x - 1:x + 2,
    ].astype(np.float64)

    patch -= patch.min()

    total = patch.sum()

    if total < 1e-12:
        return (
            float(x),
            float(y),
        )

    yy, xx = np.indices(
        patch.shape
    )

    refined_x = (
        (xx * patch).sum()
        / total
    )

    refined_y = (
        (yy * patch).sum()
        / total
    )

    return (
        x + refined_x - 1.0,
        y + refined_y - 1.0,
    )

def extract_translation_candidates(
    structural,
    max_peaks=100,
    min_correlation=0.20,
):
    """
    Find candidate translation vectors from the image
    autocorrelation.

    These are only candidate translations. They are NOT assumed
    to be valid lattice vectors until they pass the later
    multi-location reconstruction tests.
    """

    correlation, center_y, center_x = (
        normalized_autocorrelation(
            structural
        )
    )

    h, w = structural.shape

    min_period = max(
        6.0,
        min(h, w) * 0.012,
    )

    yy, xx = np.indices(
        correlation.shape
    )

    radius = np.hypot(
        yy - center_y,
        xx - center_x,
    )

    # Only look away from the zero-lag peak.
    mask = (
        (radius >= min_period)
        & (correlation >= min_correlation)
    )

    border_y = max(
        2,
        int(0.01 * h),
    )

    border_x = max(
        2,
        int(0.01 * w),
    )

    mask[:border_y, :] = False
    mask[-border_y:, :] = False
    mask[:, :border_x] = False
    mask[:, -border_x:] = False

    peaks = peak_local_max(
        correlation,
        min_distance=max(
            4,
            int(
                round(
                    min(h, w) * 0.008
                )
            ),
        ),
        threshold_abs=min_correlation,
        num_peaks=max_peaks,
        exclude_border=False,
        labels=mask.astype(
            np.uint8
        ),
    )

    candidates = []

    for py, px in peaks:

        # Refine the autocorrelation peak to subpixel precision.
        exact_x, exact_y = subpixel_peak(
            correlation,
            int(py),
            int(px),
        )

        vx = exact_x - center_x
        vy = exact_y - center_y

        length = np.hypot(
            vx,
            vy,
        )

        if length < min_period:
            continue

        peak_value = float(
            correlation[
                int(py),
                int(px)
            ]
        )

        candidates.append({
            "v": np.array(
                [vx, vy],
                dtype=np.float64,
            ),
            "length": float(length),
            "correlation": peak_value,
        })

    candidates.sort(
        key=lambda c: c["correlation"],
        reverse=True,
    )

    return (
        correlation,
        candidates,
    )


def refine_vector_precision(
    correlation,
    center_y,
    center_x,
    v,
    max_iterations=6,
    margin=3,
    window=3,
    min_peak_value=0.5,
):
    """Refines a translation vector's PRECISION (not its validity -- this never invents a new
    direction, only sharpens the one it's given) by repeatedly locating the FARTHEST-available
    harmonic of `v` already present in the full autocorrelation map, subpixel-refining that far
    peak, and dividing its position by the harmonic multiple `k` -- this session's design
    discussion: a peak's own subpixel-refinement uncertainty is roughly CONSTANT regardless of
    how far it is from the map's center, so dividing a far peak's position by a large `k` shrinks
    the resulting vector's uncertainty by that same factor `k`, directly addressing the
    compounding-imprecision bias identified this session (a short vector needs many more
    repeated applications to reach a distant point than a long one does, so any per-application
    imprecision in a short vector's initial single-hop estimate compounds more by the time it's
    used to predict something far away).

    Runs for up to `max_iterations` passes: each pass's refined estimate is used to more
    accurately predict where the NEXT (potentially still-farther, if the image allows) harmonic
    peak should be, stopping once the estimate stops changing meaningfully or no more room is
    left to extend into. In practice this usually converges in a single pass, since the first
    pass already reaches for the farthest harmonic the image geometry allows -- the iteration
    exists for cases where a better estimate genuinely unlocks a farther/more-confident peak on
    a later pass, not as the primary source of improvement.

    Safety (`min_peak_value`): a refinement step is only accepted if the harmonic peak it found
    is at least this strong -- this is deliberately NOT about finding the best possible
    candidate, only about never letting a weak/spurious nearby local maximum quietly replace a
    perfectly good estimate with a worse one. If no sufficiently strong peak is found, the
    vector's precision simply isn't improved this pass (falls back to whatever the previous
    iteration -- or the original input -- already had).
    """

    current = np.array(v, dtype=np.float64)
    h, w = correlation.shape

    for _ in range(max_iterations):

        length = np.hypot(current[0], current[1])
        if length < 1e-6:
            break

        k_candidates = []
        if abs(current[1]) > 1e-6:
            k_candidates.append(
                ((h - 1 - margin - center_y) if current[1] > 0 else (center_y - margin))
                / abs(current[1])
            )
        if abs(current[0]) > 1e-6:
            k_candidates.append(
                ((w - 1 - margin - center_x) if current[0] > 0 else (center_x - margin))
                / abs(current[0])
            )
        if not k_candidates:
            break

        k = max(1, int(min(k_candidates)))
        if k <= 1:
            break  # no room left to extend the baseline any further

        approx_y = center_y + k * current[1]
        approx_x = center_x + k * current[0]
        py, px = int(round(approx_y)), int(round(approx_x))
        if not (0 <= py < h and 0 <= px < w):
            break

        y0, y1 = max(0, py - window), min(h, py + window + 1)
        x0, x1 = max(0, px - window), min(w, px + window + 1)
        sub = correlation[y0:y1, x0:x1]
        ly, lx = np.unravel_index(np.argmax(sub), sub.shape)

        if sub[ly, lx] < min_peak_value:
            break

        peak_y, peak_x = y0 + ly, x0 + lx
        exact_x, exact_y = subpixel_peak(correlation, peak_y, peak_x)
        refined = np.array([
            (exact_x - center_x) / k,
            (exact_y - center_y) / k,
        ])

        delta = np.hypot(*(refined - current))
        current = refined
        if delta < 1e-4:
            break

    return current


def refine_translation_candidates(correlation, center_y, center_x, candidates):
    """Applies refine_vector_precision to every surviving translation candidate's own vector --
    O(peaks), not O(peaks^2) or O(candidate pairs), since this operates on the peak list BEFORE
    pairing/dedup, so every downstream candidate pair built from a refined peak benefits for
    free. Cheap: each refinement is a small local window search plus one subpixel refinement
    call, reusing the SAME already-computed full autocorrelation map -- no new image comparison
    work at all. Returns a new list (does not mutate the input), with `length` recomputed to
    match each refined `v`."""

    refined = []
    for cand in candidates:
        new_v = refine_vector_precision(correlation, center_y, center_x, cand["v"])
        refined.append({
            **cand,
            "v": new_v,
            "length": float(np.hypot(new_v[0], new_v[1])),
        })
    return refined

def run_lattice_pipeline(
    image_path_or_array,
    max_translation_peaks=50,
    max_results=10,
):
    """
    Full detection pipeline.

    `max_translation_peaks`: candidate-pair count grows as O(n^2) in the number of surviving
    autocorrelation peaks. Lowered from an earlier 100 to 50 after benchmarking against a
    deliberately adversarial synthetic test image (a random-noise tile, which produces far more
    competing peaks than a real photo's smoother structure usually does).

    Ranking (`rank_candidates`) now scores every surviving candidate via a population-bias-
    corrected, whole-image tiled prediction (`score_candidates_tiled`) rather than a small-patch
    NCC sampled at 25 sparse positions -- this session's design discussion found and fixed a real
    bug where the old approach's patch size scaled with each candidate's OWN vector length,
    systematically favoring larger/harmonic candidates over the true minimal tile regardless of
    correctness (confirmed live against multiple synthetic images). Because every candidate now
    already gets evaluated against essentially the whole image, there's no separate "denser
    confirmation pass for the top few" step anymore (an earlier iteration of this pipeline had
    one, using the old small-patch method) -- the fair comparison already happened for everyone.
    """

    image = load_image(
        image_path_or_array
    )

    structural = preprocess_image(
        image
    )

    correlation, translations = (
        extract_translation_candidates(
            structural,
            max_peaks=max_translation_peaks,
            min_correlation=0.20,
        )
    )

    # Sharpen every surviving peak's own precision before pairing (see
    # refine_translation_candidates' own docstring) -- cheap (O(peaks), reuses the
    # already-computed autocorrelation map, no new image comparisons), and every candidate pair
    # built from a refined peak benefits for free rather than needing this per-pair.
    h_struct, w_struct = structural.shape
    translations = refine_translation_candidates(
        correlation, h_struct - 1, w_struct - 1, translations,
    )

    translations = (
        deduplicate_translation_candidates(
            translations
        )
    )

    candidates = generate_lattice_candidates(
        translations,
        structural,
        max_candidates=max(
            150,
            max_results * 5,
        ),
    )

    ranked = rank_candidates(
        candidates,
        structural,
    )

    return ranked[:max_results]


def _translation_error_to_seam_quality(error):
    """Adapts this pipeline's `robust_translation_error()` output (error-space: 0.0 = perfect,
    1.0 = totally uncorrelated -- `mean`/`median`/`upper`/`worst`, see that function's own
    docstring) into the older `{mean_corr, corr_uniformity, seam_quality}` shape the frontend
    (`ImageServicesPanel.tsx`'s `SeamQuality` type) already expects from `seam_quality_for_vector()`
    in the previous detect_pattern.py. There isn't a like-for-like source metric here (that
    function did per-block NCC + a std/mean uniformity ratio; this pipeline instead samples many
    whole-patch comparisons and keeps their median/upper-percentile/worst) -- `mean_corr` is
    derived from the median sample (closest analogue to "the typical case"), and
    `corr_uniformity` from how much worse the worst sample is than the median (closest analogue
    to "how uniform is the reconstruction across the image"). Thresholds reused verbatim from the
    old function's four-tier bucketing collapsed to the three labels the frontend type actually
    has ('good'/'uneven'/'poor'/'unknown') -- the old backend's "excellent" was never in that
    frontend union either, a pre-existing mismatch this doesn't need to fix."""
    if error is None:
        return None
    mean_corr = 1.0 - error["median"]
    spread = error["worst"] - error["median"]
    uniformity = float(np.clip(1.0 - spread, 0.0, 1.0))
    if mean_corr >= 0.70 and uniformity >= 0.65:
        label = "good"
    elif mean_corr >= 0.50 and uniformity >= 0.45:
        label = "uneven"
    else:
        label = "poor"
    return {
        "mean_corr": round(float(mean_corr), 3),
        "corr_uniformity": round(uniformity, 3),
        "seam_quality": label,
    }


def candidates_to_json(candidates, max_candidates=5):
    """Convert lattice candidates into JSON-safe Python objects -- the frontend-facing contract
    (`/api/image/detect-pattern`'s response, consumed by `ImageServicesPanel.tsx`'s
    `DetectCandidate` type). Field names are kept identical to the previous detect_pattern.py's
    `candidates_to_json()` so the frontend needs no changes, but several diagnostic fields that
    pipeline had (`translation_score`, `mean_translation_corr`, `min_translation_corr`, `corr_v1`,
    `corr_v2`, `corr_v1_plus_v2`, `corr_v1_minus_v2`) don't have a direct equivalent in this
    pipeline's candidate dict (which scores via the population-bias-corrected
    `tiled_reconstruction_error` instead, a genuinely different validation approach, not just a
    renaming) -- all of those are already optional on the frontend type (guarded with `!= null`
    before rendering), so they're simply omitted here rather than mapped to a misleading
    substitute value. `full_reconstruction_error` carries `tiled_reconstruction_error` (the
    corrected whole-image score every ranked candidate now has, not just a top-N subset like an
    earlier iteration of this pipeline had) under its existing frontend field name, so the
    frontend needs no changes."""
    out = []
    for cand in candidates[:max_candidates]:
        geometry = cand["geometry"]
        entry = {
            "v1": [float(cand["v1"][0]), float(cand["v1"][1])],
            "v2": [float(cand["v2"][0]), float(cand["v2"][1])],
            "length_v1": float(geometry["length_v1"]),
            "length_v2": float(geometry["length_v2"]),
            "angle": float(geometry["angle"]),
            "lattice_type": cand["lattice_type"],
            "confidence_score": float(cand["confidence_score"]),
            "cell_area": float(geometry["area"]),
            "seam_quality_v1": _translation_error_to_seam_quality(cand.get("seam_v1")),
            "seam_quality_v2": _translation_error_to_seam_quality(cand.get("seam_v2")),
        }
        if cand.get("tiled_reconstruction_error") is not None:
            entry["full_reconstruction_error"] = float(cand["tiled_reconstruction_error"])
        out.append(entry)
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
    searching for the position that would score best, since that search is a separate, unbuilt
    piece of work.

    Args:
        image: decoded BGR image array (np.ndarray), same convention as preprocess_image.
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

import cv2
import numpy as np


def extend_image_edges(image, pad_px: int, shuffle: bool = False, seed: int | None = None):
    """Extends an image outward by `pad_px` on all four sides (ROADMAP item 50: "Pixel Extension /
    Edge Padding", a buffer-tool equivalent for image layers).

    Base extension uses BORDER_REPLICATE (each new pixel copies its nearest original edge pixel)
    -- a clean, deterministic default. When `shuffle=True`, the newly added border regions are
    randomized instead: each new pixel samples from a random position within the image's own edge
    strip (of the same thickness as the padding) along the perpendicular axis, giving an organic,
    non-repeating fringe rather than a perfectly stretched one -- per the ROADMAP ask "whether
    there shall be random shuffling in the pixels (along the outwards direction and sideways)".

    Corners are approximate: they get whichever of the top/bottom or left/right shuffle passes
    ran last (left/right overwrites top/bottom in the corner overlap), not a dedicated 2D corner
    treatment -- acceptable for a border effect, not pixel-perfect at the diagonal.
    """
    if pad_px <= 0:
        return image.copy()

    h, w = image.shape[:2]
    extended = cv2.copyMakeBorder(image, pad_px, pad_px, pad_px, pad_px, cv2.BORDER_REPLICATE)
    if not shuffle:
        return extended

    rng = np.random.default_rng(seed)
    new_h, new_w = extended.shape[:2]

    # Top/bottom strips: each new row samples a random COLUMN from the original top/bottom edge
    # row ("sideways" shuffling).
    top_row = image[0, :, :]
    bottom_row = image[-1, :, :]
    for r in range(pad_px):
        cols = rng.integers(0, w, size=new_w)
        extended[r, :, :] = top_row[cols, :]
        extended[new_h - 1 - r, :, :] = bottom_row[cols, :]

    # Left/right strips: each new column samples a random ROW from the original left/right edge
    # column ("along the outwards direction" shuffling).
    left_col = image[:, 0, :]
    right_col = image[:, -1, :]
    for c in range(pad_px):
        rows = rng.integers(0, h, size=new_h)
        extended[:, c, :] = left_col[rows, :]
        extended[:, new_w - 1 - c, :] = right_col[rows, :]

    return extended

import cv2
import json
import numpy as np


def process_stencil_pipeline(
    image_path, num_colors=4, min_area_pixels=150, mode="overlap", target_colors=None
):
    """Advanced image processing pipeline optimized for generating multi-layer

    graffiti stencils with precise color grouping and structural vector paths.

    Args:
        image_path (str): Path to the target image file.
        num_colors (int): Number of stencil layers (K) to extract. Ignored (overridden by
            len(target_colors)) when target_colors is given.
        min_area_pixels (int): Discards tiny loose speckles to prevent messy cuts.
        mode (str): 'jigsaw' for perfectly interlocking boundaries.
                    'overlap' for expanding underlying layers beneath foreground colors.
        target_colors (list[[r,g,b]] | None): Roadmap ask ("what about defining not only the
            number of layers but the colors that each layer shall take") -- when given, these
            RGB colors are used as the K-means starting centers instead of letting
            `cv2.KMEANS_PP_CENTERS` pick arbitrary ones from the image's own pixel distribution.
            K-means with `cv2.KMEANS_USE_INITIAL_LABELS` still refines the centers from the
            actual image data (so the final stencil colors are real, present-in-the-image
            averages near each target, not a naive nearest-color quantization to the literal
            input colors) -- pass a single, unmoving iteration by using `attempts=1` to keep this
            deterministic instead of restarting from a fresh random center on each attempt like
            the default multi-attempt path does.

    Returns:
        str: Production-grade JSON string structured for React SVG maps.
    """
    # -------------------------------------------------------------------------
    # STEP 1: Rigorous Image Load & Optimization
    # -------------------------------------------------------------------------
    img = cv2.imread(image_path)
    if img is None:
        raise FileNotFoundError(f"Cannot open or read image path: {image_path}")

    h, w, _ = img.shape

    # Downscale highly massive images to keep the interactive UI snappy in React
    max_dimension = 1200
    if max(h, w) > max_dimension:
        scale = max_dimension / max(h, w)
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
        h, w, _ = img.shape

    # Convert to LAB space for accurate color-distance mapping
    lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB)

    # Bilateral filter: smudges out compression/texture noise while freezing structural edges.
    # Roadmap feedback: "the extract stencil method is a bit lazy ... does not want to create
    # detailed edges ... rough edges at the connections between different islands." The previous
    # d=11/sigmaColor=85/sigmaSpace=85 was tuned for aggressive smoothing at the cost of fine
    # detail -- toned down to d=7/sigmaColor=55/sigmaSpace=55 (still removes JPEG-block noise,
    # but blurs a visibly smaller neighborhood so nearby-but-distinct color regions don't get
    # smeared into one blobby boundary before K-means even runs).
    smoothed = cv2.bilateralFilter(lab, d=7, sigmaColor=55, sigmaSpace=55)

    # -------------------------------------------------------------------------
    # STEP 2: Color Quantization (K-Means Clustering)
    # -------------------------------------------------------------------------
    pixels = smoothed.reshape((-1, 3)).astype(np.float32)
    criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 0.5)

    if target_colors:
        # User-specified target colors (roadmap ask): seed K-means from these instead of letting
        # KMEANS_PP_CENTERS pick arbitrary starting centers. Converted BGR (cv2 order) + LAB to
        # match `pixels`' color space, refined by exactly one K-means pass from that fixed start.
        num_colors = len(target_colors)
        target_bgr = np.uint8([[c[2], c[1], c[0]] for c in target_colors]).reshape(-1, 1, 3)
        target_lab = cv2.cvtColor(target_bgr, cv2.COLOR_BGR2LAB).reshape(-1, 3).astype(np.float32)
        # Assign every pixel to its nearest target center as the initial label array. Looped per
        # target color (not a single (n_pixels, n_colors, 3) broadcast) to keep peak memory
        # bounded -- num_colors is small (<=12) but n_pixels can be over a million after the
        # max_dimension=1200 downscale below.
        dists = np.stack([np.sum((pixels - c) ** 2, axis=1) for c in target_lab], axis=1)
        initial_labels = np.argmin(dists, axis=1).astype(np.int32).reshape(-1, 1)
        _, labels, centers = cv2.kmeans(
            pixels, num_colors, initial_labels, criteria, 1,
            cv2.KMEANS_USE_INITIAL_LABELS,
        )
    else:
        # Run K-Means multiple times to find the optimal global color palette
        _, labels, centers = cv2.kmeans(
            pixels, num_colors, None, criteria, 10, cv2.KMEANS_PP_CENTERS
        )

    centers = np.uint8(centers)
    quantized_lab = centers[labels.flatten()].reshape(smoothed.shape)

    # Calculate color luminosity to sort layers from darkest to lightest automatically
    # This ensures "Overlap Mode" prints the dark shadows over light colors naturally
    luminosity = [0.2126*c[2] + 0.7152*c[1] + 0.0722*c[0] for c in cv2.cvtColor(centers.reshape(1, -1, 3), cv2.COLOR_LAB2BGR)[0]]
    sorted_color_indices = np.argsort(luminosity)

    stencil_layers = []

    # -------------------------------------------------------------------------
    # STEP 3: Layer Mask Generation & Structural Engineering
    # -------------------------------------------------------------------------
    for rank, target_idx in enumerate(sorted_color_indices):
        center_color = centers[target_idx]
        
        # Base Jigsaw Mask: Selects exactly this color shade
        mask = cv2.inRange(quantized_lab, center_color, center_color)

        # OVERLAP MODE ENGINEERING:
        # Instead of cutting exactly to the border, background layers expand
        # underneath subsequent foreground layers to eliminate physical registration errors.
        if mode == "overlap":
            for forward_rank in range(rank + 1, len(sorted_color_indices)):
                future_idx = sorted_color_indices[forward_rank]
                future_color = centers[future_idx]
                future_mask = cv2.inRange(quantized_lab, future_color, future_color)
                # Absorb the future foreground layer into this background mask
                mask = cv2.bitwise_or(mask, future_mask)

        # Advanced Morphological Clean: Eradicate pixel artifacts and fuse micro-gaps
        kernel_close = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
        kernel_open = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3))
        
        cleaned = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, kernel_close)
        cleaned = cv2.morphologyEx(cleaned, cv2.MORPH_OPEN, kernel_open)

        # -------------------------------------------------------------------------
        # STEP 4: Advanced Contour Resolution & Validity Checks
        # -------------------------------------------------------------------------
        # RETR_TREE creates a fully nested structural tree of your vector shapes
        contours, hierarchy = cv2.findContours(
            cleaned, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE
        )

        layer_polygons = []

        if contours and hierarchy is not None:
            hierarchy_tree = hierarchy[0]  # Access inner Open CV array structure

            for idx, contour in enumerate(contours):
                # Safeguard 1: Area Filter
                area = cv2.contourArea(contour)
                if area < min_area_pixels:
                    continue

                # RDP Simplification Curve Fitting
                perimeter = cv2.arcLength(contour, True)
                epsilon = 0.0015 * perimeter
                simplified = cv2.approxPolyDP(contour, epsilon, True)

                # Safeguard 2: Eliminate invalid geometries (need at least a triangle)
                if len(simplified) < 3:
                    continue

                # Format coordinates cleanly for React JSON processing
                points = [[int(pt[0][0]), int(pt[0][1])] for pt in simplified]

                # DEEP HIERARCHY EVALUATION:
                # Find how deep an item is nested inside other paths.
                # Even generations = solid positive shape. Odd generations = cutout hole.
                depth = 0
                parent_idx = hierarchy_tree[idx][3]
                while parent_idx != -1:
                    depth += 1
                    parent_idx = hierarchy_tree[parent_idx][3]

                is_hole = (depth % 2 != 0)

                # Direct parent contour index (hierarchy_tree[idx] = [next, prev, first_child, parent]).
                # polygon_id always embeds the raw contour idx (not a post-filter counter), so this
                # reference stays valid even if the parent contour itself got filtered out above
                # (e.g. by the area safeguard) -- the frontend/consumer should treat a dangling
                # parent_id as "no matching exterior found" rather than crash.
                direct_parent_idx = hierarchy_tree[idx][3]
                parent_id = (
                    f"l{target_idx}-p{direct_parent_idx}"
                    if is_hole and direct_parent_idx != -1
                    else None
                )

                layer_polygons.append({
                    "polygon_id": f"l{target_idx}-p{idx}",
                    "is_hole": is_hole,
                    "parent_id": parent_id,
                    "points": points
                })

        # True average color of the ORIGINAL image's pixels in this layer's area (not a single
        # sampled pixel off the K-means-quantized/flat-colored region, which just reproduces the
        # cluster center verbatim) -- roadmap ask: "detect the average color within the area of
        # each of those layers." img is (h, w, 3) BGR; flatten to (h*w, 3) to match
        # labels.flatten()'s boolean mask (mask is per-pixel over h*w, not per-row over h).
        layer_pixel_mask = labels.flatten() == target_idx
        avg_pixel_bgr = img.reshape(-1, 3)[layer_pixel_mask].mean(axis=0)
        hex_color = f"#{int(round(avg_pixel_bgr[2])):02x}{int(round(avg_pixel_bgr[1])):02x}{int(round(avg_pixel_bgr[0])):02x}"

        stencil_layers.append({
            "layer_id": int(target_idx),
            "stack_order": int(rank),
            "hex_color": hex_color,
            "polygons": layer_polygons
        })

    # -------------------------------------------------------------------------
    # STEP 5: Final Standardized Output Packaging
    # -------------------------------------------------------------------------
    payload = {
        "metadata": {
            "canvas_width": w,
            "canvas_height": h,
            "mode_applied": mode,
            "total_layers": len(stencil_layers)
        },
        "layers": stencil_layers
    }

    return json.dumps(payload, indent=2)


# --- Execution Sandbox Verification ---
if __name__ == "__main__":
    import os

    # Generate a dummy test image if you don't have one handy to verify it runs flawlessly
    test_img_path = "stencil_test_input.jpg"
    dummy_img = np.zeros((400, 400, 3), dtype=np.uint8)
    cv2.circle(dummy_img, (200, 200), 120, (0, 255, 0), -1)      # Green Circle
    cv2.rectangle(dummy_img, (130, 130), 270, 270, (255, 0, 0), -1) # Blue Inner Square
    cv2.imwrite(test_img_path, dummy_img)

    try:
        # Run execution pipeline using the overlapping physical stencil layer calculation
        json_data = process_stencil_pipeline(test_img_path, num_colors=3, mode="overlap")
        print(json_data)
        
        with open("validated_stencil_vectors.json", "w") as f:
            f.write(json_data)
            
        print("\n[SUCCESS] Production vector file compiled successfully.")
    finally:
        if os.path.exists(test_img_path):
            os.remove(test_img_path)

import numpy as np
from PIL import Image
import matplotlib.pyplot as plt
from matplotlib.patches import Rectangle
import matplotlib.cm as cm
from matplotlib.colors import ListedColormap
from typing import Union, List, Tuple, Sequence
from shapely.geometry import base
from rasterio.features import geometry_mask, rasterize
from PIL import Image
import math

def resize_image(input_path, scale_factor:int=2,output_path=''):
    img = Image.open(input_path)
    
    # Neue Maße berechnen
    new_size = (int(img.width * scale_factor), int(img.height * scale_factor))
    
    # Hochskalieren mit dem hochwertigsten Filter (LANCZOS)
    # Früher hieß dieser Filter Image.ANTIALIAS
    resized_img = img.resize(new_size, resample=Image.Resampling.LANCZOS)
    if output_path:
        resized_img.save(output_path, quality=95)
    return resized_img

def pixel_to_np_array(image_path):
    """Lädt ein Bild und konvertiert es in ein normalisiertes RGB-Numpy-Array."""
    return np.array(Image.open(image_path).convert('RGB')) / 255.0

def rgb_to_lab(rgb_array):
    """Konvertiert sRGB (0-1) nach CIELAB."""
    # Gamma Korrektur
    mask = rgb_array > 0.04045
    rgb_array[mask] = ((rgb_array[mask] + 0.055) / 1.055) ** 2.4
    rgb_array[~mask] /= 12.92
    # RGB -> XYZ
    m = np.array([[0.4124564, 0.3575761, 0.1804375],
                  [0.2126729, 0.7151522, 0.0721750],
                  [0.0193339, 0.1191920, 0.9503041]])
    xyz = np.dot(rgb_array, m.T)
    # XYZ -> LAB
    xyz /= np.array([0.95047, 1.00000, 1.08883])
    mask = xyz > 0.008856
    xyz[mask] = np.power(xyz[mask], 1/3)
    xyz[~mask] = (7.787 * xyz[~mask]) + (16 / 116)
    return np.stack([(116 * xyz[..., 1]) - 16, 500 * (xyz[..., 0] - xyz[..., 1]), 200 * (xyz[..., 1] - xyz[..., 2])], axis=-1)

def hex_to_lab(h):
    rgb = np.array([int(h[i:i+2], 16) for i in (1, 3, 5)]) / 255.0
    return rgb_to_lab(rgb.reshape(1, 1, 3)).reshape(3)

def rgb_to_luminance(r: float, g: float, b: float) -> float:
    """ITU BT.601 luminance from normalised (0–1) RGB. Mirrors frontend rgbToGray."""
    return 0.299 * r + 0.587 * g + 0.114 * b


def get_pixel_color_score(img_np, colors, weights, default_sigma=15.0, add_noise=None):
    img_lab = rgb_to_lab(img_np.copy())
    

    final_score = np.zeros(img_lab.shape[:2])
    for color_hex, w in zip(colors, weights):
        target_lab = hex_to_lab(color_hex)
        dist = np.sqrt(np.sum((img_lab - target_lab)**2, axis=2))
        final_score += w(dist) if callable(w) else w * np.exp(-(dist**2) / (2 * default_sigma**2))
    
    if add_noise:
        noise = add_noise.run(size=img_lab.shape[:2])
        final_score += noise
    return np.clip(final_score, 0.0, 1.0)

def save_score_as_image(score_map, output_path, cmap='binary', under_color=None, over_color=None):
    """
    Erstellt ein Bild aus den Pixel-Scores.
    - score_map: 2D-Numpy-Array (0.0 - 1.0)
    - cmap: String (z.B. 'binary', 'viridis')
    - under_color: RGB-Tupel (0-255) oder None
    - over_color: RGB-Tupel (0-255) oder None
    """
    # 1. Colormap initialisieren
    mapper = cm.get_cmap(cmap).copy()
    
    # 2. Spezialfarben setzen (falls definiert)
    if under_color:
        mapper.set_under(np.array(under_color) / 255.0)
    if over_color:
        mapper.set_over(np.array(over_color) / 255.0)

    # 3. Scores auf 0-1 normalisieren und Farben zuweisen
    # Wir setzen vmin/vmax leicht nach innen, damit set_under/over greifen (z.B. bei exakt 0.0 oder 1.0)
    rgba_image = mapper(score_map) 

    # 4. Falls under/over manuell getriggert werden soll (für exakte 0.0 und 1.0)
    if under_color:
        rgba_image[score_map <= 0.0] = np.append(np.array(under_color)/255.0, 1.0)
    if over_color:
        rgba_image[score_map >= 1.0] = np.append(np.array(over_color)/255.0, 1.0)

    # 5. Umwandlung in 8-bit RGB (entfernt Alpha-Kanal)
    rgb_image = (rgba_image[..., :3] * 255).astype(np.uint8)
    
    # 6. Als PNG oder JPG speichern
    Image.fromarray(rgb_image).save(output_path)
    print(f"Bild erfolgreich unter {output_path} gespeichert.")

# --- Beispielaufruf ---
# save_score_as_image(
#     result_map, 
#     "result.png", 
#     cmap='binary', 
#     under_color=(255, 255, 255),  # Weiß für 0.0
#     over_color=(139, 0, 0)        # DarkRed für 1.0
# )


def plot_comparison(img_path, colors, weights):
    # Daten vorbereiten
    orig_img = pixel_to_np_array(img_path)
    score_map = get_pixel_color_score(orig_img, colors, weights)

    # --- CUSTOM COLORMAP KONFIGURATION ---
    # 1. Wir extrahieren die "binary" Map und beschneiden sie auf den Bereich 0.1 bis 0.9
    base_reds = cm.get_cmap('binary', 256)
    new_colors = base_reds(np.linspace(0.1, 0.9, 256))
    custom_reds = ListedColormap(new_colors)
    
    # 2. Spezialfarben für Out-of-Bounds Werte definieren
    custom_reds.set_under('white') # Alles unter vmin
    custom_reds.set_over('darkred') # Alles über vmax
    # -------------------------------------

    fig, (ax1, ax2, ax3) = plt.subplots(1, 3, figsize=(22, 10), 
                                         gridspec_kw={'width_ratios': [1, 1, 0.6]})

    # 1. Links: Original
    ax1.imshow(orig_img)
    ax1.set_title("Original Image", fontsize=14)
    ax1.axis('off')

    # 2. Mitte: Transformation (mit vmin/vmax für set_under/over Trigger)
    im = ax2.imshow(score_map, cmap=custom_reds, vmin=0.01, vmax=0.99, interpolation='nearest')
    ax2.set_title("Transformed Score (binary 0.1-0.9)", fontsize=14)
    
    # Colorbar hinzufügen (zeigt den Bereich der Custom Map)
    plt.colorbar(im, ax=ax2, fraction=0.046, pad=0.04, extend='both')
    ax2.axis('off')

    # 3. Rechts: Legende & Code
    ax3.set_title("Settings & Logic", fontsize=14, pad=20)
    ax3.set_xlim(0, 1)
    ax3.set_ylim(0, len(colors))
    ax3.axis('off')

    for i, (c, w) in enumerate(zip(colors, weights)):
        y = len(colors) - i - 1
        ax3.add_patch(Rectangle((0.05, y + 0.3), 0.15, 0.4, facecolor=c, edgecolor='black'))
        
        # Logik-Text extrahieren
        if callable(w):
            try:
                # Quelltext der Lambda-Funktion säubern
                import inspect
                source = inspect.getsource(w).strip()
                logic_text = f"Lambda: {source.split('lambda ')[1].split(',')[0]}"
            except:
                logic_text = "Custom Lambda Function"
        else:
            logic_text = f"Weight: {w} (Gauss Decay)"
            
        ax3.text(0.25, y + 0.5, f"Color: {c}\n{logic_text}", 
                 va='center', fontsize=9, family='monospace', fontweight='bold')

    plt.tight_layout()
    plt.show()



def _aggregate(vals: np.ndarray, statistic: str) -> float:
    """Interne Hilfsfunktion für statistische Operationen."""
    if statistic == 'mean' or statistic == 'average': return np.mean(vals)
    if statistic == 'sum':  return np.sum(vals)
    if statistic == 'max':  return np.max(vals)
    if statistic == 'min':  return np.min(vals)
    if statistic == 'mode':
        v, c = np.unique(np.round(vals, 3), return_counts=True)
        return v[np.argmax(c)]
    return 0.0

def zonal_stats(
    geometries: Union[base.BaseGeometry, Sequence[base.BaseGeometry]], 
    pixels: np.ndarray, 
    anchor: Tuple[float, float] = (0.0, 0.0), 
    resolution: Tuple[float, float] = (1.0, 1.0), 
    statistic: str = 'mean',     # 'mean', 'sum', 'max', 'min', 'mode'
    strategy: str = 'weighted'   # 'any', 'all', 'majority', 'weighted'
) -> Union[float, List[float]]:
    """
    Berechnet statistische Werte für eine oder mehrere Geometrien.
    Nutzt Cropping und Rasterio-C-Extensions für maximale Performance.
    """
    # 1. Input-Handling: Einzelobjekt zu Liste normalisieren
    is_single = not isinstance(geometries, (list, tuple, np.ndarray))
    geom_list = [geometries] if is_single else geometries
    
    res_x, res_y = resolution
    anchor_x, anchor_y = anchor
    h_max, w_max = pixels.shape
    all_touched = True if strategy in ['any', 'weighted'] else False
    
    results = []

    for geom in geom_list:
        # 2. Bounding Box & Index-Berechnung für das Cropping
        minx, miny, maxx, maxy = geom.bounds
        
        c_start = max(0, int(np.floor((minx - anchor_x) / res_x)))
        c_end   = min(w_max, int(np.ceil((maxx - anchor_x) / res_x)) + 1)
        r_start = max(0, int(np.floor((miny - anchor_y) / res_y)))
        r_end   = min(h_max, int(np.ceil((maxy - anchor_y) / res_y)) + 1)

        # Skip, falls Geometrie komplett außerhalb des Arrays liegt
        if c_start >= c_end or r_start >= r_end:
            results.append(0.0)
            continue

        # 3. Fenster (Crop) extrahieren
        window_array = pixels[r_start:r_end, c_start:c_end]
        
        # 4. Lokale Transformation für Rasterio (6-Elemente Tuple)
        # Format: (a, b, c, d, e, f) -> (res_x, 0, x_origin, 0, res_y, y_origin)
        window_transform = (res_x, 0.0, anchor_x + c_start * res_x, 
                            0.0, res_y, anchor_y + r_start * res_y)

        # 5. Maske erzeugen (hochperformant via C-Extension)
        mask = geometry_mask(
            [geom], 
            out_shape=window_array.shape, 
            transform=window_transform, 
            invert=True, 
            all_touched=all_touched
        )
        
        subset = window_array[mask]
        if subset.size == 0:
            results.append(0.0)
            continue

        # 6. Strategie-basierte Berechnung
        if strategy == 'weighted':
            # Gewichte (0.0 bis 1.0) für Sub-Pixel-Präzision rastern
            weights = rasterize(
                [(geom, 1)], out_shape=window_array.shape, 
                transform=window_transform, all_touched=True, dtype='float32'
            )
            w_subset = weights[mask]
            
            if statistic == 'mean':
                val = np.sum(subset * w_subset) / np.sum(w_subset)
            else: # sum
                val = np.sum(subset * w_subset)
            results.append(float(val))
        else:
            results.append(float(_aggregate(subset, statistic)))

    return results[0] if is_single else results



def calculate_cell_color(polygons, colors):
    """
    Berechnet die optisch korrekte Durchschnittsfarbe (quadratisch).

    Args:
        polygons: Liste von shapely Polygonen.
        colors: Liste von (R, G, B) Tupeln (0-255 oder 0.0-1.0).
    """
    total_area = 0.0
    sum_r_sq = 0.0
    sum_g_sq = 0.0
    sum_b_sq = 0.0

    for poly, (r, g, b) in zip(polygons, colors):
        area = poly.area
        # Quadrieren der Kanäle für physikalische Korrektheit
        sum_r_sq += (r**2) * area
        sum_g_sq += (g**2) * area
        sum_b_sq += (b**2) * area
        total_area += area

    if total_area == 0:
        return (0, 0, 0)

    # Wurzel aus dem gewichteten Durchschnitt ziehen
    return (
        math.sqrt(sum_r_sq / total_area),
        math.sqrt(sum_g_sq / total_area),
        math.sqrt(sum_b_sq / total_area)
    )


def fit_colors_to_layers(
    polygons,
    layer_colors_lab,
    background_lab,
    pixels_rgb,
    anchor,
    resolution,
    tile_size: int = 10,
    aggregation: str = 'mean',
    penalty_exponent: float = 2.0,
) -> list:
    """
    Assign each polygon to the output layer whose LAB color best matches the
    underlying image area. Uses a tile-aggregated LAB image for speed.

    polygons         : list of Shapely Polygon/MultiPolygon
    layer_colors_lab : (M, 3) array-like of LAB colors, one per layer
    background_lab   : (3,) LAB color assumed outside all polygons
    pixels_rgb       : (H, W, 3) float32 0-1 RGB numpy array
    anchor           : (svgX, svgY) top-left of image in SVG space
    resolution       : (svgW/imgW, svgH/imgH) SVG units per pixel
    tile_size        : pixels per tile side (1 = full resolution)
    aggregation      : 'mean' | 'median'
    penalty_exponent : Lp-norm exponent for color distance (1=L1, 2=L2)

    Returns list[int] — layer index (0-based) for each polygon.
    """
    layer_colors_lab = np.asarray(layer_colors_lab, dtype=np.float64)
    background_lab   = np.asarray(background_lab,   dtype=np.float64)
    M = len(layer_colors_lab)
    if M == 0:
        return [0] * len(polygons)

    pixels_lab = rgb_to_lab(pixels_rgb.copy().astype(np.float32)).astype(np.float64)
    H, W, _ = pixels_lab.shape
    res_x, res_y = resolution
    ax, ay = anchor
    ts = max(1, int(tile_size))

    # Tile-aggregate LAB image → (th, tw, 3)
    th = max(1, H // ts)
    tw = max(1, W // ts)
    crop = pixels_lab[:th * ts, :tw * ts]          # (th*ts, tw*ts, 3)
    reshaped = crop.reshape(th, ts, tw, ts, 3)
    if aggregation == 'median':
        tiled = (reshaped
                 .transpose(0, 2, 1, 3, 4)
                 .reshape(th * tw, ts * ts, 3))
        tiled = np.median(tiled, axis=1).reshape(th, tw, 3)
    else:
        tiled = reshaped.mean(axis=(1, 3))         # (th, tw, 3)

    tile_res_x = res_x * ts
    tile_res_y = res_y * ts

    p = float(penalty_exponent)

    assignments = []
    for geom in polygons:
        if geom is None or getattr(geom, 'is_empty', True):
            assignments.append(0)
            continue

        minx, miny, maxx, maxy = geom.bounds
        c0 = max(0, int(np.floor((minx - ax) / tile_res_x)))
        c1 = min(tw, int(np.ceil( (maxx - ax) / tile_res_x)) + 1)
        r0 = max(0, int(np.floor((miny - ay) / tile_res_y)))
        r1 = min(th, int(np.ceil( (maxy - ay) / tile_res_y)) + 1)

        if c0 >= c1 or r0 >= r1:
            # Polygon outside image — nearest to background among layers
            dists = np.sum(np.abs(layer_colors_lab - background_lab) ** p, axis=1) ** (1.0 / p)
            assignments.append(int(np.argmin(dists)))
            continue

        window = tiled[r0:r1, c0:c1]              # (h_w, w_w, 3)
        transform = (tile_res_x, 0.0, ax + c0 * tile_res_x,
                     0.0, tile_res_y, ay + r0 * tile_res_y)
        try:
            mask = geometry_mask(
                [geom], out_shape=window.shape[:2],
                transform=transform, invert=True, all_touched=True,
            )
        except Exception:
            assignments.append(0)
            continue

        subset = window[mask]                      # (N_tiles, 3)
        if len(subset) == 0:
            assignments.append(0)
            continue

        poly_lab = subset.mean(axis=0)             # (3,)
        diffs = layer_colors_lab - poly_lab[np.newaxis, :]
        dists = np.sum(np.abs(diffs) ** p, axis=1) ** (1.0 / p)
        assignments.append(int(np.argmin(dists)))

    return assignments

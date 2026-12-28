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

_BW_LAB_DIST_CACHE = None


def black_white_lab_distance() -> float:
    """Fixed reference scale for "Color Distance": the LAB distance between pure black and pure white (~100). A real colour distance is normalised against
    this constant, so the same colour difference always maps to the same number whatever else is in the picture. Cached (the gamma/matrix work is wasteful to redo)."""
    global _BW_LAB_DIST_CACHE
    if _BW_LAB_DIST_CACHE is None:
        _BW_LAB_DIST_CACHE = float(np.sqrt(np.sum((rgb_to_lab(np.zeros((1, 1, 3))) - rgb_to_lab(np.ones((1, 1, 3)))) ** 2)))
    return _BW_LAB_DIST_CACHE


def pixel_channel(pixels, subtype: str = 'unit', color=None, exponent: float = 1.0):
    """The single (H, W) channel in [0, 1] an image is read as, shared by everything that samples an image layer (reactive pixel inputs, the Voronoi lattice).

    'unit' / brightness: perceptual (ITU BT.601) luminance. 'rgb' / colour distance: LAB distance to `color` (0-255 RGB, default white) over the black<->white
    distance, so 0 = same colour and 1 = as far as black is from white; `exponent` > 1 dampens it, < 1 sharpens it."""
    rgb = np.asarray(pixels)[..., :3]
    if subtype == 'rgb':
        target = np.asarray(color if color is not None else [255, 255, 255], dtype=np.float64) / 255.0
        target_lab = rgb_to_lab(target.reshape(1, 1, 3)).reshape(3)
        dist = np.sqrt(np.sum((rgb_to_lab(rgb.astype(np.float64)) - target_lab) ** 2, axis=-1))
        out = np.clip(dist / black_white_lab_distance(), 0.0, 1.0)
        return out ** exponent if exponent != 1.0 else out
    return 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]


def hex_to_rgb255(h, default=(0, 0, 0)):
    """'#rrggbb' -> [r, g, b] (0-255); `default` for anything unreadable."""
    h = (h or '').lstrip('#')
    try:
        return [int(h[i:i + 2], 16) for i in (0, 2, 4)] if len(h) == 6 else list(default)
    except ValueError:
        return list(default)


def _resample_to_domain(arr, grid_w, grid_h, width, height, fit, placement=None, layer=None):
    """An (H, W) or (H, W, C) array laid over the domain [0, width] x [0, height] and read on a (grid_h, grid_w) grid. `fit`: 'cover' (fills the domain,
    crops the image), 'fit' (whole image inside; outside it the array's average), 'stretch'.

    `placement` (with the image `layer`, which says where the image lies on the canvas): read the image where the domain really is instead. The domain is a box
    centred on its own origin; `placement = {'x', 'y', 'scale', 'dx', 'dy'}` puts the point (lx, ly) of the box (relative to its centre) at canvas
    (x + scale * (lx + dx), y + scale * (ly + dy)), and the layer's anchor / resolution (canvas position of its top-left pixel, canvas units per pixel) turn
    that into image pixels -- the same comparison of positions the reactive pixel inputs make. Outside the image: the array's average."""
    ih, iw = arr.shape[:2]
    xs = (np.arange(grid_w) + 0.5) / grid_w * width
    ys = (np.arange(grid_h) + 0.5) / grid_h * height
    if placement is not None and layer is not None:
        k = float(placement.get('scale') or 1.0)
        ax, ay = getattr(layer, 'anchor', (0.0, 0.0))
        rx, ry = getattr(layer, 'resolution', (1.0, 1.0))
        u = (float(placement['x']) + k * (xs - width / 2 + float(placement.get('dx') or 0.0)) - ax) / max(rx, 1e-12)
        v = (float(placement['y']) + k * (ys - height / 2 + float(placement.get('dy') or 0.0)) - ay) / max(ry, 1e-12)
    elif fit == 'stretch':
        u = xs / width * iw
        v = ys / height * ih
    else:
        s = max(width / iw, height / ih) if fit == 'cover' else min(width / iw, height / ih)  # domain units per image pixel
        u = (xs - width / 2) / s + iw / 2
        v = (ys - height / 2) / s + ih / 2
    inside_u = (u >= 0) & (u < iw)
    inside_v = (v >= 0) & (v < ih)
    out = arr[np.ix_(np.clip(v.astype(int), 0, ih - 1), np.clip(u.astype(int), 0, iw - 1))]
    mask = inside_v[:, None] & inside_u[None, :]
    if not mask.all():
        mean = arr.reshape(-1, *arr.shape[2:]).mean(axis=0)
        out = np.where(mask[..., None] if arr.ndim == 3 else mask, out, mean)
    return out


def placement_from(place_x, place_y, place_scale, anchor_dx, anchor_dy):
    """The `placement` dict `image_prominence_map` takes, from the shape's `place_*` args (None while the app has not said where the shape lies)."""
    if place_x is None or place_y is None:
        return None
    return {'x': float(place_x), 'y': float(place_y), 'scale': float(place_scale or 1.0), 'dx': float(anchor_dx), 'dy': float(anchor_dy)}


def _usable_pixels(layer):
    pix = getattr(layer, 'pixels', None)
    return pix if (pix is not None and pix.ndim == 3 and pix.shape[0] >= 2 and pix.shape[1] >= 2) else None


def sample_image_channel(layer, grid_w, grid_h, width, height, fit='cover', subtype='unit', color=None, placement=None):
    """`pixel_channel` of an image layer (anything with `.pixels`, (H, W, 3) floats 0..1) resampled onto a (grid_h, grid_w) grid that covers the
    domain [0, width] x [0, height] -- the way generators that follow an image (Voronoi lattice, vein network) read it. None when the layer has no usable pixels."""
    pix = _usable_pixels(layer)
    return None if pix is None else _resample_to_domain(pixel_channel(pix, subtype, color), grid_w, grid_h, width, height, fit, placement, layer)


def sample_image_rgb(layer, grid_w, grid_h, width, height, fit='cover', placement=None):
    """The layer's colours (H, W, 3 floats 0..1) on the same grid as `sample_image_channel`; None when it has no usable pixels."""
    pix = _usable_pixels(layer)
    return None if pix is None else _resample_to_domain(np.asarray(pix)[..., :3].astype(np.float32), grid_w, grid_h, width, height, fit, placement, layer)


def _color_distance_grid(ref_rgb, source_rgb):
    """LAB distance between two (h, w, 3) colour grids, over the black<->white distance (0 = same colour, 1 = black vs white; see `pixel_channel`)."""
    d = np.linalg.norm(rgb_to_lab(np.asarray(ref_rgb, dtype=np.float64).copy()) - rgb_to_lab(np.asarray(source_rgb, dtype=np.float64).copy()), axis=-1)
    return np.clip(d / black_white_lab_distance(), 0.0, 1.0)


def color_source_grid(source, shape, grid_w, grid_h, width, height, fit, resolver, placement=None):
    """A colour source on the grid: a '#rrggbb' string (that colour everywhere) or {'image_layer': id} (a colour IMAGE: its colours laid over the domain, via
    `resolver(id)`). None when an image source is unavailable."""
    if isinstance(source, dict):
        layer = resolver(source.get('image_layer')) if resolver and source.get('image_layer') is not None else None
        return None if layer is None else sample_image_rgb(layer, grid_w, grid_h, width, height, fit, placement)
    return np.broadcast_to(np.array(hex_to_rgb255(source if isinstance(source, str) else '#000000'), dtype=np.float32) / 255.0, (*shape, 3))


def image_prominence_map(layer, resolver, grid_w, grid_h, width, height, fit, source='brightness', color='#000000', palette=(), background='#ffffff', invert=False, placement=None):
    """What an image-following generator responds to, on a (grid_h, grid_w) grid over the domain: (prominence, luminance), prominence in 0..1 with 1 = respond
    most (small cells / thick veins), luminance for edge following. (None, None) without usable pixels.

    source 'brightness': dark = prominent. 'color_distance': close to `color` = prominent. 'palette_fit': pixels nearer to ANY palette colour than to the
    `background` colour are prominent (detail), pixels nearer the background are not -- the reading used when a pattern is made of some colours on a
    background. A colour is a '#rrggbb' string or a colour image {'image_layer': id}. `invert` swaps prominent and not."""
    ref = sample_image_rgb(layer, grid_w, grid_h, width, height, fit, placement)
    if ref is None:
        return None, None
    lum = (0.299 * ref[..., 0] + 0.587 * ref[..., 1] + 0.114 * ref[..., 2])
    shape = ref.shape[:2]

    def dist(src):
        grid = color_source_grid(src, shape, grid_w, grid_h, width, height, fit, resolver, placement)
        return None if grid is None else _color_distance_grid(ref, grid)

    if source == 'color_distance':
        d = dist(color)
        prominence = 1.0 - d if d is not None else 1.0 - lum
    elif source == 'palette_fit':
        d_pal = [m for m in (dist(c) for c in (palette or [])) if m is not None]
        d_bg = dist(background)
        if d_pal and d_bg is not None:
            near = np.min(np.stack(d_pal), axis=0)
            prominence = d_bg / (d_bg + near + 1e-6)
        else:
            prominence = 1.0 - lum
    else:
        prominence = 1.0 - lum
    prominence = np.clip(prominence, 0.0, 1.0)
    return (1.0 - prominence if invert else prominence), lum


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


def rgb_to_hex(rgb) -> str:
    """(r, g, b) in 0..1 -> '#rrggbb'."""
    r, g, b = (int(round(float(np.clip(c, 0.0, 1.0)) * 255)) for c in rgb[:3])
    return f'#{r:02x}{g:02x}{b:02x}'


def fit_polygon_colors_to_image(polygons, pixels_rgb, anchor, resolution, candidate_colors=None, default_color='#808080'):
    """The colour of every polygon as the image under it says: the mean colour of the pixels it covers (`candidate_colors` empty), or -- when candidates are
    given -- the candidate that is closest to that mean in LAB (`fit_colors_to_layers`, the same fitting the pattern's output layers use). A polygon with
    no pixels under it (outside the image) takes the candidate closest to white, or `default_color` without candidates.

    polygons: shapely polygons in the image's coordinate space; pixels_rgb: (H, W, 3) floats 0..1; anchor / resolution: where the image sits (svgX, svgY) and
    its size per pixel. Returns one '#rrggbb' per polygon."""
    pixels = np.asarray(pixels_rgb, dtype=np.float32)[..., :3]
    if candidate_colors:
        cand = [c for c in candidate_colors if isinstance(c, str) and len(c.lstrip('#')) == 6]
        if cand:
            lab = np.array([hex_to_lab(c) for c in cand])
            idx = fit_colors_to_layers(polygons, lab, hex_to_lab('#ffffff'), pixels, anchor, resolution, tile_size=1)
            return [cand[min(max(i, 0), len(cand) - 1)] for i in idx]
    channels = [zonal_stats(list(polygons), pixels[..., c], anchor=anchor, resolution=resolution, statistic='mean', strategy='weighted') for c in range(3)]
    out = []
    for i, geom in enumerate(polygons):
        covered = geom is not None and not getattr(geom, 'is_empty', True) and any(ch[i] != 0.0 for ch in channels)
        out.append(rgb_to_hex([ch[i] for ch in channels]) if covered else default_color)
    return out


def fit_polygon_colors_to_palette(polygons, reference, entries, default_color='#808080'):
    """Colour every polygon with the palette entry that fits the reference image under it best, where an entry is a fixed colour or a colour IMAGE.

    reference: {'pixels', 'anchor', 'resolution'} of the image sampled under each polygon (its mean colour is what is fitted).
    entries:   [{'color': '#rrggbb'} | {'pixels', 'anchor', 'resolution'}, ...]; an image entry's colour at a polygon is the mean colour of that image under it
               (a gradient / texture: the entry then colours each polygon with what the image holds there). At least one entry.
    Fixed colours only: this is `fit_polygon_colors_to_image` (and so `fit_colors_to_layers`); with image entries the candidates differ per polygon, so the
    reference's mean colour is compared (LAB, the same distance) with each entry's colour at that polygon."""
    polygons = list(polygons)
    if not entries:
        return [default_color] * len(polygons)
    if all('color' in e for e in entries):
        return fit_polygon_colors_to_image(polygons, reference['pixels'], reference['anchor'], reference['resolution'], [e['color'] for e in entries], default_color)

    def mean_colors(pixels, anchor, resolution):
        px = np.asarray(pixels, dtype=np.float32)[..., :3]
        chans = [zonal_stats(polygons, px[..., c], anchor=anchor, resolution=resolution, statistic='mean', strategy='weighted') for c in range(3)]
        return np.array(chans).T  # (n_polygons, 3), 0 where nothing is covered

    ref = mean_colors(reference['pixels'], reference['anchor'], reference['resolution'])
    per_entry = []
    for e in entries:
        per_entry.append(np.tile(np.array([int(e['color'].lstrip('#')[i:i + 2], 16) for i in (0, 2, 4)]) / 255.0, (len(polygons), 1)) if 'color' in e
                         else mean_colors(e['pixels'], e['anchor'], e['resolution']))
    cand = np.stack(per_entry, axis=1)  # (n_polygons, n_entries, 3)
    ref_lab = rgb_to_lab(ref.reshape(-1, 1, 3).astype(np.float64)).reshape(-1, 3)
    cand_lab = rgb_to_lab(cand.reshape(-1, 1, 3).astype(np.float64)).reshape(len(polygons), len(entries), 3)
    best = np.argmin(np.linalg.norm(cand_lab - ref_lab[:, None, :], axis=2), axis=1)
    return [rgb_to_hex(cand[i, best[i]]) for i in range(len(polygons))]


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

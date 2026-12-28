import numpy as np
import cv2
from shapely.geometry import Polygon, MultiPolygon, LineString, Point
from shapely.ops import unary_union
import scipy.spatial
import scipy.ndimage
import matplotlib.pyplot as plt
import random

# ==========================================
# 1. IMAGE PROCESSOR & COLOR SAMPLER
# ==========================================

def load_and_preprocess_image(image_path, target_width=500):
    """Lädt das Steuerungsbild und skaliert es für eine stabile Verarbeitung."""
    img = cv2.imread(image_path)
    if img is None:
        print(f"WARNUNG: '{image_path}' nicht gefunden. Erzeuge ein synthetisches Testbild.")
        img = np.zeros((500, 500, 3), dtype=np.uint8)
        # Erzeuge einen weichen radialen Verlauf für den Test
        for y in range(500):
            for x in range(500):
                dist = np.sqrt((x-250)**2 + (y-250)**2)
                val = int(np.clip(255 - (dist / 1.5), 0, 255))
                img[y, x] = [val, val, val]
    
    scale = target_width / img.shape[1]
    target_height = int(img.shape[0] * scale)
    img = cv2.resize(img, (target_width, target_height))
    return img

def sample_global_texture(texture_img, x, y, default_color_rgb):
    """Samplet eine Farbe aus einem globalen Verlaufsbild an Vektorkoordinaten."""
    if texture_img is None:
        return default_color_rgb
    h, w, _ = texture_img.shape
    px = int(np.clip(x, 0, w - 1))
    py = int(np.clip(y, 0, h - 1))
    # BGR zu RGB für Matplotlib
    return texture_img[py, px][::-1] / 255.0

# ==========================================
# 2. VEIN GEOMETRY ENGINE (Ader-Generierung)
# ==========================================

def generate_vein_skeleton_lines(width, height, scale=20.0, octaves=3):
    """Erzeugt das mathematische Grundgerüst der Adern aus einer unsichtbaren Wellenlandschaft."""
    x = np.linspace(0, width / scale, width)
    y = np.linspace(0, height / scale, height)
    xv, yv = np.meshgrid(x, y)
    
    # Mathematische Interferenz-Wellen für organische, unregelmäßige Täler
    field = np.zeros_like(xv)
    for i in range(1, octaves + 1):
        freq = i * 1.2
        amp = 1.0 / i
        field += amp * np.sin(xv * freq + np.cos(yv * freq))
        field += amp * np.cos(yv * freq + np.sin(xv * freq))
        
    # Normalisieren auf 0.0 - 1.0
    field = (field - field.min()) / (field.max() - field.min())
    
    # Wir isolieren die "Talsohlen" (lokale Minima) über einen engen Schwellenwert
    binary_veins = (field < 0.22).astype(np.uint8) * 255
    
    # Konturen extrahieren und in LineStrings konvertieren
    contours, _ = cv2.findContours(binary_veins, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    
    line_strings = []
    for c in contours:
        if len(c) >= 2:
            pts = c.reshape(-1, 2).astype(float)
            try:
                line = LineString(pts)
                if line.length > 8.0: # Rauschen filtern
                    line_strings.append(line.simplify(0.8, preserve_topology=True))
            except Exception:
                continue
    return line_strings

def build_dynamic_vein_polygons(skeleton_lines, gray_img, max_thickness=5.0, min_thickness=0.5):
    """Macht aus dünnen Linien dicke Adern – gesteuert durch die Bildhelligkeit."""
    vein_polygons = []
    
    for line in skeleton_lines:
        # Repräsentativen Punkt der Ader auf dem Pixelgitter finden
        cx, cy = int(line.centroid.x), int(line.centroid.y)
        h, w = gray_img.shape
        cx = np.clip(cx, 0, w - 1)
        cy = np.clip(cy, 0, h - 1)
        
        # Helligkeitswert auslesen (0 = Schwarz, 1 = Weiß)
        brightness = gray_img[cy, cx] / 255.0
        
        # OPTIMIERUNGSMEDIUM: Dunkles Bild = dicke Ader, helles Bild = dünne Ader
        # (Invertiert, damit die Adernfarbe in Schatten dominiert)
        thickness = min_thickness + (1.0 - brightness) * (max_thickness - min_thickness)
        
        try:
            # Geometrisches Aufdicken via Shapely-Buffer
            buffered_line = line.buffer(thickness, quad_segs=3)
            if buffered_line.is_valid and not buffered_line.is_empty:
                vein_polygons.append(buffered_line)
        except Exception:
            continue
            
    return vein_polygons

# ==========================================
# 3. EVALUATION & OPTIMIZATION LOOP
# ==========================================

def evaluate_vein_density_cost(vein_polygons, gray_img, width, height, sample_step=25):
    """Prüft in lokalen Fenstern, ob die Vektor-Adern die Bildhelligkeit gut wiedergeben."""
    # Wir erstellen ein temporäres Vektor-Raster zur schnellen Prüfung
    unified_veins = unary_union(vein_polygons)
    total_penalty = 0.0
    
    # Lokale Evaluationsfenster ablaufen
    for x in range(sample_step, width - sample_step, sample_step):
        for y in range(sample_step, height - sample_step, sample_step):
            # Ziel-Helligkeit aus dem Originalbild
            target_darkness = 1.0 - (gray_img[y, x] / 255.0) # 1 = vollkommen dunkel
            
            # Realer Flächenanteil der Adern im lokalen Fenster prüfen
            test_box = Point(x, y).buffer(sample_step)
            if unified_veins.intersects(test_box):
                intersection_area = unified_veins.intersection(test_box).area
                vein_ratio = intersection_area / test_box.area
            else:
                vein_ratio = 0.0
                
            # Kostenfunktion: Quadratische Abweichung zwischen Bildanforderung und Aderndichte
            total_penalty += (target_darkness - vein_ratio) ** 2
            
    return total_penalty

def optimize_vein_system(gray_img, width, height, config):
    """Passt die Adern-Parameter stufenweise an, um das optische Optimum zu treffen."""
    print("Starte Adernetz-Optimierung...")
    
    best_cost = float('inf')
    best_polygons = []
    
    # Wir simulieren Iterationen, indem wir die Frequenz (Skalierung) 
    # des Rauschens feintunen, um die beste Annäherung an das Bild zu finden
    scale_options = [config['vein_scale'] * f for f in [0.8, 1.0, 1.2]]
    
    for iteration, test_scale in enumerate(scale_options):
        # 1. Skelett erzeugen
        skeleton = generate_vein_skeleton_lines(width, height, scale=test_scale)
        
        # 2. Bildgesteuert aufdicken
        test_polygons = build_dynamic_vein_polygons(
            skeleton, gray_img, 
            max_thickness=config['max_thickness'], 
            min_thickness=config['min_thickness']
        )
        
        # 3. Evaluieren im lokalen Fenster
        cost = evaluate_vein_density_cost(test_polygons, gray_img, width, height)
        print(f" -> Iteration {iteration} (Scale: {test_scale:.1f}) | Energie-Abweichung: {cost:.2f}")
        
        if cost < best_cost:
            best_cost = cost
            best_polygons = test_polygons
            
    return best_polygons

# ==========================================
# 4. FINAL EXPORTER (Zwei-Farben-Shader)
# ==========================================

def render_and_export_veins(vein_polygons, width, height, params, output_path="vein_pattern_output.png"):
    """Rendert das fertige Adernetz basierend auf zwei Farben oder zwei Verlaufsbildern."""
    fig, ax = plt.subplots(figsize=(8, 8 * (height / width)))
    ax.set_xlim(0, width)
    ax.set_ylim(height, 0) # Y-Achse spiegeln für Bildkoordinaten
    
    # HINTERGRUND (Farbe 1 / Verlaufsbild 1)
    if params['bg_gradient_img'] is not None:
        # Samplen aus globalem Hintergrundbild via Auslegen im Plot
        img_rgb = cv2.cvtColor(params['bg_gradient_img'], cv2.COLOR_BGR2RGB)
        ax.imshow(img_rgb, extent=[0, width, height, 0], aspect='auto')
    else:
        # Statische Hintergrundfarbe
        ax.set_facecolor(params['static_bg_color_rgb'])
        fig.patch.set_facecolor(params['static_bg_color_rgb'])
        
    # ADERN ZEICHNEN (Farbe 2 / Verlaufsbild 2)
    # Zusammenfassen zu einem Shapely MultiPolygon für sauberes Zeichnen ohne Überlappungskanten
    final_multipoly = unary_union(vein_polygons)
    
    if isinstance(final_multipoly, Polygon):
        final_multipoly = MultiPolygon([final_multipoly])
        
    for poly in final_multipoly.geoms:
        cx, cy = poly.centroid.x, poly.centroid.y
        
        # Bestimme die Adernfarbe
        if params['vein_gradient_img'] is not None:
            # Globaler Verlauf für die Adern
            cell_color = sample_global_texture(params['vein_gradient_img'], cx, cy, (1,1,1))
        else:
            # Statische Adernfarbe
            cell_color = params['static_vein_color_rgb']
            
        x, y = poly.exterior.xy
        ax.fill(x, y, color=cell_color, edgecolor='none', alpha=1.0)
        
    ax.axis('off')
    plt.tight_layout()
    plt.savefig(output_path, dpi=300, facecolor=fig.get_facecolor(), edgecolor='none')
    plt.close()
    print(f"\n[ERFOLG] Das adernartige Vektormuster wurde exportiert: {output_path}")

# ==========================================
# 5. PIPELINE EXECUTION
# ==========================================

def main(
    image_path='dein_steuerungs_bild.jpg',
    vein_scale=22.0,
    max_thickness=4.5,
    min_thickness=0.4,
    static_bg_color_rgb=(0.05, 0.05, 0.1),
    static_vein_color_rgb=(0.0, 0.9, 0.8),
    bg_gradient_path=None,
    vein_gradient_path=None,
    output_path='organisches_adernetz_pattern.png'
):
    """
    Führt die gesamte Adernetz-Pipeline aus. 
    Nimmt alle strukturellen, geometrischen und farblichen Parameter direkt als Argumente an.
    """
    print("=== Starte Adernetz-Vektor-Pipeline ===")
    
    # 1. Globale Farbverlaufs-Bilder laden (falls Pfade übergeben wurden)
    bg_gradient_img = cv2.imread(bg_gradient_path) if bg_gradient_path else None
    vein_gradient_img = cv2.imread(vein_gradient_path) if vein_gradient_path else None

    # 2. Konfigurations-Dictionary für die internen Funktionen zusammenstellen
    config = {
        'vein_scale': vein_scale,
        'max_thickness': max_thickness,
        'min_thickness': min_thickness,
        'static_bg_color_rgb': static_bg_color_rgb,
        'static_vein_color_rgb': static_vein_color_rgb,
        'bg_gradient_img': bg_gradient_img,
        'vein_gradient_img': vein_gradient_img,
    }
    
    # 3. Steuerungsbild laden und in Graustufen umwandeln
    img_bgr = load_and_preprocess_image(image_path, target_width=500)
    gray_img = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    h, w = gray_img.shape
    
    # 4. Optimierungsloop ausführen (Findet die beste Dichte & Dicke via Evaluationsfenster)
    optimized_vein_polys = optimize_vein_system(gray_img, w, h, config)
    
    # 5. Finaler Export mit dem Zwei-Farben/Verlauf-Shader
    render_and_export_veins(optimized_vein_polys, w, h, config, output_path=output_path)
    
    print("=== Pipeline erfolgreich durchlaufen ===")


if __name__ == "__main__":
    # Beispielhafter Aufruf mit expliziter Parameterübergabe
    main(
        image_path='mein_test_foto.jpg',
        vein_scale=25.0,                  # Höherer Wert = weitläufigere Adern
        max_thickness=5.0,                # Dicke in schattigen Bildbereichen
        min_thickness=0.3,                # Haarlinien in hellen Bereichen
        static_bg_color_rgb=(0.0, 0.0, 0.0),      # Hintergrund: Schwarz
        static_vein_color_rgb=(1.0, 1.0, 1.0),    # Adern: Weiß
        bg_gradient_path=None,            # Hier könnte ein Pfad zu einem Hintergrund-Verlauf stehen
        vein_gradient_path=None,          # Hier könnte ein Pfad zu einem Adern-Verlauf stehen
        output_path='final_vein_art.png'
    )

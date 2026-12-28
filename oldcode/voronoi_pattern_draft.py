import numpy as np
import cv2
from shapely.geometry import Polygon, MultiPolygon, LineString, Point
from shapely.ops import nearest_points
import scipy.spatial
import scipy.ndimage
from PIL import Image
import matplotlib.pyplot as plt
import random

# ==========================================
# 1. IMAGE PROCESSOR (Bildanalyse & Sampler)
# ==========================================

def load_and_preprocess_image(image_path, target_width=500):
    """Lädt das Bild und skaliert es für eine performante Verarbeitung."""
    img = cv2.imread(image_path)
    if img is None:
        # Fallback: Erzeuge einen synthetischen Test-Verlauf, falls Datei fehlt
        print(f"WARNUNG: '{image_path}' nicht gefunden. Erzeuge synthetisches Testbild.")
        img = np.zeros((500, 500, 3), dtype=np.uint8)
        cv2.circle(img, (250, 250), 150, (255, 255, 255), -1)
    
    scale = target_width / img.shape[1]
    target_height = int(img.shape[0] * scale)
    img = cv2.resize(img, (target_width, target_height))
    return img

def extract_edges_as_linestrings(img_bgr, edge_th1=50, edge_th2=150, simplify_tol=2.0):
    """Extrahiert harte Konturen per Canny-Edge und wandelt sie in Shapely LineStrings um."""
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, edge_th1, edge_th2)
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
    
    edge_lines = []
    for c in contours:
        if len(c) >= 2:
            pts = c.reshape(-1, 2).astype(float)
            line = LineString(pts)
            if simplify_tol > 0:
                line = line.simplify(simplify_tol)
            edge_lines.append(line)
    return edge_lines

def create_density_map(img_bgr):
    """Erzeugt eine Dichte-Map basierend auf der Bild-Helligkeit (für Punktplatzierung)."""
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)
    # Invertieren: Dunkle Bereiche = hohe Dichte (kleine Zellen)
    density = 255 - gray
    # Normalisieren auf 0.0 - 1.0
    return density.astype(float) / 255.0

def sample_global_color(img_bgr, x, y):
    """Samplet die BGR-Farbe des Originalbildes an einer bestimmten Vektorkoordinate."""
    h, w, _ = img_bgr.shape
    px = int(np.clip(x, 0, w - 1))
    py = int(np.clip(y, 0, h - 1))
    return img_bgr[py, px] / 255.0  # Rückgabe als normiertes RGB/BGR (0-1)

# ==========================================
# 2. GEOMETRY ENGINE (Voronoi & Shapely)
# ==========================================

def generate_initial_seeds(density_map, num_cells, distribution_type='poisson_disc'):
    """Erzeugt die initialen Samenkörner basierend auf der gewünschten Dichte-Verteilung."""
    h, w = density_map.shape
    points = []
    
    if distribution_type == 'uniform_random':
        while len(points) < num_cells:
            x, y = random.uniform(0, w), random.uniform(0, h)
            points.append([x, y])
    else:
        # Gewichtetes Zufalls-Seeding als stabiler Standard
        while len(points) < num_cells:
            x, y = random.uniform(0, w), random.uniform(0, h)
            if random.random() < density_map[int(y), int(x)]:
                points.append([x, y])
                
    return np.array(points)

def compute_bounded_voronoi(points, bbox_width, bbox_height):
    """Berechnet ein beschränktes Voronoi-Diagramm über gespiegelte Dummy-Randpunkte."""
    # Dummy-Randpunkte hinzufügen, um unendliche Voronoi-Zellen an den Rändern zu clippen
    border_pts = [
        [-bbox_width, -bbox_height], [-bbox_width, bbox_height*2],
        [bbox_width*2, -bbox_height], [bbox_width*2, bbox_height*2],
        [bbox_width/2, -bbox_height], [bbox_width/2, bbox_height*2],
        [-bbox_width, bbox_height/2], [bbox_width*2, bbox_height/2]
    ]
    all_pts = np.vstack([points, border_pts])
    vor = scipy.spatial.Voronoi(all_pts)
    
    canvas_poly = Polygon([(0,0), (bbox_width, 0), (bbox_width, bbox_height), (0, bbox_height)])
    cells = []
    
    # Nur die echten Punkte durchgehen (ohne die angehängten Border-Dummys)
    for i in range(len(points)):
        region_idx = vor.point_region[i]
        region = vor.regions[region_idx]
        if not region or -1 in region:
            continue
        
        poly_pts = [vor.vertices[v] for v in region]
        try:
            poly = Polygon(poly_pts)
            if poly.is_valid:
                clipped = poly.intersection(canvas_poly)
                if isinstance(clipped, Polygon) and not clipped.is_empty:
                    cells.append(clipped)
        except Exception:
            continue
            
    return cells

def apply_lloyd_relaxation(points, bbox_width, bbox_height, iterations=2):
    """Verschiebt die Punkte iterativ in die Schwerpunkte ihrer Zellen (Glättung)."""
    current_pts = points.copy()
    for _ in range(iterations):
        cells = compute_bounded_voronoi(current_pts, bbox_width, bbox_height)
        new_pts = []
        for cell in cells:
            if cell.is_valid and not cell.is_empty:
                centroid = cell.centroid
                new_pts.append([centroid.x, centroid.y])
        if len(new_pts) < len(points):
            break
        current_pts = np.array(new_pts)[:len(points)]
    return current_pts

def shrink_and_smooth_cell(polygon, offset_distance, smoothing_factor):
    """Schrumpft das Polygon nach innen (Matrix) und rundet die Ecken (Chaikin-Approximation)."""
    # 1. Inward Offset (Schrumpfen)
    shrunk = polygon.buffer(-offset_distance)
    if shrunk.is_empty or not isinstance(shrunk, Polygon):
        return None
        
    if smoothing_factor <= 0:
        return shrunk
        
    # 2. Eckenabrundung (Chaikin's Corner Smoothing Algorithmus)
    coords = list(shrunk.exterior.coords)
    # Iterative Verfeinerung der Kurvensegmente
    for _ in range(int(smoothing_factor * 3) + 1):
        new_coords = []
        for i in range(len(coords) - 1):
            p1, p2 = np.array(coords[i]), np.array(coords[i+1])
            # Erzeuge zwei neue Punkte bei 25% und 75% jeder Kante
            q = p1 + 0.25 * (p2 - p1)
            r = p1 + 0.75 * (p2 - p1)
            new_coords.append(tuple(q))
            new_coords.append(tuple(r))
        new_coords.append(new_coords[0]) # Schließen
        coords = new_coords
        
    try:
        smoothed = Polygon(coords)
        return smoothed if smoothed.is_valid else shrunk
    except Exception:
        return shrunk

# ==========================================
# 3. OPTIMIZER & PENALTY ENGINE
# ==========================================

def evaluate_edge_alignment_force(points, edge_lines, edge_alignment_weight):
    """Berechnet die Kraft-Verschiebung für Punkte nahe an harten Bildkanten."""
    if not edge_lines or edge_alignment_weight <= 0:
        return np.zeros_like(points)
        
    adjusted_vectors = np.zeros_like(points)
    for idx, pt in enumerate(points):
        s_pt = Point(pt)
        # Finde die nächtgelegene Kante
        closest_line = min(edge_lines, key=lambda l: s_pt.distance(l))
        dist = s_pt.distance(closest_line)
        
        if dist < 20.0 and dist > 0.0: # Lokaler Einflussradius
            p1, _ = nearest_points(closest_line, s_pt)
            # Vektor zur Kante
            to_edge = np.array([p1.x - pt[0], p1.y - pt[1]])
            # Anziehungskraft skaliert mit dem Regler-Gewicht
            adjusted_vectors[idx] = to_edge * edge_alignment_weight * (1.0 / (dist + 1.0))
            
    return adjusted_vectors

def calculate_cell_penalties(cells):
    """Berechnet die internen geometrischen Konfliktstrafen (Größenvarianz)."""
    areas = [c.area for c in cells if c.is_valid]
    if not areas:
        return 0
    mean_area = np.mean(areas)
    
    size_penalty = 0
    for area in areas:
        # Bestrafe Abweichungen vom Durchschnitt (zu groß / zu klein)
        deviation = abs(area - mean_area) / mean_area
        if deviation > 0.5:
            size_penalty += (deviation ** 2)
            
    return size_penalty

def evaluate_color_fidelity(cells, img_bgr, bg_color_bgr, window_size=20):
    """Lokales Evaluationsfenster: Gleicht Farbmischung (Vektor vs. Pixel) ab."""
    # Vereinfachtes lokales Delta-E/MSE-Ähnlichkeitsmaß über Stichproben-Raster
    h, w, _ = img_bgr.shape
    penalty = 0
    
    # Erzeuge ein grobes Evaluationsgitter für Performance im Loop
    for x in range(window_size, w - window_size, window_size * 2):
        for y in range(window_size, h - window_size, window_size * 2):
            # Bestimme dominante Farbe im Bildfenster
            img_slice = img_bgr[y-window_size:y+window_size, x-window_size:x+window_size]
            img_mean_color = np.mean(img_slice, axis=(0,1)) / 255.0
            
            # Prüfe, ob Geometrie-Punkt im Vektorraum eine Zelle oder Hintergrund trifft
            eval_pt = Point(x, y)
            hit_cell = None
            for cell in cells:
                if cell.contains(eval_pt):
                    hit_cell = cell
                    break
                    
            if hit_cell:
                # Fallback Statische Farbe (Rot) für die Demonstration
                vector_color = np.array([0.0, 0.0, 1.0]) # BGR für Rot
            else:
                vector_color = bg_color_bgr / 255.0 # Hintergrundfarbe
                
            # Quadratischer Fehler zwischen Bild-Farbton und Vektor-Farbton
            penalty += np.sum((img_mean_color - vector_color) ** 2)
            
    return penalty

def run_optimization_loop(points, img_bgr, edge_lines, params):
    """Der zentrale Optimierungsloop, in dem die Penalties gegeneinander antreten."""
    h, w, _ = img_bgr.shape
    current_pts = points.copy()
    
    # Extraktion der Parametergewichte
    alpha = params.get('alpha_form_vs_color', 0.5) # 0: Nur Form, 1: Nur Farbe
    edge_weight = params.get('edge_alignment_weight', 0.5)
    
    print("Starte Optimierungs-Loop...")
    for step in range(params.get('max_iter', 5)):
        # 1. Geometrie generieren
        cells = compute_bounded_voronoi(current_pts, w, h)
        
        # 2. Penalties berechnen
        form_penalty = calculate_cell_penalties(cells)
        color_penalty = evaluate_color_fidelity(cells, img_bgr, params['bg_color_bgr'])
        
        # Gesamtkosten ermitteln
        total_cost = (1.0 - alpha) * form_penalty + alpha * color_penalty
        
        # 3. Kantenkräfte applizieren
        edge_forces = evaluate_edge_alignment_force(current_pts, edge_lines, edge_weight)
        
        # 4. Punkt-Mutation / Stochastisches Jittering für den Suchraum
        jitter = (np.random.rand(*current_pts.shape) - 0.5) * (1.0 - alpha) * 5.0
        
        # System aktualisieren
        current_pts = current_pts + edge_forces + jitter
        # Grenzen einhalten
        current_pts[:, 0] = np.clip(current_pts[:, 0], 0, w)
        current_pts[:, 1] = np.clip(current_pts[:, 1], 0, h)
        
        if step % 2 == 0:
            print(f" -> Iteration {step} | Gesamtkosten (Energy): {total_cost:.2f}")
            
    return current_pts

# ==========================================
# 4. VEKTOR EXPORTER (Rendering & Export)
# ==========================================

def render_and_export_pattern(cells, bbox_width, bbox_height, img_bgr, params, output_path="voronoi_pattern.png"):
    """Rendert das finale MultiPolygon inklusive der globalen Farbverläufe und statischen Farben."""
    fig, ax = plt.subplots(figsize=(8, 8 * (bbox_height / bbox_width)))
    ax.set_xlim(0, bbox_width)
    ax.set_ylim(bbox_height, 0) # Y-Achse spiegeln analog zu Bildkoordinaten
    
    # Hintergrund setzen (Einfache Farbe oder Globaler Bildgradient)
    if params.get('use_image_as_bg', False):
        # Nutze das Bild selbst im Hintergrund
        ax.imshow(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB), extent=[0, bbox_width, bbox_height, 0])
    else:
        # Statische Hintergrundfarbe
        bg_rgb = params['bg_color_bgr'][::-1] / 255.0
        ax.set_facecolor(bg_rgb)
        fig.patch.set_facecolor(bg_rgb)

    # MultiPolygon-Zellen zeichnen
    for cell in cells:
        if not cell.is_valid or cell.is_empty:
            continue
            
        # Modifikationen: Schrumpfen und Runden
        processed_cell = shrink_and_smooth_cell(
            cell, 
            offset_distance=params['offset_distance'], 
            smoothing_factor=params['smoothing_factor']
        )
        
        if processed_cell is None:
            continue
            
        # Schwerpunkt für das Farb-Sampling bestimmen
        cx, cy = processed_cell.centroid.x, processed_cell.centroid.y
        
        # Farblogik ausführen (Globaler Verlauf oder statische Primärfarbe)
        if params.get('use_global_gradient_for_cells', True):
            # Globaler Verlauf: Farbe aus dem Originalbild samplen
            sampled_bgr = sample_global_color(img_bgr, cx, cy)
            cell_color = sampled_bgr[::-1] # Zu RGB konvertieren
        else:
            # Statische Farbe 1 (Einfaches Rot)
            cell_color = params['static_cell_color_rgb']
            
        # Geometrie auf Plot-Ebene zeichnen
        x, y = processed_cell.exterior.xy
        ax.fill(x, y, color=cell_color, edgecolor='none', alpha=1.0)
        
    ax.axis('off')
    plt.tight_layout()
    plt.savefig(output_path, dpi=300, facecolor=fig.get_facecolor(), edgecolor='none')
    plt.close()
    print(f"Muster erfolgreich exportiert unter: {output_path}")

# ==========================================
# 5. MAIN EXECUTION PIPELINE
# ==========================================

def main():
    # ------------------------------------------
    # Konfigurations-Parameter & Regler Setup
    # ------------------------------------------
    CONFIG = {
        'num_cells': 250,                   # Anzahl der Kieselsteine
        'offset_distance': 3.5,             # Breite der Zwischenräume (Matrix)
        'smoothing_factor': 0.6,            # Eckenabrundung (0 = eckig, 1 = extrem rund)
        
        # Regler-Syteme (0.0 bis 1.0)
        'alpha_form_vs_color': 0.4,         # Konflikt-Regler (0: Form-Harmonie | 1: Farbtreue)
        'edge_alignment_weight': 0.7,       # Kanten-Regler (0: Ignoriere Kanten | 1: Maximal anschmiegen)
        
        # Farbsystem Definitionen
        'bg_color_bgr': np.array([20, 20, 30]),         # Dunkle Hintergrund-Matrix (BGR)
        'use_image_as_bg': False,                       # Alternativ: Bild als Hintergrund-Verlauf nutzen
        'use_global_gradient_for_cells': True,          # True = Globaler Verlauf aus Bild | False = Statisch Rot
        'static_cell_color_rgb': (1.0, 0.0, 0.0),       # Statische Farbe (Rot)
        
        # Loop Einstellungen
        'max_iter': 6,
        'image_path': 'dein_steuerungs_bild.jpg'         # Pfad zu deinem Eingabebild
    }

    print("=== Starte Generierungsprozess ===")
    
    # Schritt 1: Bild laden und vorverarbeiten
    img = load_and_preprocess_image(CONFIG['image_path'], target_width=600)
    h, w, _ = img.shape
    
    # Schritt 2: Kanten für die Kantenfolge extrahieren
    print("Extrahiere Bildkonturen...")
    edge_lines = extract_edges_as_linestrings(img, simplify_tol=1.5)
    print(f" -> {len(edge_lines)} Vektorkanten erfolgreich isoliert.")
    
    # Schritt 3: Dichteverteilung ermitteln und Initialpunkte setzen
    density_map = create_density_map(img)
    initial_seeds = generate_initial_seeds(density_map, CONFIG['num_cells'])
    
    # Schritt 4: Erste Lloyd-Relaxation für eine saubere Grundstruktur
    print("Führe strukturelle Grund-Relaxation aus...")
    relaxed_seeds = apply_lloyd_relaxation(initial_seeds, w, h, iterations=3)
    
    # Schritt 5: Optimierungsloop starten (Penalties & Kantenkräfte koordinieren)
    optimized_seeds = run_optimization_loop(relaxed_seeds, img, edge_lines, CONFIG)
    
    # Schritt 6: Finale Voronoi-Tessellation berechnen
    final_cells = compute_bounded_voronoi(optimized_seeds, w, h)
    
    # Schritt 7: Geometrie modifizieren (Schrumpfen/Runden) und final rendern
    render_and_export_pattern(final_cells, w, h, img, CONFIG, output_path="voronoi_output_pattern.png")
    
    print("=== Prozess erfolgreich beendet ===")

if __name__ == "__main__":
    main()

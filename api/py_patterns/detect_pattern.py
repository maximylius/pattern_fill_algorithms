import cv2
import numpy as np
from scipy.ndimage import center_of_mass
from scipy.signal import fftconvolve
from skimage.feature import peak_local_max


def preprocess_color_aware(image_path_or_array):
    """Schritt 1: Lädt das Bild, schützt Farbkontraste und eliminiert

    JPEG-Artefakte sowie feine Wasserzeichen-Kanten.

    Accepts either a file path (str) or an already-decoded BGR image array (np.ndarray) --
    the latter lets callers hand over an in-memory/uploaded image (e.g. a data URL decoded via
    cv2.imdecode) instead of requiring a real file on disk, which is what the frontend's image
    layers actually are (dataUrl, not a server-side path).
    """
    if isinstance(image_path_or_array, np.ndarray):
        img = image_path_or_array
    else:
        img = cv2.imread(image_path_or_array)
        if img is None:
            raise FileNotFoundError(f"Bild konnte nicht geladen werden: {image_path_or_array}")

    # 1. Bilateraler Filter: Glättet Kompressionsrauschen, hält aber geometrische Kanten scharf
    denoised_color = cv2.bilateralFilter(img, d=9, sigmaColor=75, sigmaSpace=75)

    # 2. Max-Gradienten-Ansatz: Berechnet Kanten auf allen 3 Farbkanälen unabhängig.
    # Dadurch bleibt die Struktur erhalten, selbst wenn Muster rein auf Farbunterschieden basieren.
    edges = np.zeros(img.shape[:2], dtype=np.float32)
    for i in range(3):
        grad_x = cv2.Sobel(denoised_color[:, :, i], cv2.CV_32F, 1, 0, ksize=3)
        grad_y = cv2.Sobel(denoised_color[:, :, i], cv2.CV_32F, 0, 1, ksize=3)
        # Behalte pro Pixel den stärksten Kontrastwert aus allen Kanälen
        edges = np.maximum(edges, np.hypot(grad_x, grad_y))

    # 3. Normalisieren für die mathematische FFT-Pipeline
    structural_map = cv2.normalize(
        edges, None, 0, 255, cv2.NORM_MINMAX, dtype=cv2.CV_8U
    )

    return img, structural_map


def get_subpixel_peak(corr_map, approx_y, approx_x):
    """Hilfsfunktion: Nutzt eine Schwerpunktberechnung im 3x3 Raum,

    um die exakte mathematische Peak-Position ohne Rundungsfehler zu bestimmen.
    """
    # Extrahiere 3x3 Nachbarschaft um den Pixel-Peak
    neighborhood = corr_map[approx_y - 1 : approx_y + 2, approx_x - 1 : approx_x + 2]

    # Berechne den Massenschwerpunkt der Intensitäten
    offset_y, offset_x = center_of_mass(neighborhood)

    # Transformiere den lokalen Schwerpunkt (-1.0 bis +1.0) zurück auf globale Koordinaten
    exact_y = approx_y + (offset_y - 1.0)
    exact_x = approx_x + (offset_x - 1.0)

    return exact_x, exact_y


def extract_raw_vectors(structural_map, max_peaks=40):
    """Schritt 2: Berechnet die 2D-Autokorrelation im Frequenzraum

    und findet die globalen Symmetrie-Vektoren.
    """
    img_f = structural_map.astype(float)
    img_f -= img_f.mean()

    # 2D FFT Kreuzkorrelation (schnell und unbeeindruckt von lokalen Störungen)
    corr = fftconvolve(img_f, img_f[::-1, ::-1], mode="same")

    center_y, center_x = corr.shape[0] // 2, corr.shape[1] // 2

    # Finde die stärksten lokalen Maxima
    peaks = peak_local_max(
        corr, min_distance=15, num_peaks=max_peaks, exclude_border=False
    )

    raw_vectors = []
    for peak in peaks:
        # Sub-Pixel-Genauigkeit anwenden, um Grid-Drift über weite Strecken zu verhindern
        exact_x, exact_y = get_subpixel_peak(corr, peak[0], peak[1])

        vy = exact_y - center_y
        vx = exact_x - center_x
        dist = np.hypot(vx, vy)

        # Ignoriere den absoluten Nullpunkt (Zentrum der Autokorrelation)
        if dist > 8:
            # Speichere die Intensität des Peaks direkt aus der Korrelationsmatrix mit ab
            intensity = corr[peak[0], peak[1]]
            raw_vectors.append((vx, vy, dist, intensity))

    return corr, center_y, center_x, raw_vectors


def filter_harmonics_and_twins(corr_map, center_y, center_x, raw_vectors):
    """Schritt 3: Überprüft, ob gefundene Vektoren in Wahrheit "Zwillings-Rauten"

    oder mathematische Multiples sind, und bricht sie auf die Ur-Zelle herunter.
    """
    primitive_vectors = []

    for vx, vy, dist, intensity in raw_vectors:
        # Berechne die Position für eine hypothetisch halbierte Ur-Raute
        half_vx = vx / 2
        half_vy = vy / 2

        target_y = int(center_y + half_vy)
        target_x = int(center_x + half_vx)

        # Prüfe, ob an dieser halbierten Position ebenfalls ein valider Symmetrie-Peak liegt
        if (
            0 <= target_y < corr_map.shape[0]
            and 0 <= target_x < corr_map.shape[1]
        ):
            half_intensity = corr_map[target_y, target_x]
            center_intensity = corr_map[center_y, center_x]

            # Wenn die halbe Distanz signifikante Symmetrie zeigt, ist der lange Vektor ein Multiple
            if half_intensity > (center_intensity * 0.20):
                half_dist = np.hypot(half_vx, half_vy)
                if half_dist > 10:  # Rausch-Schutz vor zu winzigen Pixel-Slices
                    primitive_vectors.append(
                        (half_vx, half_vy, half_dist, half_intensity)
                    )
                    continue

        primitive_vectors.append((vx, vy, dist, intensity))

    return primitive_vectors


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


def generate_and_score_candidates(primitive_vectors):
    """Schritt 4: Kombiniert Vektoren zu 2D-Gittern, wendet den

    Kurzdistanz-Bonus an und sortiert das Endergebnis für die UI.
    """
    candidates = []
    num_vectors = len(primitive_vectors)

    for i in range(num_vectors):
        vx1, vy1, dist1, intens1 = primitive_vectors[i]
        v1 = np.array([vx1, vy1])

        for j in range(i + 1, num_vectors):
            vx2, vy2, dist2, intens2 = primitive_vectors[j]
            v2 = np.array([vx2, vy2])

            # Geometrie-Check: Ausschließen, dass v1 und v2 in dieselbe Richtung zeigen (Kollinearität)
            cos_angle = np.abs(np.dot(v1, v2)) / (dist1 * dist2)
            if cos_angle > 0.88:  # Verhindert Winkel enger als ~28°
                continue

            # Berechne den echten mathematischen Innenwinkel des Gitters
            angle = np.degrees(np.arccos(np.clip(cos_angle, -1.0, 1.0)))

            # DER KURZDISTANZ-BONUS:
            # Dividieren durch (dist1 * dist2) bestraft mathematisch größere harmonische Multiples
            # und belohnt die kleinste, unteilbare Kacheleinheit.
            lattice_score = (intens1 * intens2) / (dist1 * dist2)

            candidates.append(
                {
                    "v1": v1,
                    "v2": v2,
                    "length_v1": round(dist1, 2),
                    "length_v2": round(dist2, 2),
                    "angle": round(angle, 1),
                    "lattice_type": classify_lattice_type(dist1, dist2, angle),
                    "confidence_score": lattice_score,
                }
            )

    # Sortiere global: Höchster Score (beste Kombination + kleinste Distanz) nach oben
    candidates.sort(key=lambda x: x["confidence_score"], reverse=True)

    # Duplikate filtern (falls v1 und v2 bei identischer Kachelfläche nur vertauscht sind)
    unique_candidates = []
    seen_areas = []

    for cand in candidates:
        area = np.abs(np.cross(cand["v1"], cand["v2"]))
        if any(np.isclose(area, seen, rtol=0.06) for seen in seen_areas):
            continue
        seen_areas.append(area)
        unique_candidates.append(cand)

    return unique_candidates


def run_lattice_pipeline(image_path_or_array):
    """Die Hauptsteuerungsfunktion der Pipeline."""
    # 1. Bild reinigen und Farbkanten extrahieren
    _, structural_map = preprocess_color_aware(image_path_or_array)

    # 2. Globale Symmetrie-Peaks via 2D-FFT berechnen
    corr_map, cy, cx, raw_vectors = extract_raw_vectors(structural_map)

    # 3. Zwillings-Rauten und Multiples korrigieren
    primitive_vectors = filter_harmonics_and_twins(corr_map, cy, cx, raw_vectors)

    # 4. Gitter-Paare bauen, bewerten und sortieren
    final_candidates = generate_and_score_candidates(primitive_vectors)

    return final_candidates


def candidates_to_json(candidates, max_candidates=5):
    """Convert run_lattice_pipeline's output (numpy arrays/scalars) into a JSON-serialisable
    list of plain dicts for the API response -- the raw candidate dicts hold numpy arrays
    (v1/v2) and numpy float64s (confidence_score), neither of which `jsonify` can encode
    directly."""
    out = []
    for cand in candidates[:max_candidates]:
        out.append({
            "v1": [float(cand["v1"][0]), float(cand["v1"][1])],
            "v2": [float(cand["v2"][0]), float(cand["v2"][1])],
            "length_v1": float(cand["length_v1"]),
            "length_v2": float(cand["length_v2"]),
            "angle": float(cand["angle"]),
            "lattice_type": cand["lattice_type"],
            "confidence_score": float(cand["confidence_score"]),
        })
    return out


# ==========================================
# TEST-AUSFÜHRUNG
# ==========================================
if __name__ == "__main__":
    # Pfad zu deiner Tapeten- oder Textilgrafik einfügen
    IMAGE_PATH = "wallpaper_sample.jpg"

    try:
        print("⏳ Analysiere Muster-Struktur und filtere Störfaktoren...")
        candidates = run_lattice_pipeline(IMAGE_PATH)

        print(f"\n📊 Analyse abgeschlossen! {len(candidates)} Gitter-Kandidaten gefunden.")
        print("-" * 60)

        # Zeige die Top 5 der saubersten, unteilbaren Gitter-Optionen für das UI an
        for idx, cand in enumerate(candidates[:5]):
            print(f"🥇 Kandidat #{idx+1} [Score: {cand['confidence_score']:.6f}]")
            print(f" -> Typ:         {cand['lattice_type']}")
            print(f" -> Vektor 1:    [x: {cand['v1'][0]:.2f}, y: {cand['v1'][1]:.2f}] (Länge: {cand['length_v1']}px)")
            print(f" -> Vektor 2:    [x: {cand['v2'][0]:.2f}, y: {cand['v2'][1]:.2f}] (Länge: {cand['length_v2']}px)")
            print(f" -> Innenwinkel: {cand['angle']}°")
            print("-" * 60)

        print("\n🚀 Bereit zur Übergabe an die UI. Der Nutzer kann nun das Gitter")
        print("   aus Kandidat #1 frei verschieben, um den Ausschnitt zu wählen.")

    except Exception as e:
        print(f"\n❌ Pipeline-Fehler: {e}")

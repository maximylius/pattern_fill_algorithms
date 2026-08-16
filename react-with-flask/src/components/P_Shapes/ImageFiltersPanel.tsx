import { useState, useRef, useCallback } from 'react';
import { Button, Form, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { FaTrash } from 'react-icons/fa';
import {
  applyGrayscale, applyInvert, applyThreshold, applyBrightnessContrast,
  applyBlur, applyEdgeDetection, applyPixelToDiscrete, applyResize,
  type Category, type ImageLayer, uid,
} from '../../hooks/useImageLayers';

const CMAPS = ['binary', 'Reds', 'Blues', 'Greens', 'viridis', 'plasma', 'inferno', 'gray', 'hot', 'cool', 'RdYlGn'];

/** Seam-quality heuristic for one repeat-vector direction -- see `seam_quality_for_vector()` in
 * `detect_pattern.py` for exactly how it's computed (block-wise normalized cross-correlation of
 * the image against itself shifted by the vector). `null` when not computed (candidate ranked
 * past the backend's seam-quality cutoff). */
export type SeamQuality = { mean_corr: number; corr_uniformity: number | null; seam_quality: 'good' | 'uneven' | 'poor' | 'unknown' } | null;

export type DetectCandidate = {
  v1: [number, number]; v2: [number, number];
  length_v1: number; length_v2: number; angle: number;
  lattice_type: string; confidence_score: number;
  seam_quality_v1?: SeamQuality; seam_quality_v2?: SeamQuality;
};

export type StencilResult = {
  metadata: { canvas_width: number; canvas_height: number; mode_applied: string; total_layers: number };
  layers: Array<{
    layer_id: number; stack_order: number; hex_color: string;
    polygons: Array<{ polygon_id: string; is_hole: boolean; parent_id: string | null; points: [number, number][] }>;
  }>;
};

/** Minimal shape of a shapes layer, for the target-layer picker -- just enough to label a
 * dropdown option, not the full `ShapesLayerMeta` from useUnifiedLayers.ts. */
export type ShapesLayerOption = { id: string; name: string };

/** Sentinel passed as `targetLayerId` to `onCreateShapesFromStencilLayers`/`onUseDetectedCandidate`
 * meaning "create a new shapes layer first, then target that" -- resolved by the caller (P_Shapes.tsx),
 * which is the only place that knows how to actually create one (`uniAddShapesLayer`). */
export const NEW_LAYER_SENTINEL = '__new__';

interface Props {
  selectedLayer: ImageLayer | null;
  selectedId: string | null;
  onApplyFilter: (fn: (px: ImageData) => ImageData) => void;
  onLoadFromImageEl: (img: HTMLImageElement, fileName?: string) => void;
  onLoadFromUrl: (url: string) => void;
  onAddColorScoreLayer: (b64Image: string) => void;
  /** Existing SHAPES layers (not image layers) to offer in the "Insert into" target-layer picker,
   * shared by both Extract Stencil Layers and Detect Pattern's "Use this candidate". */
  shapesLayers: ShapesLayerOption[];
  /** Turns the JSON returned by /api/image/infer-stencil-layers into real shapes on the canvas,
   * positioned/scaled to match this image layer's current svgX/svgY/svgW/svgH placement.
   * `targetLayerId` is either an existing shapes-layer id from `shapesLayers`, or
   * `NEW_LAYER_SENTINEL` to create a fresh one first. */
  onCreateShapesFromStencilLayers?: (layer: ImageLayer, stencilData: StencilResult, targetLayerId: string) => void;
  /** "Use this candidate" on a Detect Pattern result -- opens the existing lattice-insert flow
   * pre-filled from the candidate's detected geometry (see P_Shapes.tsx's
   * `handleUseDetectedCandidate`/`candidateToLatticeSelection` for exactly what's mapped).
   * `targetLayerId` is either an existing shapes-layer id from `shapesLayers`, or
   * `NEW_LAYER_SENTINEL` to create a fresh one first. */
  onUseDetectedCandidate?: (candidate: DetectCandidate, targetLayerId: string) => void;
}

export default function ImageFiltersPanel({
  selectedLayer, selectedId, shapesLayers,
  onApplyFilter, onLoadFromImageEl, onLoadFromUrl, onAddColorScoreLayer,
  onCreateShapesFromStencilLayers, onUseDetectedCandidate,
}: Props) {
  // Detect Pattern / Extract Stencil Layers -- operate on selectedLayer directly (this panel
  // only ever shows one layer's controls at a time, unlike UnifiedLayersPanel's per-row state).
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [detectResults, setDetectResults] = useState<DetectCandidate[] | null>(null);
  const [stenciling, setStenciling] = useState(false);
  const [stencilError, setStencilError] = useState<string | null>(null);
  const [stencilInfo, setStencilInfo] = useState<{ total_layers: number; polygons: number } | null>(null);
  const [stencilNumColors, setStencilNumColors] = useState(4);
  const [stencilMinArea, setStencilMinArea] = useState(150);
  const [stencilMode, setStencilMode] = useState<'overlap' | 'jigsaw'>('overlap');
  // Optional explicit target colors for stencil K-means (Priority 4 roadmap ask: "what about
  // defining not only the number of layers but the colors that each layer shall take"). Empty
  // list means "let K-means auto-pick" (existing behavior, unchanged). Kept independent of
  // `stencilNumColors` -- when non-empty, its length drives the backend's num_colors instead.
  const [stencilTargetColors, setStencilTargetColors] = useState<string[]>([]);
  const [useTargetColors, setUseTargetColors] = useState(false);
  // Hover preview for Detect Pattern candidates (Priority 1 roadmap ask): index into
  // detectResults currently hovered, and the composite canvas data URL built for it.
  const [hoveredCandidateIdx, setHoveredCandidateIdx] = useState<number | null>(null);
  const [candidatePreviewUrl, setCandidatePreviewUrl] = useState<string | null>(null);
  // Target shapes layer for both Extract Stencil Layers and Detect Pattern's "Use this
  // candidate" -- shared by the two tools since both insert into "an existing or a new shape
  // layer" per the same request. Defaults to the first existing shapes layer if any, else
  // "+ New Layer"; re-defaults whenever the available layers go from none to some (e.g. first
  // layer ever created) so a stale NEW_LAYER_SENTINEL choice doesn't linger once a real option
  // exists -- but otherwise leaves the user's own choice alone, including across layer-list
  // changes made elsewhere in the app while this panel stays open.
  const [targetLayerId, setTargetLayerId] = useState<string>(shapesLayers[0]?.id ?? NEW_LAYER_SENTINEL);
  const prevHadShapesLayers = useRef(shapesLayers.length > 0);
  if (!prevHadShapesLayers.current && shapesLayers.length > 0) {
    prevHadShapesLayers.current = true;
    if (targetLayerId === NEW_LAYER_SENTINEL) setTargetLayerId(shapesLayers[0].id);
  } else if (shapesLayers.length === 0) {
    prevHadShapesLayers.current = false;
  }
  // Filter params
  const [threshold,  setThreshold]  = useState(128);
  const [brightness, setBrightness] = useState(0);
  const [contrast,   setContrast]   = useState(0);
  const [blurRadius, setBlurRadius] = useState(2);
  const [resizeScale, setResizeScale] = useState(2.0);

  // Custom file input state
  const [loadedFileName, setLoadedFileName] = useState('No file chosen');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // URL input
  const urlInputRef = useRef<HTMLInputElement>(null);

  // Categories (pixel to discrete)
  const [categories, setCategories] = useState<Category[]>([
    { id: uid(), name: 'Dark',  color: [0,   0,   0  ] },
    { id: uid(), name: 'Light', color: [255, 255, 255] },
  ]);
  const addCategory    = () => setCategories(cs => [...cs, { id: uid(), name: `Cat ${cs.length + 1}`, color: [128, 128, 128] }]);
  const removeCategory = (id: string) => setCategories(cs => cs.filter(c => c.id !== id));
  const updateCategory = (id: string, patch: Partial<Category>) =>
    setCategories(cs => cs.map(c => c.id === id ? { ...c, ...patch } : c));

  const hexToRgb = (hex: string): [number, number, number] => [
    parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
  ];
  const rgbToHex = ([r, g, b]: [number, number, number]) =>
    `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;

  // Color score params
  interface ColorWeight { id: string; color: string; weight: number; }
  const [colorWeights, setColorWeights] = useState<ColorWeight[]>([
    { id: uid(), color: '#000000', weight: 0.0 },
    { id: uid(), color: '#dddddd', weight: 1.0 },
  ]);
  const [scoreSigma, setScoreSigma] = useState(15.0);
  const [scoreCmap,  setScoreCmap]  = useState('binary');
  const [scoreLoading, setScoreLoading] = useState(false);

  const hasPixels = !!selectedLayer?.pixels;

  const runDetectPattern = async () => {
    if (!selectedLayer?.dataUrl) return;
    setDetecting(true);
    setDetectError(null);
    try {
      const res = await fetch('/api/image/detect-pattern', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: selectedLayer.dataUrl }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setDetectError(data.error ?? `Request failed (${res.status})`);
      } else {
        setDetectResults(data.candidates ?? []);
      }
    } catch (e) {
      setDetectError(String(e));
    } finally {
      setDetecting(false);
    }
  };

  /** Priority 1 roadmap ask: "the suggested lattice spacings for the pattern detection will be
   * visible when hovered over. and that they will be filled with corresponding part of the
   * image s.t. the user can verify if the pattern is repeated correctly. as the tiles are pasted
   * to the side of the image." Builds a composite preview client-side from `selectedLayer.pixels`
   * (no backend round-trip): crops an axis-aligned tile of size length_v1 x length_v2 anchored at
   * the image's top-left corner, then pastes two MORE crops from the same image but offset by the
   * candidate's actual v1/v2 vectors -- i.e. real "next tile over" content, not a duplicate of the
   * first crop -- immediately beside/below it. If the detected repeat is genuine, the seams
   * between the three crops should look continuous; if the "tile" is really e.g. 95% of the true
   * period, a visible discontinuity shows up at the join.
   * Simplification: this uses an axis-aligned bounding box (width=length_v1, height=length_v2)
   * rather than true parallelogram shearing, so for a strongly skewed (Oblique/Rhombic) candidate
   * the crop only approximates the true tile shape -- still useful for eyeballing seam quality,
   * since the offsets used to fetch the "next tile" content are the real v1/v2 vectors, only the
   * crop's own box shape is squared off. */
  const buildCandidatePreview = useCallback((candidate: DetectCandidate): string | null => {
    const pixels = selectedLayer?.pixels;
    if (!pixels) return null;
    const src = document.createElement('canvas');
    src.width = pixels.width; src.height = pixels.height;
    src.getContext('2d')!.putImageData(pixels, 0, 0);

    const tileW = Math.max(1, Math.round(candidate.length_v1));
    const tileH = Math.max(1, Math.round(candidate.length_v2));
    if (tileW > pixels.width || tileH > pixels.height) return null; // degenerate candidate

    const gap = 2;
    const out = document.createElement('canvas');
    out.width = tileW * 2 + gap;
    out.height = tileH * 2 + gap;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#333';
    ctx.fillRect(0, 0, out.width, out.height);

    const clampedDraw = (ox: number, oy: number, dx: number, dy: number) => {
      // (ox, oy): source top-left in image-pixel space for this crop; (dx, dy): destination
      // top-left in the composite canvas. Clamps the source rect so it never reads outside the
      // actual image bounds (candidate offsets can legitimately push a crop off the edge).
      const sx = Math.max(0, Math.min(ox, pixels.width - 1));
      const sy = Math.max(0, Math.min(oy, pixels.height - 1));
      const sw = Math.max(0, Math.min(tileW, pixels.width - sx));
      const sh = Math.max(0, Math.min(tileH, pixels.height - sy));
      if (sw <= 0 || sh <= 0) return;
      ctx.drawImage(src, sx, sy, sw, sh, dx, dy, sw, sh);
    };

    // Base tile at the image's own origin.
    clampedDraw(0, 0, 0, 0);
    // "Next tile over" along v1, pasted to the right.
    clampedDraw(candidate.v1[0], candidate.v1[1], tileW + gap, 0);
    // "Next tile over" along v2, pasted below.
    clampedDraw(candidate.v2[0], candidate.v2[1], 0, tileH + gap);

    return out.toDataURL('image/png');
  }, [selectedLayer?.pixels]);

  const handleCandidateHover = (idx: number, candidate: DetectCandidate) => {
    setHoveredCandidateIdx(idx);
    setCandidatePreviewUrl(buildCandidatePreview(candidate));
  };
  const handleCandidateHoverEnd = () => {
    setHoveredCandidateIdx(null);
    setCandidatePreviewUrl(null);
  };

  /** Priority 2 roadmap ask: "its not unusual for the image to be exactly one tile of the
   * patterns ... for this case i want a button that when clicked is just laying out the
   * rectangular image as tiling." Builds a synthetic full-image DetectCandidate (v1 = image
   * width along x, v2 = image height along y -- i.e. a plain axis-aligned rectangle) and feeds it
   * through the exact same `onUseDetectedCandidate` flow real detected candidates use, so it
   * reuses `handleUseDetectedCandidate`'s existing Quadrilateral-Lattice pre-fill in P_Shapes.tsx
   * instead of inventing a separate insert path. */
  const useWholeImageAsTile = () => {
    const w = selectedLayer?.pixels?.width;
    const h = selectedLayer?.pixels?.height;
    if (!w || !h || !onUseDetectedCandidate) return;
    const synthetic: DetectCandidate = {
      v1: [w, 0], v2: [0, h],
      length_v1: w, length_v2: h, angle: 90,
      lattice_type: w === h ? 'Square Lattice' : 'Rectangular Lattice',
      confidence_score: NaN, // not a detected/scored candidate -- whole image taken as-is
    };
    onUseDetectedCandidate(synthetic, targetLayerId);
  };

  const runInferStencilLayers = async () => {
    if (!selectedLayer?.dataUrl) return;
    setStenciling(true);
    setStencilError(null);
    try {
      const res = await fetch('/api/image/infer-stencil-layers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: selectedLayer.dataUrl,
          num_colors: stencilNumColors,
          min_area_pixels: stencilMinArea,
          mode: stencilMode,
          target_colors: useTargetColors && stencilTargetColors.length > 0
            ? stencilTargetColors.map(hexToRgb) : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setStencilError(data.error ?? `Request failed (${res.status})`);
      } else {
        const stencilData = data as StencilResult;
        const polyCount = stencilData.layers.reduce((n, l) => n + l.polygons.length, 0);
        setStencilInfo({ total_layers: stencilData.metadata.total_layers, polygons: polyCount });
        onCreateShapesFromStencilLayers?.(selectedLayer, stencilData, targetLayerId);
      }
    } catch (e) {
      setStencilError(String(e));
    } finally {
      setStenciling(false);
    }
  };

  const sec = (title: string) => (
    <div style={{ fontSize: '0.67rem', fontWeight: 700, color: '#999', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: '10px', marginBottom: '3px' }}>
      {title}
    </div>
  );

  const applyBtn = (label: string, fn: () => void, disabled = false) => (
    <Button size="sm" variant="outline-secondary" className="w-100 mb-1" onClick={fn} disabled={disabled}
      style={{ fontSize: '0.72rem', padding: '2px 0' }}>
      {label}
    </Button>
  );

  const handleFile = (file: File) => {
    setLoadedFileName(file.name);
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => onLoadFromImageEl(img, file.name);
      img.src = e.target!.result as string;
    };
    reader.readAsDataURL(file);
  };

  const applyColorScore = async () => {
    if (!selectedLayer?.pixels) return;
    setScoreLoading(true);
    try {
      const tmp = document.createElement('canvas');
      tmp.width = selectedLayer.pixels.width; tmp.height = selectedLayer.pixels.height;
      tmp.getContext('2d')!.putImageData(selectedLayer.pixels, 0, 0);
      const imageB64 = tmp.toDataURL('image/png');
      const resp = await fetch('/api/image/pixel-color-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: imageB64,
          colors: colorWeights.map(cw => cw.color),
          weights: colorWeights.map(cw => cw.weight),
          sigma: scoreSigma,
          cmap: scoreCmap,
        }),
      });
      const data = await resp.json();
      if (data.error) { alert(`Color score error: ${data.error}`); return; }
      onAddColorScoreLayer(data.image);
    } finally {
      setScoreLoading(false);
    }
  };

  return (
    <div style={{ overflowY: 'auto', fontSize: '0.8rem', padding: '8px' }}>

      {sec('Load into selected layer')}
      {/* Custom file input - always English */}
      <div className="d-flex align-items-center gap-1 mb-1">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={e => {
            const f = e.target.files?.[0];
            if (f) handleFile(f);
            e.target.value = '';
          }}
        />
        <Button size="sm" variant="outline-secondary"
          style={{ fontSize: '0.72rem', padding: '2px 8px', flexShrink: 0, whiteSpace: 'nowrap' }}
          onClick={() => fileInputRef.current?.click()}>
          Choose File
        </Button>
        <span style={{ fontSize: '0.68rem', color: '#666', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          title={loadedFileName}>
          {loadedFileName}
        </span>
      </div>
      <div className="d-flex gap-1 mb-1">
        <input
          ref={urlInputRef}
          type="text"
          placeholder="Paste image URL…"
          className="form-control form-control-sm"
          style={{ fontSize: '0.72rem' }}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              const url = (e.target as HTMLInputElement).value.trim();
              if (url) { onLoadFromUrl(url); (e.target as HTMLInputElement).value = ''; }
            }
          }}
        />
      </div>
      {!selectedId && <div className="text-muted" style={{ fontSize: '0.68rem' }}>Select a layer first.</div>}

      {sec('Detect / Extract')}
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.65rem', color: '#666', width: '3.8rem', flexShrink: 0 }}>Insert into</span>
        <Form.Select size="sm" value={targetLayerId} onChange={e => setTargetLayerId(e.target.value)}
          style={{ fontSize: '0.65rem' }}>
          {shapesLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          <option value={NEW_LAYER_SENTINEL}>+ New Layer</option>
        </Form.Select>
      </div>
      <Button size="sm" variant="outline-secondary" className="w-100 mb-1" style={{ fontSize: '0.72rem' }}
        disabled={detecting || !selectedLayer?.dataUrl}
        onClick={runDetectPattern}>
        {detecting ? 'Detecting…' : 'Detect Pattern'}
      </Button>
      {onUseDetectedCandidate && (
        <OverlayTrigger placement="top" overlay={
          <Tooltip>Skips detection entirely: treats the whole image as exactly one rectangular
            tile and opens the Lattice tab pre-filled to tile it edge-to-edge, for images that are
            already a single crop of a repeating pattern.</Tooltip>
        }>
          <Button size="sm" variant="outline-secondary" className="w-100 mb-1" style={{ fontSize: '0.72rem' }}
            disabled={!selectedLayer?.pixels}
            onClick={useWholeImageAsTile}>
            Whole image is one tile
          </Button>
        </OverlayTrigger>
      )}
      {detectError && !detecting && (
        <div style={{ fontSize: '0.65rem', color: '#dc3545', marginBottom: '4px' }}>{detectError}</div>
      )}
      {detectResults && (
        <div style={{ marginBottom: '4px', border: '1px solid #e5e5e5', borderRadius: '4px', padding: '4px', maxHeight: '160px', overflowY: 'auto' }}>
          {detectResults.length === 0 && (
            <div style={{ fontSize: '0.65rem', color: '#888' }}>No repeating lattice detected.</div>
          )}
          {detectResults.map((c, i) => {
            const seam = c.seam_quality_v1 && c.seam_quality_v2
              ? (c.seam_quality_v1.seam_quality === 'poor' || c.seam_quality_v2.seam_quality === 'poor' ? 'poor'
                : c.seam_quality_v1.seam_quality === 'uneven' || c.seam_quality_v2.seam_quality === 'uneven' ? 'uneven'
                : 'good')
              : null;
            const seamColor = seam === 'good' ? '#28a745' : seam === 'uneven' ? '#e0a800' : seam === 'poor' ? '#dc3545' : '#999';
            return (
              <div key={i}
                onMouseEnter={() => handleCandidateHover(i, c)}
                onMouseLeave={handleCandidateHoverEnd}
                style={{ fontSize: '0.65rem', padding: '2px 0', borderBottom: i < detectResults.length - 1 ? '1px solid #f0f0f0' : undefined, background: hoveredCandidateIdx === i ? '#f5f9ff' : undefined }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'space-between' }}>
                  <span>
                    <strong>{c.lattice_type}</strong> — {c.length_v1.toFixed(0)}×{c.length_v2.toFixed(0)}px, {c.angle.toFixed(0)}°
                    <OverlayTrigger placement="top" overlay={
                      <Tooltip>Not a probability -- an unbounded "short-distance bonus" score:
                        (autocorrelation peak intensity of v1 × peak intensity of v2) ÷ (|v1| × |v2|).
                        Ranks candidates against EACH OTHER for this image only (higher = a stronger,
                        smaller repeat unit); absolute magnitude and cross-image comparisons aren't
                        meaningful. Check the seam-quality badge and the hover preview to actually
                        verify a candidate tiles cleanly -- a high score can still come from a
                        harmonic/sub-optimal vector pairing.</Tooltip>
                    }>
                      <span style={{ color: '#999', cursor: 'help', borderBottom: '1px dotted #999' }}> (score {c.confidence_score.toExponential(1)})</span>
                    </OverlayTrigger>
                  </span>
                  {onUseDetectedCandidate && (
                    <Button size="sm" variant="outline-primary" style={{ fontSize: '0.6rem', padding: '1px 5px', flexShrink: 0 }}
                      onClick={() => onUseDetectedCandidate(c, targetLayerId)}>
                      Use
                    </Button>
                  )}
                </div>
                {seam && (
                  <div style={{ color: seamColor, fontSize: '0.6rem' }}>
                    seam quality: {seam}
                    {c.seam_quality_v1 && c.seam_quality_v2 &&
                      ` (v1 ${c.seam_quality_v1.seam_quality}, v2 ${c.seam_quality_v2.seam_quality})`}
                  </div>
                )}
                {hoveredCandidateIdx === i && candidatePreviewUrl && (
                  <div style={{ marginTop: '3px' }}>
                    <img src={candidatePreviewUrl} alt="tile seam preview"
                      style={{ maxWidth: '100%', border: '1px solid #ccc', imageRendering: 'pixelated' }} />
                    <div style={{ color: '#888', fontSize: '0.58rem' }}>
                      top-left: tile at image origin · right/below: the actual next tile over
                      (offset by v1/v2) — a clean seam here means the repeat is genuine.
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.65rem', color: '#666', width: '3.8rem', flexShrink: 0 }}>Colors</span>
        <Form.Control size="sm" type="number" min={2} max={12}
          value={stencilNumColors}
          onChange={e => setStencilNumColors(Math.max(2, Math.min(12, Number(e.target.value) || 4)))}
          style={{ fontSize: '0.65rem' }} />
        <span style={{ fontSize: '0.65rem', color: '#666', width: '3.2rem', flexShrink: 0, marginLeft: '4px' }}>Min area</span>
        <Form.Control size="sm" type="number" min={0} step={10}
          value={stencilMinArea}
          onChange={e => setStencilMinArea(Math.max(0, Number(e.target.value) || 0))}
          style={{ fontSize: '0.65rem' }} />
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.65rem', color: '#666', width: '3.8rem', flexShrink: 0 }}>Mode</span>
        <Form.Select size="sm" value={stencilMode}
          onChange={e => setStencilMode(e.target.value as 'overlap' | 'jigsaw')}
          style={{ fontSize: '0.65rem' }}>
          <option value="overlap">Overlap</option>
          <option value="jigsaw">Jigsaw</option>
        </Form.Select>
      </div>
      <Form.Check type="checkbox" id="stencil-use-target-colors" className="mb-1"
        label={<span style={{ fontSize: '0.65rem', color: '#666' }}>Force layer colors (instead of auto-picked)</span>}
        checked={useTargetColors}
        onChange={e => setUseTargetColors(e.target.checked)} />
      {useTargetColors && (
        <div style={{ marginBottom: '4px' }}>
          {stencilTargetColors.map((hex, i) => (
            <div key={i} className="d-flex align-items-center gap-1 mb-1">
              <input type="color" value={hex}
                onChange={e => setStencilTargetColors(cs => cs.map((c, ci) => ci === i ? e.target.value : c))}
                style={{ width: '1.5rem', height: '1.5rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px', flexShrink: 0 }} />
              <span style={{ fontSize: '0.62rem', color: '#888' }}>{hex}</span>
              <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0, marginLeft: 'auto' }}
                onClick={() => setStencilTargetColors(cs => cs.filter((_, ci) => ci !== i))}>
                <FaTrash size={10} />
              </Button>
            </div>
          ))}
          <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem' }}
            onClick={() => setStencilTargetColors(cs => [...cs, '#808080'])}>
            + Layer color
          </Button>
          <div style={{ fontSize: '0.6rem', color: '#888', marginTop: '2px' }}>
            Used as K-means starting centers (still refined from the image, not a literal nearest-color
            snap) — the number of colors above is overridden by this list's length while checked.
          </div>
        </div>
      )}
      <Button size="sm" variant="outline-secondary" className="w-100 mb-1" style={{ fontSize: '0.72rem' }}
        disabled={stenciling || !selectedLayer?.dataUrl}
        onClick={runInferStencilLayers}>
        {stenciling ? 'Extracting…' : 'Extract Stencil Layers'}
      </Button>
      {stencilError && !stenciling && (
        <div style={{ fontSize: '0.65rem', color: '#dc3545', marginBottom: '4px' }}>{stencilError}</div>
      )}
      {stencilInfo && (
        <div style={{ fontSize: '0.65rem', color: '#666', marginBottom: '4px' }}>
          Created {stencilInfo.total_layers} layer(s), {stencilInfo.polygons} shape(s).
        </div>
      )}

      {sec('Point-wise')}
      <div className="d-flex gap-1 mb-1">
        <Button size="sm" variant="outline-secondary" className="flex-grow-1" style={{ fontSize: '0.72rem' }}
          onClick={() => onApplyFilter(applyGrayscale)} disabled={!hasPixels}>
          Grayscale
        </Button>
        <Button size="sm" variant="outline-secondary" className="flex-grow-1" style={{ fontSize: '0.72rem' }}
          onClick={() => onApplyFilter(applyInvert)} disabled={!hasPixels}>
          Invert
        </Button>
      </div>

      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Threshold</span>
        <Form.Range min={0} max={255} value={threshold} onChange={e => setThreshold(Number(e.target.value))} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '1.8rem', textAlign: 'right' }}>{threshold}</span>
      </div>
      {applyBtn('Apply Threshold', () => onApplyFilter(px => applyThreshold(px, threshold)), !hasPixels)}

      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Bright.</span>
        <Form.Range min={-100} max={100} value={brightness} onChange={e => setBrightness(Number(e.target.value))} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{brightness}</span>
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Contrast</span>
        <Form.Range min={-100} max={100} value={contrast} onChange={e => setContrast(Number(e.target.value))} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{contrast}</span>
      </div>
      {applyBtn('Apply Brightness / Contrast', () => onApplyFilter(px => applyBrightnessContrast(px, brightness, contrast)), !hasPixels)}

      {sec('Spatial')}
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0 }}>Blur r</span>
        <Form.Control size="sm" type="number" value={blurRadius} min={1} max={30}
          onChange={e => setBlurRadius(Number(e.target.value) || 1)}
          style={{ fontSize: '0.72rem', width: '4rem' }} />
      </div>
      {applyBtn('Apply Blur', () => onApplyFilter(px => applyBlur(px, blurRadius)), !hasPixels)}
      {applyBtn('Edge Detection (Sobel)', () => onApplyFilter(applyEdgeDetection), !hasPixels)}

      {sec('Resize')}
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Scale ×</span>
        <Form.Control size="sm" type="number" value={resizeScale} min={0.1} max={8} step={0.1}
          onChange={e => setResizeScale(Number(e.target.value) || 1)}
          style={{ fontSize: '0.72rem', width: '5rem' }} />
        {selectedLayer?.pixels && (
          <span style={{ fontSize: '0.66rem', color: '#888' }}>
            → {Math.round(selectedLayer.pixels.width * resizeScale)}×{Math.round(selectedLayer.pixels.height * resizeScale)}
          </span>
        )}
      </div>
      {applyBtn('Apply Resize', () => onApplyFilter(px => applyResize(px, resizeScale, resizeScale)), !hasPixels)}

      {sec('Pixel to Discrete')}
      {categories.map(cat => (
        <div key={cat.id} className="d-flex align-items-center gap-1 mb-1">
          <input type="color"
            value={rgbToHex(cat.color)}
            onChange={e => updateCategory(cat.id, { color: hexToRgb(e.target.value) })}
            style={{ width: '1.5rem', height: '1.5rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px', flexShrink: 0 }} />
          <Form.Control size="sm" value={cat.name}
            onChange={e => updateCategory(cat.id, { name: e.target.value })}
            style={{ fontSize: '0.72rem' }} />
          <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0 }}
            onClick={() => removeCategory(cat.id)}>
            <FaTrash size={10} />
          </Button>
        </div>
      ))}
      <div className="d-flex gap-1 mb-1">
        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem' }} onClick={addCategory}>+ Category</Button>
        {applyBtn('Apply Discrete', () => onApplyFilter(px => applyPixelToDiscrete(px, categories)), !hasPixels || categories.length === 0)}
      </div>

      {sec('Pixel Color Score')}
      {colorWeights.map((cw, i) => (
        <div key={cw.id} className="d-flex align-items-center gap-1 mb-1">
          <input type="color" value={cw.color}
            onChange={e => setColorWeights(ws => ws.map(w => w.id === cw.id ? { ...w, color: e.target.value } : w))}
            style={{ width: '1.5rem', height: '1.5rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px', flexShrink: 0 }} />
          <Form.Control size="sm" type="number" value={cw.weight} min={-2} max={2} step={0.1}
            onChange={e => setColorWeights(ws => ws.map(w => w.id === cw.id ? { ...w, weight: parseFloat(e.target.value) } : w))}
            style={{ fontSize: '0.72rem', width: '4rem' }} />
          <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0 }}
            onClick={() => setColorWeights(ws => ws.filter(w => w.id !== cw.id))}>
            <FaTrash size={10} />
          </Button>
        </div>
      ))}
      <Button size="sm" variant="outline-secondary" className="mb-1" style={{ fontSize: '0.72rem' }}
        onClick={() => setColorWeights(ws => [...ws, { id: uid(), color: '#00ff00', weight: 1.0 }])}>
        + Color
      </Button>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '1.5rem' }}>σ</span>
        <Form.Control size="sm" type="number" value={scoreSigma} min={1} max={100} step={1}
          onChange={e => setScoreSigma(Number(e.target.value) || 15)}
          style={{ fontSize: '0.72rem', width: '4.5rem' }} />
        <Form.Select size="sm" value={scoreCmap} onChange={e => setScoreCmap(e.target.value)}
          style={{ fontSize: '0.72rem' }}>
          {CMAPS.map(cm => <option key={cm}>{cm}</option>)}
        </Form.Select>
      </div>
      <Button size="sm" variant="primary" className="w-100"
        style={{ fontSize: '0.72rem' }}
        disabled={!hasPixels || colorWeights.length === 0 || scoreLoading}
        onClick={applyColorScore}>
        {scoreLoading ? 'Computing…' : 'Apply Color Score'}
      </Button>
    </div>
  );
}

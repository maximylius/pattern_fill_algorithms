import { useState, useRef, useCallback } from 'react';
import { Button, Form, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { FaTrash } from 'react-icons/fa';
import {
  applyGrayscale, applyInvert, applyThreshold, applyBrightnessContrast,
  applyBlur, applyEdgeDetection, applyPixelToDiscrete, applyResize,
  type Category, type ImageLayer, uid,
} from '../../hooks/useImageLayers';

const CMAPS = ['binary', 'Reds', 'Blues', 'Greens', 'viridis', 'plasma', 'inferno', 'gray', 'hot', 'cool', 'RdYlGn'];

export type DetectCandidate = {
  v1: [number, number]; v2: [number, number];
  length_v1: number; length_v2: number; angle: number;
  lattice_type: string; confidence_score: number;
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
      {detectError && !detecting && (
        <div style={{ fontSize: '0.65rem', color: '#dc3545', marginBottom: '4px' }}>{detectError}</div>
      )}
      {detectResults && (
        <div style={{ marginBottom: '4px', border: '1px solid #e5e5e5', borderRadius: '4px', padding: '4px', maxHeight: '160px', overflowY: 'auto' }}>
          {detectResults.length === 0 && (
            <div style={{ fontSize: '0.65rem', color: '#888' }}>No repeating lattice detected.</div>
          )}
          {detectResults.map((c, i) => (
            <div key={i} style={{ fontSize: '0.65rem', padding: '2px 0', borderBottom: i < detectResults.length - 1 ? '1px solid #f0f0f0' : undefined, display: 'flex', alignItems: 'center', gap: '4px', justifyContent: 'space-between' }}>
              <span>
                <strong>{c.lattice_type}</strong> — {c.length_v1.toFixed(0)}×{c.length_v2.toFixed(0)}px, {c.angle.toFixed(0)}°
                <span style={{ color: '#999' }}> (score {c.confidence_score.toExponential(1)})</span>
              </span>
              {onUseDetectedCandidate && (
                <Button size="sm" variant="outline-primary" style={{ fontSize: '0.6rem', padding: '1px 5px', flexShrink: 0 }}
                  onClick={() => onUseDetectedCandidate(c, targetLayerId)}>
                  Use
                </Button>
              )}
            </div>
          ))}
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

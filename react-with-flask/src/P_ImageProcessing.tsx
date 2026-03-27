import { useState, useEffect, useRef, useCallback } from 'react';
import { Col, Button, Form, InputGroup } from 'react-bootstrap';
import { FaUndo, FaRedo, FaEye, FaEyeSlash, FaTrash } from 'react-icons/fa';
import 'bootstrap/dist/css/bootstrap.min.css';

// ─── Types ────────────────────────────────────────────────────────────────────

type LayerType = 'rgb' | '1d';

interface Layer {
  id: string;
  name: string;
  type: LayerType;
  /** RGBA pixel data. For 1D layers R=G=B=value, A=255. */
  pixels: ImageData | null;
  anchor: { x: number; y: number };
  zoom: number;
  opacity: number;   // 0–1
  visible: boolean;
  collapsed: boolean;
}

type ImgAction =
  | { type: 'APPLY_FILTER'; layerId: string; prev: ImageData | null; next: ImageData | null }
  | { type: 'ADD_LAYER';    layer: Layer }
  | { type: 'REMOVE_LAYER'; layer: Layer; index: number }
  | { type: 'UPDATE_LAYER_PROPS'; layerId: string; prev: Partial<Layer>; next: Partial<Layer> };

interface Category {
  id: string;
  name: string;
  color: [number, number, number];
}

// ─── Filter / utility functions (pure, outside component) ────────────────────

function cloneImageData(src: ImageData): ImageData {
  return new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
}

/**
 * Map one pixel's RGB values to the index of the nearest category in RGB space.
 * Each category defines a prototype colour; the pixel is assigned to the category
 * that maximises the score  score_i = −‖(r,g,b) − prototype_i‖  (i.e., argmin distance).
 */
function pixel_to_discrete(
  r: number,
  g: number,
  b: number,
  categories: Category[],
): number {
  if (categories.length === 0) return 0;
  let bestIdx = 0;
  let bestScore = -Infinity;
  categories.forEach(({ color: [cr, cg, cb] }, i) => {
    const score = -(Math.sqrt((r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2));
    if (score > bestScore) { bestScore = score; bestIdx = i; }
  });
  return bestIdx;
}

function applyGrayscale(pixels: ImageData): ImageData {
  const out = cloneImageData(pixels);
  for (let i = 0; i < out.data.length; i += 4) {
    const g = Math.round(0.299 * out.data[i] + 0.587 * out.data[i + 1] + 0.114 * out.data[i + 2]);
    out.data[i] = out.data[i + 1] = out.data[i + 2] = g;
  }
  return out;
}

function applyInvert(pixels: ImageData): ImageData {
  const out = cloneImageData(pixels);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 255 - out.data[i];
    out.data[i + 1] = 255 - out.data[i + 1];
    out.data[i + 2] = 255 - out.data[i + 2];
  }
  return out;
}

function applyThreshold(pixels: ImageData, value: number): ImageData {
  const out = cloneImageData(pixels);
  for (let i = 0; i < out.data.length; i += 4) {
    const g = Math.round(0.299 * out.data[i] + 0.587 * out.data[i + 1] + 0.114 * out.data[i + 2]);
    const v = g >= value ? 255 : 0;
    out.data[i] = out.data[i + 1] = out.data[i + 2] = v;
  }
  return out;
}

function applyBrightnessContrast(pixels: ImageData, brightness: number, contrast: number): ImageData {
  const out = cloneImageData(pixels);
  const f = (259 * (contrast + 255)) / (255 * (259 - contrast));
  for (let i = 0; i < out.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      out.data[i + c] = Math.max(0, Math.min(255, Math.round(f * (out.data[i + c] - 128) + 128 + brightness)));
    }
  }
  return out;
}

function applyBlur(pixels: ImageData, radius: number): ImageData {
  const { width: w, height: h, data } = pixels;
  const out = new ImageData(w, h);
  const r = Math.max(1, Math.round(radius));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let rS = 0, gS = 0, bS = 0, aS = 0, n = 0;
      for (let ky = -r; ky <= r; ky++) {
        for (let kx = -r; kx <= r; kx++) {
          const ny = Math.max(0, Math.min(h - 1, y + ky));
          const nx = Math.max(0, Math.min(w - 1, x + kx));
          const ni = (ny * w + nx) * 4;
          rS += data[ni]; gS += data[ni + 1]; bS += data[ni + 2]; aS += data[ni + 3]; n++;
        }
      }
      const idx = (y * w + x) * 4;
      out.data[idx] = rS / n; out.data[idx + 1] = gS / n;
      out.data[idx + 2] = bS / n; out.data[idx + 3] = aS / n;
    }
  }
  return out;
}

function applyEdgeDetection(pixels: ImageData): ImageData {
  const { width: w, height: h, data } = pixels;
  const out = new ImageData(w, h);
  const gray = new Float32Array(w * h);
  for (let i = 0; i < data.length; i += 4) {
    gray[i / 4] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }
  const kX = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
  const kY = [-1, -2, -1, 0, 0, 0, 1, 2, 1];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let gx = 0, gy = 0;
      for (let ky = -1; ky <= 1; ky++) {
        for (let kx = -1; kx <= 1; kx++) {
          const v = gray[(y + ky) * w + (x + kx)];
          const ki = (ky + 1) * 3 + (kx + 1);
          gx += v * kX[ki]; gy += v * kY[ki];
        }
      }
      const mag = Math.min(255, Math.sqrt(gx * gx + gy * gy));
      const idx = (y * w + x) * 4;
      out.data[idx] = out.data[idx + 1] = out.data[idx + 2] = mag;
      out.data[idx + 3] = data[idx + 3];
    }
  }
  return out;
}

function applyDiscretize(pixels: ImageData, categories: Category[]): ImageData {
  if (categories.length === 0) return cloneImageData(pixels);
  const out = cloneImageData(pixels);
  for (let i = 0; i < out.data.length; i += 4) {
    const catIdx = pixel_to_discrete(out.data[i], out.data[i + 1], out.data[i + 2], categories);
    const [cr, cg, cb] = categories[catIdx].color;
    out.data[i] = cr; out.data[i + 1] = cg; out.data[i + 2] = cb;
  }
  return out;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

const uid = () => Math.random().toString(36).slice(2);

function makeDefaultLayer(name = 'Layer 1'): Layer {
  return { id: uid(), name, type: 'rgb', pixels: null, anchor: { x: 0, y: 0 }, zoom: 1, opacity: 1, visible: true, collapsed: false };
}

// ─── Component ───────────────────────────────────────────────────────────────

function P_ImageProcessing() {
  const canvasRef     = useRef<HTMLCanvasElement>(null);
  const containerRef  = useRef<HTMLDivElement>(null);
  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const layersRef     = useRef<Layer[]>([]);
  const editingNameRef = useRef(''); // stores name at focus-time for expanded section

  const [layers, setLayers]               = useState<Layer[]>(() => [makeDefaultLayer('Layer 1')]);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(() => layers[0]?.id ?? null);
  const [undoStack, setUndoStack]         = useState<ImgAction[]>([]);
  const [redoStack, setRedoStack]         = useState<ImgAction[]>([]);
  const [layersPanelCollapsed, setLayersPanelCollapsed] = useState(false);
  const [editingNameId, setEditingNameId]     = useState<string | null>(null);
  const [editingNameValue, setEditingNameValue] = useState('');

  // Keep layersRef in sync for use in stable callbacks
  layersRef.current = layers;

  // Filter param state
  const [threshold,   setThreshold]   = useState(128);
  const [brightness,  setBrightness]  = useState(0);
  const [contrast,    setContrast]    = useState(0);
  const [blurRadius,  setBlurRadius]  = useState(2);
  const [categories,  setCategories]  = useState<Category[]>([
    { id: uid(), name: 'Dark',  color: [0,   0,   0  ] },
    { id: uid(), name: 'Light', color: [255, 255, 255] },
  ]);

  const urlInputRef = useRef<HTMLInputElement>(null);

  // ── Canvas rendering ───────────────────────────────────────────────────────

  const renderCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#f0f0f0';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Checkerboard background (shows transparency)
    const sq = 12;
    for (let y = 0; y < canvas.height; y += sq) {
      for (let x = 0; x < canvas.width; x += sq) {
        ctx.fillStyle = ((x / sq + y / sq) % 2 === 0) ? '#e8e8e8' : '#d8d8d8';
        ctx.fillRect(x, y, sq, sq);
      }
    }

    for (const layer of layers) {
      if (!layer.visible || !layer.pixels) continue;
      const tmp = document.createElement('canvas');
      tmp.width  = layer.pixels.width;
      tmp.height = layer.pixels.height;
      tmp.getContext('2d')!.putImageData(layer.pixels, 0, 0);
      ctx.save();
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(tmp, layer.anchor.x, layer.anchor.y, layer.pixels.width * layer.zoom, layer.pixels.height * layer.zoom);
      ctx.restore();
    }
  }, [layers]);

  useEffect(() => { renderCanvas(); }, [renderCanvas]);

  // Resize canvas to fill its container
  useEffect(() => {
    const container = containerRef.current;
    const canvas    = canvasRef.current;
    if (!container || !canvas) return;
    const resize = () => {
      canvas.width  = container.clientWidth;
      canvas.height = container.clientHeight;
      renderCanvas();
    };
    resize();
    const obs = new ResizeObserver(resize);
    obs.observe(container);
    return () => obs.disconnect();
  }, [renderCanvas]);

  // Keyboard shortcuts for undo/redo — registered once, delegate via ref to avoid stale closures
  useEffect(() => {
    const handler = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
  // Always-fresh handler (updated every render, so undo/redo always close over current state)
  keyHandlerRef.current = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); undo(); }
    if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') { e.preventDefault(); redo(); }
  };

  // ── Undo / Redo ────────────────────────────────────────────────────────────

  const applyImgAction = (action: ImgAction) => {
    if (action.type === 'APPLY_FILTER') {
      setLayers(ls => ls.map(l => l.id === action.layerId ? { ...l, pixels: action.next } : l));
    } else if (action.type === 'ADD_LAYER') {
      setLayers(ls => [...ls, action.layer]);
    } else if (action.type === 'REMOVE_LAYER') {
      setLayers(ls => ls.filter(l => l.id !== action.layer.id));
    } else if (action.type === 'UPDATE_LAYER_PROPS') {
      setLayers(ls => ls.map(l => l.id === action.layerId ? { ...l, ...action.next } : l));
    }
  };

  const invertImgAction = (action: ImgAction) => {
    if (action.type === 'APPLY_FILTER') {
      setLayers(ls => ls.map(l => l.id === action.layerId ? { ...l, pixels: action.prev } : l));
    } else if (action.type === 'ADD_LAYER') {
      setLayers(ls => ls.filter(l => l.id !== action.layer.id));
    } else if (action.type === 'REMOVE_LAYER') {
      setLayers(ls => { const n = [...ls]; n.splice(action.index, 0, action.layer); return n; });
    } else if (action.type === 'UPDATE_LAYER_PROPS') {
      setLayers(ls => ls.map(l => l.id === action.layerId ? { ...l, ...action.prev } : l));
    }
  };

  const pushAction = useCallback((action: ImgAction) => {
    setUndoStack(s => [...(s.length >= 50 ? s.slice(1) : s), action]);
    setRedoStack([]);
  }, []);

  const undo = () => {
    if (undoStack.length === 0) return;
    const action = undoStack[undoStack.length - 1];
    invertImgAction(action);
    setUndoStack(s => s.slice(0, -1));
    setRedoStack(s => [action, ...s]);
  };

  const redo = () => {
    if (redoStack.length === 0) return;
    const action = redoStack[0];
    applyImgAction(action);
    setRedoStack(s => s.slice(1));
    setUndoStack(s => [...s, action]);
  };

  // ── Layer operations ───────────────────────────────────────────────────────

  const selectedLayer = layers.find(l => l.id === selectedLayerId) ?? null;

  const addLayer = () => {
    const layer = makeDefaultLayer(`Layer ${layers.length + 1}`);
    setLayers(ls => [...ls, layer]);
    setSelectedLayerId(layer.id);
    pushAction({ type: 'ADD_LAYER', layer });
  };

  const removeLayer = (id: string) => {
    const idx   = layers.findIndex(l => l.id === id);
    const layer = layers[idx];
    if (!layer) return;
    pushAction({ type: 'REMOVE_LAYER', layer, index: idx });
    if (layers.length === 1) {
      const fresh = makeDefaultLayer('Layer 1');
      setLayers([fresh]);
      setSelectedLayerId(fresh.id);
    } else {
      setLayers(ls => ls.filter(l => l.id !== id));
      if (selectedLayerId === id) setSelectedLayerId(layers.find(l => l.id !== id)?.id ?? null);
    }
  };

  const updateLayerProps = (id: string, props: Partial<Layer>) => {
    const prev = layers.find(l => l.id === id);
    if (!prev) return;
    const prevSlice: Partial<Layer> = {};
    for (const k of Object.keys(props) as (keyof Layer)[]) {
      (prevSlice as Record<string, unknown>)[k] = prev[k as keyof Layer];
    }
    setLayers(ls => ls.map(l => l.id === id ? { ...l, ...props } : l));
    pushAction({ type: 'UPDATE_LAYER_PROPS', layerId: id, prev: prevSlice, next: props });
  };

  // ── Image loading ──────────────────────────────────────────────────────────

  const loadImgEl = useCallback((imgEl: HTMLImageElement) => {
    if (!selectedLayerId) return;
    const tmp = document.createElement('canvas');
    tmp.width  = imgEl.naturalWidth;
    tmp.height = imgEl.naturalHeight;
    const ctx  = tmp.getContext('2d')!;
    ctx.drawImage(imgEl, 0, 0);
    const next = ctx.getImageData(0, 0, tmp.width, tmp.height);
    const prev = layersRef.current.find(l => l.id === selectedLayerId)?.pixels ?? null;
    setLayers(ls => ls.map(l => l.id === selectedLayerId ? { ...l, pixels: next } : l));
    pushAction({ type: 'APPLY_FILTER', layerId: selectedLayerId, prev, next });
  }, [selectedLayerId, pushAction]);

  const loadFromUrl = (url: string) => {
    if (!url.trim()) return;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload  = () => loadImgEl(img);
    img.onerror = () => alert('Could not load image — check the URL and CORS headers.');
    img.src = url.trim();
  };

  const loadFromFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img  = new Image();
      img.onload = () => loadImgEl(img);
      img.src    = e.target!.result as string;
    };
    reader.readAsDataURL(file);
  };

  // ── Filter application ─────────────────────────────────────────────────────

  const applyFilter = (filterFn: (pixels: ImageData) => ImageData) => {
    if (!selectedLayer?.pixels || !selectedLayerId) return;
    const prev = cloneImageData(selectedLayer.pixels);
    const next = filterFn(selectedLayer.pixels);
    setLayers(ls => ls.map(l => l.id === selectedLayerId ? { ...l, pixels: next } : l));
    pushAction({ type: 'APPLY_FILTER', layerId: selectedLayerId, prev, next });
  };

  // ── Category management ────────────────────────────────────────────────────

  const addCategory    = () => setCategories(cs => [...cs, { id: uid(), name: `Cat ${cs.length + 1}`, color: [128, 128, 128] }]);
  const removeCategory = (id: string) => setCategories(cs => cs.filter(c => c.id !== id));
  const updateCategory = (id: string, patch: Partial<Category>) =>
    setCategories(cs => cs.map(c => c.id === id ? { ...c, ...patch } : c));

  const hexToRgb = (hex: string): [number, number, number] => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const rgbToHex = ([r, g, b]: [number, number, number]) =>
    `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;

  // ── Render ─────────────────────────────────────────────────────────────────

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

  const hasPixels = !!selectedLayer?.pixels;

  return (
    <>
      {/* ── LEFT PANEL — filter tools ── */}
      <Col md={3} lg={2} className="bg-light border-end p-2 shadow-sm"
        style={{ overflowY: 'auto', fontSize: '0.8rem', minWidth: '200px' }}>

        {/* Undo / Redo header */}
        <div className="d-flex align-items-center justify-content-between mb-2">
          <span className="fw-semibold" style={{ fontSize: '0.85rem' }}>Filters</span>
          <div className="d-flex gap-1">
            <Button size="sm" variant="outline-secondary" onClick={undo} disabled={undoStack.length === 0} title="Undo (Ctrl+Z)"><FaUndo /></Button>
            <Button size="sm" variant="outline-secondary" onClick={redo} disabled={redoStack.length === 0} title="Redo (Ctrl+Y)"><FaRedo /></Button>
          </div>
        </div>

        {sec('Load into selected layer')}
        <Form.Control size="sm" type="text" placeholder="Paste image URL, press Enter…"
          ref={urlInputRef}
          style={{ fontSize: '0.72rem', marginBottom: '4px' }}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              loadFromUrl((e.target as HTMLInputElement).value);
              (e.target as HTMLInputElement).value = '';
            }
          }} />
        <Form.Control size="sm" type="file" accept="image/*" className="mb-1"
          style={{ fontSize: '0.68rem' }}
          onChange={e => { const t = e.target as HTMLInputElement; const f = t.files?.[0]; if (f) { loadFromFile(f); t.value = ''; } }} />
        {!selectedLayerId && <div className="text-muted" style={{ fontSize: '0.68rem' }}>Select a layer first.</div>}

        {sec('Point-wise')}
        <div className="d-flex gap-1 mb-1">
          <Button size="sm" variant="outline-secondary" className="flex-grow-1" style={{ fontSize: '0.72rem' }}
            onClick={() => applyFilter(applyGrayscale)} disabled={!hasPixels}>
            Grayscale
          </Button>
          <Button size="sm" variant="outline-secondary" className="flex-grow-1" style={{ fontSize: '0.72rem' }}
            onClick={() => applyFilter(applyInvert)} disabled={!hasPixels}>
            Invert
          </Button>
        </div>

        {/* Threshold */}
        <div className="d-flex align-items-center gap-1 mb-1">
          <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Threshold</span>
          <Form.Range min={0} max={255} value={threshold} onChange={e => setThreshold(Number(e.target.value))} style={{ flex: 1 }} />
          <span style={{ fontSize: '0.68rem', width: '1.8rem', textAlign: 'right' }}>{threshold}</span>
        </div>
        {applyBtn('Apply Threshold', () => applyFilter(px => applyThreshold(px, threshold)), !hasPixels)}

        {/* Brightness / Contrast */}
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
        {applyBtn('Apply Brightness / Contrast', () => applyFilter(px => applyBrightnessContrast(px, brightness, contrast)), !hasPixels)}

        {sec('Spatial')}
        <div className="d-flex align-items-center gap-1 mb-1">
          <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0 }}>Blur r</span>
          <Form.Control size="sm" type="number" value={blurRadius} min={1} max={30}
            onChange={e => setBlurRadius(Number(e.target.value) || 2)}
            style={{ fontSize: '0.72rem', width: '4rem' }} />
        </div>
        {applyBtn('Apply Blur', () => applyFilter(px => applyBlur(px, blurRadius)), !hasPixels)}
        {applyBtn('Edge Detection (Sobel)', () => applyFilter(applyEdgeDetection), !hasPixels)}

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
        <div className="d-flex gap-1">
          <Button size="sm" variant="outline-secondary" className="flex-grow-1"
            style={{ fontSize: '0.72rem' }} onClick={addCategory}>
            + Category
          </Button>
          <Button size="sm" variant="outline-primary" className="flex-grow-1"
            style={{ fontSize: '0.72rem' }}
            disabled={!hasPixels || categories.length === 0}
            onClick={() => applyFilter(px => applyDiscretize(px, categories))}>
            Apply
          </Button>
        </div>
      </Col>

      {/* ── CANVAS ── */}
      <Col className="bg-white d-flex flex-column" style={{ minHeight: 0, height: '100%' }}>
        <div className="d-flex align-items-center px-2 border-bottom bg-light"
          style={{ flexShrink: 0, height: '2rem' }}>
          <small className="text-muted fw-semibold">
            Image Processing
            {selectedLayer && <> — <span style={{ fontWeight: 400 }}>{selectedLayer.name}</span>
              {selectedLayer.pixels && <span className="text-muted ms-2" style={{ fontSize: '0.7rem' }}>
                {selectedLayer.pixels.width}×{selectedLayer.pixels.height}px
              </span>}</>}
          </small>
        </div>
        <div ref={containerRef} style={{ flex: 1, minHeight: 0, position: 'relative', overflow: 'hidden' }}>
          <canvas ref={canvasRef} style={{ display: 'block' }} />
        </div>
      </Col>

      {/* ── RIGHT PANEL — Layers ── */}
      <Col md={3} lg={2} className="bg-light border-start p-2 shadow-sm"
        style={{ overflowY: 'auto', minWidth: '220px', fontSize: '0.8rem' }}>

        {/* Collapsible Layers section */}
        <div className="border rounded mb-2">
          {/* Header */}
          <div className="d-flex justify-content-between align-items-center px-2 py-1 border-bottom bg-white"
            style={{ cursor: 'pointer' }}
            onClick={() => setLayersPanelCollapsed(c => !c)}>
            <span style={{ fontSize: '0.82rem', fontWeight: 600 }}>
              Layers{' '}
              <span className="badge bg-secondary" style={{ fontSize: '0.6rem' }}>{layers.length}</span>
            </span>
            <div className="d-flex align-items-center gap-1" onClick={e => e.stopPropagation()}>
              <Button size="sm" variant="outline-secondary"
                style={{ padding: '1px 6px', lineHeight: 1, fontSize: '0.72rem' }}
                onClick={addLayer} title="Add layer">
                + Add
              </Button>
              <span style={{ fontSize: '0.82rem', color: '#666', cursor: 'pointer' }}
                onClick={() => setLayersPanelCollapsed(c => !c)}>
                {layersPanelCollapsed ? '+' : '−'}
              </span>
            </div>
          </div>

          {/* Layer list (top layer first = last in array) */}
          {!layersPanelCollapsed && (
            <div>
              {[...layers].reverse().map(layer => {
                const isSelected = selectedLayerId === layer.id;
                return (
                  <div key={layer.id}
                    className={`border-bottom ${isSelected ? 'bg-primary bg-opacity-10' : 'bg-white'}`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => setSelectedLayerId(layer.id)}>

                    {/* Layer header row */}
                    <div className="d-flex align-items-center gap-1 px-2 py-1">
                      <Button size="sm" variant="link" style={{ padding: 0, color: '#777', lineHeight: 1 }}
                        onClick={e => { e.stopPropagation(); updateLayerProps(layer.id, { visible: !layer.visible }); }}>
                        {layer.visible ? <FaEye size={12} /> : <FaEyeSlash size={12} />}
                      </Button>
                      {editingNameId === layer.id ? (
                        <Form.Control size="sm" autoFocus
                          value={editingNameValue}
                          onChange={e => setEditingNameValue(e.target.value)}
                          onBlur={() => {
                            const newName = editingNameValue.trim() || layer.name;
                            if (newName !== layer.name) updateLayerProps(layer.id, { name: newName });
                            setEditingNameId(null);
                          }}
                          onKeyDown={e => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
                          onClick={e => e.stopPropagation()}
                          style={{ fontSize: '0.75rem', padding: '0 4px', height: '1.4rem', flex: 1, minWidth: 0 }} />
                      ) : (
                        <span
                          style={{ flex: 1, fontSize: '0.78rem', fontWeight: isSelected ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                          title="Double-click to rename"
                          onDoubleClick={e => { e.stopPropagation(); setEditingNameId(layer.id); setEditingNameValue(layer.name); }}>
                          {layer.name}
                        </span>
                      )}
                      <span style={{ fontSize: '0.6rem', color: '#aaa', flexShrink: 0 }}>
                        {layer.type === '1d' ? '1D' : 'RGB'}
                      </span>
                      <Button size="sm" variant="link" style={{ padding: 0, color: '#888', lineHeight: 1 }}
                        onClick={e => { e.stopPropagation(); setLayers(ls => ls.map(l => l.id === layer.id ? { ...l, collapsed: !l.collapsed } : l)); }}>
                        {layer.collapsed ? '▸' : '▾'}
                      </Button>
                      <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', lineHeight: 1 }}
                        onClick={e => { e.stopPropagation(); removeLayer(layer.id); }}>
                        <FaTrash size={10} />
                      </Button>
                    </div>

                    {/* Layer properties (expanded) */}
                    {!layer.collapsed && (
                      <div className="px-2 pb-2 pt-1" style={{ fontSize: '0.73rem' }}
                        onClick={e => e.stopPropagation()}>

                        {/* Name edit */}
                        <Form.Control size="sm" value={layer.name}
                          onFocus={() => { editingNameRef.current = layer.name; }}
                          onChange={e => setLayers(ls => ls.map(l => l.id === layer.id ? { ...l, name: e.target.value } : l))}
                          onBlur={e => {
                            const newName = e.target.value;
                            if (newName !== editingNameRef.current)
                              pushAction({ type: 'UPDATE_LAYER_PROPS', layerId: layer.id, prev: { name: editingNameRef.current }, next: { name: newName } });
                          }}
                          style={{ fontSize: '0.72rem', marginBottom: '4px' }} />

                        {/* Layer type */}
                        <div className="d-flex gap-1 mb-1">
                          {(['rgb', '1d'] as LayerType[]).map(t => (
                            <Button key={t} size="sm"
                              variant={layer.type === t ? 'secondary' : 'outline-secondary'}
                              style={{ flex: 1, fontSize: '0.68rem', padding: '1px 0' }}
                              onClick={() => updateLayerProps(layer.id, { type: t })}>
                              {t === 'rgb' ? 'RGB' : '1D (data)'}
                            </Button>
                          ))}
                        </div>

                        {/* Anchor */}
                        <div className="d-flex align-items-center gap-1 mb-1">
                          <span style={{ fontSize: '0.68rem', color: '#888', width: '3rem', flexShrink: 0 }}>Anchor</span>
                          <InputGroup size="sm">
                            <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }}>x</InputGroup.Text>
                            <Form.Control type="number" value={layer.anchor.x} step="1"
                              onChange={e => updateLayerProps(layer.id, { anchor: { ...layer.anchor, x: parseFloat(e.target.value) || 0 } })}
                              style={{ fontSize: '0.7rem', width: '3.5rem' }} />
                          </InputGroup>
                          <InputGroup size="sm">
                            <InputGroup.Text style={{ fontSize: '0.6rem', padding: '1px 3px' }}>y</InputGroup.Text>
                            <Form.Control type="number" value={layer.anchor.y} step="1"
                              onChange={e => updateLayerProps(layer.id, { anchor: { ...layer.anchor, y: parseFloat(e.target.value) || 0 } })}
                              style={{ fontSize: '0.7rem', width: '3.5rem' }} />
                          </InputGroup>
                        </div>

                        {/* Zoom */}
                        <div className="d-flex align-items-center gap-1 mb-1">
                          <span style={{ fontSize: '0.68rem', color: '#888', width: '3rem', flexShrink: 0 }}>Zoom</span>
                          <Form.Range min={0.05} max={4} step={0.05} value={layer.zoom}
                            onChange={e => setLayers(ls => ls.map(l => l.id === layer.id ? { ...l, zoom: parseFloat(e.target.value) } : l))}
                            onPointerUp={e => updateLayerProps(layer.id, { zoom: parseFloat((e.target as HTMLInputElement).value) })}
                            style={{ flex: 1 }} />
                          <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
                            {layer.zoom.toFixed(2)}×
                          </span>
                        </div>

                        {/* Opacity */}
                        <div className="d-flex align-items-center gap-1 mb-1">
                          <span style={{ fontSize: '0.68rem', color: '#888', width: '3rem', flexShrink: 0 }}>Opacity</span>
                          <Form.Range min={0} max={1} step={0.01} value={layer.opacity}
                            onChange={e => setLayers(ls => ls.map(l => l.id === layer.id ? { ...l, opacity: parseFloat(e.target.value) } : l))}
                            onPointerUp={e => updateLayerProps(layer.id, { opacity: parseFloat((e.target as HTMLInputElement).value) })}
                            style={{ flex: 1 }} />
                          <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
                            {Math.round(layer.opacity * 100)}%
                          </span>
                        </div>

                        {/* Image info */}
                        {layer.pixels ? (
                          <div style={{ fontSize: '0.65rem', color: '#aaa' }}>
                            {layer.pixels.width} × {layer.pixels.height} px
                          </div>
                        ) : (
                          <div style={{ fontSize: '0.65rem', color: '#bbb', fontStyle: 'italic' }}>
                            Empty — load an image via the left panel.
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Col>
    </>
  );
}

export default P_ImageProcessing;

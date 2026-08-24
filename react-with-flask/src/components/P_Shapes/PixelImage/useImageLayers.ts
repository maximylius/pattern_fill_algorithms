import { useState, useRef, useCallback } from 'react';

// ─── Types ─────────────────────────────────────────────────────────────────

export type LayerType = 'rgb' | '1d';

export interface ImageLayer {
  id: string;
  name: string;
  type: LayerType;
  pixels: ImageData | null;
  dataUrl: string | null;   // cached PNG data URL for SVG <image> rendering
  // Position and size in SVG coordinate space
  svgX: number;
  svgY: number;
  svgW: number;
  svgH: number;
  opacity: number;
  rotation: number;  // degrees, -180 to 180, around the image's center
  skewX: number;     // degrees, -80 to 80 -- parity with shapes' Transform group skew
  skewY: number;     // degrees, -80 to 80
  visible: boolean;
  collapsed: boolean;
  /** Paintable per-pixel detail/smoothness maps (ROADMAP: "multi-parameter detail maps") -- the
   *  overall/default map, plus one independently-paintable map per pipeline parameter
   *  ('blur'/'minArea'/'simplify', matching `PipelineConfig.detail_maps`'s keys in
   *  infer_stencil_layers_new.py). Each grayscale PNG data URL is at the same pixel resolution as
   *  `pixels`, 128 = neutral/unpainted, <128 = "more detail", >128 = "more smooth". `null`
   *  (overall) or `synced: true` (a per-parameter map) is treated identically to "fully neutral"
   *  everywhere it's read -- painting on a still-synced parameter map clones the overall map's
   *  current pixels into its own independent buffer on the first stroke (see
   *  `DetailMapCanvasOverlay.tsx`), so an untouched parameter never stores a redundant duplicate
   *  of the overall map's pixels. */
  detailMapOverall: string | null;
  detailMapBlur: DetailMapParamState;
  detailMapMinArea: DetailMapParamState;
  detailMapSimplify: DetailMapParamState;
  /** Show/hide the detail-map tint overlay on the canvas. Session-only, not undo-tracked (same
   *  convention as other pure-display toggles like layer `collapsed`). Defaults true (ROADMAP:
   *  "toggling show overlay should toggle whether the detail map is visible, by default it
   *  should be [visible]"). */
  detailMapVisible: boolean;
  /** Overlay tint opacity, 0-1 (ROADMAP: "opacity of this layer shall be adjustable, default
   *  50%"). Independent of the per-pixel alpha the tint gradient itself already computes -- this
   *  is a flat multiplier on top of that, same relationship `opacity` has to a normal layer's
   *  own rendering. */
  detailMapOpacity: number;
  /** ROADMAP: "a slider for each parameter... three locations: default = neutral color, min =
   *  smooth color, max = detail color. so you could change what counts as maximum" -- per-
   *  parameter user-tunable endpoints, sent as `detail_param_ranges` alongside the maps
   *  themselves (see `PipelineConfig.detail_param_ranges`'s own doc comment in
   *  infer_stencil_layers_new.py for the exact backend semantics/interpolation). Values are
   *  multipliers (blur/minArea) or a multiplier on `boundary_error_fraction` (simplify), not
   *  absolute pixel/fraction values -- matches the backend's own units so this can be sent
   *  through unmodified. */
  detailMapRanges: DetailMapRanges;
}

export interface DetailMapRange {
  detail: number;
  /** ROADMAP: "the default shall apply regardless" -- this IS the plain value sent to the
   *  backend (`min_region_area_fraction`/`boundary_smoothing_fraction`/a tolerance fraction)
   *  when this layer has no detail map at all for this parameter, single source of truth (no
   *  separate "no map" field anywhere else). Optional only for backward compatibility with any
   *  already-serialized layer state that predates this field. */
  neutral?: number;
  smooth: number;
}

export interface DetailMapRanges {
  blur: DetailMapRange;
  minArea: DetailMapRange;
  simplify: DetailMapRange;
}

/** Mirrors `DEFAULT_DETAIL_PARAM_RANGES` in infer_stencil_layers_new.py -- keep in sync if the
 *  backend defaults ever change. ROADMAP: "the default shall apply regardless" -- these are all
 *  ABSOLUTE values now (same units as `boundary_smoothing_fraction`/`min_region_area_fraction`/
 *  a tolerance fraction respectively), not multipliers of some other separately-configured
 *  field -- the `neutral` value IS what's sent as that field, single source of truth. */
export function makeDefaultDetailMapRanges(): DetailMapRanges {
  return {
    blur: { detail: 0.0015 * 0.12, neutral: 0.0015, smooth: 0.0015 * 4.5 },
    minArea: { detail: 0.00002 * (2 ** -4), neutral: 0.00002, smooth: 0.00002 * (2 ** 4) },
    simplify: { detail: 0, neutral: 0, smooth: 0.0045 },
  };
}

/** One paintable parameter map -- see `ImageLayer.detailMapBlur`'s own doc comment for the
 *  sync/divergence design. */
export interface DetailMapParamState {
  map: string | null;
  /** True until the user's first stroke on THIS parameter's map specifically -- while true, this
   *  parameter reads/paints through the overall map directly (`map` stays null). */
  synced: boolean;
}

export function makeDetailMapParamState(): DetailMapParamState {
  return { map: null, synced: true };
}

export interface Category {
  id: string;
  name: string;
  color: [number, number, number];
}

type ImgAction =
  | { type: 'APPLY_FILTER'; layerId: string; prevPx: ImageData | null; prevUrl: string | null; nextPx: ImageData | null; nextUrl: string | null }
  | { type: 'ADD_LAYER';    layer: ImageLayer }
  | { type: 'REMOVE_LAYER'; layer: ImageLayer; index: number }
  | { type: 'UPDATE_PROPS'; layerId: string; prev: Partial<ImageLayer>; next: Partial<ImageLayer> };

// ─── Pure filter utilities ─────────────────────────────────────────────────

let _uid = 0;
export function uid() { return `il_${++_uid}_${Date.now()}`; }

export function cloneImageData(src: ImageData): ImageData {
  return new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
}

export function pixelsToDataUrl(pixels: ImageData): string {
  const c = document.createElement('canvas');
  c.width = pixels.width; c.height = pixels.height;
  c.getContext('2d')!.putImageData(pixels, 0, 0);
  return c.toDataURL('image/png');
}

export function applyGrayscale(px: ImageData): ImageData {
  const out = cloneImageData(px);
  for (let i = 0; i < out.data.length; i += 4) {
    const g = Math.round(0.299 * out.data[i] + 0.587 * out.data[i + 1] + 0.114 * out.data[i + 2]);
    out.data[i] = out.data[i + 1] = out.data[i + 2] = g;
  }
  return out;
}

export function applyInvert(px: ImageData): ImageData {
  const out = cloneImageData(px);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 255 - out.data[i];
    out.data[i + 1] = 255 - out.data[i + 1];
    out.data[i + 2] = 255 - out.data[i + 2];
  }
  return out;
}

export function applyThreshold(px: ImageData, value: number): ImageData {
  const out = cloneImageData(px);
  for (let i = 0; i < out.data.length; i += 4) {
    const g = Math.round(0.299 * out.data[i] + 0.587 * out.data[i + 1] + 0.114 * out.data[i + 2]);
    const v = g >= value ? 255 : 0;
    out.data[i] = out.data[i + 1] = out.data[i + 2] = v;
  }
  return out;
}

export function applyBrightnessContrast(px: ImageData, brightness: number, contrast: number): ImageData {
  const out = cloneImageData(px);
  const f = (259 * (contrast + 255)) / (255 * (259 - contrast));
  for (let i = 0; i < out.data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      out.data[i + c] = Math.min(255, Math.max(0, f * (out.data[i + c] - 128) + 128 + brightness));
    }
  }
  return out;
}

export function applyBlur(px: ImageData, radius: number): ImageData {
  const out = cloneImageData(px);
  const w = px.width, h = px.height;
  const r = Math.max(1, radius);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let rr = 0, g = 0, b = 0, count = 0;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const nx = Math.min(w - 1, Math.max(0, x + dx));
          const ny = Math.min(h - 1, Math.max(0, y + dy));
          const idx = (ny * w + nx) * 4;
          rr += px.data[idx]; g += px.data[idx + 1]; b += px.data[idx + 2]; count++;
        }
      }
      const i = (y * w + x) * 4;
      out.data[i] = rr / count; out.data[i + 1] = g / count; out.data[i + 2] = b / count;
    }
  }
  return out;
}

export function applyEdgeDetection(px: ImageData): ImageData {
  const out = cloneImageData(px);
  const w = px.width, h = px.height;
  const kx = [-1, 0, 1, -2, 0, 2, -1, 0, 1];
  const ky = [-1, -2, -1, 0, 0, 0, 1, 2, 1];
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let sx = 0, sy = 0;
      for (let ky2 = -1; ky2 <= 1; ky2++) {
        for (let kx2 = -1; kx2 <= 1; kx2++) {
          const idx = ((y + ky2) * w + (x + kx2)) * 4;
          const grey = 0.299 * px.data[idx] + 0.587 * px.data[idx + 1] + 0.114 * px.data[idx + 2];
          const ki = (ky2 + 1) * 3 + (kx2 + 1);
          sx += kx[ki] * grey; sy += ky[ki] * grey;
        }
      }
      const mag = Math.min(255, Math.sqrt(sx * sx + sy * sy));
      const i = (y * w + x) * 4;
      out.data[i] = out.data[i + 1] = out.data[i + 2] = mag;
    }
  }
  return out;
}

export function applyPixelToDiscrete(px: ImageData, categories: Category[]): ImageData {
  const out = cloneImageData(px);
  if (categories.length === 0) return out;
  for (let i = 0; i < out.data.length; i += 4) {
    let best = 0, bestScore = -Infinity;
    categories.forEach(({ color: [cr, cg, cb] }, idx) => {
      const score = -(Math.sqrt((out.data[i] - cr) ** 2 + (out.data[i + 1] - cg) ** 2 + (out.data[i + 2] - cb) ** 2));
      if (score > bestScore) { bestScore = score; best = idx; }
    });
    const [r, g, b] = categories[best].color;
    out.data[i] = r; out.data[i + 1] = g; out.data[i + 2] = b;
  }
  return out;
}

/** ROADMAP "guess" button for Pixel to Discrete: auto-derive a set of categories from the
 *  image's own color histogram instead of the user hand-picking swatches. Quantizes each pixel
 *  to a coarse bucket (16 levels/channel -- fine enough to keep visually-distinct colors apart,
 *  coarse enough that anti-aliasing/noise around a real color doesn't fragment it into dozens of
 *  near-duplicate buckets, which would otherwise favor soft gradients over the "hard cutoffs"
 *  this is meant to bias toward), tallies each bucket's share of all pixels, keeps only buckets
 *  at or above `minSharePercent`, and returns them sorted by share (largest first) with each
 *  category's color set to its bucket's true average (not the quantized bucket center, so the
 *  guessed swatch still matches the source image closely). Capped at 12 categories so a very
 *  busy/noisy image doesn't produce an unusable wall of categories even if many buckets clear
 *  the share threshold. */
export function guessDiscreteCategories(px: ImageData, minSharePercent: number): Category[] {
  const BUCKET = 16; // quantization step per channel
  const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
  const totalPixels = px.width * px.height;
  for (let i = 0; i < px.data.length; i += 4) {
    const r = px.data[i], g = px.data[i + 1], b = px.data[i + 2];
    const qr = Math.round(r / BUCKET), qg = Math.round(g / BUCKET), qb = Math.round(b / BUCKET);
    const key = (qr << 16) | (qg << 8) | qb;
    const entry = buckets.get(key);
    if (entry) { entry.count++; entry.r += r; entry.g += g; entry.b += b; }
    else buckets.set(key, { count: 1, r, g, b });
  }
  const minCount = (minSharePercent / 100) * totalPixels;
  const kept = [...buckets.values()]
    .filter(e => e.count >= minCount)
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);
  return kept.map((e, i) => ({
    id: uid(),
    name: `Cat ${i + 1}`,
    color: [Math.round(e.r / e.count), Math.round(e.g / e.count), Math.round(e.b / e.count)] as [number, number, number],
  }));
}

export function applyResize(px: ImageData, scaleX: number, scaleY: number): ImageData {
  const newW = Math.max(1, Math.round(px.width * scaleX));
  const newH = Math.max(1, Math.round(px.height * scaleY));
  const tmp = document.createElement('canvas');
  tmp.width = px.width; tmp.height = px.height;
  tmp.getContext('2d')!.putImageData(px, 0, 0);
  const out = document.createElement('canvas');
  out.width = newW; out.height = newH;
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(tmp, 0, 0, newW, newH);
  return ctx.getImageData(0, 0, newW, newH);
}

// ─── SVG layout computation ────────────────────────────────────────────────

export function computeImageSvgLayout(
  imgW: number, imgH: number,
  viewBoxCenterX: number, viewBoxCenterY: number, zoom: number
) {
  const vbSize = 10000 / zoom;
  const fitScale = Math.min(vbSize * 0.95 / imgW, vbSize * 0.95 / imgH);
  const svgW = imgW * fitScale;
  const svgH = imgH * fitScale;
  return {
    svgX: viewBoxCenterX - svgW / 2,
    svgY: viewBoxCenterY - svgH / 2,
    svgW, svgH,
  };
}

function makeLayer(name: string): ImageLayer {
  return {
    id: uid(), name, type: 'rgb',
    pixels: null, dataUrl: null,
    svgX: -4500, svgY: -2500, svgW: 9000, svgH: 5000,
    opacity: 1, rotation: 0, skewX: 0, skewY: 0, visible: true, collapsed: false,
    detailMapOverall: null,
    detailMapBlur: makeDetailMapParamState(),
    detailMapMinArea: makeDetailMapParamState(),
    detailMapSimplify: makeDetailMapParamState(),
    detailMapVisible: true, detailMapOpacity: 0.5,
    detailMapRanges: makeDefaultDetailMapRanges(),
  };
}

// ─── Hook ──────────────────────────────────────────────────────────────────

export function useImageLayers() {
  const [layers, setLayers] = useState<ImageLayer[]>(() => [makeLayer('Layer 1')]);
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    // will be set on first render
    return null;
  });
  const [undoStack, setUndoStack] = useState<ImgAction[]>([]);
  const [redoStack, setRedoStack] = useState<ImgAction[]>([]);
  const layersRef = useRef<ImageLayer[]>([]);
  layersRef.current = layers;

  // initialize selectedId lazily on first render
  const selectedIdRef = useRef<string | null>(null);
  if (selectedIdRef.current === null && layers.length > 0) {
    selectedIdRef.current = layers[0].id;
  }
  const effectiveSelectedId = selectedId ?? selectedIdRef.current;

  const selectedLayer = layers.find(l => l.id === effectiveSelectedId) ?? null;

  const pushAction = useCallback((action: ImgAction) => {
    setUndoStack(s => [...(s.length >= 50 ? s.slice(1) : s), action]);
    setRedoStack([]);
  }, []);

  const applyAction = useCallback((action: ImgAction, invert: boolean) => {
    if (action.type === 'APPLY_FILTER') {
      const { pixels, url } = invert
        ? { pixels: action.prevPx, url: action.prevUrl }
        : { pixels: action.nextPx, url: action.nextUrl };
      setLayers(ls => ls.map(l => l.id === action.layerId ? { ...l, pixels, dataUrl: url } : l));
    } else if (action.type === 'ADD_LAYER') {
      if (invert) setLayers(ls => ls.filter(l => l.id !== action.layer.id));
      else        setLayers(ls => [...ls, action.layer]);
    } else if (action.type === 'REMOVE_LAYER') {
      if (invert) setLayers(ls => { const n = [...ls]; n.splice(action.index, 0, action.layer); return n; });
      else        setLayers(ls => ls.filter(l => l.id !== action.layer.id));
    } else if (action.type === 'UPDATE_PROPS') {
      const patch = invert ? action.prev : action.next;
      setLayers(ls => ls.map(l => l.id === action.layerId ? { ...l, ...patch } : l));
    }
  }, []);

  const undo = useCallback(() => {
    setUndoStack(s => {
      if (s.length === 0) return s;
      const action = s[s.length - 1];
      applyAction(action, true);
      setRedoStack(r => [action, ...r]);
      return s.slice(0, -1);
    });
  }, [applyAction]);

  const redo = useCallback(() => {
    setRedoStack(s => {
      if (s.length === 0) return s;
      const action = s[0];
      applyAction(action, false);
      setUndoStack(r => [...r, action]);
      return s.slice(1);
    });
  }, [applyAction]);

  const updateLayerProps = useCallback((id: string, props: Partial<ImageLayer>) => {
    const prev = layersRef.current.find(l => l.id === id);
    if (!prev) return;
    const prevSlice: Partial<ImageLayer> = {};
    for (const k of Object.keys(props) as (keyof ImageLayer)[]) {
      (prevSlice as Record<string, unknown>)[k] = prev[k];
    }
    setLayers(ls => ls.map(l => l.id === id ? { ...l, ...props } : l));
    pushAction({ type: 'UPDATE_PROPS', layerId: id, prev: prevSlice, next: props });
  }, [pushAction]);

  const selectLayer = useCallback((id: string) => {
    setSelectedId(id);
    selectedIdRef.current = id;
    setLayers(ls => ls.map(l => l.id === id ? { ...l, visible: true } : l));
  }, []);

  const addLayer = useCallback(() => {
    const l = makeLayer(`Layer ${layersRef.current.length + 1}`);
    setLayers(ls => [...ls, l]);
    setSelectedId(l.id);
    selectedIdRef.current = l.id;
    pushAction({ type: 'ADD_LAYER', layer: l });
  }, [pushAction]);

  const removeLayer = useCallback((id: string) => {
    const idx   = layersRef.current.findIndex(l => l.id === id);
    const layer = layersRef.current[idx];
    if (!layer) return;
    pushAction({ type: 'REMOVE_LAYER', layer, index: idx });
    if (layersRef.current.length === 1) {
      const fresh = makeLayer('Layer 1');
      setLayers([fresh]);
      setSelectedId(fresh.id);
    } else {
      setLayers(ls => ls.filter(l => l.id !== id));
      if (effectiveSelectedId === id) {
        const next = layersRef.current.find(l => l.id !== id);
        setSelectedId(next?.id ?? null);
      }
    }
  }, [effectiveSelectedId, pushAction]);

  const duplicateLayer = useCallback((id: string) => {
    const src = layersRef.current.find(l => l.id === id);
    if (!src) return;
    const copy: ImageLayer = {
      ...src, id: uid(), name: `${src.name} copy`,
      pixels: src.pixels ? cloneImageData(src.pixels) : null,
    };
    setLayers(ls => [...ls, copy]);
    setSelectedId(copy.id);
    pushAction({ type: 'ADD_LAYER', layer: copy });
  }, [pushAction]);

  const hideAllLayers = useCallback(() => {
    setLayers(ls => ls.map(l => ({ ...l, visible: false })));
  }, []);

  const loadFromImageEl = useCallback((
    imgEl: HTMLImageElement,
    viewBoxCenterX: number, viewBoxCenterY: number, zoom: number
  ) => {
    const sid = selectedIdRef.current;
    if (!sid) return;
    const c = document.createElement('canvas');
    c.width = imgEl.naturalWidth; c.height = imgEl.naturalHeight;
    c.getContext('2d')!.drawImage(imgEl, 0, 0);
    const nextPx = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    const nextUrl = c.toDataURL('image/png');
    const svgLayout = computeImageSvgLayout(c.width, c.height, viewBoxCenterX, viewBoxCenterY, zoom);
    const prev = layersRef.current.find(l => l.id === sid);
    setLayers(ls => ls.map(l => l.id === sid ? { ...l, pixels: nextPx, dataUrl: nextUrl, ...svgLayout, visible: true } : l));
    if (prev) {
      pushAction({ type: 'APPLY_FILTER', layerId: sid, prevPx: prev.pixels, prevUrl: prev.dataUrl, nextPx, nextUrl });
    }
  }, [pushAction]);

  const applyFilter = useCallback((filterFn: (px: ImageData) => ImageData) => {
    const sid = selectedIdRef.current;
    const layer = layersRef.current.find(l => l.id === sid);
    if (!layer?.pixels || !sid) return;
    const prevPx = cloneImageData(layer.pixels);
    const prevUrl = layer.dataUrl;
    const nextPx = filterFn(layer.pixels);
    const nextUrl = pixelsToDataUrl(nextPx);
    setLayers(ls => ls.map(l => l.id === sid ? { ...l, pixels: nextPx, dataUrl: nextUrl } : l));
    pushAction({ type: 'APPLY_FILTER', layerId: sid, prevPx, prevUrl, nextPx, nextUrl });
  }, [pushAction]);

  const exportLayer = useCallback((layer: ImageLayer, format: 'png' | 'jpg') => {
    if (!layer.pixels) return;
    const c = document.createElement('canvas');
    c.width = layer.pixels.width; c.height = layer.pixels.height;
    c.getContext('2d')!.putImageData(layer.pixels, 0, 0);
    const a = document.createElement('a');
    a.href = c.toDataURL(format === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
    a.download = `${layer.name.replace(/\s+/g, '_')}.${format}`;
    a.click();
  }, []);

  return {
    layers,
    setLayers,
    selectedId: effectiveSelectedId,
    selectedLayer,
    undoStack,
    redoStack,
    addLayer,
    removeLayer,
    duplicateLayer,
    selectLayer,
    hideAllLayers,
    updateLayerProps,
    loadFromImageEl,
    applyFilter,
    exportLayer,
    undo,
    redo,
    pushAction,
  };
}

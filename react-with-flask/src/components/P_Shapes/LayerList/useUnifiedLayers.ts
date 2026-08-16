import { useState, useCallback, useRef } from 'react';
import {
  type ImageLayer, uid, cloneImageData, pixelsToDataUrl,
  computeImageSvgLayout,
} from '../PixelImage/useImageLayers';
import { lowestUnusedLabel } from '../../../utils/labelUtils';

// ─── Types ─────────────────────────────────────────────────────────────────

export interface ShapesLayerMeta {
  kind: 'shapes';
  id: string;
  name: string;
  visible: boolean;
  collapsed: boolean;
  color: string | null;  // "r g b" space-separated (0-255), null = no color
  opacity: number;       // 0-1, drives the --layer-opacity CSS var (index.css already reads it
                          // everywhere, e.g. fill-opacity: calc(0.5 * var(--layer-opacity, 1)) --
                          // it was just always hardcoded to 1 with no way to actually change it)
}

export interface ImageLayerEntry extends ImageLayer {
  kind: 'image';
  autoNameBase?: string;
}

export type UnifiedLayer = ShapesLayerMeta | ImageLayerEntry;

type LayerAction =
  | { type: 'ADD';    layer: UnifiedLayer }
  | { type: 'REMOVE'; layer: UnifiedLayer; index: number }
  | { type: 'UPDATE'; layerId: string; prev: Partial<UnifiedLayer>; next: Partial<UnifiedLayer> }
  | { type: 'APPLY_FILTER'; layerId: string; prevPx: ImageData | null; prevUrl: string | null; nextPx: ImageData | null; nextUrl: string | null };

function makeShapesLayer(name: string): ShapesLayerMeta {
  return { kind: 'shapes', id: uid(), name, visible: true, collapsed: false, color: null, opacity: 1 };
}

function makeImageLayer(name: string): ImageLayerEntry {
  return {
    kind: 'image', id: uid(), name, type: 'rgb',
    pixels: null, dataUrl: null,
    svgX: -4500, svgY: -2500, svgW: 9000, svgH: 5000,
    opacity: 1, rotation: 0, visible: true, collapsed: false,
  };
}

// ─── Hook ──────────────────────────────────────────────────────────────────

export function useUnifiedLayers() {
  const defaultShapesLayer = makeShapesLayer('Shapes Layer 1');
  const defaultImageLayer  = makeImageLayer('Image Layer 1');

  const [layers, setLayers] = useState<UnifiedLayer[]>([defaultShapesLayer, defaultImageLayer]);
  const [activeId, setActiveId] = useState<string>(defaultShapesLayer.id);
  const [undoStack, setUndoStack] = useState<LayerAction[]>([]);
  const [redoStack, setRedoStack] = useState<LayerAction[]>([]);
  const layersRef = useRef<UnifiedLayer[]>([]);
  layersRef.current = layers;

  const activeLayer = layers.find(l => l.id === activeId) ?? layers[0];
  const isImageMode = activeLayer?.kind === 'image';

  const allHidden = layers.length > 0 && layers.every(l => !l.visible);

  // ── Undo / Redo ────────────────────────────────────────────────────────

  const pushAction = useCallback((action: LayerAction) => {
    setUndoStack(s => [...(s.length >= 50 ? s.slice(1) : s), action]);
    setRedoStack([]);
  }, []);

  const applyAction = useCallback((action: LayerAction, invert: boolean) => {
    if (action.type === 'APPLY_FILTER') {
      const px  = invert ? action.prevPx  : action.nextPx;
      const url = invert ? action.prevUrl : action.nextUrl;
      setLayers(ls => ls.map(l => l.id === action.layerId && l.kind === 'image'
        ? { ...l, pixels: px, dataUrl: url } : l));
    } else if (action.type === 'ADD') {
      if (invert) setLayers(ls => ls.filter(l => l.id !== action.layer.id));
      else        setLayers(ls => [...ls, action.layer]);
    } else if (action.type === 'REMOVE') {
      if (invert) setLayers(ls => { const n = [...ls]; n.splice(action.index, 0, action.layer); return n; });
      else        setLayers(ls => ls.filter(l => l.id !== action.layer.id));
    } else if (action.type === 'UPDATE') {
      const patch = invert ? action.prev : action.next;
      setLayers(ls => ls.map(l => l.id === action.layerId ? { ...l, ...patch } as UnifiedLayer : l));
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

  // ── Layer CRUD ─────────────────────────────────────────────────────────

  const setActive = useCallback((id: string) => {
    setActiveId(id);
    // auto-show the selected layer
    setLayers(ls => ls.map(l => l.id === id ? { ...l, visible: true } as UnifiedLayer : l));
  }, []);

  const addShapesLayer = useCallback((): string => {
    const n = layersRef.current.filter(l => l.kind === 'shapes').length;
    const layer = makeShapesLayer(`Shapes Layer ${n + 1}`);
    // Insert at top (end of array = foreground)
    setLayers(ls => [...ls, layer]);
    setActiveId(layer.id);
    pushAction({ type: 'ADD', layer });
    return layer.id;
  }, [pushAction]);

  const addImageLayer = useCallback(() => {
    const n = layersRef.current.filter(l => l.kind === 'image').length;
    const layer = makeImageLayer(`Image Layer ${n + 1}`);
    // Insert just above the topmost existing image layer
    setLayers(ls => {
      const topImgIdx = ls.map((l, i) => ({ l, i })).filter(({ l }) => l.kind === 'image').map(({ i }) => i).pop();
      if (topImgIdx === undefined) return [...ls, layer];
      const next = [...ls];
      next.splice(topImgIdx + 1, 0, layer);
      return next;
    });
    setActiveId(layer.id);
    pushAction({ type: 'ADD', layer });
  }, [pushAction]);

  const removeLayer = useCallback((id: string) => {
    const idx = layersRef.current.findIndex(l => l.id === id);
    const layer = layersRef.current[idx];
    if (!layer) return;
    pushAction({ type: 'REMOVE', layer, index: idx });
    if (layersRef.current.length === 1) {
      // Keep at least one shapes layer
      const fresh = makeShapesLayer('Shapes Layer 1');
      setLayers([fresh]);
      setActiveId(fresh.id);
    } else {
      setLayers(ls => ls.filter(l => l.id !== id));
      if (activeId === id) {
        const next = layersRef.current.find(l => l.id !== id);
        if (next) setActiveId(next.id);
      }
    }
  }, [activeId, pushAction]);

  const duplicateLayer = useCallback((id: string) => {
    const src = layersRef.current.find(l => l.id === id);
    if (!src) return;
    let copy: UnifiedLayer;
    if (src.kind === 'image') {
      copy = {
        ...src, id: uid(), name: `${src.name} copy`,
        pixels: src.pixels ? cloneImageData(src.pixels) : null,
        dataUrl: src.dataUrl,
      } as ImageLayerEntry;
    } else {
      copy = { ...src, id: uid(), name: `${src.name} copy` };
    }
    setLayers(ls => [...ls, copy]);
    setActiveId(copy.id);
    pushAction({ type: 'ADD', layer: copy });
  }, [pushAction]);

  const updateLayerProps = useCallback((id: string, props: Partial<UnifiedLayer>) => {
    const prev = layersRef.current.find(l => l.id === id);
    if (!prev) return;
    const prevSlice: Partial<UnifiedLayer> = {};
    for (const k of Object.keys(props) as (keyof UnifiedLayer)[]) {
      (prevSlice as Record<string, unknown>)[k] = prev[k as keyof typeof prev];
    }
    setLayers(ls => ls.map(l => l.id === id ? { ...l, ...props } as UnifiedLayer : l));
    pushAction({ type: 'UPDATE', layerId: id, prev: prevSlice, next: props });
  }, [pushAction]);

  const toggleAllVisibility = useCallback(() => {
    const all = layersRef.current;
    const newVisible = !all.every(l => !l.visible);
    setLayers(ls => ls.map(l => ({ ...l, visible: newVisible }) as UnifiedLayer));
  }, []);

  // ── Image layer operations ─────────────────────────────────────────────

  const loadFromImageEl = useCallback((
    imgEl: HTMLImageElement,
    vbCenterX: number, vbCenterY: number, zoom: number,
    fileName?: string,
    layoutOverride?: { svgX: number; svgY: number; svgW: number; svgH: number }
  ) => {
    const layer = layersRef.current.find(l => l.id === activeId);
    if (!layer || layer.kind !== 'image') return;
    const c = document.createElement('canvas');
    c.width = imgEl.naturalWidth; c.height = imgEl.naturalHeight;
    c.getContext('2d')!.drawImage(imgEl, 0, 0);
    const nextPx = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    const nextUrl = c.toDataURL('image/png');
    const layout = layoutOverride ?? computeImageSvgLayout(c.width, c.height, vbCenterX, vbCenterY, zoom);
    const prevPx = (layer as ImageLayerEntry).pixels;
    const prevUrl = (layer as ImageLayerEntry).dataUrl;

    let namePatch: { name: string; autoNameBase: string } | undefined;
    if (fileName) {
      const base = fileName.replace(/\.[^.]+$/, '');
      const currentName = layer.name;
      const prevAutoBase = (layer as ImageLayerEntry).autoNameBase;
      const isDefaultName = /^Image Layer \d+$/.test(currentName);
      const isPrevAutoName = prevAutoBase != null && (
        currentName === prevAutoBase ||
        new RegExp(`^${prevAutoBase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\d+$`).test(currentName)
      );
      if (isDefaultName || isPrevAutoName) {
        const otherNames = layersRef.current.filter(l => l.id !== activeId).map(l => l.name);
        namePatch = { name: lowestUnusedLabel(base, otherNames), autoNameBase: base };
      }
    }

    setLayers(ls => ls.map(l => l.id === activeId
      ? { ...l, pixels: nextPx, dataUrl: nextUrl, ...layout, visible: true, ...namePatch } as ImageLayerEntry
      : l));
    pushAction({ type: 'APPLY_FILTER', layerId: activeId, prevPx, prevUrl, nextPx, nextUrl });
  }, [activeId, pushAction]);

  const applyFilter = useCallback((filterFn: (px: ImageData) => ImageData) => {
    const layer = layersRef.current.find(l => l.id === activeId) as ImageLayerEntry | undefined;
    if (!layer?.pixels) return;
    const prevPx = cloneImageData(layer.pixels);
    const prevUrl = layer.dataUrl;
    const nextPx = filterFn(layer.pixels);
    const nextUrl = pixelsToDataUrl(nextPx);
    setLayers(ls => ls.map(l => l.id === activeId
      ? { ...l, pixels: nextPx, dataUrl: nextUrl } as ImageLayerEntry : l));
    pushAction({ type: 'APPLY_FILTER', layerId: activeId, prevPx, prevUrl, nextPx, nextUrl });
  }, [activeId, pushAction]);

  const exportLayer = useCallback((layer: UnifiedLayer, format: 'png' | 'jpg') => {
    if (layer.kind !== 'image' || !layer.pixels) return;
    const c = document.createElement('canvas');
    c.width = layer.pixels.width; c.height = layer.pixels.height;
    c.getContext('2d')!.putImageData(layer.pixels, 0, 0);
    const a = document.createElement('a');
    a.href = c.toDataURL(format === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
    a.download = `${layer.name.replace(/\s+/g, '_')}.${format}`;
    a.click();
  }, []);

  // Roadmap 1.5: combine every visible image layer — in their current order (back to front,
  // matching SvgImageLayers' render order) and opacity — into one exported image. The output
  // canvas is sized to the envelope (union bounding box) of all included layers; regions no
  // layer covers stay empty (transparent for PNG; JPEG has no alpha, so those areas come out
  // white there — the one place format changes the result).
  const exportCombinedLayers = useCallback(async (format: 'png' | 'jpg') => {
    const imageLayers = layersRef.current.filter(
      (l): l is ImageLayerEntry => l.kind === 'image' && l.visible && !!l.dataUrl
    );
    if (imageLayers.length === 0) return;

    const minX = Math.min(...imageLayers.map(l => l.svgX));
    const minY = Math.min(...imageLayers.map(l => l.svgY));
    const maxX = Math.max(...imageLayers.map(l => l.svgX + l.svgW));
    const maxY = Math.max(...imageLayers.map(l => l.svgY + l.svgH));
    const envelopeW = maxX - minX, envelopeH = maxY - minY;
    if (envelopeW <= 0 || envelopeH <= 0) return;

    // Highest pixel-density layer sets the output scale, so no layer loses detail.
    const scale = Math.max(...imageLayers.map(l =>
      l.pixels ? Math.max(l.pixels.width / l.svgW, l.pixels.height / l.svgH) : 1
    ));

    const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
    const loaded = await Promise.all(imageLayers.map(l => loadImage(l.dataUrl!)));

    const c = document.createElement('canvas');
    c.width = Math.round(envelopeW * scale);
    c.height = Math.round(envelopeH * scale);
    const ctx = c.getContext('2d')!;
    if (format === 'jpg') {
      // No transparency in JPEG — fill uncovered space white instead of leaving it black.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    imageLayers.forEach((layer, i) => {
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(
        loaded[i],
        (layer.svgX - minX) * scale, (layer.svgY - minY) * scale,
        layer.svgW * scale, layer.svgH * scale
      );
    });
    ctx.globalAlpha = 1;

    const a = document.createElement('a');
    a.href = c.toDataURL(format === 'jpg' ? 'image/jpeg' : 'image/png', 0.95);
    a.download = `combined_layers.${format}`;
    a.click();
  }, []);

  const activeImageLayer = isImageMode ? (activeLayer as ImageLayerEntry) : null;

  return {
    layers,
    setLayers,
    activeId,
    activeLayer,
    activeImageLayer,
    isImageMode,
    allHidden,
    undoStack,
    redoStack,
    setActive,
    addShapesLayer,
    addImageLayer,
    removeLayer,
    duplicateLayer,
    updateLayerProps,
    toggleAllVisibility,
    loadFromImageEl,
    applyFilter,
    exportLayer,
    exportCombinedLayers,
    undo,
    redo,
    pushAction,
  };
}

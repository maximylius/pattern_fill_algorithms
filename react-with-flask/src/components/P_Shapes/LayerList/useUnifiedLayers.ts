import { useState, useCallback, useRef } from 'react';
import {
  type ImageLayer, uid, cloneImageData, pixelsToDataUrl,
  computeImageSvgLayout, makeDetailMapParamState, makeDefaultDetailMapRanges,
} from '../PixelImage/useImageLayers';
import { lowestUnusedLabel } from '../../../utils/labelUtils';
import type { FontBaseMetrics, GlyphData, GlyphTransformParams, PairRule, FontStyleFallback } from '../../../types';
import { makeDefaultTransformParams, makeDefaultStyleFallback } from '../../../types';

// ─── Types ─────────────────────────────────────────────────────────────────

/** Per-category layer color mode, resolved in `useLayerColorPriorityResolution.ts`:
 *    - 'off':      layer contributes no color; the shape's own color/type default applies.
 *    - 'default':  layer color only wins if the shape has no more specific color (groupRule/individual).
 *    - 'enforced': layer color always wins.
 *  Fill and edge are independent. `groupRule` only ever applies to FILL, never edge. */
export type ColorMode = 'off' | 'default' | 'enforced';

export interface ShapesLayerMeta {
  kind: 'shapes';
  id: string;
  name: string;
  visible: boolean;
  collapsed: boolean;
  color: string | null;  // "r g b" (0-255); remembered even while fillColorMode is 'off'
  opacity: number;       // 0-1, drives the --layer-opacity CSS var
  /** Border/edge color, "r g b"; remembered across edgeColorMode 'off'. */
  edgeColor?: string | null;
  /** Unset means 'default' if `color` is set, else 'off' (legacy layers). */
  fillColorMode?: ColorMode;
  /** Independent of `fillColorMode`; same unset rule. */
  edgeColorMode?: ColorMode;
  /** Background rect behind this layer's shapes (see useShapesLayerGroups.ts), "r g b". */
  backgroundColor?: string | null;
  /** Separate from `backgroundColor` so toggling off keeps the picked color. Unset means
   *  `backgroundColor != null` (legacy layers). */
  backgroundColorEnabled?: boolean;
  /** Per-layer border toggle (borders can misrepresent precision for laser cutting). Unset means true. */
  showBorders?: boolean;
}

export interface ImageLayerEntry extends ImageLayer {
  kind: 'image';
  autoNameBase?: string;
}

// Font Creator layer (see FONT_CREATOR.md). Glyph cells are NOT plain shapes on this layer's own
// shapesPerLayer entry: each glyph variant is a ChainNodeData whose leaves can reference shapes on
// other layers. `linkedInputLayerIds` are saved whole-layer with the font.
export interface FontLayerMeta {
  kind: 'font';
  id: string;
  name: string;
  visible: boolean;
  collapsed: boolean;
  linkedInputLayerIds: string[];
  baseFont: FontBaseMetrics | null;
  watermarks: Record<number, import('../../../types').ShapeRings | null>;
  /** Base font's advance width per glyph (font units); drives FontGrid.tsx's glyph-width guides. */
  advanceWidths: Record<number, number>;
  globalParameters: GlyphTransformParams;
  styleFallback: FontStyleFallback;
  randomSeed: number;
  pairRules: Record<string, PairRule>;
  glyphs: Record<number, GlyphData>;
  selectedUnicode: number | null;
}

// Height Map / Distortion Layer (ROADMAP_HEIGHTMAPS.md). Renders on the main canvas as an `<image>`
// of its composited preview PNG at `bounds` (`SvgHeightMapLayers.tsx`); shapes don't consume the
// height field yet.
export interface HeightMapLayerMeta {
  kind: 'height-map';
  id: string;
  name: string;
  visible: boolean;
  collapsed: boolean;
  /** The editor's draft shape, NOT the backend wire spec (kept lossless); converted only before a preview fetch. */
  layers: import('../FloatingPanels/HeightMapLabPanel').LayerDraft[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  /** How overlapping layers combine: 'override' = topmost wins; others blend all covering layers
   *  (see `sample_height_field` in height_layer.py). Sent to `/api/height-layers/preview`. */
  blendMode?: 'override' | 'max' | 'min' | 'add';
  /** Last `/api/height-layers/preview` PNG (data URL). Only HeightMapLabPanel fetches it and pushes
   *  it here; the canvas renders it with no fetch of its own. Null until the first success. */
  previewImage?: string | null;
}

export type UnifiedLayer = ShapesLayerMeta | ImageLayerEntry | FontLayerMeta | HeightMapLayerMeta;

type LayerAction =
  | { type: 'ADD';    layer: UnifiedLayer }
  | { type: 'REMOVE'; layer: UnifiedLayer; index: number }
  | { type: 'UPDATE'; layerId: string; prev: Partial<UnifiedLayer>; next: Partial<UnifiedLayer> }
  | { type: 'APPLY_FILTER'; layerId: string; prevPx: ImageData | null; prevUrl: string | null; nextPx: ImageData | null; nextUrl: string | null };

function makeShapesLayer(name: string, id?: string): ShapesLayerMeta {
  // New layers start semi-transparent (0.7) via the user-adjustable --layer-opacity knob.
  return { kind: 'shapes', id: id ?? uid(), name, visible: true, collapsed: false, color: null, opacity: 0.7, edgeColor: '0 0 0', edgeColorMode: 'default' };
}

function makeFontLayer(name: string, id?: string): FontLayerMeta {
  return {
    kind: 'font', id: id ?? uid(), name, visible: true, collapsed: false,
    linkedInputLayerIds: [], baseFont: null, watermarks: {}, advanceWidths: {},
    globalParameters: makeDefaultTransformParams(), styleFallback: makeDefaultStyleFallback(), randomSeed: 1,
    pairRules: {}, glyphs: {}, selectedUnicode: null,
  };
}

function makeHeightMapLayer(name: string, id?: string): HeightMapLayerMeta {
  return {
    kind: 'height-map', id: id ?? uid(), name, visible: true, collapsed: false,
    // Huge but finite: bounds double as the sampling extent (see SvgHeightMapLayers.tsx).
    layers: [], bounds: { minX: -200000, minY: -200000, maxX: 200000, maxY: 200000 }, previewImage: null,
    blendMode: 'override',
  };
}

function makeImageLayer(name: string, id?: string): ImageLayerEntry {
  return {
    kind: 'image', id: id ?? uid(), name, type: 'rgb',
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
  const isFontMode = activeLayer?.kind === 'font';
  const isHeightMapMode = activeLayer?.kind === 'height-map';

  // "Isolated": all layers but the active one hidden (solo).
  const othersHidden = layers.length > 1 && layers.every(l => (l.id === activeId ? l.visible : !l.visible));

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

  // `explicitId` lets project restore reuse the persisted layer id. A fresh id on reopen made the
  // next save's stale-layer reconciliation soft-delete the original layer and its shapes.
  const addShapesLayer = useCallback((explicitId?: string): string => {
    const n = layersRef.current.filter(l => l.kind === 'shapes').length;
    const layer = makeShapesLayer(`Shapes Layer ${n + 1}`, explicitId);
    // Insert at top (end of array = foreground)
    setLayers(ls => [...ls, layer]);
    setActiveId(layer.id);
    pushAction({ type: 'ADD', layer });
    return layer.id;
  }, [pushAction]);

  const addImageLayer = useCallback((explicitId?: string): string => {
    const n = layersRef.current.filter(l => l.kind === 'image').length;
    const layer = makeImageLayer(`Image Layer ${n + 1}`, explicitId);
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
    return layer.id;
  }, [pushAction]);

  const addFontLayer = useCallback((explicitId?: string): string => {
    const n = layersRef.current.filter(l => l.kind === 'font').length;
    const layer = makeFontLayer(`Font Layer ${n + 1}`, explicitId);
    setLayers(ls => [...ls, layer]);
    setActiveId(layer.id);
    pushAction({ type: 'ADD', layer });
    return layer.id;
  }, [pushAction]);

  const addHeightMapLayer = useCallback((explicitId?: string): string => {
    const n = layersRef.current.filter(l => l.kind === 'height-map').length;
    const layer = makeHeightMapLayer(`Height Map Layer ${n + 1}`, explicitId);
    setLayers(ls => [...ls, layer]);
    setActiveId(layer.id);
    pushAction({ type: 'ADD', layer });
    return layer.id;
  }, [pushAction]);

  const removeLayer = useCallback((id: string) => {
    // Derive idx/layer/next from the live `ls` in the updater, not layersRef (refreshed only on
    // render): a same-tick add-then-remove would see a stale length and hit "keep at least one",
    // collapsing the layer list to a placeholder. Results go through `outcomeRef` because StrictMode
    // double-invokes updaters and pushAction/setActiveId must fire exactly once.
    type Outcome = { layer: UnifiedLayer; index: number; replacedWithFresh?: UnifiedLayer; nextActiveId?: string };
    const outcomeRef: { current: Outcome | null } = { current: null };
    setLayers(ls => {
      const idx = ls.findIndex(l => l.id === id);
      const layer = ls[idx];
      if (!layer) return ls;
      if (ls.length === 1) {
        // Keep at least one shapes layer
        const fresh = makeShapesLayer('Shapes Layer 1');
        outcomeRef.current = { layer, index: idx, replacedWithFresh: fresh };
        return [fresh];
      }
      const next = ls.filter(l => l.id !== id);
      outcomeRef.current = { layer, index: idx, nextActiveId: activeId === id ? next.find(l => l.id !== id)?.id : undefined };
      return next;
    });
    const outcome = outcomeRef.current;
    if (!outcome) return;
    pushAction({ type: 'REMOVE', layer: outcome.layer, index: outcome.index });
    if (outcome.replacedWithFresh) setActiveId(outcome.replacedWithFresh.id);
    else if (outcome.nextActiveId) setActiveId(outcome.nextActiveId);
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
    // layersRef is refreshed only on render, so a same-tick add-then-update has no `prev` yet. Don't
    // bail on that (it dropped the saved layer name on reopen); the setLayers updater sees live state,
    // so only the undo snapshot needs the fallback.
    const prev = layersRef.current.find(l => l.id === id);
    const prevSlice: Partial<UnifiedLayer> = {};
    if (prev) {
      for (const k of Object.keys(props) as (keyof UnifiedLayer)[]) {
        (prevSlice as Record<string, unknown>)[k] = prev[k as keyof typeof prev];
      }
    }
    setLayers(ls => ls.map(l => l.id === id ? { ...l, ...props } as UnifiedLayer : l));
    pushAction({ type: 'UPDATE', layerId: id, prev: prevSlice, next: props });
  }, [pushAction]);

  // Drag pattern (SvgImageLayers.tsx): capture pre-drag props at start, call `updateLayerPropsLive`
  // (no undo entry) per tick, then `commitLayerPropsChange(id, startProps, finalProps)` once at end.
  // The commit takes an explicit prev/next because current state is already the live value.
  const updateLayerPropsLive = useCallback((id: string, props: Partial<UnifiedLayer>) => {
    setLayers(ls => ls.map(l => l.id === id ? { ...l, ...props } as UnifiedLayer : l));
  }, []);
  const commitLayerPropsChange = useCallback((id: string, prev: Partial<UnifiedLayer>, next: Partial<UnifiedLayer>) => {
    pushAction({ type: 'UPDATE', layerId: id, prev, next });
  }, [pushAction]);

  const toggleAllVisibility = useCallback(() => {
    const all = layersRef.current;
    if (all.length <= 1) return;
    const isolated = all.every(l => (l.id === activeId ? l.visible : !l.visible));
    setLayers(ls => ls.map(l => ({ ...l, visible: isolated ? true : l.id === activeId }) as UnifiedLayer));
  }, [activeId]);

  // ── Image layer operations ─────────────────────────────────────────────

  const loadFromImageEl = useCallback((
    imgEl: HTMLImageElement,
    vbCenterX: number, vbCenterY: number, zoom: number,
    fileName?: string,
    layoutOverride?: { svgX: number; svgY: number; svgW: number; svgH: number },
    /** The image layer that receives the image (default: the active one). */
    targetLayerId?: string,
  ) => {
    const targetId = targetLayerId ?? activeId;
    const layer = layersRef.current.find(l => l.id === targetId);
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
        const otherNames = layersRef.current.filter(l => l.id !== targetId).map(l => l.name);
        namePatch = { name: lowestUnusedLabel(base, otherNames), autoNameBase: base };
      }
    }

    setLayers(ls => ls.map(l => l.id === targetId
      ? { ...l, pixels: nextPx, dataUrl: nextUrl, ...layout, visible: true, ...namePatch } as ImageLayerEntry
      : l));
    pushAction({ type: 'APPLY_FILTER', layerId: targetId, prevPx, prevUrl, nextPx, nextUrl });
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

  const exportLayer = useCallback(async (layer: UnifiedLayer, format: 'png' | 'jpg', fileName?: string) => {
    if (layer.kind !== 'image' || !layer.pixels) return;
    const c = document.createElement('canvas');
    c.width = layer.pixels.width; c.height = layer.pixels.height;
    c.getContext('2d')!.putImageData(layer.pixels, 0, 0);
    const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
    const name = `${(fileName || layer.name).replace(/\s+/g, '_')}.${format}`;

    // Prefer the File System Access API save dialog; fall back to <a download> (Firefox/Safari).
    const picker = (window as unknown as {
      showSaveFilePicker?: (opts: unknown) => Promise<{ createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }> }>
    }).showSaveFilePicker;
    if (picker) {
      try {
        const handle = await picker({
          suggestedName: name,
          types: [{ description: format.toUpperCase(), accept: { [mime]: [`.${format}`] } }],
        });
        const blob: Blob = await new Promise(resolve => c.toBlob(b => resolve(b!), mime, 0.95));
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        return;
      } catch (err) {
        // AbortError = user cancelled the picker -- not a failure, just don't fall through to
        // the download-link path (which would otherwise save anyway despite the cancel).
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = c.toDataURL(mime, 0.95);
    a.download = name;
    a.click();
  }, []);

  // Combines visible image layers (back to front, with opacity) onto a canvas sized to their union
  // bounding box. Uncovered areas are transparent for PNG, white for JPEG.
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
  const activeFontLayer = isFontMode ? (activeLayer as FontLayerMeta) : null;
  const activeHeightMapLayer = isHeightMapMode ? (activeLayer as HeightMapLayerMeta) : null;

  return {
    layers,
    setLayers,
    activeId,
    activeLayer,
    activeImageLayer,
    activeFontLayer,
    activeHeightMapLayer,
    isImageMode,
    isHeightMapMode,
    isFontMode,
    othersHidden,
    undoStack,
    redoStack,
    setActive,
    addShapesLayer,
    addImageLayer,
    addFontLayer,
    addHeightMapLayer,
    removeLayer,
    duplicateLayer,
    updateLayerProps,
    updateLayerPropsLive,
    commitLayerPropsChange,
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

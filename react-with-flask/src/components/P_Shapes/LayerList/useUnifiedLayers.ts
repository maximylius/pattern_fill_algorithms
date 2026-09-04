import { useState, useCallback, useRef } from 'react';
import {
  type ImageLayer, uid, cloneImageData, pixelsToDataUrl,
  computeImageSvgLayout, makeDetailMapParamState, makeDefaultDetailMapRanges,
} from '../PixelImage/useImageLayers';
import { lowestUnusedLabel } from '../../../utils/labelUtils';
import type { FontBaseMetrics, GlyphData, GlyphTransformParams, PairRule, FontStyleFallback } from '../../../types';
import { makeDefaultTransformParams, makeDefaultStyleFallback } from '../../../types';

// ─── Types ─────────────────────────────────────────────────────────────────

/** ROADMAP 45: the four competing color sources for a shape in a shapes layer, most-specific
 *  first in the default order -- 'groupRule' (the shape's OWN per-group-key resolved color, from
 *  a Phase-5 `groupColorRule`/`resolvedColors` pair, see types.ts), 'individual' (the shape's own
 *  plain `styleOverride.color`/`edgecolor`), 'layer' (this layer's `color`/`edgeColor`), 'type'
 *  (the shape-type default from index.css -- always has a value, the final fallback). */
export type ColorSource = 'groupRule' | 'individual' | 'layer' | 'type';

export const DEFAULT_COLOR_PRIORITY: ColorSource[] = ['groupRule', 'individual', 'layer', 'type'];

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
  /** ROADMAP 45: layer-level border/edge color, parallel to `color` (the layer's face color) --
   *  same "r g b" format, null = no edge color set for this layer. */
  edgeColor?: string | null;
  /** ROADMAP 45: ordered list of `ColorSource`s -- the first source (front to back) that actually
   *  has a value for a given shape wins. Unset means `DEFAULT_COLOR_PRIORITY`, which replicates
   *  the pre-existing fixed 3-way 'individual' behavior exactly (groupRule was a brand-new
   *  4th source added after that 3-way enum existed, so putting it first changes nothing for any
   *  shape that doesn't have one; individual -> layer -> type after it matches the old default
   *  fallback chain verbatim). Resolved in P_Shapes.tsx's layer-color-priority effect and
   *  useShapesLayerGroups.ts. */
  colorPriority?: ColorSource[];
  /** ROADMAP 45: layer-level background fill, rendered as a rect behind this layer's shapes
   *  (see useShapesLayerGroups.ts's group-creation effect). Same "r g b" format as `color`;
   *  null/unset = no background (transparent, current/existing behavior). */
  backgroundColor?: string | null;
}

export interface ImageLayerEntry extends ImageLayer {
  kind: 'image';
  autoNameBase?: string;
}

// Font Creator layer -- see FONT_CREATOR.md and types.ts's "Font Creator data model" section.
// A font layer's glyph cells are NOT plain shapes on this layer's own shapesPerLayer entry;
// each glyph holds `variants`, each variant a ChainNodeData composition whose leaves can
// reference shapes on any OTHER layer (existing cross-layer leaf-id resolution in
// shapeModule.ts already supports this). `linkedInputLayerIds` are the layers whose shapes are
// considered part of this font when saving (whole-layer scope, not just referenced leaves --
// "what's linked is what's saved").
export interface FontLayerMeta {
  kind: 'font';
  id: string;
  name: string;
  visible: boolean;
  collapsed: boolean;
  linkedInputLayerIds: string[];
  baseFont: FontBaseMetrics | null;
  watermarks: Record<number, import('../../../types').ShapeRings | null>;
  /** Base font's own advance width per glyph (font units) -- drives the vertical "glyph width"
   *  guide lines in FontGrid.tsx, the horizontal-axis counterpart to baseline/x-height/etc. */
  advanceWidths: Record<number, number>;
  globalParameters: GlyphTransformParams;
  styleFallback: FontStyleFallback;
  randomSeed: number;
  pairRules: Record<string, PairRule>;
  glyphs: Record<number, GlyphData>;
  selectedUnicode: number | null;
}

export type UnifiedLayer = ShapesLayerMeta | ImageLayerEntry | FontLayerMeta;

type LayerAction =
  | { type: 'ADD';    layer: UnifiedLayer }
  | { type: 'REMOVE'; layer: UnifiedLayer; index: number }
  | { type: 'UPDATE'; layerId: string; prev: Partial<UnifiedLayer>; next: Partial<UnifiedLayer> }
  | { type: 'APPLY_FILTER'; layerId: string; prevPx: ImageData | null; prevUrl: string | null; nextPx: ImageData | null; nextUrl: string | null };

function makeShapesLayer(name: string): ShapesLayerMeta {
  return { kind: 'shapes', id: uid(), name, visible: true, collapsed: false, color: null, opacity: 1 };
}

function makeFontLayer(name: string): FontLayerMeta {
  return {
    kind: 'font', id: uid(), name, visible: true, collapsed: false,
    linkedInputLayerIds: [], baseFont: null, watermarks: {}, advanceWidths: {},
    globalParameters: makeDefaultTransformParams(), styleFallback: makeDefaultStyleFallback(), randomSeed: 1,
    pairRules: {}, glyphs: {}, selectedUnicode: null,
  };
}

function makeImageLayer(name: string): ImageLayerEntry {
  return {
    kind: 'image', id: uid(), name, type: 'rgb',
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

  // "Isolated" (all layers but the active one hidden) -- replaces the old plain hide-ALL toggle,
  // which hid the active layer too and so was indistinguishable from just closing the tab; this
  // is a genuinely useful "solo" state instead. See ROADMAP 1.10.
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

  const addShapesLayer = useCallback((): string => {
    const n = layersRef.current.filter(l => l.kind === 'shapes').length;
    const layer = makeShapesLayer(`Shapes Layer ${n + 1}`);
    // Insert at top (end of array = foreground)
    setLayers(ls => [...ls, layer]);
    setActiveId(layer.id);
    pushAction({ type: 'ADD', layer });
    return layer.id;
  }, [pushAction]);

  const addImageLayer = useCallback((): string => {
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
    return layer.id;
  }, [pushAction]);

  const addFontLayer = useCallback((): string => {
    const n = layersRef.current.filter(l => l.kind === 'font').length;
    const layer = makeFontLayer(`Font Layer ${n + 1}`);
    setLayers(ls => [...ls, layer]);
    setActiveId(layer.id);
    pushAction({ type: 'ADD', layer });
    return layer.id;
  }, [pushAction]);

  const removeLayer = useCallback((id: string) => {
    // idx/layer/next are DERIVED inside the `setLayers` functional updater, against the LIVE
    // `ls` the updater receives, not `layersRef.current` -- that ref is only refreshed on
    // re-render, so a caller that removes a layer in the same synchronous tick as an add/rename
    // (e.g. openProjectFromBackend clearing the reset's placeholder layer right after adding the
    // project's real ones, no render in between) would otherwise see a stale, pre-batch length/
    // index and could wrongly hit the "keep at least one" branch, replacing the whole real layer
    // list with a single fresh placeholder (confirmed live: a reopened 2-layer project collapsed
    // to 1 layer named "Shapes Layer 1"). The derivation is written into `outcome` (outer-scoped,
    // read right after) rather than calling pushAction/setActiveId from inside the updater itself
    // -- React StrictMode double-invokes updater functions in dev, and those two are real side
    // effects that must fire exactly once, not read-only derivation.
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
    // Reads layersRef.current only for the undo-action's "prev" snapshot -- that ref is a plain
    // `layersRef.current = layers` mirror updated on RE-RENDER, so a caller that adds a layer and
    // immediately updates its props in the same synchronous tick (e.g. openProjectFromBackend's
    // uniAddShapesLayer() -> uniUpdateLayerProps() pair, with no render in between) sees a STALE
    // ref that doesn't have the just-added layer yet. Previously this bailed out entirely
    // (`if (!prev) return`), silently dropping the update -- confirmed live: a reopened project's
    // layer kept its auto-generated "Shapes Layer N" name instead of the saved one. The actual
    // state write below goes through the `setLayers` functional updater, which always sees the
    // live `ls`, so only the undo-snapshot needs the fallback, not the update itself.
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

  // ROADMAP: "dragging a bbox handle on the image creates many individual undo/redo actions --
  // they should collapse to a single action for the whole drag." `updateLayerProps` above pushes
  // one undo entry per CALL, which was fine for single-shot updates but wrong for a drag calling
  // it on every mousemove tick (resize/rotate/skew/move in `SvgImageLayers.tsx`). Split into two:
  // `updateLayerPropsLive` (state only, no undo entry -- call on every drag tick) and
  // `commitLayerPropsChange` (pushes exactly ONE undo entry with an EXPLICIT prev/next pair, not
  // auto-diffed from current state -- current state is already the drag's live-updated value by
  // the time a caller commits, so diffing against it would produce a no-op prev==next entry).
  // Callers: capture the true pre-drag props at drag START, call `updateLayerPropsLive` during the
  // drag, then `commitLayerPropsChange(id, capturedStartProps, finalProps)` once at drag END.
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

  const exportLayer = useCallback(async (layer: UnifiedLayer, format: 'png' | 'jpg', fileName?: string) => {
    if (layer.kind !== 'image' || !layer.pixels) return;
    const c = document.createElement('canvas');
    c.width = layer.pixels.width; c.height = layer.pixels.height;
    c.getContext('2d')!.putImageData(layer.pixels, 0, 0);
    const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
    const name = `${(fileName || layer.name).replace(/\s+/g, '_')}.${format}`;

    // ROADMAP 1.1 "Save As" -- prefer the File System Access API's native save dialog (lets the
    // user actually pick a folder, not just always land in Downloads), falling back to a plain
    // <a download> link on browsers that don't support it (Firefox/Safari as of this writing).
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
  const activeFontLayer = isFontMode ? (activeLayer as FontLayerMeta) : null;

  return {
    layers,
    setLayers,
    activeId,
    activeLayer,
    activeImageLayer,
    activeFontLayer,
    isImageMode,
    isFontMode,
    othersHidden,
    undoStack,
    redoStack,
    setActive,
    addShapesLayer,
    addImageLayer,
    addFontLayer,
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

import { PanelChoice } from '../GlassForm/PanelChoice';
import { useEffect } from 'react';
import { Form } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
import type { ImageLayer, DetailMapParamState } from './useImageLayers';
import { makeDetailMapParamState } from './useImageLayers';
import { useEditorStore } from '../../../stores/editorStore';
import { JoystickSlider } from '../utils/JoystickSlider';

interface Props {
  selectedLayer: ImageLayer | null;
  onUpdateLayerProps: (id: string, props: Partial<ImageLayer>) => void;
}

const PARAM_FIELD = {
  blur: 'detailMapBlur',
  minArea: 'detailMapMinArea',
  simplify: 'detailMapSimplify',
} as const;

const PARAM_TABS: { key: 'overall' | 'blur' | 'minArea' | 'simplify'; label: string }[] = [
  { key: 'overall', label: 'Overall' },
  { key: 'blur', label: 'Blur' },
  { key: 'minArea', label: 'Min Area' },
  { key: 'simplify', label: 'Simplify' },
];

/** ROADMAP: "Detail Map" -- paintable per-pixel detail/smoothness maps + their drawing tools. A
 *  grayscale map at the source image's own pixel resolution (128 = neutral, <128 = "more
 *  detail", >128 = "more smooth") that Extract Stencil Layers reads to locally vary its pipeline
 *  parameters (see `PipelineConfig.detail_maps` / `_apply_detail_map_to_blur` /
 *  `_apply_detail_map_to_simplification` in infer_stencil_layers_new.py).
 *
 *  ROADMAP "multi-parameter detail maps": one overall/default map plus one independently
 *  paintable map per pipeline parameter (blur radius, min-area threshold, simplification
 *  tolerance). A parameter map stays "synced" to the overall map (no independent pixel buffer,
 *  see `ImageLayer.detailMapBlur`'s own doc comment) until the user's first stroke on it
 *  specifically -- that divergence happens automatically in `DetailMapCanvasOverlay.tsx`, this
 *  panel only needs an explicit "Re-sync" control to go the other way (discard the divergence and
 *  go back to tracking the overall map). `num_colors` deliberately has no map here -- it's a
 *  global K-means parameter, not something a per-pixel map can meaningfully drive.
 *
 *  Per-parameter min/default/max effect-range sliders do NOT live here (moved out per your
 *  correction: "the sliders should not be hidden under detail map tabs but visible up top") --
 *  they're in `ImageServicesPanel.tsx`'s always-visible Extract Stencil settings, right alongside
 *  each parameter's own plain "no map" value, since Min Area used to have two separate,
 *  differently-unitted controls in two different places and that was the actual problem.
 *
 *  Brush controls only -- the actual painting happens directly on the main drawing-area canvas,
 *  over the real image (`DetailMapCanvasOverlay.tsx`, toggled on via "Paint on Canvas" below),
 *  per your correction: painting on a small side-preview instead of the real picture wasn't what
 *  you wanted. Brush settings + the paint-mode flag + which map is being edited live in
 *  `editorStore` (not local state) since three unrelated components need them: this panel, the
 *  canvas overlay, and the interaction code that disables panning/image-drag/resize while painting.
 *
 *  `brush.size` is a RADIUS in real IMAGE-PIXEL units (not SVG world units, and not a diameter) --
 *  min 1, max half the image's longer side.
 *
 *  Not persisted to a named `{project}{imagelayer}_ds_map.jpg` file on disk (this app has no
 *  per-project file-storage convention yet to plug into -- everything else is DB/base64-based) --
 *  kept in React state / sent to the backend per-request instead. A natural "fine-tune afterwards"
 *  item once this core loop is confirmed useful. */
export default function DetailMapPanel({ selectedLayer, onUpdateLayerProps }: Props) {
  const isPainting = useEditorStore(s => s.isPaintingDetailMap);
  const setIsPainting = useEditorStore(s => s.setIsPaintingDetailMap);
  const brush = useEditorStore(s => s.detailMapBrush);
  const setBrush = useEditorStore(s => s.setDetailMapBrush);
  const activeParam = useEditorStore(s => s.detailMapActiveParam);
  const setActiveParam = useEditorStore(s => s.setDetailMapActiveParam);

  const naturalW = selectedLayer?.pixels?.width ?? 0;
  const naturalH = selectedLayer?.pixels?.height ?? 0;
  const maxRadius = Math.max(1, Math.max(naturalW, naturalH) / 2);

  // Clamp into the current image's valid range whenever the selected layer (or its size) changes
  // -- a brush radius sized for a big image would otherwise stay silently out-of-range (and get
  // internally clamped to whatever the slider's own max is) after switching to a small one.
  useEffect(() => {
    if (!naturalW || !naturalH) return;
    if (brush.size > maxRadius) setBrush({ size: maxRadius });
    else if (brush.size < 1) setBrush({ size: 1 });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-clamp on image identity/size change, not every brush.size edit
  }, [naturalW, naturalH]);

  if (!selectedLayer || !selectedLayer.pixels) return null;

  const paramState: DetailMapParamState | null =
    activeParam === 'overall' ? null : selectedLayer[PARAM_FIELD[activeParam]];
  const isDiverged = !!paramState && !paramState.synced;

  const resetActiveMap = () => {
    if (activeParam === 'overall') {
      onUpdateLayerProps(selectedLayer.id, { detailMapOverall: null });
    } else {
      onUpdateLayerProps(selectedLayer.id, { [PARAM_FIELD[activeParam]]: makeDetailMapParamState() });
    }
  };

  return (
    <div className="mt-1">
      <div className="mb-1">
        <PanelChoice value={activeParam} onChange={setActiveParam}
          options={PARAM_TABS.map(t => ({
            value: t.key, title: t.label,
            label: <>{t.label}{t.key !== 'overall' && !selectedLayer[PARAM_FIELD[t.key]].synced && ' *'}</>,
          }))} />
      </div>
      {activeParam !== 'overall' && (
        <div className="mb-1" style={{ fontSize: '0.62rem', color: isDiverged ? '#b45309' : '#888' }}>
          {isDiverged
            ? 'Painted independently of the overall map.'
            : 'Synced to the overall map -- painting here will diverge it.'}
          {isDiverged && (
            <GlassButton size="sm" variant="link" style={{ fontSize: '0.62rem', padding: '0 0 0 6px' }}
              onClick={() => onUpdateLayerProps(selectedLayer.id, { [PARAM_FIELD[activeParam]]: makeDetailMapParamState() })}>
              Re-sync
            </GlassButton>
          )}
        </div>
      )}
      <div className="d-flex align-items-center gap-2 mb-1">
        <Form.Check type="switch" id="detail-map-visible"
          checked={selectedLayer.detailMapVisible}
          onChange={e => onUpdateLayerProps(selectedLayer.id, { detailMapVisible: e.target.checked })}
          label={<span style={{ fontSize: '0.7rem' }}>Show overlay</span>} />
        <GlassButton size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem', padding: '1px 6px', marginLeft: 'auto' }}
          onClick={resetActiveMap}>
          Reset {PARAM_TABS.find(t => t.key === activeParam)!.label}
        </GlassButton>
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Opacity</span>
        <Form.Range min={0} max={1} step={0.05}
          value={selectedLayer.detailMapOpacity ?? 0.5}
          onChange={e => onUpdateLayerProps(selectedLayer.id, { detailMapOpacity: Number(e.target.value) })}
          style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
          {Math.round((selectedLayer.detailMapOpacity ?? 0.5) * 100)}%
        </span>
      </div>
      <GlassButton
        size="sm"
        variant={isPainting ? 'primary' : 'outline-secondary'}
        className="w-100 mb-2"
        style={{ fontSize: '0.72rem' }}
        onClick={() => setIsPainting(!isPainting)}>
        {isPainting ? 'Stop Painting' : 'Paint on Canvas'}
      </GlassButton>
      {isPainting && (
        <div className="mb-1" style={{ fontSize: '0.62rem', color: '#0d6efd' }}>
          Painting on the real image on the main canvas — panning and image drag/resize/rotate are
          disabled until you stop.
        </div>
      )}
      <div className="mb-1">
        <JoystickSlider
          inline
          size="sm"
          label="Size"
          unit="px"
          value={brush.size}
          min={1}
          max={maxRadius}
          onChange={v => setBrush({ size: v })}
        />
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Fade</span>
        <Form.Range min={0} max={1} step={0.05} value={brush.fade} onChange={e => setBrush({ fade: Number(e.target.value) })} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{Math.round(brush.fade * 100)}%</span>
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Intensity</span>
        <Form.Range min={0.05} max={1} step={0.05} value={brush.intensity} onChange={e => setBrush({ intensity: Number(e.target.value) })} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{Math.round(brush.intensity * 100)}%</span>
      </div>
      <div className="mb-1">
        <PanelChoice label="Tip" labelWidth="3.5rem" value={brush.shape} onChange={shape => setBrush({ shape })}
          options={[
            { value: 'circle' as const, title: 'Circle', label: '● Circle' },
            { value: 'square' as const, title: 'Square', label: '■ Square' },
          ]} />
      </div>
      <div className="mb-1">
        <PanelChoice label="Direction" labelWidth="3.5rem" value={brush.direction} onChange={direction => setBrush({ direction })}
          options={[
            { value: 'detail' as const, title: 'More Detail', label: 'More Detail' },
            { value: 'neutral' as const, title: 'Neutral', label: 'Neutral' },
            { value: 'smooth' as const, title: 'More Smooth', label: 'More Smooth' },
          ]} />
      </div>
      <div className="text-muted" style={{ fontSize: '0.62rem' }}>
        Paint red = more detail, blue = more smooth, white = neutral, for whichever parameter's
        map is selected above, when this layer feeds Extract Stencil Layers.
      </div>
    </div>
  );
}

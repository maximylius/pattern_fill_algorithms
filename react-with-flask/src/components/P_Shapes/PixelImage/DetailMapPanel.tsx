import { useEffect } from 'react';
import { Button, Form } from 'react-bootstrap';
import type { ImageLayer, DetailMapParamState, DetailMapRange } from './useImageLayers';
import { makeDetailMapParamState } from './useImageLayers';
import { useEditorStore } from '../../../stores/editorStore';
import { JoystickSlider } from '../utils/JoystickSlider';
import { SliderWithInput } from '../InputFields/SliderWithInput';

interface Props {
  selectedLayer: ImageLayer | null;
  onUpdateLayerProps: (id: string, props: Partial<ImageLayer>) => void;
}

const PARAM_FIELD = {
  blur: 'detailMapBlur',
  minArea: 'detailMapMinArea',
  simplify: 'detailMapSimplify',
} as const;

const RANGE_FIELD = {
  blur: 'blur',
  minArea: 'minArea',
  simplify: 'simplify',
} as const;

// Reasonable slider bounds per parameter -- values are multipliers (blur/minArea: on the normal
// blur diameter / min-area threshold; simplify: on `boundary_error_fraction`), matching
// PipelineConfig.detail_param_ranges's own units in infer_stencil_layers_new.py.
const RANGE_BOUNDS: Record<'blur' | 'minArea' | 'simplify', { min: number; max: number; step: number }> = {
  blur: { min: 0.02, max: 10, step: 0.02 },
  minArea: { min: 0.01, max: 50, step: 0.01 },
  simplify: { min: 0, max: 20, step: 0.1 },
};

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
      <div className="d-flex align-items-center gap-1 mb-1" style={{ flexWrap: 'wrap' }}>
        {PARAM_TABS.map(t => (
          <Button key={t.key} size="sm"
            variant={activeParam === t.key ? 'primary' : 'outline-secondary'}
            style={{ fontSize: '0.65rem', padding: '1px 8px' }}
            onClick={() => setActiveParam(t.key)}>
            {t.label}
            {t.key !== 'overall' && !selectedLayer[PARAM_FIELD[t.key]].synced && ' *'}
          </Button>
        ))}
      </div>
      {activeParam !== 'overall' && (
        <div className="mb-1" style={{ fontSize: '0.62rem', color: isDiverged ? '#b45309' : '#888' }}>
          {isDiverged
            ? 'Painted independently of the overall map.'
            : 'Synced to the overall map -- painting here will diverge it.'}
          {isDiverged && (
            <Button size="sm" variant="link" style={{ fontSize: '0.62rem', padding: '0 0 0 6px' }}
              onClick={() => onUpdateLayerProps(selectedLayer.id, { [PARAM_FIELD[activeParam]]: makeDetailMapParamState() })}>
              Re-sync
            </Button>
          )}
        </div>
      )}
      {/* ROADMAP: "a slider for each parameter... three locations: default = neutral color,
          min = smooth color, max = detail color. so you could change what counts as maximum" --
          per-parameter tunable effect range, sent to the backend as detail_param_ranges
          alongside the maps themselves. Values are multipliers (or, for simplify, a multiplier
          on boundary_error_fraction) -- see PipelineConfig.detail_param_ranges's own doc comment
          in infer_stencil_layers_new.py for the exact units/interpolation. */}
      {activeParam !== 'overall' && (() => {
        const rangeKey = RANGE_FIELD[activeParam];
        const range = selectedLayer.detailMapRanges[rangeKey];
        const bounds = RANGE_BOUNDS[rangeKey];
        const setRange = (patch: Partial<DetailMapRange>) => onUpdateLayerProps(selectedLayer.id, {
          detailMapRanges: { ...selectedLayer.detailMapRanges, [rangeKey]: { ...range, ...patch } },
        });
        return (
          <div className="mb-2" style={{ border: '1px solid #e0e0e0', borderRadius: 4, padding: '4px 6px' }}>
            <div style={{ fontSize: '0.62rem', color: '#999', fontWeight: 700, textTransform: 'uppercase', marginBottom: 2 }}>
              Effect Range
            </div>
            <SliderWithInput label="Max (detail)" labelWidth="5.2rem"
              min={bounds.min} max={bounds.max} step={bounds.step}
              value={range.detail}
              onChange={v => setRange({ detail: v })} />
            {range.neutral !== undefined && (
              <SliderWithInput label="Default (neutral)" labelWidth="5.2rem"
                min={bounds.min} max={bounds.max} step={bounds.step}
                value={range.neutral}
                onChange={v => setRange({ neutral: v })} />
            )}
            <SliderWithInput label="Min (smooth)" labelWidth="5.2rem"
              min={bounds.min} max={bounds.max} step={bounds.step}
              value={range.smooth}
              onChange={v => setRange({ smooth: v })} />
          </div>
        );
      })()}
      <div className="d-flex align-items-center gap-2 mb-1">
        <Form.Check type="switch" id="detail-map-visible"
          checked={selectedLayer.detailMapVisible}
          onChange={e => onUpdateLayerProps(selectedLayer.id, { detailMapVisible: e.target.checked })}
          label={<span style={{ fontSize: '0.7rem' }}>Show overlay</span>} />
        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem', padding: '1px 6px', marginLeft: 'auto' }}
          onClick={resetActiveMap}>
          Reset {PARAM_TABS.find(t => t.key === activeParam)!.label}
        </Button>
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
      <Button
        size="sm"
        variant={isPainting ? 'primary' : 'outline-secondary'}
        className="w-100 mb-2"
        style={{ fontSize: '0.72rem' }}
        onClick={() => setIsPainting(!isPainting)}>
        {isPainting ? 'Stop Painting' : 'Paint on Canvas'}
      </Button>
      {isPainting && (
        <div className="mb-1" style={{ fontSize: '0.62rem', color: '#0d6efd' }}>
          Painting on the real image on the main canvas — panning and image drag/resize/rotate are
          disabled until you stop.
        </div>
      )}
      <div className="mb-1">
        <JoystickSlider
          inline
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
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Tip</span>
        {(['circle', 'square'] as const).map(s => (
          <Button key={s} size="sm" variant={brush.shape === s ? 'primary' : 'outline-secondary'}
            style={{ fontSize: '0.65rem', padding: '1px 8px' }} onClick={() => setBrush({ shape: s })}>
            {s === 'circle' ? '● Circle' : '■ Square'}
          </Button>
        ))}
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Direction</span>
        {(['detail', 'neutral', 'smooth'] as const).map(d => (
          <Button key={d} size="sm" variant={brush.direction === d ? 'primary' : 'outline-secondary'}
            style={{ fontSize: '0.65rem', padding: '1px 8px' }} onClick={() => setBrush({ direction: d })}>
            {d === 'detail' ? 'More Detail' : d === 'smooth' ? 'More Smooth' : 'Neutral'}
          </Button>
        ))}
      </div>
      <div className="text-muted" style={{ fontSize: '0.62rem' }}>
        Paint red = more detail, blue = more smooth, white = neutral, for whichever parameter's
        map is selected above, when this layer feeds Extract Stencil Layers.
      </div>
    </div>
  );
}

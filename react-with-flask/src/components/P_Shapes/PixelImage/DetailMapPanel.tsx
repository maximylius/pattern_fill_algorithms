import { useEffect } from 'react';
import { Button, Form } from 'react-bootstrap';
import type { ImageLayer } from './useImageLayers';
import { useEditorStore } from '../../../stores/editorStore';
import { JoystickSlider } from '../utils/JoystickSlider';

interface Props {
  selectedLayer: ImageLayer | null;
  onUpdateLayerProps: (id: string, props: Partial<ImageLayer>) => void;
}

/** ROADMAP: "Detail Map" -- paintable per-pixel detail/smoothness map + its drawing tools. A
 *  grayscale map at the source image's own pixel resolution (128 = neutral, <128 = "more
 *  detail", >128 = "more smooth") that Extract Stencil Layers reads to locally vary its pre-blur
 *  strength and tiny-region filter threshold (see PipelineConfig.detail_map /
 *  _apply_detail_map_to_blur in infer_stencil_layers_new.py).
 *
 *  Brush controls only -- the actual painting happens directly on the main drawing-area canvas,
 *  over the real image (`DetailMapCanvasOverlay.tsx`, toggled on via "Paint on Canvas" below),
 *  per your correction: painting on a small side-preview instead of the real picture wasn't what
 *  you wanted. Brush settings + the paint-mode flag live in `editorStore` (not local state) since
 *  three unrelated components need them: this panel, the canvas overlay, and the interaction code
 *  that disables panning/image-drag/resize while painting.
 *
 *  `brush.size` is a RADIUS in real IMAGE-PIXEL units (not SVG world units, and not a diameter) --
 *  min 1, max half the image's longer side, matching your ask. Root cause of "400px was still
 *  very thin": `size` used to be treated as raw SVG-world units, then converted through
 *  `naturalW/layer.svgW` in `DetailMapCanvasOverlay.tsx` -- since a layer's `svgW` (~9000 by
 *  default) is usually far larger than its natural pixel width, that conversion shrank the
 *  effective radius drastically. Defining `size` directly in image-pixel space (used as-is by the
 *  overlay's paint math now) removes that scaling confusion entirely, and the same joystick-style
 *  rate slider `ZoomInput.tsx` uses (via the shared `JoystickSlider` component) replaces the old
 *  plain range input, per your ask for the same style.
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

  return (
    <div className="mt-1">
      <div className="d-flex align-items-center gap-2 mb-1">
        <Form.Check type="switch" id="detail-map-visible"
          checked={selectedLayer.detailMapVisible}
          onChange={e => onUpdateLayerProps(selectedLayer.id, { detailMapVisible: e.target.checked })}
          label={<span style={{ fontSize: '0.7rem' }}>Show overlay</span>} />
        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem', padding: '1px 6px', marginLeft: 'auto' }}
          onClick={() => onUpdateLayerProps(selectedLayer.id, { detailMap: null })}>
          Reset
        </Button>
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
        {(['detail', 'smooth'] as const).map(d => (
          <Button key={d} size="sm" variant={brush.direction === d ? 'primary' : 'outline-secondary'}
            style={{ fontSize: '0.65rem', padding: '1px 8px' }} onClick={() => setBrush({ direction: d })}>
            {d === 'detail' ? 'More Detail' : 'More Smooth'}
          </Button>
        ))}
      </div>
      <div className="text-muted" style={{ fontSize: '0.62rem' }}>
        Paint red = more detail (less pre-blur, keeps tiny regions), blue = more smooth (more
        pre-blur, filters tiny regions more aggressively) when this layer feeds Extract Stencil
        Layers.
      </div>
    </div>
  );
}

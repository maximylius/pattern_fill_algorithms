import { useEffect, useRef, useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import type { ImageLayer } from './useImageLayers';

interface Props {
  selectedLayer: ImageLayer | null;
  onUpdateLayerProps: (id: string, props: Partial<ImageLayer>) => void;
}

const PREVIEW_MAX_W = 260;

/** ROADMAP: "Detail Map" -- paintable per-pixel detail/smoothness map + its drawing tools, "a
 *  working version, fine-tune afterwards". A grayscale map at the source image's own pixel
 *  resolution (128 =
 *  neutral, <128 = "more detail", >128 = "more smooth") that Extract Stencil Layers reads to
 *  locally vary its pre-blur strength and tiny-region filter threshold (see PipelineConfig.
 *  detail_map / _apply_detail_map_to_blur in infer_stencil_layers_new.py).
 *
 *  Scoped down from the full spec for this first pass: painting happens on this panel's own
 *  preview canvas (not live on the main drawing-area SVG canvas -- that needs real integration
 *  with the shape editor's own zoom/pan/tool-mode system, a separate follow-up), and the map is
 *  kept in React state / sent to the backend per-request rather than persisted to a named
 *  `{project}{imagelayer}_ds_map.jpg` file on disk (this app has no per-project file-storage
 *  convention yet to plug into -- everything else is DB/base64-based). Both are natural
 *  "fine-tune afterwards" items once this core loop is confirmed useful. */
export default function DetailMapPanel({ selectedLayer, onUpdateLayerProps }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Full-resolution grayscale source of truth (natural image pixel dimensions), 128 = neutral.
  // Kept as a ref (not React state) since painting mutates it every mousemove -- redraws are
  // driven imperatively, same reasoning the transform-handle drag code uses for live previews.
  const mapBufferRef = useRef<Uint8ClampedArray | null>(null);
  const mapDimsRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const paintingRef = useRef(false);

  const [brushSize, setBrushSize] = useState(30);       // preview-canvas px
  const [brushShape, setBrushShape] = useState<'circle' | 'square'>('circle');
  const [fade, setFade] = useState(0.6);
  const [intensity, setIntensity] = useState(0.5);
  const [direction, setDirection] = useState<'detail' | 'smooth'>('smooth');
  const [, forceRedrawTick] = useState(0);

  const layerId = selectedLayer?.id ?? null;
  const naturalW = selectedLayer?.pixels?.width ?? 0;
  const naturalH = selectedLayer?.pixels?.height ?? 0;

  // (Re)load the buffer whenever the selected layer changes -- from its existing detailMap data
  // URL if it has one, otherwise a fresh all-neutral (128) buffer.
  useEffect(() => {
    if (!layerId || !naturalW || !naturalH) { mapBufferRef.current = null; return; }
    mapDimsRef.current = { w: naturalW, h: naturalH };
    if (selectedLayer?.detailMap) {
      const img = new Image();
      img.onload = () => {
        const off = document.createElement('canvas');
        off.width = naturalW; off.height = naturalH;
        const ctx = off.getContext('2d')!;
        ctx.drawImage(img, 0, 0, naturalW, naturalH);
        const data = ctx.getImageData(0, 0, naturalW, naturalH).data;
        const buf = new Uint8ClampedArray(naturalW * naturalH);
        for (let i = 0; i < buf.length; i++) buf[i] = data[i * 4]; // grayscale -> R channel
        mapBufferRef.current = buf;
        forceRedrawTick(t => t + 1);
      };
      img.src = selectedLayer.detailMap;
    } else {
      mapBufferRef.current = new Uint8ClampedArray(naturalW * naturalH).fill(128);
      forceRedrawTick(t => t + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-init on layer identity/size
    // change, not every detailMap update (painting writes the buffer directly, it shouldn't
    // re-decode its own just-saved data URL and reset in-progress work).
  }, [layerId, naturalW, naturalH]);

  const previewDims = (() => {
    if (!naturalW || !naturalH) return { w: 0, h: 0, scale: 1 };
    const scale = Math.min(1, PREVIEW_MAX_W / naturalW);
    return { w: Math.round(naturalW * scale), h: Math.round(naturalH * scale), scale };
  })();

  const redraw = () => {
    const canvas = canvasRef.current;
    const buf = mapBufferRef.current;
    if (!canvas || !buf || !selectedLayer?.pixels) return;
    const { w: pw, h: ph } = previewDims;
    if (pw === 0 || ph === 0) return;
    canvas.width = pw; canvas.height = ph;
    const ctx = canvas.getContext('2d')!;

    // Base image, dimmed while actively painting (ROADMAP: "the real image's rendered opacity is
    // halved" while painting -- scoped to this preview, see the component doc comment).
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = naturalW; srcCanvas.height = naturalH;
    srcCanvas.getContext('2d')!.putImageData(selectedLayer.pixels, 0, 0);
    ctx.globalAlpha = paintingRef.current ? 0.5 : 1;
    ctx.drawImage(srcCanvas, 0, 0, pw, ph);
    ctx.globalAlpha = 1;

    if (selectedLayer.detailMapVisible) {
      // Diverging tint: blue = smooth (>128), red = detail (<128), transparent at neutral.
      const overlay = document.createElement('canvas');
      overlay.width = naturalW; overlay.height = naturalH;
      const octx = overlay.getContext('2d')!;
      const img = octx.createImageData(naturalW, naturalH);
      for (let i = 0; i < buf.length; i++) {
        const v = buf[i];
        const t = (v - 128) / 128; // -1..1
        const idx = i * 4;
        if (t >= 0) { img.data[idx] = 40; img.data[idx + 1] = 90; img.data[idx + 2] = 220; img.data[idx + 3] = Math.round(t * 180); }
        else        { img.data[idx] = 220; img.data[idx + 1] = 60; img.data[idx + 2] = 40; img.data[idx + 3] = Math.round(-t * 180); }
      }
      octx.putImageData(img, 0, 0);
      ctx.drawImage(overlay, 0, 0, pw, ph);
    }
  };

  useEffect(redraw); // eslint-disable-line react-hooks/exhaustive-deps -- imperative repaint every render, cheap (preview-sized canvas only)

  const stamp = (previewX: number, previewY: number) => {
    const buf = mapBufferRef.current;
    if (!buf) return;
    const { scale } = previewDims;
    const cx = previewX / scale, cy = previewY / scale;
    const r = (brushSize / 2) / scale;
    const target = direction === 'detail' ? 0 : 255;
    const minX = Math.max(0, Math.floor(cx - r)), maxX = Math.min(naturalW - 1, Math.ceil(cx + r));
    const minY = Math.max(0, Math.floor(cy - r)), maxY = Math.min(naturalH - 1, Math.ceil(cy + r));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx, dy = y - cy;
        let falloff: number;
        if (brushShape === 'circle') {
          const dist = Math.sqrt(dx * dx + dy * dy) / r;
          if (dist > 1) continue;
          falloff = fade <= 0 ? 1 : Math.max(0, 1 - dist / Math.max(1e-3, fade));
        } else {
          const dist = Math.max(Math.abs(dx), Math.abs(dy)) / r;
          if (dist > 1) continue;
          falloff = fade <= 0 ? 1 : Math.max(0, 1 - dist / Math.max(1e-3, fade));
        }
        const idx = y * naturalW + x;
        buf[idx] = buf[idx] + (target - buf[idx]) * intensity * falloff;
      }
    }
    redraw();
  };

  const commitMap = () => {
    const buf = mapBufferRef.current;
    if (!buf || !layerId || !naturalW || !naturalH) return;
    const off = document.createElement('canvas');
    off.width = naturalW; off.height = naturalH;
    const ctx = off.getContext('2d')!;
    const img = ctx.createImageData(naturalW, naturalH);
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i];
      img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    onUpdateLayerProps(layerId, { detailMap: off.toDataURL('image/png') });
  };

  const toPreviewCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  if (!selectedLayer || !selectedLayer.pixels) return null;

  return (
    <div className="mt-1">
      <div style={{ fontSize: '0.67rem', fontWeight: 700, color: '#999', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: '10px', marginBottom: '3px' }}>
        Detail Map
      </div>
      <div className="d-flex align-items-center gap-2 mb-1">
        <Form.Check type="switch" id="detail-map-visible"
          checked={selectedLayer.detailMapVisible}
          onChange={e => onUpdateLayerProps(selectedLayer.id, { detailMapVisible: e.target.checked })}
          label={<span style={{ fontSize: '0.7rem' }}>Show overlay</span>} />
        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem', padding: '1px 6px', marginLeft: 'auto' }}
          onClick={() => {
            mapBufferRef.current = new Uint8ClampedArray(naturalW * naturalH).fill(128);
            redraw();
            onUpdateLayerProps(selectedLayer.id, { detailMap: null });
          }}>
          Reset
        </Button>
      </div>
      <canvas
        ref={canvasRef}
        style={{ display: 'block', width: '100%', maxWidth: `${PREVIEW_MAX_W}px`, border: '1px solid #ccc', borderRadius: '3px', cursor: 'crosshair', touchAction: 'none' }}
        onMouseDown={e => { paintingRef.current = true; const { x, y } = toPreviewCoords(e); stamp(x, y); }}
        onMouseMove={e => { if (paintingRef.current) { const { x, y } = toPreviewCoords(e); stamp(x, y); } }}
        onMouseUp={() => { if (paintingRef.current) { paintingRef.current = false; redraw(); commitMap(); } }}
        onMouseLeave={() => { if (paintingRef.current) { paintingRef.current = false; redraw(); commitMap(); } }}
      />
      <div className="d-flex align-items-center gap-1 mt-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Size</span>
        <Form.Range min={4} max={120} step={1} value={brushSize} onChange={e => setBrushSize(Number(e.target.value))} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{brushSize}px</span>
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Fade</span>
        <Form.Range min={0} max={1} step={0.05} value={fade} onChange={e => setFade(Number(e.target.value))} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{Math.round(fade * 100)}%</span>
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Intensity</span>
        <Form.Range min={0.05} max={1} step={0.05} value={intensity} onChange={e => setIntensity(Number(e.target.value))} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{Math.round(intensity * 100)}%</span>
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Tip</span>
        {(['circle', 'square'] as const).map(s => (
          <Button key={s} size="sm" variant={brushShape === s ? 'primary' : 'outline-secondary'}
            style={{ fontSize: '0.65rem', padding: '1px 8px' }} onClick={() => setBrushShape(s)}>
            {s === 'circle' ? '● Circle' : '■ Square'}
          </Button>
        ))}
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Direction</span>
        {(['detail', 'smooth'] as const).map(d => (
          <Button key={d} size="sm" variant={direction === d ? 'primary' : 'outline-secondary'}
            style={{ fontSize: '0.65rem', padding: '1px 8px' }} onClick={() => setDirection(d)}>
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

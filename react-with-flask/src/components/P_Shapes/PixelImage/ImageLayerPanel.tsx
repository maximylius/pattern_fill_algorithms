import { useRef, useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import type { ImageLayer } from './useImageLayers';
import DetailMapPanel from './DetailMapPanel';

/** "Image" tab of the image-layer editor (ROADMAP: image layer reorganized to mirror the shape
 * editor's task-bar-left/tabbed-panels-right layout). Holds the load-image + placement controls
 * that used to live split across `ImageFiltersPanel.tsx` ("Load into selected layer") and
 * `UnifiedLayersPanel.tsx`'s per-row expanded controls (Rotation, SVG W, Fit to Size) -- Opacity
 * stays in the layers panel since it's a property every layer kind shares, not image-specific. */
interface Props {
  selectedLayer: ImageLayer | null;
  selectedId: string | null;
  onLoadFromImageEl: (img: HTMLImageElement, fileName?: string) => void;
  onLoadFromUrl: (url: string) => void;
  onUpdateLayerProps: (id: string, props: Partial<ImageLayer>) => void;
  onFitToLayer?: (id: string) => void;
  onExportLayer?: (layer: ImageLayer, format: 'png' | 'jpg', fileName?: string) => void;
  /** ROADMAP 50: "Pixel Extension / Edge Padding" -- receives the extended image as a data URL,
   *  lands as a new layer (same convention as Cropped Tile/Color Score) rather than mutating this
   *  one in place. */
  onEdgeExtend?: (dataUrl: string) => void;
}

export default function ImageLayerPanel({
  selectedLayer, selectedId, onLoadFromImageEl, onLoadFromUrl, onUpdateLayerProps, onFitToLayer,
  onExportLayer, onEdgeExtend,
}: Props) {
  const [loadedFileName, setLoadedFileName] = useState('No file chosen');
  const [saveAsName, setSaveAsName] = useState('');
  const [saveAsFormat, setSaveAsFormat] = useState<'png' | 'jpg'>('png');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const [edgePad, setEdgePad] = useState(50);
  const [edgeShuffle, setEdgeShuffle] = useState(false);
  const [edgeExtending, setEdgeExtending] = useState(false);
  const [edgeError, setEdgeError] = useState<string | null>(null);

  const runEdgeExtend = async () => {
    if (!selectedLayer?.dataUrl || !onEdgeExtend) return;
    setEdgeExtending(true);
    setEdgeError(null);
    try {
      const res = await fetch('/api/image/edge-extend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: selectedLayer.dataUrl, pad_px: edgePad, shuffle: edgeShuffle }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setEdgeError(data.error ?? `Request failed (${res.status})`);
      } else if (data.image) {
        onEdgeExtend(data.image);
      }
    } catch (e) {
      setEdgeError(String(e));
    } finally {
      setEdgeExtending(false);
    }
  };

  const sec = (title: string) => (
    <div style={{ fontSize: '0.67rem', fontWeight: 700, color: '#999', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: '10px', marginBottom: '3px' }}>
      {title}
    </div>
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

  return (
    <div style={{ overflowY: 'auto', fontSize: '0.8rem', padding: '8px' }}>
      {sec('Load into selected layer')}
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

      {selectedLayer && (
        <>
          {sec('Placement')}
          <div className="d-flex align-items-center gap-1 mb-1">
            <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Rotation</span>
            <Form.Range min={-180} max={180} step={1}
              value={selectedLayer.rotation ?? 0}
              onChange={e => onUpdateLayerProps(selectedLayer.id, { rotation: parseFloat(e.target.value) })}
              style={{ flex: 1 }} />
            <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
              {Math.round(selectedLayer.rotation ?? 0)}°
            </span>
          </div>
          <div className="d-flex align-items-center gap-1 mb-1">
            <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Skew X</span>
            <Form.Range min={-80} max={80} step={1}
              value={selectedLayer.skewX ?? 0}
              onChange={e => onUpdateLayerProps(selectedLayer.id, { skewX: parseFloat(e.target.value) })}
              style={{ flex: 1 }} />
            <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
              {Math.round(selectedLayer.skewX ?? 0)}°
            </span>
          </div>
          <div className="d-flex align-items-center gap-1 mb-1">
            <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Skew Y</span>
            <Form.Range min={-80} max={80} step={1}
              value={selectedLayer.skewY ?? 0}
              onChange={e => onUpdateLayerProps(selectedLayer.id, { skewY: parseFloat(e.target.value) })}
              style={{ flex: 1 }} />
            <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>
              {Math.round(selectedLayer.skewY ?? 0)}°
            </span>
          </div>
          <div className="d-flex align-items-center gap-1 mb-1">
            <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>SVG W</span>
            <Form.Control size="sm" type="number"
              value={Math.round(selectedLayer.svgW)} step={100}
              onChange={e => {
                const w = Number(e.target.value) || selectedLayer.svgW;
                const ratio = selectedLayer.svgH / selectedLayer.svgW;
                onUpdateLayerProps(selectedLayer.id, { svgW: w, svgH: w * ratio });
              }}
              style={{ fontSize: '0.68rem' }} />
          </div>
          {onFitToLayer && (
            <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', width: '100%' }}
              onClick={() => onFitToLayer(selectedLayer.id)}>Fit to Size</Button>
          )}

          {/* ROADMAP 50: "Pixel Extension / Edge Padding" -- buffer-tool equivalent for image
              layers. Extends the image outward on all four sides, either by simply stretching
              the edge pixels (default) or shuffling them for an organic, non-repeating fringe.
              Lands as a new "Edge Extended" layer (see onEdgeExtend's own doc comment for why). */}
          {onEdgeExtend && selectedLayer.pixels && (
            <>
              {sec('Edge Padding')}
              <div className="d-flex align-items-center gap-1 mb-1">
                <span style={{ fontSize: '0.68rem', color: '#666', width: '3.5rem', flexShrink: 0 }}>Amount</span>
                <Form.Range min={1} max={500} step={1}
                  value={edgePad}
                  onChange={e => setEdgePad(Number(e.target.value))}
                  style={{ flex: 1 }} />
                <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{edgePad}px</span>
              </div>
              <Form.Check type="checkbox" id="edge-shuffle" className="mb-1"
                checked={edgeShuffle}
                onChange={e => setEdgeShuffle(e.target.checked)}
                label={<span style={{ fontSize: '0.7rem' }}>Randomly shuffle the padded pixels (instead of a plain stretch)</span>} />
              {edgeError && <div className="text-danger mb-1" style={{ fontSize: '0.68rem' }}>{edgeError}</div>}
              <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', width: '100%' }}
                disabled={edgeExtending} onClick={runEdgeExtend}>
                {edgeExtending ? 'Extending…' : 'Extend Edges'}
              </Button>
            </>
          )}

          <DetailMapPanel selectedLayer={selectedLayer} onUpdateLayerProps={onUpdateLayerProps} />

          {/* ROADMAP 1.1 -- one combined Save-As control (name + type), at the bottom of this tab
              rather than split across the layers-panel row's quick PNG/JPG buttons (those stay,
              as a fast default-name shortcut; this is for actually naming the file). Folder choice
              goes through the native save dialog when the browser supports the File System Access
              API (see exportLayer in useUnifiedLayers.ts) -- otherwise it falls back to a plain
              download link, landing wherever the browser's default downloads folder is. */}
          {onExportLayer && selectedLayer.pixels && (
            <>
              {sec('Save As')}
              <div className="d-flex gap-1 mb-1">
                <Form.Control size="sm" type="text"
                  placeholder={selectedLayer.name}
                  value={saveAsName}
                  onChange={e => setSaveAsName(e.target.value)}
                  style={{ fontSize: '0.72rem', flex: 1 }} />
                <Form.Select size="sm" value={saveAsFormat}
                  onChange={e => setSaveAsFormat(e.target.value as 'png' | 'jpg')}
                  style={{ fontSize: '0.72rem', width: '4.5rem', flexShrink: 0 }}>
                  <option value="png">PNG</option>
                  <option value="jpg">JPG</option>
                </Form.Select>
              </div>
              <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', width: '100%' }}
                onClick={() => onExportLayer(selectedLayer, saveAsFormat, saveAsName.trim() || undefined)}>
                Save As…
              </Button>
            </>
          )}
        </>
      )}
    </div>
  );
}

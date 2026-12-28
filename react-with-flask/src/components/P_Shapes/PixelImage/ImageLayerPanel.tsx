import { useRef, useState } from 'react';
import { Form } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
import type { ImageLayer } from './useImageLayers';
import { applyResize } from './useImageLayers';
import { SliderWithInput } from '../InputFields/SliderWithInput';
import { JoystickSlider } from '../utils/JoystickSlider';

/** ROADMAP (direct ask: "lets divide the image layer in tools aswell... an insert image tool...
 *  then a position tool: for placement and edge padding... move the resize tool from the filter
 *  tab also to there... an export tool"): this one file now backs 3 separate toolbar tools/
 *  floating panels (`ImageToolbar.tsx`/`P_Shapes.tsx`) instead of one "Image" tab -- `section`
 *  picks which slice renders, so the load/placement/export logic (all genuinely small, all
 *  operating on the same `selectedLayer`) doesn't need 3 separate files to stay organized. Resize
 *  moved here from `ImageFiltersPanel.tsx`'s own "Resize" section (that file's Point-wise/Spatial/
 *  Pixel-to-Discrete operations stay there -- this is placement-shaped, not a pixel filter). */
interface Props {
  section: 'insert' | 'position' | 'export';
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
  /** Resize (moved in from `ImageFiltersPanel.tsx`) -- same `onApplyFilter` plumbing every other
   *  pixel-transform op already uses. */
  onApplyFilter?: (fn: (px: ImageData) => ImageData) => void;
}

export default function ImageLayerPanel({
  section, selectedLayer, selectedId, onLoadFromImageEl, onLoadFromUrl, onUpdateLayerProps, onFitToLayer,
  onExportLayer, onEdgeExtend, onApplyFilter,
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
  const [resizeScale, setResizeScale] = useState(2.0);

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

  if (section === 'insert') {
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
          <GlassButton id="image-choose-file" data-testid="image-choose-file" size="sm" variant="outline-secondary"
            style={{ fontSize: '0.72rem', padding: '2px 8px', flexShrink: 0, whiteSpace: 'nowrap' }}
            onClick={() => fileInputRef.current?.click()}>
            Choose File
          </GlassButton>
          <span style={{ fontSize: '0.68rem', color: '#666', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            title={loadedFileName}>
            {loadedFileName}
          </span>
        </div>
        <div className="d-flex gap-1 mb-1">
          <input
            id="image-load-url"
            data-testid="image-load-url"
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
      </div>
    );
  }

  if (section === 'position') {
    return (
      <div style={{ overflowY: 'auto', fontSize: '0.8rem', padding: '8px' }}>
        {!selectedLayer && <div className="text-muted" style={{ fontSize: '0.68rem' }}>Select a layer first.</div>}
        {selectedLayer && (
          <>
            {sec('Placement')}
            <SliderWithInput label="Rotation" unit="°" min={-180} max={180} step={1}
              value={selectedLayer.rotation ?? 0}
              onChange={v => onUpdateLayerProps(selectedLayer.id, { rotation: v })} />
            <SliderWithInput label="Skew X" unit="°" min={-80} max={80} step={1}
              value={selectedLayer.skewX ?? 0}
              onChange={v => onUpdateLayerProps(selectedLayer.id, { skewX: v })} />
            <SliderWithInput label="Skew Y" unit="°" min={-80} max={80} step={1}
              value={selectedLayer.skewY ?? 0}
              onChange={v => onUpdateLayerProps(selectedLayer.id, { skewY: v })} />
            <JoystickSlider
              inline
              editable
              size="sm"
              label="SVG W"
              min={10}
              max={100000}
              maxDoublingsPerSec={2}
              value={selectedLayer.svgW}
              onChange={w => {
                const ratio = selectedLayer.svgH / selectedLayer.svgW;
                onUpdateLayerProps(selectedLayer.id, { svgW: w, svgH: w * ratio });
              }}
            />
            {onFitToLayer && (
              <GlassButton id="image-fit-to-size" data-testid="image-fit-to-size" size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', width: '100%' }}
                onClick={() => onFitToLayer(selectedLayer.id)}>Fit to Size</GlassButton>
            )}

            {/* ROADMAP 50: "Pixel Extension / Edge Padding" -- buffer-tool equivalent for image
                layers. Extends the image outward on all four sides, either by simply stretching
                the edge pixels (default) or shuffling them for an organic, non-repeating fringe.
                Lands as a new "Edge Extended" layer (see onEdgeExtend's own doc comment for why). */}
            {onEdgeExtend && selectedLayer.pixels && (
              <>
                {sec('Edge Padding')}
                <SliderWithInput label="Amount" unit="px" min={1} max={500} step={1}
                  value={edgePad}
                  onChange={v => setEdgePad(v)} />
                <Form.Check type="checkbox" id="edge-shuffle" className="mb-1"
                  checked={edgeShuffle}
                  onChange={e => setEdgeShuffle(e.target.checked)}
                  label={<span style={{ fontSize: '0.7rem' }}>Randomly shuffle the padded pixels (instead of a plain stretch)</span>} />
                {edgeError && <div className="text-danger mb-1" style={{ fontSize: '0.68rem' }}>{edgeError}</div>}
                <GlassButton id="image-extend-edges" data-testid="image-extend-edges" size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', width: '100%' }}
                  disabled={edgeExtending} onClick={runEdgeExtend}>
                  {edgeExtending ? 'Extending…' : 'Extend Edges'}
                </GlassButton>
              </>
            )}

            {/* ROADMAP (direct ask: "move the resize tool from the filter tab also to there [the
                position tool]"): moved verbatim from `ImageFiltersPanel.tsx`'s own "Resize"
                section -- same `applyResize`/`onApplyFilter` plumbing, just relocated. */}
            {onApplyFilter && selectedLayer.pixels && (
              <>
                {sec('Resize')}
                <div className="d-flex align-items-center gap-1 mb-1">
                  <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Scale ×</span>
                  <Form.Control size="sm" type="number" value={resizeScale} min={0.1} max={8} step={0.1}
                    onChange={e => setResizeScale(Number(e.target.value) || 1)}
                    style={{ fontSize: '0.72rem', width: '5rem' }} />
                  <span style={{ fontSize: '0.66rem', color: '#888' }}>
                    → {Math.round(selectedLayer.pixels.width * resizeScale)}×{Math.round(selectedLayer.pixels.height * resizeScale)}
                  </span>
                </div>
                <GlassButton size="sm" variant="outline-secondary" className="w-100 mb-1"
                  style={{ fontSize: '0.72rem', padding: '2px 0' }}
                  onClick={() => onApplyFilter(px => applyResize(px, resizeScale, resizeScale))}>
                  Apply Resize
                </GlassButton>
              </>
            )}
          </>
        )}
      </div>
    );
  }

  // section === 'export'
  return (
    <div style={{ overflowY: 'auto', fontSize: '0.8rem', padding: '8px' }}>
      {!selectedLayer && <div className="text-muted" style={{ fontSize: '0.68rem' }}>Select a layer first.</div>}
      {/* ROADMAP 1.1 -- one combined Save-As control (name + type). Folder choice goes through the
          native save dialog when the browser supports the File System Access API (see
          exportLayer in useUnifiedLayers.ts) -- otherwise it falls back to a plain download link,
          landing wherever the browser's default downloads folder is. */}
      {selectedLayer && onExportLayer && selectedLayer.pixels && (
        <>
          {sec('Save As')}
          <div className="d-flex gap-1 mb-1">
            <Form.Control id="image-save-as-name" data-testid="image-save-as-name" size="sm" type="text"
              placeholder={selectedLayer.name}
              value={saveAsName}
              onChange={e => setSaveAsName(e.target.value)}
              style={{ fontSize: '0.72rem', flex: 1 }} />
            <Form.Select id="image-save-as-format" data-testid="image-save-as-format" size="sm" value={saveAsFormat}
              onChange={e => setSaveAsFormat(e.target.value as 'png' | 'jpg')}
              style={{ fontSize: '0.72rem', width: '4.5rem', flexShrink: 0 }}>
              <option value="png">PNG</option>
              <option value="jpg">JPG</option>
            </Form.Select>
          </div>
          <GlassButton id="image-save-as-btn" data-testid="image-save-as-btn" size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', width: '100%' }}
            onClick={() => onExportLayer(selectedLayer, saveAsFormat, saveAsName.trim() || undefined)}>
            Save As…
          </GlassButton>
        </>
      )}
    </div>
  );
}

import { useState, useRef, useCallback } from 'react';
import { Button, Form, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { FaTrash } from 'react-icons/fa';
import {
  applyGrayscale, applyInvert, applyThreshold, applyBrightnessContrast,
  applyBlur, applyEdgeDetection, applyPixelToDiscrete, applyResize,
  type Category, type ImageLayer, uid,
} from '../../hooks/useImageLayers';

const CMAPS = ['binary', 'Reds', 'Blues', 'Greens', 'viridis', 'plasma', 'inferno', 'gray', 'hot', 'cool', 'RdYlGn'];

interface Props {
  selectedLayer: ImageLayer | null;
  selectedId: string | null;
  onApplyFilter: (fn: (px: ImageData) => ImageData) => void;
  onLoadFromImageEl: (img: HTMLImageElement, fileName?: string) => void;
  onLoadFromUrl: (url: string) => void;
  onAddColorScoreLayer: (b64Image: string) => void;
}

export default function ImageFiltersPanel({
  selectedLayer, selectedId,
  onApplyFilter, onLoadFromImageEl, onLoadFromUrl, onAddColorScoreLayer,
}: Props) {
  // Filter params
  const [threshold,  setThreshold]  = useState(128);
  const [brightness, setBrightness] = useState(0);
  const [contrast,   setContrast]   = useState(0);
  const [blurRadius, setBlurRadius] = useState(2);
  const [resizeScale, setResizeScale] = useState(2.0);

  // Custom file input state
  const [loadedFileName, setLoadedFileName] = useState('No file chosen');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // URL input
  const urlInputRef = useRef<HTMLInputElement>(null);

  // Categories (pixel to discrete)
  const [categories, setCategories] = useState<Category[]>([
    { id: uid(), name: 'Dark',  color: [0,   0,   0  ] },
    { id: uid(), name: 'Light', color: [255, 255, 255] },
  ]);
  const addCategory    = () => setCategories(cs => [...cs, { id: uid(), name: `Cat ${cs.length + 1}`, color: [128, 128, 128] }]);
  const removeCategory = (id: string) => setCategories(cs => cs.filter(c => c.id !== id));
  const updateCategory = (id: string, patch: Partial<Category>) =>
    setCategories(cs => cs.map(c => c.id === id ? { ...c, ...patch } : c));

  const hexToRgb = (hex: string): [number, number, number] => [
    parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16),
  ];
  const rgbToHex = ([r, g, b]: [number, number, number]) =>
    `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`;

  // Color score params
  interface ColorWeight { id: string; color: string; weight: number; }
  const [colorWeights, setColorWeights] = useState<ColorWeight[]>([
    { id: uid(), color: '#000000', weight: 0.0 },
    { id: uid(), color: '#dddddd', weight: 1.0 },
  ]);
  const [scoreSigma, setScoreSigma] = useState(15.0);
  const [scoreCmap,  setScoreCmap]  = useState('binary');
  const [scoreLoading, setScoreLoading] = useState(false);

  const hasPixels = !!selectedLayer?.pixels;

  const sec = (title: string) => (
    <div style={{ fontSize: '0.67rem', fontWeight: 700, color: '#999', textTransform: 'uppercase', letterSpacing: '0.05em', marginTop: '10px', marginBottom: '3px' }}>
      {title}
    </div>
  );

  const applyBtn = (label: string, fn: () => void, disabled = false) => (
    <Button size="sm" variant="outline-secondary" className="w-100 mb-1" onClick={fn} disabled={disabled}
      style={{ fontSize: '0.72rem', padding: '2px 0' }}>
      {label}
    </Button>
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

  const applyColorScore = async () => {
    if (!selectedLayer?.pixels) return;
    setScoreLoading(true);
    try {
      const tmp = document.createElement('canvas');
      tmp.width = selectedLayer.pixels.width; tmp.height = selectedLayer.pixels.height;
      tmp.getContext('2d')!.putImageData(selectedLayer.pixels, 0, 0);
      const imageB64 = tmp.toDataURL('image/png');
      const resp = await fetch('/api/image/pixel-color-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image: imageB64,
          colors: colorWeights.map(cw => cw.color),
          weights: colorWeights.map(cw => cw.weight),
          sigma: scoreSigma,
          cmap: scoreCmap,
        }),
      });
      const data = await resp.json();
      if (data.error) { alert(`Color score error: ${data.error}`); return; }
      onAddColorScoreLayer(data.image);
    } finally {
      setScoreLoading(false);
    }
  };

  return (
    <div style={{ overflowY: 'auto', fontSize: '0.8rem', padding: '8px' }}>

      {sec('Load into selected layer')}
      {/* Custom file input - always English */}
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

      {sec('Point-wise')}
      <div className="d-flex gap-1 mb-1">
        <Button size="sm" variant="outline-secondary" className="flex-grow-1" style={{ fontSize: '0.72rem' }}
          onClick={() => onApplyFilter(applyGrayscale)} disabled={!hasPixels}>
          Grayscale
        </Button>
        <Button size="sm" variant="outline-secondary" className="flex-grow-1" style={{ fontSize: '0.72rem' }}
          onClick={() => onApplyFilter(applyInvert)} disabled={!hasPixels}>
          Invert
        </Button>
      </div>

      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Threshold</span>
        <Form.Range min={0} max={255} value={threshold} onChange={e => setThreshold(Number(e.target.value))} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '1.8rem', textAlign: 'right' }}>{threshold}</span>
      </div>
      {applyBtn('Apply Threshold', () => onApplyFilter(px => applyThreshold(px, threshold)), !hasPixels)}

      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Bright.</span>
        <Form.Range min={-100} max={100} value={brightness} onChange={e => setBrightness(Number(e.target.value))} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{brightness}</span>
      </div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Contrast</span>
        <Form.Range min={-100} max={100} value={contrast} onChange={e => setContrast(Number(e.target.value))} style={{ flex: 1 }} />
        <span style={{ fontSize: '0.68rem', width: '2.5rem', textAlign: 'right' }}>{contrast}</span>
      </div>
      {applyBtn('Apply Brightness / Contrast', () => onApplyFilter(px => applyBrightnessContrast(px, brightness, contrast)), !hasPixels)}

      {sec('Spatial')}
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0 }}>Blur r</span>
        <Form.Control size="sm" type="number" value={blurRadius} min={1} max={30}
          onChange={e => setBlurRadius(Number(e.target.value) || 1)}
          style={{ fontSize: '0.72rem', width: '4rem' }} />
      </div>
      {applyBtn('Apply Blur', () => onApplyFilter(px => applyBlur(px, blurRadius)), !hasPixels)}
      {applyBtn('Edge Detection (Sobel)', () => onApplyFilter(applyEdgeDetection), !hasPixels)}

      {sec('Resize')}
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '3.5rem' }}>Scale ×</span>
        <Form.Control size="sm" type="number" value={resizeScale} min={0.1} max={8} step={0.1}
          onChange={e => setResizeScale(Number(e.target.value) || 1)}
          style={{ fontSize: '0.72rem', width: '5rem' }} />
        {selectedLayer?.pixels && (
          <span style={{ fontSize: '0.66rem', color: '#888' }}>
            → {Math.round(selectedLayer.pixels.width * resizeScale)}×{Math.round(selectedLayer.pixels.height * resizeScale)}
          </span>
        )}
      </div>
      {applyBtn('Apply Resize', () => onApplyFilter(px => applyResize(px, resizeScale, resizeScale)), !hasPixels)}

      {sec('Pixel to Discrete')}
      {categories.map(cat => (
        <div key={cat.id} className="d-flex align-items-center gap-1 mb-1">
          <input type="color"
            value={rgbToHex(cat.color)}
            onChange={e => updateCategory(cat.id, { color: hexToRgb(e.target.value) })}
            style={{ width: '1.5rem', height: '1.5rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px', flexShrink: 0 }} />
          <Form.Control size="sm" value={cat.name}
            onChange={e => updateCategory(cat.id, { name: e.target.value })}
            style={{ fontSize: '0.72rem' }} />
          <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0 }}
            onClick={() => removeCategory(cat.id)}>
            <FaTrash size={10} />
          </Button>
        </div>
      ))}
      <div className="d-flex gap-1 mb-1">
        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem' }} onClick={addCategory}>+ Category</Button>
        {applyBtn('Apply Discrete', () => onApplyFilter(px => applyPixelToDiscrete(px, categories)), !hasPixels || categories.length === 0)}
      </div>

      {sec('Pixel Color Score')}
      {colorWeights.map((cw, i) => (
        <div key={cw.id} className="d-flex align-items-center gap-1 mb-1">
          <input type="color" value={cw.color}
            onChange={e => setColorWeights(ws => ws.map(w => w.id === cw.id ? { ...w, color: e.target.value } : w))}
            style={{ width: '1.5rem', height: '1.5rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px', flexShrink: 0 }} />
          <Form.Control size="sm" type="number" value={cw.weight} min={-2} max={2} step={0.1}
            onChange={e => setColorWeights(ws => ws.map(w => w.id === cw.id ? { ...w, weight: parseFloat(e.target.value) } : w))}
            style={{ fontSize: '0.72rem', width: '4rem' }} />
          <Button size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0 }}
            onClick={() => setColorWeights(ws => ws.filter(w => w.id !== cw.id))}>
            <FaTrash size={10} />
          </Button>
        </div>
      ))}
      <Button size="sm" variant="outline-secondary" className="mb-1" style={{ fontSize: '0.72rem' }}
        onClick={() => setColorWeights(ws => [...ws, { id: uid(), color: '#00ff00', weight: 1.0 }])}>
        + Color
      </Button>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0, width: '1.5rem' }}>σ</span>
        <Form.Control size="sm" type="number" value={scoreSigma} min={1} max={100} step={1}
          onChange={e => setScoreSigma(Number(e.target.value) || 15)}
          style={{ fontSize: '0.72rem', width: '4.5rem' }} />
        <Form.Select size="sm" value={scoreCmap} onChange={e => setScoreCmap(e.target.value)}
          style={{ fontSize: '0.72rem' }}>
          {CMAPS.map(cm => <option key={cm}>{cm}</option>)}
        </Form.Select>
      </div>
      <Button size="sm" variant="primary" className="w-100"
        style={{ fontSize: '0.72rem' }}
        disabled={!hasPixels || colorWeights.length === 0 || scoreLoading}
        onClick={applyColorScore}>
        {scoreLoading ? 'Computing…' : 'Apply Color Score'}
      </Button>
    </div>
  );
}

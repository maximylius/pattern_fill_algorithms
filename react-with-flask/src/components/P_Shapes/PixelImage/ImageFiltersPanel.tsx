import { useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import { FaTrash } from 'react-icons/fa';
import {
  applyGrayscale, applyInvert, applyThreshold, applyBrightnessContrast,
  applyBlur, applyEdgeDetection, applyPixelToDiscrete, applyResize, guessDiscreteCategories,
  type Category, type ImageLayer, uid,
} from './useImageLayers';

/** "Filters" tab of the image-layer editor -- pixel-transform operations (point-wise,
 * brightness/contrast, spatial, resize, pixel-to-discrete). Loading an image and its
 * placement (rotation/SVG width) live in `ImageLayerPanel.tsx`'s "Image" tab; Detect
 * Pattern/Extract Stencil Layers/Pixel Color Score live in `ImageServicesPanel.tsx`'s
 * "Services" tab -- this used to be one monolithic panel, split per ROADMAP's image-layer
 * reorganization (mirrors the shape editor's tabbed layout). */
interface Props {
  selectedLayer: ImageLayer | null;
  onApplyFilter: (fn: (px: ImageData) => ImageData) => void;
}

export default function ImageFiltersPanel({ selectedLayer, onApplyFilter }: Props) {
  const [threshold,  setThreshold]  = useState(128);
  const [brightness, setBrightness] = useState(0);
  const [contrast,   setContrast]   = useState(0);
  const [blurRadius, setBlurRadius] = useState(2);
  const [resizeScale, setResizeScale] = useState(2.0);
  const [guessMinShare, setGuessMinShare] = useState(2);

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

  return (
    <div style={{ overflowY: 'auto', fontSize: '0.8rem', padding: '8px' }}>
      {!selectedLayer && <div className="text-muted" style={{ fontSize: '0.68rem' }}>Select a layer first.</div>}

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
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0 }}>Min share %</span>
        <Form.Control size="sm" type="number" value={guessMinShare} min={0.1} max={50} step={0.1}
          onChange={e => setGuessMinShare(Number(e.target.value) || 0.1)}
          style={{ fontSize: '0.72rem', width: '4.5rem' }} />
        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem', flex: 1 }}
          disabled={!hasPixels}
          onClick={() => {
            if (!selectedLayer?.pixels) return;
            const guessed = guessDiscreteCategories(selectedLayer.pixels, guessMinShare);
            if (guessed.length > 0) setCategories(guessed);
          }}>
          Guess
        </Button>
      </div>
      <div className="d-flex gap-1 mb-1">
        <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem' }} onClick={addCategory}>+ Category</Button>
        {applyBtn('Apply Discrete', () => onApplyFilter(px => applyPixelToDiscrete(px, categories)), !hasPixels || categories.length === 0)}
      </div>
    </div>
  );
}

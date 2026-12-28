import { useState } from 'react';
import { Form } from 'react-bootstrap';
import { GlassButton } from '../GlassForm/GlassButton';
import { FaTrash } from 'react-icons/fa';
import {
  applyGrayscale, applyInvert, applyThreshold, applyBrightnessContrast,
  applyBlur, applyEdgeDetection, applyPixelToDiscrete, guessDiscreteCategories,
  type Category, type ImageLayer, uid,
} from './useImageLayers';
import ColorPicker from '../InputFields/ColorPicker';

/** Filters tool panel (image mode) -- pixel-transform operations (point-wise, brightness/
 * contrast, spatial, pixel-to-discrete). Resize moved OUT to `ImageLayerPanel.tsx`'s "Position"
 * tool (ROADMAP: "move the resize tool from the filter tab also to there" -- it's placement-
 * shaped, not a pixel filter). Loading an image/placement live in `ImageLayerPanel.tsx`'s Insert/
 * Position tools; Detect Pattern/Extract Stencil Layers/Pixel Color Score live in
 * `ImageServicesPanel.tsx`, shared by the 3 Services toolbar buttons (`ImageToolbar.tsx`). */
interface Props {
  selectedLayer: ImageLayer | null;
  onApplyFilter: (fn: (px: ImageData) => ImageData) => void;
}

export default function ImageFiltersPanel({ selectedLayer, onApplyFilter }: Props) {
  const [threshold,  setThreshold]  = useState(128);
  const [brightness, setBrightness] = useState(0);
  const [contrast,   setContrast]   = useState(0);
  const [blurRadius, setBlurRadius] = useState(2);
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
    <GlassButton size="sm" variant="outline-secondary" className="w-100 mb-1" onClick={fn} disabled={disabled}
      style={{ fontSize: '0.72rem', padding: '2px 0' }}>
      {label}
    </GlassButton>
  );

  return (
    <div style={{ overflowY: 'auto', fontSize: '0.8rem', padding: '8px' }}>
      {!selectedLayer && <div className="text-muted" style={{ fontSize: '0.68rem' }}>Select a layer first.</div>}

      {sec('Point-wise')}
      <div className="d-flex gap-1 mb-1">
        <GlassButton size="sm" variant="outline-secondary" className="flex-grow-1" style={{ fontSize: '0.72rem' }}
          onClick={() => onApplyFilter(applyGrayscale)} disabled={!hasPixels}>
          Grayscale
        </GlassButton>
        <GlassButton size="sm" variant="outline-secondary" className="flex-grow-1" style={{ fontSize: '0.72rem' }}
          onClick={() => onApplyFilter(applyInvert)} disabled={!hasPixels}>
          Invert
        </GlassButton>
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

      {sec('Pixel to Discrete')}
      {categories.map(cat => (
        <div key={cat.id} className="d-flex align-items-center gap-1 mb-1">
          <ColorPicker
            value={rgbToHex(cat.color)}
            onChange={hex => updateCategory(cat.id, { color: hexToRgb(hex) })}
            size={22} />
          <Form.Control size="sm" value={cat.name}
            onChange={e => updateCategory(cat.id, { name: e.target.value })}
            style={{ fontSize: '0.72rem' }} />
          <GlassButton size="sm" variant="link" style={{ padding: 0, color: '#dc3545', flexShrink: 0 }}
            onClick={() => removeCategory(cat.id)}>
            <FaTrash size={10} />
          </GlassButton>
        </div>
      ))}
      <div className="d-flex align-items-center gap-1 mb-1">
        <span style={{ fontSize: '0.72rem', color: '#555', flexShrink: 0 }}>Min share %</span>
        <Form.Control size="sm" type="number" value={guessMinShare} min={0.1} max={50} step={0.1}
          onChange={e => setGuessMinShare(Number(e.target.value) || 0.1)}
          style={{ fontSize: '0.72rem', width: '4.5rem' }} />
        <GlassButton size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem', flex: 1 }}
          disabled={!hasPixels}
          onClick={() => {
            if (!selectedLayer?.pixels) return;
            const guessed = guessDiscreteCategories(selectedLayer.pixels, guessMinShare);
            if (guessed.length > 0) setCategories(guessed);
          }}>
          Guess
        </GlassButton>
      </div>
      <div className="d-flex gap-1 mb-1">
        <GlassButton size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem' }} onClick={addCategory}>+ Category</GlassButton>
        {applyBtn('Apply Discrete', () => onApplyFilter(px => applyPixelToDiscrete(px, categories)), !hasPixels || categories.length === 0)}
      </div>
    </div>
  );
}

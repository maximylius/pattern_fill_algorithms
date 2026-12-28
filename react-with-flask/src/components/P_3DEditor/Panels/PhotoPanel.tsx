import { useState } from 'react';
import { PanelButton } from '../../P_Shapes/GlassForm/PanelButton';
import { useScene3DStore } from '../store/scene3DStore';

const PRESETS: { label: string; width: number; height: number }[] = [
  { label: '1024 x 1024', width: 1024, height: 1024 },
  { label: '1920 x 1080', width: 1920, height: 1080 },
  { label: '1080 x 1920', width: 1080, height: 1920 },
  { label: '2048 x 2048', width: 2048, height: 2048 },
  { label: '3840 x 2160', width: 3840, height: 2160 },
];
const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 };
const label: React.CSSProperties = { fontSize: '0.75rem', fontWeight: 600, width: '4.6rem', flexShrink: 0 };

/** Photo mode: a picture of the scene through the current camera, of a chosen size and field of view. It is offered to the 2D editor as an image (it asks which
 *  image layer gets it). */
export default function PhotoPanel() {
  const requestPhoto = useScene3DStore(s => s.requestPhoto);
  const bookmarks = useScene3DStore(s => s.cameraBookmarks);
  const [viewId, setViewId] = useState('');
  const [width, setWidth] = useState(1024);
  const [height, setHeight] = useState(1024);
  const [fov, setFov] = useState(50);

  return (
    <div style={{ padding: '0.25rem' }} data-testid="photo-panel">
      <div style={row}>
        <span style={label}>Camera</span>
        <select className="chrome3d-select" style={{ flex: 1, minWidth: 0 }} value={bookmarks.some(b => b.id === viewId) ? viewId : ''} data-testid="photo-view" onChange={e => setViewId(e.target.value)}>
          <option value="">Current view</option>
          {bookmarks.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <div style={row}>
        <span style={label}>Size</span>
        <select className="chrome3d-select" data-testid="photo-preset" value="" onChange={e => { const p = PRESETS[Number(e.target.value)]; if (p) { setWidth(p.width); setHeight(p.height); } }}>
          <option value="" disabled>Preset…</option>
          {PRESETS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
        </select>
      </div>
      <div style={row}>
        <span style={label}>Pixels</span>
        <input type="number" className="chrome3d-number" style={{ width: '4.5rem' }} min={16} max={8192} value={width} data-testid="photo-width" onChange={e => setWidth(Number(e.target.value) || 16)} />
        <span>x</span>
        <input type="number" className="chrome3d-number" style={{ width: '4.5rem' }} min={16} max={8192} value={height} data-testid="photo-height" onChange={e => setHeight(Number(e.target.value) || 16)} />
      </div>
      <div style={row}>
        <span style={label} title="How wide the view is: a small angle zooms in (narrow), a large one takes in more (wide)">Angle {fov}°</span>
        <input type="range" min={10} max={120} step={1} value={fov} style={{ flex: 1 }} data-testid="photo-fov" aria-label="Field of view" onChange={e => setFov(Number(e.target.value))} />
      </div>
      <PanelButton look="primary" data-testid="photo-take" style={{ width: '100%' }} onClick={() => { const view = bookmarks.find(b => b.id === viewId); requestPhoto({ width, height, fov, ...(view ? { view: { position: view.position, target: view.target } } : {}) }); }}>Take photo</PanelButton>
      <div style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.55)', marginTop: 8 }}>
        Takes the picture through the current camera, or from a saved camera view. The 2D editor then asks which image layer gets it (a new one or an existing one).
      </div>
    </div>
  );
}

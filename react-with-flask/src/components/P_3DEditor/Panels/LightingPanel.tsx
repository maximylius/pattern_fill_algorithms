import { Button } from '../../ui/Button';
import { DropdownMenu, DropdownMenuItem } from '../../ui/DropdownMenu';
import { useScene3DStore } from '../store/scene3DStore';
import ColorSwatchPicker from '../../ColorSwatchPicker';
import type { LightKind } from '../types';

const LIGHT_KINDS: { kind: LightKind; label: string }[] = [
  { kind: 'ambient', label: 'Ambient Light' },
  { kind: 'directional', label: 'Directional Light' },
  { kind: 'point', label: 'Point Light' },
];

export default function LightingPanel() {
  const selectedLightId = useScene3DStore(s => s.selectedLightId);
  const light = useScene3DStore(s => s.lights.find(l => l.id === s.selectedLightId));
  const addLight = useScene3DStore(s => s.addLight);
  const updateLight = useScene3DStore(s => s.updateLight);

  return (
    <div style={{ padding: '0 0.25rem' }}>
      <div style={{ marginBottom: '0.5rem' }}>
        <DropdownMenu trigger={<Button size="sm" variant="outline-primary">Add Light</Button>}>
          {LIGHT_KINDS.map(l => (
            <DropdownMenuItem key={l.kind} onSelect={() => addLight(l.kind)}>{l.label}</DropdownMenuItem>
          ))}
        </DropdownMenu>
      </div>

      {selectedLightId && light ? (
        <>
          <div style={{ marginBottom: '0.5rem' }}>
            <label style={{ display: 'block', fontSize: '0.875em', marginBottom: '0.25rem' }}>Color</label>
            <ColorSwatchPicker
              size={28}
              value={light.color}
              onChange={hex => updateLight(selectedLightId, { color: hex })}
            />
          </div>
          <div style={{ marginBottom: '0.5rem' }}>
            <label style={{ display: 'block', fontSize: '0.875em', marginBottom: '0.25rem' }}>Intensity ({light.intensity.toFixed(2)})</label>
            <input
              type="range"
              min={0}
              max={5}
              step={0.05}
              value={light.intensity}
              onChange={e => updateLight(selectedLightId, { intensity: Number(e.target.value) })}
              style={{ width: '100%' }}
            />
          </div>
        </>
      ) : (
        <div style={{ color: '#6c757d', fontSize: '0.875em' }}>Select a light to edit it.</div>
      )}
    </div>
  );
}

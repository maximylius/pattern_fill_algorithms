import { Form, Dropdown } from 'react-bootstrap';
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
    <div className="px-1">
      <Dropdown className="mb-2">
        <Dropdown.Toggle size="sm" variant="outline-primary">Add Light</Dropdown.Toggle>
        <Dropdown.Menu>
          {LIGHT_KINDS.map(l => (
            <Dropdown.Item key={l.kind} onClick={() => addLight(l.kind)}>{l.label}</Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown>

      {selectedLightId && light ? (
        <>
          <Form.Group className="mb-2">
            <Form.Label className="small mb-1">Color</Form.Label>
            <ColorSwatchPicker
              size={28}
              value={light.color}
              onChange={hex => updateLight(selectedLightId, { color: hex })}
            />
          </Form.Group>
          <Form.Group className="mb-2">
            <Form.Label className="small mb-1">Intensity ({light.intensity.toFixed(2)})</Form.Label>
            <Form.Range
              min={0}
              max={5}
              step={0.05}
              value={light.intensity}
              onChange={e => updateLight(selectedLightId, { intensity: Number(e.target.value) })}
            />
          </Form.Group>
        </>
      ) : (
        <div className="text-muted small">Select a light to edit it.</div>
      )}
    </div>
  );
}

import { Button, ButtonGroup, Dropdown, Form } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';
import type { EnvironmentPreset, ShadowQuality } from '../types';

const ENVIRONMENT_OPTIONS: { value: EnvironmentPreset; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'city', label: 'City' },
  { value: 'sunset', label: 'Sunset' },
  { value: 'dawn', label: 'Dawn' },
  { value: 'night', label: 'Night' },
  { value: 'warehouse', label: 'Warehouse' },
  { value: 'forest', label: 'Forest' },
  { value: 'apartment', label: 'Apartment' },
  { value: 'studio', label: 'Studio' },
  { value: 'park', label: 'Park' },
  { value: 'lobby', label: 'Lobby' },
];

const SHADOW_OPTIONS: { value: ShadowQuality; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
];

export default function ViewportToolbar() {
  const snapEnabled = useScene3DStore(s => s.snapEnabled);
  const snapSize = useScene3DStore(s => s.snapSize);
  const toggleSnap = useScene3DStore(s => s.toggleSnap);
  const setSnapSize = useScene3DStore(s => s.setSnapSize);
  const wireframe = useScene3DStore(s => s.wireframe);
  const toggleWireframe = useScene3DStore(s => s.toggleWireframe);
  const shadowQuality = useScene3DStore(s => s.shadowQuality);
  const setShadowQuality = useScene3DStore(s => s.setShadowQuality);
  const shadowIntensity = useScene3DStore(s => s.shadowIntensity);
  const setShadowIntensity = useScene3DStore(s => s.setShadowIntensity);
  const environmentPreset = useScene3DStore(s => s.environmentPreset);
  const setEnvironmentPreset = useScene3DStore(s => s.setEnvironmentPreset);
  const requestExportGltf = useScene3DStore(s => s.requestExportGltf);
  const requestExportScreenshot = useScene3DStore(s => s.requestExportScreenshot);
  const panMode = useScene3DStore(s => s.panMode);
  const togglePanMode = useScene3DStore(s => s.togglePanMode);

  return (
    <div className="d-flex align-items-center gap-2 flex-wrap">
      <ButtonGroup size="sm">
        <Button
          variant={snapEnabled ? 'primary' : 'outline-secondary'}
          onClick={toggleSnap}
          title="Snap to grid while dragging the move gizmo"
        >
          Snap
        </Button>
        <Button variant={wireframe ? 'primary' : 'outline-secondary'} onClick={toggleWireframe} title="Wireframe view">
          Wireframe
        </Button>
        <Button
          variant={panMode ? 'primary' : 'outline-secondary'}
          onClick={togglePanMode}
          title="When on, left-drag pans the camera instead of orbiting (right-drag always pans either way)"
        >
          Pan Mode
        </Button>
      </ButtonGroup>

      {snapEnabled && (
        <Form.Select
          size="sm"
          style={{ width: 90 }}
          value={snapSize}
          onChange={e => setSnapSize(Number(e.target.value))}
        >
          <option value={0.1}>0.1</option>
          <option value={0.25}>0.25</option>
          <option value={0.5}>0.5</option>
          <option value={1}>1.0</option>
        </Form.Select>
      )}

      <Dropdown>
        <Dropdown.Toggle size="sm" variant="outline-secondary" title="Shadow map resolution -- higher is crisper, same idea as a texture/antialiasing quality setting">
          Shadows: {SHADOW_OPTIONS.find(o => o.value === shadowQuality)?.label}
        </Dropdown.Toggle>
        <Dropdown.Menu>
          {SHADOW_OPTIONS.map(o => (
            <Dropdown.Item key={o.value} active={o.value === shadowQuality} onClick={() => setShadowQuality(o.value)}>{o.label}</Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown>

      {shadowQuality !== 'off' && (
        <div className="d-flex align-items-center gap-1" title="Shadow darkness -- independent of resolution above">
          <span className="small text-muted text-nowrap">Darkness</span>
          <Form.Range
            id="shadow-intensity-slider"
            style={{ width: 70 }}
            min={0}
            max={1}
            step={0.05}
            value={shadowIntensity}
            onChange={e => setShadowIntensity(Number(e.target.value))}
          />
        </div>
      )}

      <Dropdown>
        <Dropdown.Toggle size="sm" variant="outline-secondary">
          Environment: {ENVIRONMENT_OPTIONS.find(o => o.value === environmentPreset)?.label}
        </Dropdown.Toggle>
        <Dropdown.Menu>
          {ENVIRONMENT_OPTIONS.map(o => (
            <Dropdown.Item key={o.value} active={o.value === environmentPreset} onClick={() => setEnvironmentPreset(o.value)}>{o.label}</Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown>

      <Dropdown>
        <Dropdown.Toggle size="sm" variant="outline-secondary">Export</Dropdown.Toggle>
        <Dropdown.Menu>
          <Dropdown.Item onClick={requestExportGltf}>Export glTF (.glb)</Dropdown.Item>
          <Dropdown.Item onClick={requestExportScreenshot}>Export Screenshot (.png)</Dropdown.Item>
        </Dropdown.Menu>
      </Dropdown>
    </div>
  );
}

import { Form, Row, Col } from 'react-bootstrap';
import { PanelButton } from '../../P_Shapes/GlassForm/PanelButton';
import { useScene3DStore } from '../store/scene3DStore';
import type { Vec3 } from '../types';

const RAD2DEG = 180 / Math.PI;
const DEG2RAD = Math.PI / 180;

function Vec3Row({
  label,
  value,
  step,
  onChange,
  onEditStart,
}: {
  label: string;
  value: Vec3;
  step: number;
  onChange: (v: Vec3) => void;
  onEditStart: () => void;
}) {
  return (
    <Row className="mb-2 align-items-center g-1">
      <Col xs={3} className="small text-muted">{label}</Col>
      {(['x', 'y', 'z'] as const).map((axis, i) => (
        <Col xs={3} key={axis}>
          <Form.Control
            size="sm"
            type="number"
            step={step}
            value={Number(value[i].toFixed(3))}
            onFocus={onEditStart}
            onChange={e => {
              const next: Vec3 = [...value] as Vec3;
              next[i] = Number(e.target.value) || 0;
              onChange(next);
            }}
          />
        </Col>
      ))}
    </Row>
  );
}

export default function TransformNumericPanel() {
  const selectedObjectId = useScene3DStore(s => s.selectedObjectId);
  const selectedObjectIds = useScene3DStore(s => s.selectedObjectIds);
  const selectedLightId = useScene3DStore(s => s.selectedLightId);
  const object = useScene3DStore(s => s.objects.find(o => o.id === s.selectedObjectId));
  const light = useScene3DStore(s => s.lights.find(l => l.id === s.selectedLightId));
  const updateTransform = useScene3DStore(s => s.updateTransform);
  const updateLight = useScene3DStore(s => s.updateLight);
  const transformMode = useScene3DStore(s => s.transformMode);
  const setTransformMode = useScene3DStore(s => s.setTransformMode);
  const commitHistory = useScene3DStore(s => s.commitHistory);

  if (selectedLightId && light) {
    return (
      <div className="px-1">
        <Vec3Row
          label="Position"
          value={light.position}
          step={0.1}
          onEditStart={commitHistory}
          onChange={v => updateLight(selectedLightId, { position: v })}
        />
      </div>
    );
  }

  if (selectedObjectIds.length > 1) {
    return (
      <div className="text-muted small px-2">
        {selectedObjectIds.length} objects selected — drag the Move gizmo in the viewport to
        reposition them together (rotate/scale aren't offered for multi-selection).
      </div>
    );
  }

  if (!selectedObjectId || !object) {
    return <div className="text-muted small px-2">Select an object to edit its transform.</div>;
  }

  const { transform } = object;
  const rotationDeg: Vec3 = transform.rotation.map(r => r * RAD2DEG) as Vec3;

  return (
    <div className="px-1">
      {/* one connected button group (the floating panels' key group): the gizmo mode */}
      <div className="panel-key-group mb-2" role="group" aria-label="Transform mode" style={{ display: 'flex' }}>
        {([['translate', 'Move'], ['rotate', 'Rotate'], ['scale', 'Scale']] as const).map(([mode, label]) => (
          <PanelButton key={mode} pressed={transformMode === mode} onClick={() => setTransformMode(mode)} data-testid={`transform-mode-${mode}`} style={{ flex: '1 1 0' }}>{label}</PanelButton>
        ))}
      </div>
      <Vec3Row
        label="Position"
        value={transform.position}
        step={0.1}
        onEditStart={commitHistory}
        onChange={v => updateTransform(selectedObjectId, { position: v })}
      />
      <Vec3Row
        label="Rotation°"
        value={rotationDeg}
        step={1}
        onEditStart={commitHistory}
        onChange={v => updateTransform(selectedObjectId, { rotation: v.map(d => d * DEG2RAD) as Vec3 })}
      />
      <Vec3Row
        label="Scale"
        value={transform.scale}
        step={0.1}
        onEditStart={commitHistory}
        onChange={v => updateTransform(selectedObjectId, { scale: v })}
      />
    </div>
  );
}

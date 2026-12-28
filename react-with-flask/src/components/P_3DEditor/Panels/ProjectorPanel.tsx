import { useMemo, useRef, useState } from 'react';
import { Button, Form, ListGroup } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';
import { useLayerNamesRegistry } from '../../../stores/layerNamesRegistry';
import ColorSwatchPicker from '../../ColorSwatchPicker';
import type { SceneProjector, Vec3 } from '../types';

function Vec3Row({ label, value, step, onChange }: { label: string; value: Vec3; step: number; onChange: (v: Vec3) => void }) {
  return (
    <div className="d-flex align-items-center gap-1 mb-1">
      <span className="small text-muted" style={{ width: 60 }}>{label}</span>
      {(['x', 'y', 'z'] as const).map((axis, i) => (
        <Form.Control
          key={axis}
          size="sm"
          type="number"
          step={step}
          style={{ width: 60 }}
          value={Number(value[i].toFixed(3))}
          onChange={e => {
            const next: Vec3 = [...value] as Vec3;
            next[i] = Number(e.target.value) || 0;
            onChange(next);
          }}
        />
      ))}
    </div>
  );
}

/** Per-object opt-out checklist -- real-world projectors light up everything in their cone by
 *  default, so this is deliberately an exclude list, not an include list (see `SceneProjector`'s
 *  doc comment). Only lists actual solid/mesh objects (groups have no geometry of their own to
 *  light). */
function ExclusionChecklist({ projector }: { projector: SceneProjector }) {
  // `useScene3DStore` (zustand) requires each selector to return a referentially-stable value
  // across renders that didn't actually change it -- `.filter(...)` inline in the selector builds
  // a brand-new array every call, which zustand's `useSyncExternalStore`-based subscription reads
  // as "the snapshot changed", re-rendering forever. Select the raw `objects` array (stable unless
  // the store itself replaces it) and filter with `useMemo` instead.
  const objects = useScene3DStore(s => s.objects);
  const solids = useMemo(() => objects.filter(o => o.kind !== 'group'), [objects]);
  const toggleProjectorExclusion = useScene3DStore(s => s.toggleProjectorExclusion);

  if (solids.length === 0) return <div className="text-muted small">No objects in the scene yet.</div>;

  return (
    <div style={{ maxHeight: 140, overflowY: 'auto' }}>
      {solids.map(o => (
        <Form.Check
          key={o.id}
          type="checkbox"
          className="small"
          label={o.name}
          checked={!projector.excludedObjectIds.includes(o.id)}
          onChange={() => toggleProjectorExclusion(projector.id, o.id)}
        />
      ))}
    </div>
  );
}

function ProjectorEditor({ projector }: { projector: SceneProjector }) {
  const updateProjector = useScene3DStore(s => s.updateProjector);
  const layerNames = useLayerNamesRegistry(s => s.layers);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pickedLayerId, setPickedLayerId] = useState('');

  return (
    <div className="px-1">
      <Form.Group className="mb-2">
        <Form.Check
          type="switch"
          label="Enabled"
          checked={projector.enabled}
          onChange={e => updateProjector(projector.id, { enabled: e.target.checked })}
        />
      </Form.Group>

      <Vec3Row label="Position" value={projector.position} step={0.25} onChange={v => updateProjector(projector.id, { position: v })} />
      <Vec3Row label="Aim at" value={projector.targetPosition} step={0.25} onChange={v => updateProjector(projector.id, { targetPosition: v })} />

      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Cone angle ({(projector.angle * 180 / Math.PI).toFixed(0)}°)</Form.Label>
        <Form.Range
          min={1}
          max={89}
          step={1}
          value={projector.angle * 180 / Math.PI}
          onChange={e => updateProjector(projector.id, { angle: Number(e.target.value) * Math.PI / 180 })}
        />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Soft edge ({projector.penumbra.toFixed(2)})</Form.Label>
        <Form.Range min={0} max={1} step={0.05} value={projector.penumbra} onChange={e => updateProjector(projector.id, { penumbra: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Range (0 = unlimited, {projector.distance})</Form.Label>
        <Form.Range min={0} max={40} step={1} value={projector.distance} onChange={e => updateProjector(projector.id, { distance: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Intensity ({projector.intensity.toFixed(2)})</Form.Label>
        <Form.Range min={0} max={10} step={0.1} value={projector.intensity} onChange={e => updateProjector(projector.id, { intensity: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1 d-block">Color</Form.Label>
        <ColorSwatchPicker size={28} value={projector.color} onChange={hex => updateProjector(projector.id, { color: hex })} />
      </Form.Group>

      <Form.Label className="small mb-1 d-block">Projected image</Form.Label>
      <div className="d-flex gap-2 mb-2">
        <Button size="sm" variant="outline-secondary" onClick={() => fileInputRef.current?.click()}>
          {projector.imageUrl ? 'Replace image' : 'Upload image'}
        </Button>
        {(projector.imageUrl || projector.layerId) && (
          <Button size="sm" variant="outline-danger" onClick={() => updateProjector(projector.id, { imageUrl: undefined, layerId: undefined })}>
            Clear
          </Button>
        )}
      </div>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) updateProjector(projector.id, { imageUrl: URL.createObjectURL(file), layerId: undefined });
          e.target.value = '';
        }}
      />
      <div className="d-flex align-items-center gap-2 mb-2">
        <Form.Select size="sm" style={{ maxWidth: 180 }} value={pickedLayerId} onChange={e => setPickedLayerId(e.target.value)}>
          <option value="">— pick a 2D shapes layer —</option>
          {layerNames.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Form.Select>
        <Button
          size="sm"
          variant="outline-secondary"
          disabled={!pickedLayerId}
          onClick={() => updateProjector(projector.id, { layerId: pickedLayerId, imageUrl: undefined })}
        >
          Project this layer
        </Button>
      </div>
      {projector.layerId && (
        <>
          <div className="text-muted small mb-2">
            Projecting the live "{layerNames.find(l => l.id === projector.layerId)?.name ?? projector.layerId}" layer.
          </div>
          <Form.Group className="mb-2">
            <Form.Label className="small mb-1">Resolution ({projector.layerResolution ?? 512}px)</Form.Label>
            <Form.Range
              min={128}
              max={2048}
              step={128}
              value={projector.layerResolution ?? 512}
              onChange={e => updateProjector(projector.id, { layerResolution: Number(e.target.value) })}
            />
          </Form.Group>
        </>
      )}

      <div className="text-muted mb-2" style={{ fontSize: '0.7rem' }}>
        A real spotlight with an image -- it shines on whatever surface its cone actually reaches
        (curved or flat), correctly occluded by anything in front, exactly like a real projector.
      </div>

      <Form.Label className="small mb-1 d-block">Affects (uncheck to exclude)</Form.Label>
      <ExclusionChecklist projector={projector} />
    </div>
  );
}

export default function ProjectorPanel() {
  const projectors = useScene3DStore(s => s.projectors);
  const selectedProjectorId = useScene3DStore(s => s.selectedProjectorId);
  const addProjector = useScene3DStore(s => s.addProjector);
  const removeProjector = useScene3DStore(s => s.removeProjector);
  const updateProjector = useScene3DStore(s => s.updateProjector);
  const selectProjector = useScene3DStore(s => s.selectProjector);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingName, setRenamingName] = useState('');

  const selected = projectors.find(p => p.id === selectedProjectorId);

  return (
    <div className="px-1" id="projector-panel">
      <div className="d-flex align-items-center justify-content-end mb-1">
        <Button size="sm" variant="outline-primary" onClick={addProjector}>+ New</Button>
      </div>

      {projectors.length === 0 && <div className="text-muted small mb-2">No projectors yet -- a real perspective spotlight, not the flat Decal box above.</div>}

      <ListGroup className="mb-2">
        {projectors.map(p => (
          <ListGroup.Item key={p.id} as="div" className="d-flex align-items-center gap-1 py-1 px-2">
            <Button
              size="sm"
              variant={selectedProjectorId === p.id ? 'primary' : 'outline-secondary'}
              className="flex-grow-1 text-start"
              onClick={() => selectProjector(selectedProjectorId === p.id ? null : p.id)}
              onDoubleClick={() => { setRenamingId(p.id); setRenamingName(p.name); }}
              title="Click to select, double-click to rename"
            >
              {renamingId === p.id ? (
                <Form.Control
                  size="sm"
                  autoFocus
                  value={renamingName}
                  onClick={e => e.stopPropagation()}
                  onChange={e => setRenamingName(e.target.value)}
                  onBlur={() => { updateProjector(p.id, { name: renamingName.trim() || p.name }); setRenamingId(null); }}
                  onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                />
              ) : (p.enabled ? p.name : `${p.name} (off)`)}
            </Button>
            <Button size="sm" variant="outline-danger" onClick={() => removeProjector(p.id)} title="Delete">✕</Button>
          </ListGroup.Item>
        ))}
      </ListGroup>

      {selected ? <ProjectorEditor projector={selected} /> : <div className="text-muted small">Select a projector to edit it.</div>}
    </div>
  );
}

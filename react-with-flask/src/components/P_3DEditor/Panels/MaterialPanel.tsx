import { useEffect, useRef, useState } from 'react';
import { Form, Button, ButtonGroup } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';
import { useLayerNamesRegistry } from '../../../stores/layerNamesRegistry';
import ColorSwatchPicker from '../../ColorSwatchPicker';
import type { DecalConfig, MaterialProps, SceneObject, UvProjection, Vec3 } from '../types';

const UV_PROJECTIONS: { value: UvProjection; label: string }[] = [
  { value: 'native', label: 'Native (default per-shape)' },
  { value: 'planar', label: 'Planar (flat projection, no wrap)' },
  { value: 'cylindrical', label: 'Cylindrical (wraps around one axis)' },
  { value: 'spherical', label: 'Spherical (lat-long, like a globe)' },
];

function MaterialFieldsEditor({
  material,
  onChange,
  supportsTexture,
}: {
  material: MaterialProps;
  onChange: (patch: Partial<MaterialProps>) => void;
  supportsTexture: boolean;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const scale = material.textureScale ?? { x: 1, y: 1 };
  const offset = material.textureOffset ?? { x: 0, y: 0 };

  return (
    <div className="px-1">
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Color</Form.Label>
        <ColorSwatchPicker
          size={28}
          value={material.color}
          disabled={!!material.textureUrl}
          onChange={hex => onChange({ color: hex })}
        />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Roughness ({material.roughness.toFixed(2)})</Form.Label>
        <Form.Range min={0} max={1} step={0.01} value={material.roughness} onChange={e => onChange({ roughness: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Metalness ({material.metalness.toFixed(2)})</Form.Label>
        <Form.Range min={0} max={1} step={0.01} value={material.metalness} onChange={e => onChange({ metalness: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Surface bump ({(material.bumpStrength ?? 0).toFixed(2)})</Form.Label>
        <Form.Range
          min={0}
          max={1}
          step={0.02}
          value={material.bumpStrength ?? 0}
          onChange={e => onChange({ bumpStrength: Number(e.target.value) })}
          title='"Lay a blanket over the scene" pattern distortion -- procedural speckle bump, distorts how light scatters off the surface. 0 = off.'
        />
      </Form.Group>
      {(material.bumpStrength ?? 0) > 0 && (
        <>
          <Form.Group className="mb-2">
            <Form.Label className="small mb-1">Bump size ({(material.bumpScale ?? 8).toFixed(1)})</Form.Label>
            <Form.Range
              min={1}
              max={30}
              step={0.5}
              value={material.bumpScale ?? 8}
              onChange={e => onChange({ bumpScale: Number(e.target.value) })}
              title="Higher = smaller/denser speckle, lower = broader undulations"
            />
          </Form.Group>
          <div className="d-flex gap-2 mb-2">
            <Button size="sm" variant="outline-secondary" onClick={() => onChange({ bumpSeed: Math.floor(Math.random() * 10000) })}>
              Randomize pattern
            </Button>
          </div>
        </>
      )}
      {supportsTexture && (
        <>
          <Form.Group className="mb-2">
            <Form.Label className="small mb-1 d-block">UV wrap</Form.Label>
            <Form.Select aria-label="UV wrap" size="sm" value={material.uvProjection ?? 'native'} onChange={e => onChange({ uvProjection: e.target.value as UvProjection })}>
              {UV_PROJECTIONS.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
            </Form.Select>
          </Form.Group>
          <Form.Group className="mb-2">
            <Form.Label className="small mb-1 d-block">Texture</Form.Label>
            <div className="d-flex gap-2 mb-2">
              <Button size="sm" variant="outline-secondary" onClick={() => fileInputRef.current?.click()}>
                {material.textureUrl ? 'Replace image' : 'Upload image'}
              </Button>
              {material.textureUrl && (
                <Button size="sm" variant="outline-danger" onClick={() => onChange({ textureUrl: undefined })}>
                  Clear
                </Button>
              )}
            </div>
            {material.textureUrl && (
              <>
                <div className="d-flex align-items-center gap-2 mb-1">
                  <span className="small text-muted" style={{ width: 40 }}>Tile</span>
                  <Form.Control
                    size="sm" type="number" step={0.5} min={0.1} style={{ width: 70 }}
                    value={scale.x}
                    onChange={e => onChange({ textureScale: { x: Number(e.target.value) || 1, y: scale.y } })}
                  />
                  <span className="small text-muted">×</span>
                  <Form.Control
                    size="sm" type="number" step={0.5} min={0.1} style={{ width: 70 }}
                    value={scale.y}
                    onChange={e => onChange({ textureScale: { x: scale.x, y: Number(e.target.value) || 1 } })}
                  />
                </div>
                <div className="d-flex align-items-center gap-2">
                  <span className="small text-muted" style={{ width: 40 }}>Offset</span>
                  <Form.Control
                    size="sm" type="number" step={0.05} style={{ width: 70 }}
                    value={offset.x}
                    onChange={e => onChange({ textureOffset: { x: Number(e.target.value) || 0, y: offset.y } })}
                  />
                  <span className="small text-muted">,</span>
                  <Form.Control
                    size="sm" type="number" step={0.05} style={{ width: 70 }}
                    value={offset.y}
                    onChange={e => onChange({ textureOffset: { x: offset.x, y: Number(e.target.value) || 0 } })}
                  />
                </div>
              </>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={e => {
                const file = e.target.files?.[0];
                if (file) onChange({ textureUrl: URL.createObjectURL(file) });
                e.target.value = '';
              }}
            />
          </Form.Group>
        </>
      )}
    </div>
  );
}

const DEFAULT_DECAL = (): DecalConfig => ({
  position: [0, 0, 0.5],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
});

/** The real 3D->2D vector-projection round-trip (ROADMAP_R3F.md): sends the target mesh + the
 *  projected layer's shapes to `/api/project-2d-layer/warp`, which raycasts each polygon point
 *  through the projector onto the mesh and returns the warped result in mesh-UV space; on success
 *  those are materialized as real, visible, interactive shapes in the chosen output layer (see
 *  `materializeWarpedShapes.ts`). Only offered when the decal is projecting a live 2D layer
 *  (`decal.layerId`) -- warping an uploaded photo back to vector shapes doesn't make sense. */
function WarpBackTo2D({ objectId, sourceLayerId }: { objectId: string; sourceLayerId: string }) {
  const requestWarp = useScene3DStore(s => s.requestWarp);
  const result = useScene3DStore(s => s.warpResult);
  const layerNames = useLayerNamesRegistry(s => s.layers);
  const [outputLayerId, setOutputLayerId] = useState('');

  return (
    <div className="mt-2 pt-2 border-top">
      <Form.Label className="small mb-1 d-block">Warp back to 2D (get real polygons out)</Form.Label>
      <div className="d-flex align-items-center gap-2 mb-2">
        <Form.Select size="sm" style={{ maxWidth: 180 }} value={outputLayerId} onChange={e => setOutputLayerId(e.target.value)}>
          <option value="">— output layer —</option>
          {layerNames.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Form.Select>
        <Button
          size="sm"
          variant="outline-primary"
          disabled={!outputLayerId || result?.loading}
          onClick={() => requestWarp(objectId, outputLayerId)}
        >
          Warp
        </Button>
      </div>
      <div className="text-muted" style={{ fontSize: '0.7rem' }}>
        Raycasts every point of "{layerNames.find(l => l.id === sourceLayerId)?.name ?? sourceLayerId}"'s
        shapes through the projector onto this object's surface, then creates the warped result as
        real shapes in the output layer above. The output layer must already exist and have been
        opened at least once in the 2D editor.
      </div>
      {result?.loading && <div className="small text-muted mt-1">Warping…</div>}
      {result?.error && <div className="small text-danger mt-1">{result.error}</div>}
      {result?.created != null && <div className="small text-success mt-1">Created {result.created} shape(s).</div>}
    </div>
  );
}

/** "Nicer controls" for the projector -- a draggable gizmo + visible wireframe in the viewport
 *  (`Scene/DecalGizmoBox.tsx`), controlled just like an object's own move/rotate gizmo, instead of
 *  only the raw numeric fields below. Auto-clears when this object stops being edited (selection
 *  changes, panel unmounts) so a stale gizmo doesn't linger on an object that's no longer selected. */
function ProjectorGizmoToggle({ objectId }: { objectId: string }) {
  const gizmoTargetId = useScene3DStore(s => s.decalGizmoTargetId);
  const setGizmoTarget = useScene3DStore(s => s.setDecalGizmoTarget);
  const gizmoMode = useScene3DStore(s => s.decalGizmoMode);
  const setGizmoMode = useScene3DStore(s => s.setDecalGizmoMode);
  const active = gizmoTargetId === objectId;

  useEffect(() => {
    return () => {
      if (useScene3DStore.getState().decalGizmoTargetId === objectId) {
        useScene3DStore.getState().setDecalGizmoTarget(null);
      }
    };
  }, [objectId]);

  return (
    <div className="d-flex align-items-center gap-2 mb-2">
      <Button
        size="sm"
        variant={active ? 'primary' : 'outline-secondary'}
        onClick={() => setGizmoTarget(active ? null : objectId)}
      >
        {active ? 'Adjusting in viewport…' : 'Adjust in viewport'}
      </Button>
      {active && (
        <ButtonGroup size="sm">
          <Button variant={gizmoMode === 'translate' ? 'primary' : 'outline-secondary'} onClick={() => setGizmoMode('translate')}>Move</Button>
          <Button variant={gizmoMode === 'rotate' ? 'primary' : 'outline-secondary'} onClick={() => setGizmoMode('rotate')}>Rotate</Button>
        </ButtonGroup>
      )}
    </div>
  );
}

function DecalEditor({ object }: { object: SceneObject }) {
  const setDecal = useScene3DStore(s => s.setDecal);
  const layerNames = useLayerNamesRegistry(s => s.layers);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const decal = object.decal;
  const [pickedLayerId, setPickedLayerId] = useState('');

  const vec3Row = (label: string, value: Vec3, step: number, onChange: (v: Vec3) => void) => (
    <div className="d-flex align-items-center gap-1 mb-1">
      <span className="small text-muted" style={{ width: 50 }}>{label}</span>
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

  return (
    <div className="px-1">
      <Form.Label className="small mb-1 d-block">Projected Image (like a projector)</Form.Label>
      <div className="d-flex gap-2 mb-2">
        <Button size="sm" variant="outline-secondary" onClick={() => fileInputRef.current?.click()}>
          {decal ? 'Replace image' : 'Upload image'}
        </Button>
        {decal && (
          <Button size="sm" variant="outline-danger" onClick={() => setDecal(object.id, undefined)}>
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
          if (file) setDecal(object.id, { ...(decal ?? DEFAULT_DECAL()), imageUrl: URL.createObjectURL(file), layerId: undefined });
          e.target.value = '';
        }}
      />

      <div className="d-flex align-items-center gap-2 mb-2">
        <Form.Select
          size="sm"
          style={{ maxWidth: 180 }}
          value={pickedLayerId}
          onChange={e => setPickedLayerId(e.target.value)}
        >
          <option value="">— pick a 2D shapes layer —</option>
          {layerNames.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
        </Form.Select>
        <Button
          size="sm"
          variant="outline-secondary"
          disabled={!pickedLayerId}
          onClick={() => setDecal(object.id, { ...(decal ?? DEFAULT_DECAL()), layerId: pickedLayerId, imageUrl: undefined })}
        >
          Project this layer
        </Button>
      </div>
      {decal?.layerId && (
        <>
          <div className="text-muted small mb-2">
            Projecting the live "{layerNames.find(l => l.id === decal.layerId)?.name ?? decal.layerId}" layer —
            new shapes drawn there will show up here automatically.
          </div>
          <Form.Group className="mb-2">
            <Form.Label className="small mb-1">Resolution ({decal.layerResolution ?? 512}px)</Form.Label>
            <Form.Range
              min={128}
              max={2048}
              step={128}
              value={decal.layerResolution ?? 512}
              onChange={e => setDecal(object.id, { ...decal, layerResolution: Number(e.target.value) })}
            />
          </Form.Group>
        </>
      )}

      {decal && (
        <>
          <ProjectorGizmoToggle objectId={object.id} />
          {vec3Row('Position', decal.position, 0.05, v => setDecal(object.id, { ...decal, position: v }))}
          {vec3Row('Rotation', decal.rotation, 0.1, v => setDecal(object.id, { ...decal, rotation: v }))}
          {vec3Row('Size', decal.scale, 0.1, v => setDecal(object.id, { ...decal, scale: v }))}
          <div className="text-muted" style={{ fontSize: '0.7rem' }}>
            Projects from this local position/direction onto the surface only where it actually
            hits — the far side of the object won't be covered, which is expected for this mode.
          </div>
          {decal.layerId && <WarpBackTo2D objectId={object.id} sourceLayerId={decal.layerId} />}
        </>
      )}
    </div>
  );
}

export default function MaterialPanel() {
  const selectedObjectId = useScene3DStore(s => s.selectedObjectId);
  const selectedObjectIds = useScene3DStore(s => s.selectedObjectIds);
  const object = useScene3DStore(s => s.objects.find(o => o.id === s.selectedObjectId));
  const updateMaterial = useScene3DStore(s => s.updateMaterial);
  const updateMaterialForMany = useScene3DStore(s => s.updateMaterialForMany);
  const materialMode = useScene3DStore(s => s.materialMode);
  const setMaterialMode = useScene3DStore(s => s.setMaterialMode);
  const globalMaterial = useScene3DStore(s => s.globalMaterial);
  const updateGlobalMaterial = useScene3DStore(s => s.updateGlobalMaterial);

  const modeToggle = (
    <ButtonGroup size="sm" className="mb-2">
      <Button variant={materialMode === 'individual' ? 'primary' : 'outline-secondary'} onClick={() => setMaterialMode('individual')}>
        Individual
      </Button>
      <Button variant={materialMode === 'global' ? 'primary' : 'outline-secondary'} onClick={() => setMaterialMode('global')}>
        Global
      </Button>
    </ButtonGroup>
  );

  if (materialMode === 'global') {
    return (
      <div className="px-1">
        {modeToggle}
        <div className="text-muted small mb-2">Every object shares this one material.</div>
        <MaterialFieldsEditor material={globalMaterial} onChange={updateGlobalMaterial} supportsTexture />
      </div>
    );
  }

  if (selectedObjectIds.length > 1) {
    return (
      <div className="px-1">
        {modeToggle}
        <div className="text-muted small mb-2">{selectedObjectIds.length} objects selected.</div>
        <Form.Group className="mb-2">
          <Form.Label className="small mb-1">Set color for all</Form.Label>
          <ColorSwatchPicker size={28} value="#8899aa" onChange={hex => updateMaterialForMany(selectedObjectIds, { color: hex, textureUrl: undefined })} />
        </Form.Group>
      </div>
    );
  }

  if (!selectedObjectId || !object) {
    return (
      <div className="px-1">
        {modeToggle}
        <div className="text-muted small px-1">Select an object to edit its material.</div>
      </div>
    );
  }

  if (object.kind === 'mesh') {
    return (
      <div className="px-1">
        {modeToggle}
        <div className="text-muted small px-1">Imported meshes use their own file materials; editing not supported yet.</div>
      </div>
    );
  }
  if (object.kind === 'group') {
    return (
      <div className="px-1">
        {modeToggle}
        <div className="text-muted small px-1">Groups have no material of their own.</div>
      </div>
    );
  }
  if (object.kind === 'water') {
    return (
      <div className="px-1">
        {modeToggle}
        <MaterialFieldsEditor
          material={object.material}
          onChange={patch => updateMaterial(selectedObjectId, patch)}
          supportsTexture={false}
        />
        <div className="text-muted small px-1">Wave shape and ripples are in the Water panel below.</div>
      </div>
    );
  }
  if (object.kind === 'image2d') {
    return (
      <div className="px-1">
        {modeToggle}
        <div className="text-muted small px-1">Image source is in the Image panel below -- this object is textured directly, no separate material.</div>
      </div>
    );
  }
  if (object.kind === 'blanket') {
    return (
      <div className="px-1">
        {modeToggle}
        <MaterialFieldsEditor
          material={object.material}
          onChange={patch => updateMaterial(selectedObjectId, patch)}
          supportsTexture
        />
        <div className="text-muted small px-1 mb-2">Drape shape/simulation settings (mode, resolution, smoothing, lift, ...) are in the Blanket panel below.</div>
        <hr />
        <DecalEditor object={object} />
      </div>
    );
  }

  // Both primitives and CSG results can texture now: a non-'native' `uvProjection` generates UVs
  // from vertex positions regardless of whether the geometry has its own real UVs.
  return (
    <div className="px-1">
      {modeToggle}
      <MaterialFieldsEditor
        material={object.material}
        onChange={patch => updateMaterial(selectedObjectId, patch)}
        supportsTexture
      />
      <hr />
      <DecalEditor object={object} />
    </div>
  );
}

import { useMemo, useState } from 'react';
import { Button, Form, ListGroup } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';
import type { Vec3 } from '../types';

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

const DEFAULT_BLEND_WIDTH = 0.6;

/** See `HeightFieldCapture`'s own doc comment for the full design -- this is the authoring UI for
 *  it. Membership is implicit (every scene object participates), so unlike `ProjectorPanel`'s
 *  exclusion checklist, this lists every object/group as a potential BLEND PARTNER, not something
 *  to opt in/out of existing at all.
 *
 *  Deliberately scoped to authoring only -- there is no "Capture" button here yet because the
 *  actual depth-peel + per-pixel blend-graph compositing algorithm this recipe describes has not
 *  been built (see `ROADMAP_SDF_BLEND.md`). Shipping a button that does nothing (or worse, half of
 *  something) would be worse than being upfront that this only saves the recipe for now. */
export default function HeightFieldPanel() {
  const heightFields = useScene3DStore(s => s.heightFields);
  const selectedHeightFieldId = useScene3DStore(s => s.selectedHeightFieldId);
  const addHeightField = useScene3DStore(s => s.addHeightField);
  const removeHeightField = useScene3DStore(s => s.removeHeightField);
  const selectHeightField = useScene3DStore(s => s.selectHeightField);
  const updateHeightFieldViewpoint = useScene3DStore(s => s.updateHeightFieldViewpoint);
  const updateHeightFieldResolution = useScene3DStore(s => s.updateHeightFieldResolution);
  const setHeightFieldBlendEdge = useScene3DStore(s => s.setHeightFieldBlendEdge);
  const setHeightFieldPropagation = useScene3DStore(s => s.setHeightFieldPropagation);
  const applyHeightFieldBlendShortcut = useScene3DStore(s => s.applyHeightFieldBlendShortcut);
  const requestHeightFieldCapture = useScene3DStore(s => s.requestHeightFieldCapture);
  const requestGoToHeightFieldViewpoint = useScene3DStore(s => s.requestGoToHeightFieldViewpoint);

  // Stable-array gotcha (see ProjectorPanel.tsx's own comment on this): filter with useMemo, not
  // inline in the selector, or zustand sees a "changed" snapshot every render and loops forever.
  const objects = useScene3DStore(s => s.objects);
  const blendableObjects = useMemo(() => objects.filter(o => o.visible), [objects]);
  const allIds = useMemo(() => blendableObjects.map(o => o.id), [blendableObjects]);
  const nameById = useMemo(() => new Map(blendableObjects.map(o => [o.id, o.name])), [blendableObjects]);

  const selected = heightFields.find(f => f.id === selectedHeightFieldId);

  return (
    <div className="px-1" id="height-field-panel">
      <div className="d-flex align-items-center justify-content-end mb-1">
        <Button size="sm" variant="outline-primary" onClick={addHeightField}>+ New</Button>
      </div>

      {heightFields.length === 0 && (
        <div className="text-muted small mb-2">
          No height fields yet -- a height field bundles a viewpoint with which shapes should blend
          into each other, ready to eventually be captured into one height map for pattern warping.
        </div>
      )}

      <ListGroup className="mb-2">
        {heightFields.map(f => (
          <ListGroup.Item key={f.id} as="div" className="d-flex align-items-center gap-1 py-1 px-2">
            <Button
              size="sm"
              variant={selectedHeightFieldId === f.id ? 'primary' : 'outline-secondary'}
              className="flex-grow-1 text-start"
              onClick={() => selectHeightField(selectedHeightFieldId === f.id ? null : f.id)}
            >
              {f.name}
            </Button>
            <Button size="sm" variant="outline-danger" onClick={() => removeHeightField(f.id)}>×</Button>
          </ListGroup.Item>
        ))}
      </ListGroup>

      {selected && (
        <div className="border rounded p-2">
          <div className="text-muted mb-2" style={{ fontSize: '0.7rem' }}>
            Every visible object in the scene participates automatically. By default nothing
            blends (a hard seam everywhere) -- declare blend partners below only where you want a
            smooth transition.
          </div>

          <div className="d-flex align-items-center justify-content-between mb-1">
            <div className="fw-bold small">Viewpoint</div>
            {/* Direct ask: "in 3d i should have the option to look through it to understand what
                it captures" -- moves the viewport's own camera to this viewpoint's position/aim
                (see `requestGoToHeightFieldViewpoint`'s own doc comment for the one simplification:
                the viewport camera itself stays perspective, it doesn't adopt the capture's own
                orthographic/FOV framing, so this shows roughly, not exactly, what gets captured). */}
            <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.7rem', padding: '1px 6px' }}
              onClick={() => requestGoToHeightFieldViewpoint(selected.id)}>
              Look through
            </Button>
          </div>
          <div className="d-flex align-items-center gap-1 mb-1">
            <span className="small text-muted" style={{ width: 60 }}>Projection</span>
            <Form.Select
              size="sm" style={{ width: 130 }}
              value={selected.viewpoint.projectionMode ?? 'orthographic'}
              onChange={e => updateHeightFieldViewpoint(selected.id, { projectionMode: e.target.value as 'orthographic' | 'perspective' })}
            >
              <option value="orthographic">Orthographic</option>
              <option value="perspective">Perspective</option>
            </Form.Select>
          </div>
          {/* Direct ask ("why not both" -- give the capture camera an angle option too): perspective
              is an INFORMED tradeoff, not a strict upgrade -- a flat surface's own edges sit
              measurably further from the camera than its center once rays fan out from a point,
              which bakes a false dome into the captured height purely from geometry, unrelated to
              the actual scene. Orthographic (parallel rays) has no such distortion, which is why
              it stayed the only option until now. */}
          {(selected.viewpoint.projectionMode ?? 'orthographic') === 'perspective' && (
            <div className="small text-muted mb-2" style={{ fontSize: '0.7rem', lineHeight: 1.3 }}>
              Perspective capture measures true camera-to-surface distance, like a real depth
              photo -- but a flat surface's own edges then read as further away than its center,
              purely from the angle, not real elevation. Use Orthographic if you want the capture
              to stay geometrically accurate.
            </div>
          )}
          <Vec3Row
            label="Position"
            value={selected.viewpoint.position}
            step={0.5}
            onChange={v => updateHeightFieldViewpoint(selected.id, { position: v })}
          />
          <Vec3Row
            label="Direction"
            value={selected.viewpoint.direction}
            step={0.1}
            onChange={v => updateHeightFieldViewpoint(selected.id, { direction: v })}
          />
          {(selected.viewpoint.projectionMode ?? 'orthographic') === 'perspective' ? (
            <div className="d-flex align-items-center gap-1 mb-1">
              <span className="small text-muted" style={{ width: 60 }}>FOV</span>
              <Form.Control
                size="sm" type="number" step={1} min={1} max={179} style={{ width: 90 }}
                value={selected.viewpoint.fovDegrees ?? 60}
                onChange={e => updateHeightFieldViewpoint(selected.id, { fovDegrees: Number(e.target.value) || 60 })}
              />
              <span className="small text-muted">degrees</span>
            </div>
          ) : (
            <div className="d-flex align-items-center gap-1 mb-1">
              <span className="small text-muted" style={{ width: 60 }}>Frustum</span>
              <Form.Control
                size="sm" type="number" step={0.5} min={0.1} style={{ width: 90 }}
                value={selected.viewpoint.frustumHalfSize}
                onChange={e => updateHeightFieldViewpoint(selected.id, { frustumHalfSize: Number(e.target.value) || 0.1 })}
              />
              <span className="small text-muted">half-size (world units)</span>
            </div>
          )}
          <div className="d-flex align-items-center gap-1 mb-2">
            <span className="small text-muted" style={{ width: 60 }}>Floor</span>
            <Form.Control
              size="sm" type="number" step={0.5} min={0} style={{ width: 90 }}
              value={selected.viewpoint.maxDistance ?? 0}
              onChange={e => updateHeightFieldViewpoint(selected.id, { maxDistance: Math.max(0, Number(e.target.value) || 0) })}
            />
            <span className="small text-muted">max distance (0 = none)</span>
          </div>

          <div className="d-flex align-items-center gap-1 mb-2">
            <span className="small text-muted" style={{ width: 60 }}>Resolution</span>
            <Form.Control
              size="sm" type="number" step={16} min={8} style={{ width: 90 }}
              value={selected.resolution}
              onChange={e => updateHeightFieldResolution(selected.id, Math.max(8, Number(e.target.value) || 8))}
            />
          </div>

          <Button
            size="sm" variant="primary" className="mb-3"
            onClick={() => requestHeightFieldCapture(selected.id)}
          >
            Capture
          </Button>
          {selected.lastCapturedLayerId && (
            <div className="text-muted mb-2" style={{ fontSize: '0.7rem' }}>
              Captured -- go to the 2D editor's Add Height Layer panel and use "Import from 3D
              Editor" to bring it in as a real, editable layer.
            </div>
          )}

          <div className="d-flex justify-content-between align-items-center mb-1">
            <div className="fw-bold small">Blend graph</div>
            <div className="d-flex gap-1">
              <Button
                size="sm" variant="outline-secondary"
                disabled={allIds.length === 0}
                onClick={() => applyHeightFieldBlendShortcut(selected.id, null, 'blendWithAll', allIds, DEFAULT_BLEND_WIDTH)}
              >
                Blend all
              </Button>
              <Button
                size="sm" variant="outline-secondary"
                disabled={allIds.length === 0}
                onClick={() => applyHeightFieldBlendShortcut(selected.id, null, 'dontBlend', allIds, DEFAULT_BLEND_WIDTH)}
              >
                Don't blend (all)
              </Button>
            </div>
          </div>

          {blendableObjects.length === 0 && <div className="text-muted small">No objects in the scene yet.</div>}

          <div style={{ maxHeight: 320, overflowY: 'auto' }}>
            {blendableObjects.map(o => {
              const config = selected.objectBlendConfig[o.id] ?? { edges: [], propagation: 'transitive' as const };
              const others = blendableObjects.filter(other => other.id !== o.id);
              return (
                <div key={o.id} className="border rounded p-2 mb-2">
                  <div className="d-flex justify-content-between align-items-center mb-1">
                    <strong style={{ fontSize: '0.8rem' }}>{o.name}</strong>
                    <div className="d-flex gap-1">
                      <Button
                        size="sm" variant="outline-secondary"
                        disabled={others.length === 0}
                        onClick={() => applyHeightFieldBlendShortcut(selected.id, o.id, 'blendWithAll', allIds, DEFAULT_BLEND_WIDTH)}
                      >
                        Blend with all
                      </Button>
                      <Button size="sm" variant="outline-secondary" onClick={() => applyHeightFieldBlendShortcut(selected.id, o.id, 'dontBlend', allIds, DEFAULT_BLEND_WIDTH)}>
                        Don't blend
                      </Button>
                    </div>
                  </div>

                  <div className="d-flex align-items-center gap-2 mb-2">
                    <span className="small text-muted">Propagation</span>
                    <Form.Check
                      inline type="radio" name={`prop-${o.id}`} label="Transitive"
                      checked={config.propagation === 'transitive'}
                      onChange={() => setHeightFieldPropagation(selected.id, o.id, 'transitive')}
                    />
                    <Form.Check
                      inline type="radio" name={`prop-${o.id}`} label="Direct only"
                      checked={config.propagation === 'direct'}
                      onChange={() => setHeightFieldPropagation(selected.id, o.id, 'direct')}
                    />
                  </div>

                  {others.length === 0 ? (
                    <div className="text-muted small">No other objects to blend with yet.</div>
                  ) : (
                    others.map(other => {
                      const edge = config.edges.find(e => e.targetId === other.id);
                      return (
                        <div key={other.id} className="d-flex align-items-center gap-2 mb-1">
                          <span style={{ fontSize: '0.75rem', minWidth: '8rem' }}>{nameById.get(other.id) ?? other.name}</span>
                          <Form.Control
                            size="sm" type="number" step={0.05} min={0}
                            style={{ maxWidth: '5rem' }}
                            value={edge?.width ?? 0}
                            onChange={e => setHeightFieldBlendEdge(selected.id, o.id, other.id, Number(e.target.value), edge?.symmetric)}
                          />
                          <Form.Check
                            type="checkbox" label="symmetric"
                            className="small"
                            checked={edge?.symmetric ?? true}
                            disabled={!edge}
                            onChange={e => setHeightFieldBlendEdge(selected.id, o.id, other.id, edge?.width ?? 0, e.target.checked)}
                          />
                        </div>
                      );
                    })
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

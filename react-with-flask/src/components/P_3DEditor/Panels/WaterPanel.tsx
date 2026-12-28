import { useState } from 'react';
import { Button, Form } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';
import type { WaterObject } from '../types';

function AddRippleRow({ objectId }: { objectId: string }) {
  const requestAddRipple = useScene3DStore(s => s.requestAddRipple);
  const [x, setX] = useState(0);
  const [z, setZ] = useState(0);

  return (
    <div className="d-flex align-items-center gap-1 mb-2">
      <span className="small text-muted">Drop at</span>
      <Form.Control size="sm" type="number" step={0.5} style={{ width: 60 }} value={x} onChange={e => setX(Number(e.target.value) || 0)} />
      <Form.Control size="sm" type="number" step={0.5} style={{ width: 60 }} value={z} onChange={e => setZ(Number(e.target.value) || 0)} />
      {/* This panel has no clock access (it's outside <Canvas>) and a ripple's `startTime` MUST
       * share the r3f clock's own time base (see `requestAddRipple`'s doc comment) -- so this just
       * raises a request that `Scene/WaterRippleHandler.tsx` resolves with the real clock. */}
      <Button size="sm" variant="outline-primary" onClick={() => requestAddRipple(objectId, [x, z])}>
        Drop
      </Button>
    </div>
  );
}

/** Freeze holds the surface at one exact `frozenAt` time value -- since the whole wave/ripple
 *  system is a deterministic function of (seed, wave, ripples, t), that single value is ALL
 *  reproducibility needs (per your own "correct?" check). "Freeze now" captures whatever moment
 *  is currently showing (via the request/handler round-trip, same reasoning as dropping a ripple);
 *  the numeric field lets you type/reuse an exact value directly once frozen. */
function FreezeControls({ object }: { object: WaterObject }) {
  const requestFreezeWaterNow = useScene3DStore(s => s.requestFreezeWaterNow);
  const setWaterFrozen = useScene3DStore(s => s.setWaterFrozen);
  const frozen = object.frozenAt !== undefined;

  return (
    <Form.Group className="mb-2">
      <Form.Label className="small mb-1 d-block">Freeze</Form.Label>
      <div className="d-flex align-items-center gap-2">
        <Form.Check
          type="switch"
          checked={frozen}
          onChange={e => {
            if (e.target.checked) requestFreezeWaterNow(object.id);
            else setWaterFrozen(object.id, undefined);
          }}
        />
        {frozen && (
          <Form.Control
            size="sm"
            type="number"
            step={0.1}
            style={{ width: 100 }}
            value={object.frozenAt}
            onChange={e => setWaterFrozen(object.id, Number(e.target.value) || 0)}
            title="Exact time value the surface is held at -- the same value always reproduces the identical shape"
          />
        )}
      </div>
      {frozen && (
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>
          Fully reproducible: this one time value, plus the wave/ripple settings above, always
          gives the exact same surface shape.
        </div>
      )}
    </Form.Group>
  );
}

export default function WaterPanel({ object }: { object: WaterObject }) {
  const updateWaterWave = useScene3DStore(s => s.updateWaterWave);
  const removeRipple = useScene3DStore(s => s.removeRipple);
  const { wave, ripples } = object;

  return (
    <div className="px-1" id="water-panel">
      <FreezeControls object={object} />
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Wave count ({wave.waveCount})</Form.Label>
        <Form.Range min={1} max={12} step={1} value={wave.waveCount} onChange={e => updateWaterWave(object.id, { waveCount: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Amplitude ({wave.amplitude.toFixed(2)}m)</Form.Label>
        <Form.Range min={0} max={1.5} step={0.05} value={wave.amplitude} onChange={e => updateWaterWave(object.id, { amplitude: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Wavelength ({wave.wavelength.toFixed(1)}m)</Form.Label>
        <Form.Range min={2} max={30} step={0.5} value={wave.wavelength} onChange={e => updateWaterWave(object.id, { wavelength: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Speed ({wave.speed.toFixed(2)})</Form.Label>
        <Form.Range min={0} max={3} step={0.05} value={wave.speed} onChange={e => updateWaterWave(object.id, { speed: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Steepness ({wave.steepness.toFixed(2)})</Form.Label>
        <Form.Range min={0} max={1} step={0.05} value={wave.steepness} onChange={e => updateWaterWave(object.id, { steepness: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Direction spread ({wave.directionSpread.toFixed(2)})</Form.Label>
        <Form.Range min={0} max={1} step={0.05} value={wave.directionSpread} onChange={e => updateWaterWave(object.id, { directionSpread: Number(e.target.value) })} />
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>0 = a normal parallel wave train, 1 = fully irregular/non-parallel chop.</div>
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Size ({wave.size}m)</Form.Label>
        <Form.Range min={10} max={100} step={5} value={wave.size} onChange={e => updateWaterWave(object.id, { size: Number(e.target.value) })} />
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Seed</Form.Label>
        <div className="d-flex gap-2">
          <Form.Control size="sm" type="number" style={{ width: 80 }} value={wave.seed} onChange={e => updateWaterWave(object.id, { seed: Number(e.target.value) || 0 })} />
          <Button size="sm" variant="outline-secondary" onClick={() => updateWaterWave(object.id, { seed: Math.floor(Math.random() * 10000) })}>Randomize</Button>
        </div>
      </Form.Group>

      <hr />
      <div className="small fw-semibold mb-1">Ripples (impact points)</div>
      <AddRippleRow objectId={object.id} />
      {ripples.length === 0 && <div className="text-muted small">No active ripples.</div>}
      {ripples.map(r => (
        <div key={r.id} className="d-flex align-items-center gap-1 mb-1">
          <span className="small text-muted flex-grow-1">({r.position[0].toFixed(1)}, {r.position[1].toFixed(1)})</span>
          <Button size="sm" variant="outline-danger" onClick={() => removeRipple(object.id, r.id)} title="Remove">✕</Button>
        </div>
      ))}
      <div className="text-muted" style={{ fontSize: '0.7rem' }}>
        A ripple fades on its own (exponential decay) -- removing one here just stops tracking it
        early, it doesn't visually "cut off" anything already faded.
      </div>
    </div>
  );
}

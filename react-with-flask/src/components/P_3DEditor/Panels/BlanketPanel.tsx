import { Button, Form } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';
import type { BlanketObject } from '../types';

export default function BlanketPanel({ object }: { object: BlanketObject }) {
  const updateBlanketConfig = useScene3DStore(s => s.updateBlanketConfig);
  const requestDrapeBlanket = useScene3DStore(s => s.requestDrapeBlanket);
  const status = useScene3DStore(s => (s.blanketDrapeStatus?.objectId === object.id ? s.blanketDrapeStatus : null));
  const { config } = object;

  return (
    <div className="px-1" id="blanket-panel">
      <div className="text-muted mb-2" style={{ fontSize: '0.7rem' }}>
        The Transform panel above sizes/positions/rotates the cuboid this drapes from -- top face is
        where the cloth starts, bottom face is where it lands if nothing's in the way.
      </div>

      <Form.Group className="mb-2">
        <Form.Label className="small mb-1 d-block">Gravity direction</Form.Label>
        <div className="d-flex gap-2">
          <Form.Check
            type="radio"
            name="blanket-gravity"
            label="Follows cuboid"
            checked={config.gravityMode === 'cuboid'}
            onChange={() => updateBlanketConfig(object.id, { gravityMode: 'cuboid' })}
          />
          <Form.Check
            type="radio"
            name="blanket-gravity"
            label="Real-world down"
            checked={config.gravityMode === 'world'}
            onChange={() => updateBlanketConfig(object.id, { gravityMode: 'world' })}
          />
        </div>
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>
          "Follows cuboid": the drop direction rotates with the box (top face → bottom face), so a
          tilted box drapes sideways/upward-relative-to-world too. "Real-world down": always falls
          straight down regardless of the box's own tilt.
        </div>
      </Form.Group>

      <Form.Group className="mb-2">
        <Form.Label className="small mb-1 d-block">Mode</Form.Label>
        <div className="d-flex gap-2">
          <Form.Check
            type="radio"
            name="blanket-mode"
            label="Fitted"
            checked={config.mode === 'fitted'}
            onChange={() => updateBlanketConfig(object.id, { mode: 'fitted' })}
          />
          <Form.Check
            type="radio"
            name="blanket-mode"
            label="Wide + clipped"
            checked={config.mode === 'wideClipped'}
            onChange={() => updateBlanketConfig(object.id, { mode: 'wideClipped' })}
          />
        </div>
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>
          {config.mode === 'fitted'
            ? 'Cloth is sized exactly to the cuboid’s footprint -- draping over a bump naturally uses up cloth on the incline, so ground coverage shrinks on its own.'
            : 'Cloth is simulated wider than the footprint so the ground stays fully covered, then anything outside the cuboid is cut off.'}
        </div>
      </Form.Group>

      {config.mode === 'wideClipped' && (
        <Form.Group className="mb-2">
          <Form.Label className="small mb-1">Overhang ({(config.overhang * 100).toFixed(0)}%)</Form.Label>
          <Form.Range min={0.1} max={1.5} step={0.05} value={config.overhang} onChange={e => updateBlanketConfig(object.id, { overhang: Number(e.target.value) })} />
        </Form.Group>
      )}

      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Resolution ({config.resolution} segments)</Form.Label>
        <Form.Range min={4} max={60} step={1} value={config.resolution} onChange={e => updateBlanketConfig(object.id, { resolution: Number(e.target.value) })} />
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>Higher = smoother drape and finer folds, at a real cost in drape time (it simulates synchronously when you click Drape).</div>
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Stiffness ({config.stiffness})</Form.Label>
        <Form.Range min={1} max={20} step={1} value={config.stiffness} onChange={e => updateBlanketConfig(object.id, { stiffness: Number(e.target.value) })} />
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>Higher = less stretchy/more "starched sheet," lower = saggier/stretchier fabric.</div>
      </Form.Group>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Settle steps ({config.settleSteps})</Form.Label>
        <Form.Range min={50} max={500} step={10} value={config.settleSteps} onChange={e => updateBlanketConfig(object.id, { settleSteps: Number(e.target.value) })} />
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>How long the simulation runs before baking the result -- more gives it more time to fully come to rest.</div>
      </Form.Group>
      <Form.Group className="mb-3">
        <Form.Label className="small mb-1">Thickness ({config.thickness.toFixed(3)}m)</Form.Label>
        <Form.Range min={0.005} max={0.2} step={0.005} value={config.thickness} onChange={e => updateBlanketConfig(object.id, { thickness: Number(e.target.value) })} />
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>How far the cloth stays clear of surfaces during the simulation -- larger reduces poke-through but also puffs the drape out a bit.</div>
      </Form.Group>

      <hr />
      <div className="text-muted mb-2" style={{ fontSize: '0.7rem' }}>
        These two apply instantly to the already-draped result -- no re-drape needed, drag away.
      </div>
      <Form.Group className="mb-2">
        <Form.Label className="small mb-1">Smoothing ({config.smoothing.toFixed(2)})</Form.Label>
        <Form.Range min={0} max={1} step={0.05} value={config.smoothing} onChange={e => updateBlanketConfig(object.id, { smoothing: Number(e.target.value) })} />
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>
          Relaxes the low-poly simulation grid's unnaturally wrinkly look into a smoother surface.
          Can very slightly re-introduce poke-through where it pulls a vertex back toward an object
          -- the Lift below is the fix for that if it happens.
        </div>
      </Form.Group>
      <Form.Group className="mb-3">
        <Form.Label className="small mb-1">Post-drape lift ({config.postDrapeLift.toFixed(3)}m)</Form.Label>
        <Form.Range min={0} max={0.2} step={0.002} value={config.postDrapeLift} onChange={e => updateBlanketConfig(object.id, { postDrapeLift: Number(e.target.value) })} />
        <div className="text-muted" style={{ fontSize: '0.7rem' }}>
          Uniformly nudges the whole settled drape upward along the cuboid's own drop axis -- a
          blunt fix for any residual poke-through the simulation/smoothing didn't fully avoid.
        </div>
      </Form.Group>

      <Button
        variant="primary"
        className="w-100"
        disabled={status?.loading}
        onClick={() => requestDrapeBlanket(object.id)}
      >
        {status?.loading ? 'Draping…' : object.drapedGeometry ? 'Re-drape' : 'Drape'}
      </Button>
      {status?.error && <div className="text-danger small mt-2">{status.error}</div>}
      {!object.drapedGeometry && !status?.loading && (
        <div className="text-muted small mt-2">Not draped yet -- only the placement cuboid shows until you click Drape.</div>
      )}
    </div>
  );
}

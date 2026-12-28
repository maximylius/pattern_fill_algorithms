import { Button } from '../../ui/Button';
import { useScene3DStore } from '../store/scene3DStore';

/** Only offered for exactly two selected objects that are both ordinary single-mesh solids
 *  (primitives or earlier CSG results) -- imported glTF groups and empty group containers don't
 *  resolve to a single `THREE.Mesh`, which `csgOps.ts`/`CsgHandler.tsx` need. See
 *  `ROADMAP_R3F.md`'s CSG section for why that's the scope for this first pass. */
export default function BooleanOpsPanel() {
  const selectedObjectIds = useScene3DStore(s => s.selectedObjectIds);
  const objects = useScene3DStore(s => s.objects);
  const requestCsgOperation = useScene3DStore(s => s.requestCsgOperation);
  const voxelResolution = useScene3DStore(s => s.csgRepairVoxelResolution);
  const smoothingIterations = useScene3DStore(s => s.csgRepairSmoothingIterations);
  const targetFaceCount = useScene3DStore(s => s.csgRepairTargetFaceCount);
  const setCsgRepairSettings = useScene3DStore(s => s.setCsgRepairSettings);

  if (selectedObjectIds.length !== 2) return null;
  const [a, b] = selectedObjectIds.map(id => objects.find(o => o.id === id));
  if (!a || !b) return null;
  const eligible = (o: typeof a) => o.kind === 'primitive' || o.kind === 'csg';
  if (!eligible(a) || !eligible(b)) return null;

  const ids: [string, string] = [a.id, b.id];

  return (
    <div style={{ padding: '0 0.25rem', marginBottom: '0.5rem' }}>
      <div style={{ fontSize: '0.875em', color: '#6c757d', marginBottom: '0.25rem' }}>Boolean ({a.name} · {b.name})</div>
      <div style={{ display: 'flex' }}>
        <Button variant="outline-secondary" size="sm" title="Merge into one solid" onClick={() => requestCsgOperation('union', ids)} style={{ borderRadius: '4px 0 0 4px' }}>Union</Button>
        <Button variant="outline-secondary" size="sm" title={`Carve ${b.name} out of ${a.name}`} onClick={() => requestCsgOperation('subtract', ids)} style={{ borderRadius: 0, marginLeft: -1 }}>Subtract</Button>
        <Button variant="outline-secondary" size="sm" title="Keep only the overlap" onClick={() => requestCsgOperation('intersect', ids)} style={{ borderRadius: '0 4px 4px 0', marginLeft: -1 }}>Intersect</Button>
      </div>
      {/* Only ever kicks in when a result comes back genuinely non-watertight (a messy raw
       *  `three-bvh-csg` output) -- see `mesh_prep.py`'s `repair_to_watertight`. No effect on an
       *  already-clean boolean result. */}
      <details style={{ marginTop: '0.375rem' }}>
        <summary style={{ fontSize: '0.8em', color: '#6c757d', cursor: 'pointer' }}>Repair settings (only used if a result needs fixing up)</summary>
        <div style={{ marginTop: '0.375rem' }}>
          <label style={{ display: 'block', fontSize: '0.8em', marginBottom: '0.125rem' }}>Voxel resolution ({voxelResolution}) -- higher preserves more detail, slower</label>
          <input
            type="range" min={24} max={160} step={8} value={voxelResolution}
            onChange={e => setCsgRepairSettings({ voxelResolution: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>
        <div style={{ marginTop: '0.375rem' }}>
          <label style={{ display: 'block', fontSize: '0.8em', marginBottom: '0.125rem' }}>Smoothing ({smoothingIterations}) -- removes the blocky voxel look; 0 = raw voxel steps</label>
          <input
            type="range" min={0} max={30} step={1} value={smoothingIterations}
            onChange={e => setCsgRepairSettings({ smoothingIterations: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>
        <div style={{ marginTop: '0.375rem' }}>
          <label style={{ display: 'block', fontSize: '0.8em', marginBottom: '0.125rem' }}>Target triangle count ({targetFaceCount})</label>
          <input
            type="range" min={100} max={5000} step={100} value={targetFaceCount}
            onChange={e => setCsgRepairSettings({ targetFaceCount: Number(e.target.value) })}
            style={{ width: '100%' }}
          />
        </div>
      </details>
    </div>
  );
}

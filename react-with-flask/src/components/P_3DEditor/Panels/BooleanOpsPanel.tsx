import { Button, ButtonGroup } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';

/** Only offered for exactly two selected objects that are both ordinary single-mesh solids
 *  (primitives or earlier CSG results) -- imported glTF groups and empty group containers don't
 *  resolve to a single `THREE.Mesh`, which `csgOps.ts`/`CsgHandler.tsx` need. See
 *  `ROADMAP_R3F.md`'s CSG section for why that's the scope for this first pass. */
export default function BooleanOpsPanel() {
  const selectedObjectIds = useScene3DStore(s => s.selectedObjectIds);
  const objects = useScene3DStore(s => s.objects);
  const requestCsgOperation = useScene3DStore(s => s.requestCsgOperation);

  if (selectedObjectIds.length !== 2) return null;
  const [a, b] = selectedObjectIds.map(id => objects.find(o => o.id === id));
  if (!a || !b) return null;
  const eligible = (o: typeof a) => o.kind === 'primitive' || o.kind === 'csg';
  if (!eligible(a) || !eligible(b)) return null;

  const ids: [string, string] = [a.id, b.id];

  return (
    <div className="px-1 mb-2">
      <div className="small text-muted mb-1">Boolean ({a.name} · {b.name})</div>
      <ButtonGroup size="sm">
        <Button variant="outline-secondary" title="Merge into one solid" onClick={() => requestCsgOperation('union', ids)}>Union</Button>
        <Button variant="outline-secondary" title={`Carve ${b.name} out of ${a.name}`} onClick={() => requestCsgOperation('subtract', ids)}>Subtract</Button>
        <Button variant="outline-secondary" title="Keep only the overlap" onClick={() => requestCsgOperation('intersect', ids)}>Intersect</Button>
      </ButtonGroup>
    </div>
  );
}

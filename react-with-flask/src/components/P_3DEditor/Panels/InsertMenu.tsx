import { useRef } from 'react';
import { Dropdown, Button } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';
import type { PrimitiveKind } from '../types';

const PRIMITIVES: { kind: PrimitiveKind; label: string }[] = [
  { kind: 'box', label: 'Box' },
  { kind: 'sphere', label: 'Sphere' },
  { kind: 'cylinder', label: 'Cylinder' },
  { kind: 'cone', label: 'Cone' },
  { kind: 'torus', label: 'Torus' },
  { kind: 'plane', label: 'Plane' },
  { kind: 'torusKnot', label: 'Torus Knot' },
  { kind: 'capsule', label: 'Capsule' },
  { kind: 'ring', label: 'Ring' },
  { kind: 'circle', label: 'Circle' },
  { kind: 'tetrahedron', label: 'Tetrahedron' },
  { kind: 'octahedron', label: 'Octahedron' },
  { kind: 'dodecahedron', label: 'Dodecahedron' },
  { kind: 'icosahedron', label: 'Icosahedron' },
];

export default function InsertMenu() {
  const addPrimitive = useScene3DStore(s => s.addPrimitive);
  const addMesh = useScene3DStore(s => s.addMesh);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = (file: File) => {
    const url = URL.createObjectURL(file);
    addMesh(url, file.name);
  };

  return (
    <div className="d-flex gap-2">
      <Dropdown>
        <Dropdown.Toggle size="sm" variant="primary">Insert Shape</Dropdown.Toggle>
        <Dropdown.Menu>
          {PRIMITIVES.map(p => (
            <Dropdown.Item key={p.kind} onClick={() => addPrimitive(p.kind)}>{p.label}</Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown>
      <Button size="sm" variant="outline-primary" onClick={() => fileInputRef.current?.click()}>
        Import Mesh (glTF/GLB)
      </Button>
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf"
        style={{ display: 'none' }}
        onChange={e => {
          const file = e.target.files?.[0];
          if (file) handleFile(file);
          e.target.value = '';
        }}
      />
    </div>
  );
}

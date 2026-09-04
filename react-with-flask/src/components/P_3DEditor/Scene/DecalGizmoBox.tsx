import { useRef, useState } from 'react';
import { TransformControls } from '@react-three/drei';
import * as THREE from 'three';
import { useScene3DStore } from '../store/scene3DStore';
import type { DecalConfig, Vec3 } from '../types';

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_BOX_EDGES = new THREE.EdgesGeometry(UNIT_BOX);

interface DecalGizmoBoxProps {
  objectId: string;
  decal: DecalConfig;
  onOrbitEnabledChange: (enabled: boolean) => void;
}

/** A draggable gizmo + visible wireframe for a projector decal, rendered as a JSX child of the
 *  target's own `<mesh>` (see `ObjectMesh.tsx`) -- since it's a real child in the three.js scene
 *  graph, its position/rotation are automatically in the target's LOCAL space, exactly matching
 *  `DecalConfig`'s own convention, with no manual world<->local conversion needed. Move/Rotate
 *  mode mirrors the ordinary object `TransformGizmo`; on every drag-end this also updates the one
 *  auto-managed camera bookmark that mirrors "the view looking through this projector" (per your
 *  "controlled like a camera, auto-saved as a camera view" ask). */
export default function DecalGizmoBox({ objectId, decal, onOrbitEnabledChange }: DecalGizmoBoxProps) {
  const groupRef = useRef<THREE.Group>(null);
  const [mounted, setMounted] = useState<THREE.Group | null>(null);
  const mode = useScene3DStore(s => s.decalGizmoMode);
  const setDecal = useScene3DStore(s => s.setDecal);
  const upsertProjectorBookmark = useScene3DStore(s => s.upsertProjectorBookmark);
  const commitHistory = useScene3DStore(s => s.commitHistory);

  const handleMouseUp = () => {
    onOrbitEnabledChange(true);
    const g = groupRef.current;
    if (!g) return;

    const position = g.position.toArray() as Vec3;
    const rotation: Vec3 = [g.rotation.x, g.rotation.y, g.rotation.z];
    setDecal(objectId, { ...decal, position, rotation });

    // Auto-bookmark: the gizmo's own world position (i.e. "standing at the projector"), looking
    // at the target object's world center -- the natural "view through the projector" framing.
    const worldPos = new THREE.Vector3();
    g.getWorldPosition(worldPos);
    const worldTarget = new THREE.Vector3();
    if (g.parent) g.parent.getWorldPosition(worldTarget);
    upsertProjectorBookmark(objectId, worldPos.toArray() as Vec3, worldTarget.toArray() as Vec3);
  };

  return (
    <>
      <group
        ref={obj => {
          groupRef.current = obj;
          setMounted(obj);
        }}
        position={decal.position}
        rotation={decal.rotation}
        scale={decal.scale}
      >
        <lineSegments geometry={UNIT_BOX_EDGES}>
          <lineBasicMaterial color="#ff9800" />
        </lineSegments>
      </group>
      {mounted && (
        <TransformControls
          object={mounted}
          mode={mode}
          onMouseDown={() => {
            onOrbitEnabledChange(false);
            commitHistory();
          }}
          onMouseUp={handleMouseUp}
        />
      )}
    </>
  );
}

import { TransformControls } from '@react-three/drei';
import type { Object3D } from 'three';
import type { TransformMode } from '../store/scene3DStore';
import type { Vec3 } from '../types';

interface TransformGizmoProps {
  target: Object3D;
  mode: TransformMode;
  onDragStart: () => void;
  onDragEnd: (position: Vec3, rotation: Vec3, scale: Vec3) => void;
  onOrbitEnabledChange: (enabled: boolean) => void;
  /** Grid size in scene units for translate snapping, or null/undefined to snap freely. Rotation
   *  snaps to 15° increments and scale to 0.1 steps whenever translate snapping is on -- one
   *  toggle for all three, rather than three separate snap-size settings. */
  snapSize?: number | null;
}

export default function TransformGizmo({ target, mode, onDragStart, onDragEnd, onOrbitEnabledChange, snapSize }: TransformGizmoProps) {
  return (
    <TransformControls
      object={target}
      mode={mode}
      translationSnap={snapSize ?? undefined}
      rotationSnap={snapSize ? Math.PI / 12 : undefined}
      scaleSnap={snapSize ? 0.1 : undefined}
      onMouseDown={() => {
        onOrbitEnabledChange(false);
        onDragStart();
      }}
      onMouseUp={() => {
        onOrbitEnabledChange(true);
        onDragEnd(
          target.position.toArray() as Vec3,
          [target.rotation.x, target.rotation.y, target.rotation.z],
          target.scale.toArray() as Vec3,
        );
      }}
    />
  );
}

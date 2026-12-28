import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { Object3D, PerspectiveCamera } from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { CameraPreset } from '../types';

const PRESET_POSITIONS: Record<Exclude<CameraPreset, 'orbit' | 'object'>, [number, number, number]> = {
  front: [0, 1.5, 8],
  top: [0, 8, 0.01],
  side: [8, 1.5, 0],
};

interface CameraRigProps {
  preset: CameraPreset;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
  /** Only needed for the `'object'` preset -- everything else is a fixed, one-shot position. */
  objectRefs?: Record<string, Object3D>;
  selectedObjectIds?: string[];
}

/** Direct ask: an "Object" camera mode, distinct from the fixed one-shot presets below it -- keeps
 *  the selected object(s) framed as tightly as the viewport allows EVERY FRAME (not just once on
 *  activation), so orbiting around it (mouse drag, exactly like 'orbit' mode) continuously
 *  re-adjusts the zoom/distance to compensate, rather than needing a manual re-frame after every
 *  turn. Preserves whatever viewing DIRECTION the camera already has (only the RADIAL distance from
 *  the target gets corrected each frame) -- entering this mode doesn't snap to some fixed angle,
 *  and orbiting afterward just keeps re-fitting from wherever you've turned to. */
function fitDistanceForRadius(radius: number, camera: PerspectiveCamera): number {
  const vFovRad = (camera.fov * Math.PI) / 180;
  const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * camera.aspect);
  const distV = radius / Math.sin(vFovRad / 2);
  const distH = radius / Math.sin(hFovRad / 2);
  return Math.max(distV, distH);
}

export default function CameraRig({ preset, controlsRef, objectRefs, selectedObjectIds }: CameraRigProps) {
  const { camera } = useThree();
  const lastPreset = useRef<CameraPreset | null>(null);

  useEffect(() => {
    if (preset === 'orbit' || preset === 'object' || preset === lastPreset.current) return;
    lastPreset.current = preset;
    const [x, y, z] = PRESET_POSITIONS[preset];
    camera.position.set(x, y, z);
    camera.lookAt(0, 0, 0);
    controlsRef.current?.target.set(0, 0, 0);
    controlsRef.current?.update();
  }, [preset, camera, controlsRef]);

  const boundingBox = useRef(new THREE.Box3());
  const sphere = useRef(new THREE.Sphere());
  const direction = useRef(new THREE.Vector3());

  useFrame(() => {
    if (preset !== 'object' || !objectRefs || !selectedObjectIds || selectedObjectIds.length === 0) return;
    if (!('fov' in camera) || !('aspect' in camera)) return; // only meaningful for a perspective camera

    boundingBox.current.makeEmpty();
    let any = false;
    for (const id of selectedObjectIds) {
      const obj = objectRefs[id];
      if (!obj) continue;
      boundingBox.current.expandByObject(obj);
      any = true;
    }
    if (!any || boundingBox.current.isEmpty()) return;
    boundingBox.current.getBoundingSphere(sphere.current);
    if (sphere.current.radius < 1e-6) return; // degenerate (a single point/zero-size object)

    const controls = controlsRef.current;
    const target = sphere.current.center;
    const idealDistance = fitDistanceForRadius(sphere.current.radius, camera as unknown as PerspectiveCamera);

    direction.current.copy(camera.position).sub(controls?.target ?? target);
    if (direction.current.lengthSq() < 1e-9) direction.current.set(0, 0, 1); // camera exactly at target -- pick an arbitrary direction
    direction.current.normalize();

    camera.position.copy(target).addScaledVector(direction.current, idealDistance);
    controls?.target.copy(target);
    controls?.update();
  });

  return null;
}

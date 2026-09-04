import { useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { Object3D } from 'three';

interface FocusHandlerProps {
  focusRequestId: number;
  targetObject: Object3D | null;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}

/** Pans the camera + orbit target to center on `targetObject` (by world position) whenever
 * `focusRequestId` changes, preserving the current view angle/distance (a pan, not a re-zoom). */
export default function FocusHandler({ focusRequestId, targetObject, controlsRef }: FocusHandlerProps) {
  const { camera } = useThree();
  const lastHandled = useRef(0);

  useEffect(() => {
    if (focusRequestId === lastHandled.current) return;
    lastHandled.current = focusRequestId;
    const controls = controlsRef.current;
    if (!controls) return;

    const newTarget = targetObject ? targetObject.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 0, 0);
    const delta = newTarget.clone().sub(controls.target);
    controls.target.copy(newTarget);
    camera.position.add(delta);
    controls.update();
  }, [focusRequestId, targetObject, controlsRef, camera]);

  return null;
}

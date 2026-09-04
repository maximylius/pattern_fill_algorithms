import { useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { useScene3DStore } from '../store/scene3DStore';
import type { Vec3 } from '../types';

interface CameraBookmarkHandlerProps {
  captureRequestId: number;
  goToRequestId: number;
  goToPayload: { position: Vec3; target: Vec3 } | null;
  controlsRef: React.RefObject<OrbitControlsImpl | null>;
}

/** Lives inside `<Canvas>` -- capturing/restoring a bookmark needs the live camera position and
 *  orbit target, which only exist here (`useThree`/the `OrbitControls` ref), not in the store.
 *  Same "counter-driven request consumed by an in-Canvas handler" pattern as
 *  `FocusHandler`/`ExportHandler`/`CsgHandler`. Two independent counters/effects since capture and
 *  go-to are unrelated triggers that can fire in either order. */
export default function CameraBookmarkHandler({ captureRequestId, goToRequestId, goToPayload, controlsRef }: CameraBookmarkHandlerProps) {
  const { camera } = useThree();
  const commitCameraBookmark = useScene3DStore(s => s.commitCameraBookmark);
  const lastCapture = useRef(0);
  const lastGoTo = useRef(0);

  useEffect(() => {
    if (captureRequestId === lastCapture.current) return;
    lastCapture.current = captureRequestId;
    const controls = controlsRef.current;
    if (!controls) return;
    commitCameraBookmark(camera.position.toArray() as Vec3, controls.target.toArray() as Vec3);
  }, [captureRequestId, camera, controlsRef, commitCameraBookmark]);

  useEffect(() => {
    if (goToRequestId === lastGoTo.current || !goToPayload) return;
    lastGoTo.current = goToRequestId;
    const controls = controlsRef.current;
    if (!controls) return;
    camera.position.set(...goToPayload.position);
    controls.target.set(...goToPayload.target);
    controls.update();
  }, [goToRequestId, goToPayload, camera, controlsRef]);

  return null;
}

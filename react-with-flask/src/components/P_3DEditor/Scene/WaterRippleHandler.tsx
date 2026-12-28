import { useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import { useScene3DStore } from '../store/scene3DStore';

/** Lives inside `<Canvas>` -- resolves a `requestAddRipple` into a real `addRipple` call using the
 *  live r3f clock's `elapsedTime`, the exact time base `WaterSurfaceMesh`'s shader ticks its
 *  `uWaterTime` uniform from (a side-panel button has no clock access of its own). Same
 *  "counter-driven request consumed by an in-Canvas handler" pattern as `CameraBookmarkHandler`. */
export default function WaterRippleHandler({ requestId, payload }: { requestId: number; payload: { objectId: string; position: [number, number] } | null }) {
  const { clock } = useThree();
  const addRipple = useScene3DStore(s => s.addRipple);
  const last = useRef(0);

  useEffect(() => {
    if (requestId === last.current || !payload) return;
    last.current = requestId;
    addRipple(payload.objectId, payload.position, clock.elapsedTime);
  }, [requestId, payload, clock, addRipple]);

  return null;
}

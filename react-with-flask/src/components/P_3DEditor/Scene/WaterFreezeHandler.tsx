import { useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import { useScene3DStore } from '../store/scene3DStore';

/** Lives inside `<Canvas>` -- resolves a `requestFreezeWaterNow` into `setWaterFrozen(id,
 *  clock.elapsedTime)`, capturing whatever moment the surface is showing right now (a side-panel
 *  button has no clock access of its own). Same "counter-driven request consumed by an in-Canvas
 *  handler" pattern as `WaterRippleHandler`/`CameraBookmarkHandler`. */
export default function WaterFreezeHandler({ requestId, payload }: { requestId: number; payload: { objectId: string } | null }) {
  const { clock } = useThree();
  const setWaterFrozen = useScene3DStore(s => s.setWaterFrozen);
  const last = useRef(0);

  useEffect(() => {
    if (requestId === last.current || !payload) return;
    last.current = requestId;
    setWaterFrozen(payload.objectId, clock.elapsedTime);
  }, [requestId, payload, clock, setWaterFrozen]);

  return null;
}

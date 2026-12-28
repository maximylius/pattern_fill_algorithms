import { useFrame } from '@react-three/fiber';
import { useScene3DStore } from '../store/scene3DStore';

/** Ticks `scheduleElapsedSec` forward each frame while a light schedule is playing. Lives inside
 *  the `<Canvas>` tree (needs `useFrame`, which doesn't work outside it) purely to drive time --
 *  `SceneCanvas.tsx` is what actually resolves the interpolated per-light values from that elapsed
 *  time (see `lightSettings.ts`), so this component renders nothing itself. */
export default function LightScheduleController() {
  useFrame((_, delta) => {
    if (!useScene3DStore.getState().scheduleRunning) return;
    useScene3DStore.setState(state => ({ scheduleElapsedSec: state.scheduleElapsedSec + delta }));
  });
  return null;
}

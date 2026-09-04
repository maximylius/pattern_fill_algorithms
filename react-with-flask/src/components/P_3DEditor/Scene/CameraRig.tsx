import { useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import type { CameraPreset } from '../types';

const PRESET_POSITIONS: Record<Exclude<CameraPreset, 'orbit'>, [number, number, number]> = {
  front: [0, 1.5, 8],
  top: [0, 8, 0.01],
  side: [8, 1.5, 0],
};

export default function CameraRig({ preset, controlsRef }: { preset: CameraPreset; controlsRef: React.RefObject<OrbitControlsImpl | null> }) {
  const { camera } = useThree();
  const lastPreset = useRef<CameraPreset | null>(null);

  useEffect(() => {
    if (preset === 'orbit' || preset === lastPreset.current) return;
    lastPreset.current = preset;
    const [x, y, z] = PRESET_POSITIONS[preset];
    camera.position.set(x, y, z);
    camera.lookAt(0, 0, 0);
    controlsRef.current?.target.set(0, 0, 0);
    controlsRef.current?.update();
  }, [preset, camera, controlsRef]);

  return null;
}

import { useRef } from 'react';
import { useHelper } from '@react-three/drei';
import * as THREE from 'three';
import type { SceneLight, ShadowQuality } from '../types';

type RegisterRef = (id: string, obj: THREE.Object3D | null) => void;

const SHADOW_MAP_SIZE: Record<Exclude<ShadowQuality, 'off'>, number> = {
  low: 512,
  medium: 1024,
  high: 2048,
};

function DirectionalLightWithHelper({ light, showHelper, registerRef, shadowQuality }: { light: SceneLight; showHelper: boolean; registerRef: RegisterRef; shadowQuality: ShadowQuality }) {
  const ref = useRef<THREE.DirectionalLight>(null);
  useHelper(showHelper ? (ref as React.RefObject<THREE.DirectionalLight>) : null, THREE.DirectionalLightHelper, 0.5);
  const castsShadow = shadowQuality !== 'off';
  const mapSize = SHADOW_MAP_SIZE[castsShadow ? shadowQuality : 'medium'];
  return (
    <directionalLight
      ref={obj => {
        (ref as React.MutableRefObject<THREE.DirectionalLight | null>).current = obj;
        registerRef(light.id, obj);
      }}
      position={light.position}
      color={light.color}
      intensity={light.intensity}
      castShadow={castsShadow}
      shadow-mapSize={[mapSize, mapSize]}
    />
  );
}

function PointLightWithHelper({ light, showHelper, registerRef, shadowQuality }: { light: SceneLight; showHelper: boolean; registerRef: RegisterRef; shadowQuality: ShadowQuality }) {
  const ref = useRef<THREE.PointLight>(null);
  useHelper(showHelper ? (ref as React.RefObject<THREE.PointLight>) : null, THREE.PointLightHelper, 0.3);
  const castsShadow = shadowQuality !== 'off';
  const mapSize = SHADOW_MAP_SIZE[castsShadow ? shadowQuality : 'medium'];
  return (
    <pointLight
      ref={obj => {
        (ref as React.MutableRefObject<THREE.PointLight | null>).current = obj;
        registerRef(light.id, obj);
      }}
      position={light.position}
      color={light.color}
      intensity={light.intensity}
      castShadow={castsShadow}
      shadow-mapSize={[mapSize, mapSize]}
    />
  );
}

export default function SceneLights({
  lights,
  selectedLightId,
  registerRef,
  shadowQuality,
}: {
  lights: SceneLight[];
  selectedLightId: string | null;
  registerRef: RegisterRef;
  shadowQuality: ShadowQuality;
}) {
  return (
    <>
      {lights.map(light => {
        const showHelper = light.id === selectedLightId;
        if (light.kind === 'ambient') {
          return <ambientLight key={light.id} color={light.color} intensity={light.intensity} />;
        }
        if (light.kind === 'directional') {
          return <DirectionalLightWithHelper key={light.id} light={light} showHelper={showHelper} registerRef={registerRef} shadowQuality={shadowQuality} />;
        }
        return <PointLightWithHelper key={light.id} light={light} showHelper={showHelper} registerRef={registerRef} shadowQuality={shadowQuality} />;
      })}
    </>
  );
}

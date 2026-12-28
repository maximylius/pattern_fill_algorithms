import { useRef } from 'react';
import { useHelper } from '@react-three/drei';
import * as THREE from 'three';
import type { SceneLight, ShadowQuality } from '../types';

type RegisterRef = (id: string, obj: THREE.Object3D | null) => void;

/** A `SceneLight` plus its resolved-for-this-frame render props (see `lightSettings.ts`) -- `kind`
 *  and `id`/`name` always come from the base light; `position`/`color`/`intensity`/`visible` are
 *  whatever a static setting or running schedule currently resolves them to (or just the light's
 *  own base values, when neither is active). */
type RenderedLight = SceneLight & { visible: boolean };

const SHADOW_MAP_SIZE: Record<Exclude<ShadowQuality, 'off'>, number> = {
  low: 512,
  medium: 1024,
  high: 2048,
};

function DirectionalLightWithHelper({ light, showHelper, registerRef, shadowQuality, shadowIntensity }: { light: RenderedLight; showHelper: boolean; registerRef: RegisterRef; shadowQuality: ShadowQuality; shadowIntensity: number }) {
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
      visible={light.visible}
      castShadow={castsShadow}
      shadow-mapSize={[mapSize, mapSize]}
      shadow-intensity={shadowIntensity}
      // `THREE.DirectionalLightShadow`'s own default orthographic frustum is only ±5 units --
      // fine right at the origin, but silently clips (no shadow at all, no error) any object
      // placed further out, which reads as "shadows just don't work" even with shadows on and a
      // high map resolution. Widened to comfortably cover a scene several times the default
      // primitive-cluster size without needing to be reconfigured per scene.
      shadow-camera-left={-20}
      shadow-camera-right={20}
      shadow-camera-top={20}
      shadow-camera-bottom={-20}
      shadow-camera-far={100}
    />
  );
}

function PointLightWithHelper({ light, showHelper, registerRef, shadowQuality, shadowIntensity }: { light: RenderedLight; showHelper: boolean; registerRef: RegisterRef; shadowQuality: ShadowQuality; shadowIntensity: number }) {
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
      visible={light.visible}
      castShadow={castsShadow}
      shadow-mapSize={[mapSize, mapSize]}
      shadow-intensity={shadowIntensity}
    />
  );
}

export default function SceneLights({
  lights,
  selectedLightId,
  registerRef,
  shadowQuality,
  shadowIntensity,
}: {
  lights: RenderedLight[];
  selectedLightId: string | null;
  registerRef: RegisterRef;
  shadowQuality: ShadowQuality;
  shadowIntensity: number;
}) {
  return (
    <>
      {lights.map(light => {
        const showHelper = light.id === selectedLightId;
        if (light.kind === 'ambient') {
          return <ambientLight key={light.id} color={light.color} intensity={light.intensity} visible={light.visible} />;
        }
        if (light.kind === 'directional') {
          return <DirectionalLightWithHelper key={light.id} light={light} showHelper={showHelper} registerRef={registerRef} shadowQuality={shadowQuality} shadowIntensity={shadowIntensity} />;
        }
        return <PointLightWithHelper key={light.id} light={light} showHelper={showHelper} registerRef={registerRef} shadowQuality={shadowQuality} shadowIntensity={shadowIntensity} />;
      })}
    </>
  );
}

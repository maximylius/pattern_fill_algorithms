import { Suspense, useEffect, useMemo, useRef } from 'react';
import { useHelper, useTexture } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { SceneObject, SceneProjector } from '../types';
import { renderLayerToCanvas } from '../import2DLayer';
import { useEditorStore } from '../../../stores/editorStore';
import { useLayerNamesRegistry } from '../../../stores/layerNamesRegistry';

/** `THREE.Layers` is a 32-bit mask; layer 0 is every object's default (camera-visibility) layer,
 *  so projector-specific masking bits start at 1 and go up to 31 -- caps this feature at 31
 *  simultaneous projectors, far beyond what this app's scenes would realistically use. */
const PROJECTOR_LAYER_BASE = 1;
const MAX_LAYER_BIT = 31;

type RegisterRef = (id: string, obj: THREE.Object3D | null) => void;

function ProjectorSpotLight({
  projector,
  layerNumber,
  texture,
  registerRef,
  castShadows,
  shadowIntensity,
  showHelper,
}: {
  projector: SceneProjector;
  layerNumber: number;
  texture: THREE.Texture | null;
  registerRef: RegisterRef;
  castShadows: boolean;
  shadowIntensity: number;
  showHelper: boolean;
}) {
  const ref = useRef<THREE.SpotLight | null>(null);

  // The light itself must be on the SAME custom layer as the objects it's allowed to affect --
  // three.js only lets a light illuminate objects that share at least one enabled layer with it
  // (the standard "light only affects some objects" technique). Objects' own layers are kept in
  // sync by `ProjectorObjectLayersController` below, using the identical `layerNumber`.
  useEffect(() => {
    const light = ref.current;
    if (!light) return;
    light.layers.disableAll();
    light.layers.enable(layerNumber);
  }, [layerNumber]);

  // Same "show a direction indicator only while selected" convention `SceneLights.tsx` already
  // uses for directional/point lights -- `SpotLightHelper` draws the cone + a line to its target,
  // exactly the "which way is this pointing" cue that was missing for projectors.
  useHelper(showHelper ? (ref as React.RefObject<THREE.SpotLight>) : null, THREE.SpotLightHelper);

  if (layerNumber > MAX_LAYER_BIT) return null;

  return (
    <spotLight
      ref={obj => { ref.current = obj; registerRef(projector.id, obj); }}
      position={projector.position}
      angle={projector.angle}
      penumbra={projector.penumbra}
      distance={projector.distance}
      intensity={projector.intensity}
      color={projector.color}
      map={texture ?? undefined}
      // Real occlusion (a projector's light doesn't pass through opaque objects) needs the actual
      // shadow-map depth test, not just the map-projection math -- both piggyback on the same
      // `SpotLightShadow`, but map-projection alone (`castShadow={false}`) would paint the image
      // straight through anything in front of the target surface.
      castShadow={castShadows}
      shadow-mapSize={[1024, 1024]}
      shadow-intensity={shadowIntensity}
    >
      <object3D attach="target" position={projector.targetPosition} />
    </spotLight>
  );
}

function ProjectorWithImageTexture({ imageUrl, ...rest }: { imageUrl: string } & Omit<Parameters<typeof ProjectorSpotLight>[0], 'texture'>) {
  const texture = useTexture(imageUrl);
  return <ProjectorSpotLight {...rest} texture={texture} />;
}

function ProjectorWithLayerTexture({ layerId, layerResolution, ...rest }: { layerId: string; layerResolution: number } & Omit<Parameters<typeof ProjectorSpotLight>[0], 'texture'>) {
  const shapesDict = useEditorStore(s => s.shapesPerLayer[layerId]);
  const layerStyle = useLayerNamesRegistry(s => s.layers.find(l => l.id === layerId));
  const texture = useMemo(() => {
    const canvas = renderLayerToCanvas(shapesDict, layerResolution, layerStyle);
    if (!canvas) return null;
    const t = new THREE.CanvasTexture(canvas);
    t.needsUpdate = true;
    return t;
  }, [shapesDict, layerResolution, layerStyle]);
  return <ProjectorSpotLight {...rest} texture={texture} />;
}

/** Dispatches on the projector's image source (or lack of one -- a plain colored spotlight is a
 *  valid, if unusual, projector) -- same three-way pattern as `ObjectMesh.tsx`'s `ObjectMeshDecal`. */
export function ProjectorLight({
  projector,
  layerNumber,
  registerRef,
  castShadows,
  shadowIntensity,
  showHelper,
}: {
  projector: SceneProjector;
  layerNumber: number;
  registerRef: RegisterRef;
  castShadows: boolean;
  shadowIntensity: number;
  showHelper: boolean;
}) {
  if (!projector.enabled) return null;
  if (projector.layerId) {
    return (
      <ProjectorWithLayerTexture
        layerId={projector.layerId}
        layerResolution={projector.layerResolution ?? 512}
        projector={projector}
        layerNumber={layerNumber}
        registerRef={registerRef}
        castShadows={castShadows}
        shadowIntensity={shadowIntensity}
        showHelper={showHelper}
      />
    );
  }
  if (projector.imageUrl) {
    return (
      <Suspense fallback={null}>
        <ProjectorWithImageTexture
          imageUrl={projector.imageUrl}
          projector={projector}
          layerNumber={layerNumber}
          registerRef={registerRef}
          castShadows={castShadows}
          shadowIntensity={shadowIntensity}
          showHelper={showHelper}
        />
      </Suspense>
    );
  }
  return <ProjectorSpotLight projector={projector} layerNumber={layerNumber} texture={null} registerRef={registerRef} castShadows={castShadows} shadowIntensity={shadowIntensity} showHelper={showHelper} />;
}

/** Keeps every scene object's `Object3D.layers` mask in sync with which projectors are currently
 *  allowed to affect it (layer 0 -- default camera visibility -- always stays enabled; a
 *  projector's own custom bit is enabled unless the object is in that projector's
 *  `excludedObjectIds`). Runs every frame rather than as a keyed effect: refs may not exist yet the
 *  first render after an object/projector is added, and the actual work here (a couple of bitmask
 *  ops per object) is negligible at this app's scene sizes -- simpler and more robust than trying
 *  to precisely track every dependency that should invalidate it. */
export function ProjectorObjectLayersController({
  objects,
  projectors,
  objectRefs,
}: {
  objects: SceneObject[];
  projectors: SceneProjector[];
  objectRefs: Record<string, THREE.Object3D>;
}) {
  useFrame(() => {
    for (const obj of objects) {
      const ref = objectRefs[obj.id];
      if (!ref) continue;
      ref.layers.enable(0);
      for (let i = 0; i < projectors.length; i++) {
        const layerNumber = PROJECTOR_LAYER_BASE + i;
        if (layerNumber > MAX_LAYER_BIT) break;
        const projector = projectors[i];
        const affects = projector.enabled && !projector.excludedObjectIds.includes(obj.id);
        if (affects) ref.layers.enable(layerNumber);
        else ref.layers.disable(layerNumber);
      }
    }
  });
  return null;
}

export { PROJECTOR_LAYER_BASE };

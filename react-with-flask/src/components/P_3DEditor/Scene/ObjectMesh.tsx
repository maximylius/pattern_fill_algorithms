import { Suspense, useMemo } from 'react';
import { useGLTF, useTexture, Outlines, Decal } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { CsgMeshObject, DecalConfig, MaterialMode, MaterialProps, MeshObject, PrimitiveKind, PrimitiveObject, UvProjection } from '../types';
import { applyUvProjection } from '../uvProjection';
import { renderLayerToCanvas } from '../import2DLayer';
import { useEditorStore } from '../../../stores/editorStore';
import { useLayerNamesRegistry } from '../../../stores/layerNamesRegistry';
import { useScene3DStore } from '../store/scene3DStore';
import DecalGizmoBox from './DecalGizmoBox';

type RenderableObject = PrimitiveObject | MeshObject | CsgMeshObject;
type SolidObject = PrimitiveObject | CsgMeshObject;

interface ObjectMeshProps {
  object: RenderableObject;
  selected: boolean;
  /** `additive` mirrors a ctrl/cmd/shift-click, asking the caller to toggle this id into/out of
   *  the existing selection rather than replacing it. */
  onSelect: (id: string, additive: boolean) => void;
  registerRef: (id: string, obj: import('three').Object3D | null) => void;
  wireframe: boolean;
  castShadows: boolean;
  materialMode: MaterialMode;
  globalMaterial: MaterialProps;
  onOrbitEnabledChange: (enabled: boolean) => void;
}

function createPrimitiveGeometry(kind: PrimitiveKind): THREE.BufferGeometry {
  switch (kind) {
    case 'box': return new THREE.BoxGeometry(1, 1, 1);
    case 'sphere': return new THREE.SphereGeometry(0.6, 32, 32);
    case 'cylinder': return new THREE.CylinderGeometry(0.6, 0.6, 1, 32);
    case 'cone': return new THREE.ConeGeometry(0.6, 1, 32);
    case 'torus': return new THREE.TorusGeometry(0.5, 0.2, 16, 48);
    case 'plane': return new THREE.PlaneGeometry(1.5, 1.5);
    case 'torusKnot': return new THREE.TorusKnotGeometry(0.45, 0.15, 100, 16);
    case 'capsule': return new THREE.CapsuleGeometry(0.4, 0.6, 4, 16);
    case 'ring': return new THREE.RingGeometry(0.3, 0.6, 32);
    case 'circle': return new THREE.CircleGeometry(0.6, 32);
    case 'tetrahedron': return new THREE.TetrahedronGeometry(0.7);
    case 'octahedron': return new THREE.OctahedronGeometry(0.65);
    case 'dodecahedron': return new THREE.DodecahedronGeometry(0.6);
    case 'icosahedron': return new THREE.IcosahedronGeometry(0.65);
  }
}

/** Builds each primitive's geometry imperatively (rather than JSX intrinsics like `<boxGeometry>`)
 *  so `applyUvProjection` can override its UVs when the material asks for a non-'native' wrap --
 *  see `uvProjection.ts`. */
function PrimitiveGeometry({ object, uvProjection }: { object: PrimitiveObject; uvProjection: UvProjection }) {
  const geometry = useMemo(() => {
    const geo = createPrimitiveGeometry(object.primitiveType);
    applyUvProjection(geo, uvProjection);
    return geo;
  }, [object.primitiveType, uvProjection]);
  return <primitive object={geometry} attach="geometry" />;
}

/** Rebuilds a `THREE.BufferGeometry` from a CSG result's plain-array snapshot (see
 *  `types.ts`'s `CsgGeometryData` -- kept JSON-serializable rather than holding a live geometry
 *  object in the store). */
function CsgGeometry({ object, uvProjection }: { object: CsgMeshObject; uvProjection: UvProjection }) {
  const geometry = useMemo(() => {
    const geo = new THREE.BufferGeometry();
    const { position, normal, uv, index } = object.geometryData;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    if (normal) geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if (index) geo.setIndex(index);
    if (!normal) geo.computeVertexNormals();
    applyUvProjection(geo, uvProjection);
    return geo;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- geometryData is only ever set once at CSG-result creation, never mutated in place
  }, [object.id, uvProjection]);
  return <primitive object={geometry} attach="geometry" />;
}

function TexturedMaterial({ material, wireframe }: { material: MaterialProps; wireframe: boolean }) {
  const rawTexture = useTexture(material.textureUrl!);
  const { x: sx, y: sy } = material.textureScale ?? { x: 1, y: 1 };
  const { x: ox, y: oy } = material.textureOffset ?? { x: 0, y: 0 };
  // `useTexture` caches/shares one Texture instance per URL -- cloning (cheap: shares the same
  // decoded image, just a new wrap/repeat state) keeps two objects using the same uploaded image
  // at different tiling/offset from fighting over one shared texture's mutable state.
  const texture = useMemo(() => {
    const t = rawTexture.clone();
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(sx, sy);
    t.offset.set(ox, oy);
    t.needsUpdate = true;
    return t;
  }, [rawTexture, sx, sy, ox, oy]);
  return (
    <meshStandardMaterial
      map={texture}
      roughness={material.roughness}
      metalness={material.metalness}
      wireframe={wireframe}
    />
  );
}

function GltfMesh({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  const cloned = useMemo(() => scene.clone(true), [scene]);
  return <primitive object={cloned} />;
}

/** The "movie projector" mode: an image pasted onto one spot of the mesh's surface via drei's
 *  `<Decal>`, independent of the mesh's own material/UV mapping -- see `DecalConfig`'s doc comment
 *  in types.ts for how this differs from `uvProjection`. */
function ObjectDecal({ imageUrl, position, rotation, scale }: { imageUrl: string; position: THREE.Vector3 | [number, number, number]; rotation: THREE.Euler | [number, number, number]; scale: [number, number, number] }) {
  const texture = useTexture(imageUrl);
  return (
    <Decal position={position} rotation={rotation} scale={scale}>
      <meshStandardMaterial map={texture} transparent polygonOffset polygonOffsetFactor={-1} />
    </Decal>
  );
}

/** The "stays connected" variant of `ObjectDecal`: instead of an uploaded image, projects a live
 *  2D-editor shapes layer. Subscribing directly to `useEditorStore` here (read-only) is what makes
 *  this reactive -- draw a new shape on that layer, come back to the 3D editor, it's just there,
 *  no re-import step. See `import2DLayer.ts`'s doc comment for why this reads the store's numeric
 *  shape data rather than the (possibly CSS-hidden) live SVG DOM. */
function Layer2DDecal({ layerId, resolution, position, rotation, scale }: { layerId: string; resolution: number; position: THREE.Vector3 | [number, number, number]; rotation: THREE.Euler | [number, number, number]; scale: [number, number, number] }) {
  const shapesDict = useEditorStore(s => s.shapesPerLayer[layerId]);
  const layerStyle = useLayerNamesRegistry(s => s.layers.find(l => l.id === layerId));
  const texture = useMemo(() => {
    const canvas = renderLayerToCanvas(shapesDict, resolution, layerStyle);
    if (!canvas) return null;
    const t = new THREE.CanvasTexture(canvas);
    t.needsUpdate = true;
    return t;
  }, [shapesDict, resolution, layerStyle]);
  if (!texture) return null;
  return (
    <Decal position={position} rotation={rotation} scale={scale}>
      <meshStandardMaterial map={texture} transparent polygonOffset polygonOffsetFactor={-1} />
    </Decal>
  );
}

function ObjectMeshDecal({ decal }: { decal: DecalConfig }) {
  if (decal.layerId) {
    return (
      <Layer2DDecal
        layerId={decal.layerId}
        resolution={decal.layerResolution ?? 512}
        position={decal.position}
        rotation={decal.rotation}
        scale={decal.scale}
      />
    );
  }
  if (decal.imageUrl) {
    return (
      <Suspense fallback={null}>
        <ObjectDecal imageUrl={decal.imageUrl} position={decal.position} rotation={decal.rotation} scale={decal.scale} />
      </Suspense>
    );
  }
  return null;
}

export default function ObjectMesh({ object, selected, onSelect, registerRef, wireframe, castShadows, materialMode, globalMaterial, onOrbitEnabledChange }: ObjectMeshProps) {
  const decalGizmoTargetId = useScene3DStore(s => s.decalGizmoTargetId);
  if (!object.visible) return null;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(object.id, e.ctrlKey || e.metaKey || e.shiftKey);
  };

  const commonProps = {
    position: object.transform.position,
    rotation: object.transform.rotation,
    scale: object.transform.scale,
    onClick: handleClick,
    ref: (obj: import('three').Object3D | null) => registerRef(object.id, obj),
  };

  if (object.kind === 'mesh') {
    return (
      <group {...commonProps}>
        <Suspense fallback={null}>
          <GltfMesh url={object.url} />
        </Suspense>
        {/* Outlines needs a single mesh's geometry to clone -- skipped for imported multi-mesh
         * glTF groups for now; the TransformControls gizmo is still visible feedback on selection. */}
      </group>
    );
  }

  const solid = object as SolidObject;
  const material = materialMode === 'global' ? globalMaterial : solid.material;
  const uvProjection = material.uvProjection ?? 'native';

  return (
    <mesh {...commonProps} castShadow={castShadows} receiveShadow={castShadows}>
      {solid.kind === 'primitive'
        ? <PrimitiveGeometry object={solid} uvProjection={uvProjection} />
        : <CsgGeometry object={solid} uvProjection={uvProjection} />}
      {material.textureUrl ? (
        <Suspense fallback={<meshStandardMaterial color={material.color} wireframe={wireframe} />}>
          <TexturedMaterial material={material} wireframe={wireframe} />
        </Suspense>
      ) : (
        <meshStandardMaterial
          color={material.color}
          roughness={material.roughness}
          metalness={material.metalness}
          wireframe={wireframe}
        />
      )}
      {solid.decal && <ObjectMeshDecal decal={solid.decal} />}
      {solid.decal && decalGizmoTargetId === solid.id && (
        <DecalGizmoBox objectId={solid.id} decal={solid.decal} onOrbitEnabledChange={onOrbitEnabledChange} />
      )}
      {/* drei's `screenspace` prop is misleadingly named: `screenspace={true}` offsets vertices by
       * `thickness` in LOCAL geometry units (huge on our ~0.6-unit primitives at thickness=3, which
       * is what caused the outline to render ~5x the object's own size); `screenspace={false}` is
       * the one that actually normalizes by clip-space/canvas size for a constant on-screen pixel
       * width regardless of object scale or camera distance -- that's what we want here. */}
      {selected && <Outlines thickness={2} color="#ff9800" screenspace={false} />}
    </mesh>
  );
}

import { Suspense, useEffect, useMemo } from 'react';
import { useGLTF, useTexture, Outlines, Decal } from '@react-three/drei';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { BlanketObject, CsgMeshObject, DecalConfig, Image2DObject, MaterialMode, MaterialProps, MeshObject, PrimitiveKind, PrimitiveObject, UvProjection, WaterObject } from '../types';
import { applyUvProjection } from '../uvProjection';
import { createBumpTexture } from '../bumpNoise';
import { smoothPositions } from '../meshSmoothing';
import { renderLayerToCanvas } from '../import2DLayer';
import { useEditorStore } from '../../../stores/editorStore';
import { useLayerNamesRegistry } from '../../../stores/layerNamesRegistry';
import { useImageLayerRegistry } from '../../../stores/imageLayerRegistry';
import { useScene3DStore } from '../store/scene3DStore';
import type { MeshWrapMergedMesh } from '../store/scene3DStore';
import DecalGizmoBox from './DecalGizmoBox';
import WaterSurfaceMesh from './WaterSurface';

type RenderableObject = PrimitiveObject | MeshObject | CsgMeshObject | WaterObject | Image2DObject | BlanketObject;
type SolidObject = PrimitiveObject | CsgMeshObject;

const UNIT_BOX_EDGES = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
/** The cuboid's own bottom (landing) face, pre-rotated flat -- same "bake the rotation into the
 *  geometry" convention as the shadow-catcher ground plane in `SceneCanvas.tsx`. */
const UNIT_FOOTPRINT_PLANE = (() => {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  return geo;
})();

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

/** Builds (and memoizes) the procedural surface-bump texture for a material -- see
 *  `bumpNoise.ts`'s doc comment (NOT the real cloth-drape `blanket` object kind below -- an early
 *  naming collision, now disambiguated: this is the cheap lighting-only speckle effect, "blanket"
 *  is the real physics-simulated cloth). Returns undefined when no bump is configured, so callers
 *  can just spread the result into `bumpMap`/`bumpScale` props without an extra conditional. */
function useBumpTexture(material: MaterialProps): { bumpMap?: THREE.CanvasTexture; bumpScale?: number } {
  const strength = material.bumpStrength ?? 0;
  const noiseScale = material.bumpScale ?? 8;
  const seed = material.bumpSeed ?? 1;
  const bumpMap = useMemo(() => (strength > 0 ? createBumpTexture(seed, noiseScale) : undefined), [strength > 0, seed, noiseScale]);
  useEffect(() => () => bumpMap?.dispose(), [bumpMap]);
  return bumpMap ? { bumpMap, bumpScale: strength } : {};
}

function TexturedMaterial({ material, wireframe, side }: { material: MaterialProps; wireframe: boolean; side?: THREE.Side }) {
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
  const bump = useBumpTexture(material);
  return (
    <meshStandardMaterial
      map={texture}
      roughness={material.roughness}
      metalness={material.metalness}
      wireframe={wireframe}
      side={side}
      {...bump}
    />
  );
}

function PlainMaterial({ material, wireframe, side }: { material: MaterialProps; wireframe: boolean; side?: THREE.Side }) {
  const bump = useBumpTexture(material);
  return (
    <meshStandardMaterial
      color={material.color}
      roughness={material.roughness}
      metalness={material.metalness}
      wireframe={wireframe}
      side={side}
      {...bump}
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

/** A 2D image as its own flat object in the scene -- see `Image2DObject`'s doc comment in types.ts
 *  for how this differs from the decal/projector "project onto another surface" mechanics. Unit
 *  `PlaneGeometry`, sized via the object's own `transform.scale` like any primitive; `DoubleSide`
 *  so it's visible from both directions (an uploaded photo has no inherent "back", unlike a
 *  material-mapped solid). */
function Image2DPlane({ texture, castShadows, selected }: { texture: THREE.Texture; castShadows: boolean; selected: boolean }) {
  return (
    <mesh castShadow={castShadows} receiveShadow={castShadows}>
      <planeGeometry args={[1, 1]} />
      <meshStandardMaterial map={texture} side={THREE.DoubleSide} transparent />
      {selected && <Outlines thickness={2} color="#ff9800" screenspace={false} />}
    </mesh>
  );
}

function Image2DFromUpload({ imageUrl, castShadows, selected }: { imageUrl: string; castShadows: boolean; selected: boolean }) {
  const texture = useTexture(imageUrl);
  return <Image2DPlane texture={texture} castShadows={castShadows} selected={selected} />;
}

/** The "stays connected" variant: reads `imageLayerRegistry.ts`'s live `dataUrl` for one 2D-editor
 *  IMAGE layer -- edit that layer's pixels in the 2D editor, come back here, it's just updated,
 *  same "live selector read, not a one-time snapshot" behavior `Layer2DDecal` already has for
 *  shapes layers. */
function Image2DFromLayer({ imageLayerId, castShadows, selected }: { imageLayerId: string; castShadows: boolean; selected: boolean }) {
  const dataUrl = useImageLayerRegistry(s => s.layers.find(l => l.id === imageLayerId)?.dataUrl);
  const texture = useMemo(() => {
    if (!dataUrl) return null;
    const t = new THREE.TextureLoader().load(dataUrl);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }, [dataUrl]);
  if (!texture) return null;
  return <Image2DPlane texture={texture} castShadows={castShadows} selected={selected} />;
}

function Image2DMesh({ object, castShadows, selected }: { object: Image2DObject; castShadows: boolean; selected: boolean }) {
  if (object.imageLayerId) return <Image2DFromLayer imageLayerId={object.imageLayerId} castShadows={castShadows} selected={selected} />;
  if (object.imageUrl) {
    return (
      <Suspense fallback={null}>
        <Image2DFromUpload imageUrl={object.imageUrl} castShadows={castShadows} selected={selected} />
      </Suspense>
    );
  }
  // No source picked yet -- a plain gray placeholder so the object isn't invisible/unselectable
  // in the viewport before you've configured it (same "still a valid, if unusual, state" precedent
  // as a projector/decal with no image set).
  return (
    <mesh castShadow={castShadows} receiveShadow={castShadows}>
      <planeGeometry args={[1, 1]} />
      <meshStandardMaterial color={object.material.color} side={THREE.DoubleSide} />
      {selected && <Outlines thickness={2} color="#ff9800" screenspace={false} />}
    </mesh>
  );
}

/** Rebuilds a `THREE.BufferGeometry` from the last drape's plain-array snapshot -- same
 *  `CsgGeometryData` shape/reasoning as `CsgGeometry` above (JSON-serializable, survives
 *  localStorage directly). Baked in the object's own LOCAL space (see `BlanketObject`'s doc
 *  comment), so no extra transform is needed here beyond the usual `commonProps`.
 *
 * Smoothing (`meshSmoothing.ts`) and the post-drape lift are applied HERE, at render time, not
 * inside `blanketSim.ts` -- both are meant to be live-adjustable sliders (per your ask), and
 * re-running the actual physics simulation on every slider drag would be both slow (it's a
 * synchronous, main-thread-blocking sim) and pointless (neither one needs new physics, just a
 * cheap post-process on the already-settled result). Recomputed via `useMemo` whenever the raw
 * drape, smoothing strength, lift amount, or UV mode actually changes -- cheap enough (a few
 * hundred vertices, `SMOOTH_ITERATIONS` passes) to redo on every drag without lag. */
function DrapedGeometry({ object, uvProjection }: { object: BlanketObject; uvProjection: UvProjection }) {
  const geometry = useMemo(() => {
    const { position, index } = object.drapedGeometry!;
    const smoothed = smoothPositions(position, index, object.config.smoothing ?? 0);
    const lift = object.config.postDrapeLift ?? 0;
    if (lift !== 0) {
      // Lift along the cuboid's own local +Y (the drop axis this geometry is stored relative to)
      // -- exactly right for 'cuboid' gravity mode, a reasonable approximation for 'world' mode on
      // an unrotated (the common case) placement box. See `BlanketConfig.postDrapeLift`'s doc
      // comment for the full reasoning.
      for (let i = 1; i < smoothed.length; i += 3) smoothed[i] += lift;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(smoothed, 3));
    if (index) geo.setIndex(index);
    geo.computeVertexNormals();
    applyUvProjection(geo, uvProjection);
    return geo;
  }, [object.drapedGeometry, object.config.smoothing, object.config.postDrapeLift, uvProjection]);
  return <primitive object={geometry} attach="geometry" />;
}

/** The cuboid placement volume, always shown as a faint wireframe so it stays visible/selectable
 *  even after draping (same "keep the projector's cone visible via its own helper" precedent) --
 *  plus the actual settled cloth mesh once a drape exists. `DoubleSide` since a thin drooping sheet
 *  is often seen edge-on/from underneath.
 *
 * Texture/bump/decal support: reuses the exact same `TexturedMaterial`/`PlainMaterial`/
 * `ObjectMeshDecal`/`DecalGizmoBox` components primitives/csg objects already use below -- a
 * blanket is "just another single-mesh solid" once draped, per your "should take texture and
 * projection just like the other shapes" ask, not a reason to duplicate that whole rendering
 * path. `uvProjection` defaults to 'planar' rather than primitives' 'native' default, since a
 * draped mesh has no native/baked-in UV of its own to fall back to -- 'native' would mean no
 * texture mapping at all here. */
function BlanketMesh({
  object,
  castShadows,
  selected,
  wireframe,
  materialMode,
  globalMaterial,
  decalGizmoTargetId,
  onOrbitEnabledChange,
}: {
  object: BlanketObject;
  castShadows: boolean;
  selected: boolean;
  wireframe: boolean;
  materialMode: MaterialMode;
  globalMaterial: MaterialProps;
  decalGizmoTargetId: string | null;
  onOrbitEnabledChange: (enabled: boolean) => void;
}) {
  const material = materialMode === 'global' ? globalMaterial : object.material;
  const uvProjection = material.uvProjection ?? 'planar';

  return (
    <>
      <lineSegments geometry={UNIT_BOX_EDGES}>
        <lineBasicMaterial color={selected ? '#ff9800' : '#8899aa'} transparent opacity={0.5} />
      </lineSegments>
      {/* The landing face itself -- filled with the blanket's own color, fully opaque (not
       * transparent like the rest of the placement cuboid's wireframe), so "where it lands" reads
       * as a real surface rather than just an edge outline. Shown regardless of drape state -- it's
       * the cuboid's own ground reference, not the settled cloth (that's `drapedGeometry` below). */}
      <mesh position={[0, -0.5, 0]} geometry={UNIT_FOOTPRINT_PLANE} receiveShadow={castShadows}>
        <meshStandardMaterial
          color={material.color}
          roughness={material.roughness}
          metalness={material.metalness}
          side={THREE.DoubleSide}
        />
      </mesh>
      {object.drapedGeometry && (
        <mesh castShadow={castShadows} receiveShadow={castShadows}>
          <DrapedGeometry object={object} uvProjection={uvProjection} />
          {material.textureUrl ? (
            <Suspense fallback={<meshStandardMaterial color={material.color} side={THREE.DoubleSide} wireframe={wireframe} />}>
              <TexturedMaterial material={material} wireframe={wireframe} side={THREE.DoubleSide} />
            </Suspense>
          ) : (
            <PlainMaterial material={material} wireframe={wireframe} side={THREE.DoubleSide} />
          )}
          {object.decal && <ObjectMeshDecal decal={object.decal} />}
          {object.decal && decalGizmoTargetId === object.id && (
            <DecalGizmoBox objectId={object.id} decal={object.decal} onOrbitEnabledChange={onOrbitEnabledChange} />
          )}
          {selected && <Outlines thickness={2} color="#ff9800" screenspace={false} />}
        </mesh>
      )}
    </>
  );
}

/** "Which of the ALREADY-MERGED mesh's own vertices is nearest this raycast hit" -- the merge's
 *  boolean union recomputes vertex indices from scratch, so there's no shortcut from `e.faceIndex`/
 *  the clicked object's own local geometry back to the merged mesh's numbering; nearest-point-in-
 *  world-space is the only thing that generalizes to any input mesh. Shared by both adding a new
 *  seam point (click) and dragging an existing one (pointer-move while a drag is active). */
function nearestMergedMeshVertex(mergedMesh: MeshWrapMergedMesh, point: { x: number; y: number; z: number }): number {
  let bestIdx = -1;
  let bestDist = Infinity;
  for (let i = 0; i < mergedMesh.vertices.length; i++) {
    const [vx, vy, vz] = mergedMesh.vertices[i];
    const d = (vx - point.x) ** 2 + (vy - point.y) ** 2 + (vz - point.z) ** 2;
    if (d < bestDist) { bestDist = d; bestIdx = i; }
  }
  return bestIdx;
}

/** Every merged-mesh vertex within `radius` of the raycast hit -- a real brush footprint, not just
 *  the single nearest vertex, so a paint stroke reads as an actual brush stamp rather than a
 *  one-vertex-wide trail. */
function verticesWithinRadius(mergedMesh: MeshWrapMergedMesh, point: { x: number; y: number; z: number }, radius: number): number[] {
  const r2 = radius * radius;
  const result: number[] = [];
  for (let i = 0; i < mergedMesh.vertices.length; i++) {
    const [vx, vy, vz] = mergedMesh.vertices[i];
    const d = (vx - point.x) ** 2 + (vy - point.y) ** 2 + (vz - point.z) ** 2;
    if (d <= r2) result.push(i);
  }
  return result;
}

export default function ObjectMesh({ object, selected, onSelect, registerRef, wireframe, castShadows, materialMode, globalMaterial, onOrbitEnabledChange }: ObjectMeshProps) {
  const decalGizmoTargetId = useScene3DStore(s => s.decalGizmoTargetId);
  const meshWrapSeamPicking = useScene3DStore(s => s.meshWrapSeamPicking);
  const meshWrapMergedMesh = useScene3DStore(s => s.meshWrapMergedMesh);
  const addMeshWrapSeamPoint = useScene3DStore(s => s.addMeshWrapSeamPoint);
  const updateDraggingMeshWrapSeamPoint = useScene3DStore(s => s.updateDraggingMeshWrapSeamPoint);
  const paintMeshWrapVertices = useScene3DStore(s => s.paintMeshWrapVertices);
  const setMeshWrapPaintBrushDown = useScene3DStore(s => s.setMeshWrapPaintBrushDown);
  if (!object.visible) return null;

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (meshWrapSeamPicking && meshWrapMergedMesh) {
      const bestIdx = nearestMergedMeshVertex(meshWrapMergedMesh, e.point);
      if (bestIdx !== -1) addMeshWrapSeamPoint(bestIdx);
      return;
    }
    onSelect(object.id, e.ctrlKey || e.metaKey || e.shiftKey);
  };

  // Painting takes priority over both seam-picking and normal selection -- while the "Paint
  // Stretch Weight" brush is active, a click/drag here should never select the object.
  const handlePointerDown = (e: ThreeEvent<PointerEvent>) => {
    const state = useScene3DStore.getState();
    if (!state.meshWrapPainting || !state.meshWrapMergedMesh) return;
    e.stopPropagation();
    paintMeshWrapVertices(verticesWithinRadius(state.meshWrapMergedMesh, e.point, state.meshWrapPaintBrushRadius));
    setMeshWrapPaintBrushDown(true);
  };

  // Independent of `meshWrapSeamPicking` -- dragging an already-placed marker (started by
  // `MeshWrapSeamIndicators.tsx`'s own pointer-down) works regardless of whether "Pick Seam
  // Points" mode happens to be toggled on right now. Painting (continuing a brush stroke while the
  // button stays down) takes priority over a seam drag if somehow both were active.
  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    const state = useScene3DStore.getState();
    if (state.meshWrapPainting && state.meshWrapPaintBrushDown && state.meshWrapMergedMesh) {
      e.stopPropagation();
      paintMeshWrapVertices(verticesWithinRadius(state.meshWrapMergedMesh, e.point, state.meshWrapPaintBrushRadius));
      return;
    }
    const draggingIndex = state.meshWrapDraggingSeamIndex;
    if (draggingIndex === null || !meshWrapMergedMesh) return;
    e.stopPropagation();
    const bestIdx = nearestMergedMeshVertex(meshWrapMergedMesh, e.point);
    if (bestIdx !== -1) updateDraggingMeshWrapSeamPoint(bestIdx);
  };

  const commonProps = {
    position: object.transform.position,
    rotation: object.transform.rotation,
    scale: object.transform.scale,
    onClick: handleClick,
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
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

  if (object.kind === 'water') {
    return (
      <group {...commonProps}>
        <WaterSurfaceMesh object={object} castShadows={castShadows} />
      </group>
    );
  }

  if (object.kind === 'image2d') {
    return (
      <group {...commonProps}>
        <Image2DMesh object={object} castShadows={castShadows} selected={selected} />
      </group>
    );
  }

  if (object.kind === 'blanket') {
    return (
      <group {...commonProps}>
        <BlanketMesh
          object={object}
          castShadows={castShadows}
          selected={selected}
          wireframe={wireframe}
          materialMode={materialMode}
          globalMaterial={globalMaterial}
          decalGizmoTargetId={decalGizmoTargetId}
          onOrbitEnabledChange={onOrbitEnabledChange}
        />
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
        <PlainMaterial material={material} wireframe={wireframe} />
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

export type Vec3 = [number, number, number];

export type PrimitiveKind =
  | 'box' | 'sphere' | 'cylinder' | 'cone' | 'torus' | 'plane'
  | 'torusKnot' | 'capsule' | 'ring' | 'circle'
  | 'tetrahedron' | 'octahedron' | 'dodecahedron' | 'icosahedron';

export interface Transform3D {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

/** UV generation. 'native' keeps the primitive's built-in UVs; the others recompute UVs from vertex
 *  positions: 'planar' projects along Z, 'cylindrical' wraps around Y (one seam), 'spherical' is
 *  equirectangular from the object center (pole pinching). */
export type UvProjection = 'native' | 'planar' | 'cylindrical' | 'spherical';

export interface MaterialProps {
  color: string;
  roughness: number;
  metalness: number;
  /** Object URL or data URL for an uploaded texture image, applied as the material's color map. */
  textureUrl?: string;
  /** UV tiling repeat; only meaningful with `textureUrl`. */
  textureScale?: { x: number; y: number };
  textureOffset?: { x: number; y: number };
  uvProjection?: UvProjection;
  /** Procedural noise `bumpMap` (normal perturbation only, NOT geometry displacement); 0/unset = off. See `bumpNoise.ts`. */
  bumpStrength?: number;
  bumpScale?: number;
  bumpSeed?: number;
}

/** Projector decal (drei `<Decal>`): an image pasted at a local pose, independent of the object's
 *  material/UV mapping; absent outside its projection frustum. */
export interface DecalConfig {
  /** Uploaded image; mutually exclusive with `layerId`. */
  imageUrl?: string;
  /** Live 2D-editor shapes layer, read fresh on each render (see `import2DLayer.ts`). Mutually exclusive with `imageUrl`. */
  layerId?: string;
  /** Raster max dimension in px for `layerId` (default 512); ignored for `imageUrl`. */
  layerResolution?: number;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** Auto-managed camera bookmark mirroring the view through this projector; updated in place
   *  (see `upsertProjectorBookmark`). */
  bookmarkId?: string;
}

interface SceneObjectBase {
  id: string;
  name: string;
  transform: Transform3D;
  material: MaterialProps;
  visible: boolean;
  /** id of the group object this belongs to, if any — nests this object's <group> under the parent's in the render tree. */
  parentId?: string;
  /** Rendered only for primitive/csg/blanket objects (single-mesh solids), not glTF groups, water or image2d. */
  decal?: DecalConfig;
}

export interface PrimitiveObject extends SceneObjectBase {
  kind: 'primitive';
  primitiveType: PrimitiveKind;
}

export interface MeshObject extends SceneObjectBase {
  kind: 'mesh';
  url: string;
  fileName: string;
}

export interface GroupObject extends SceneObjectBase {
  kind: 'group';
}

/** Serialized BufferGeometry attributes as plain arrays (JSON-safe). For CSG, positions are baked in
 *  world space when the op ran (`csgOps.ts`), so the object's `transform` starts at identity. */
export interface CsgGeometryData {
  position: number[];
  normal?: number[];
  uv?: number[];
  index?: number[];
}

export interface CsgMeshObject extends SceneObjectBase {
  kind: 'csg';
  geometryData: CsgGeometryData;
}

/** Gerstner-wave water: real vertex-displaced geometry. `waveCount` components are generated from
 *  `seed` (see `Scene/WaterSurface.tsx`); only aggregate params are editable. */
export interface WaterWaveConfig {
  seed: number;
  /** Superposed components; costs per-vertex GLSL time (UI keeps it ~3-12). */
  waveCount: number;
  /** Base amplitude (m); components vary around it. */
  amplitude: number;
  /** Base wavelength (m). */
  wavelength: number;
  speed: number;
  /** 0 (sine-like) to 1 (sharp crests); normalized by component count to avoid self-intersection. */
  steepness: number;
  /** 0 = parallel wave train, 1 = fully random directions. */
  directionSpread: number;
  /** Side length (m) of the square plane. */
  size: number;
}

/** Expanding ripple from an impact point; additive on the base surface. */
export interface WaterRipple {
  id: string;
  /** Local X/Z on the water plane (before the object's transform). */
  position: [number, number];
  /** r3f `clock.elapsedTime` at creation; the shader computes `uTime - startTime`, so no per-frame CPU update. */
  startTime: number;
  amplitude: number;
  wavelength: number;
  speed: number;
  /** Exponential amplitude decay rate. */
  decay: number;
}

export interface WaterObject extends SceneObjectBase {
  kind: 'water';
  wave: WaterWaveConfig;
  ripples: WaterRipple[];
  /** Unset = live off the r3f clock. A number freezes `uWaterTime` there; the surface is a pure
   *  function of `(seed, wave, ripples, t)`, so this alone reproduces the shape. */
  frozenAt?: number;
}

/** A flat image plane floating in the scene (unit PlaneGeometry sized via `transform.scale`). */
export interface Image2DObject extends SceneObjectBase {
  kind: 'image2d';
  /** Uploaded image; mutually exclusive with `imageLayerId`. */
  imageUrl?: string;
  /** Live 2D-editor IMAGE layer, read via `stores/imageLayerRegistry.ts`. */
  imageLayerId?: string;
}

/** One-shot cloth-drape sim (`blanketSim.ts`: Verlet mass-spring, three-mesh-bvh collision) over a
 *  cuboid volume given by the object's `transform`. Cloth starts at the local +Y face, falls along
 *  local -Y, and rests on the -Y face where nothing is in the way. */
export interface BlanketConfig {
  /** 'fitted': patch sized to the footprint. 'wideClipped': patch widened by `overhang`, then
   *  anything outside the footprint is cut off. */
  mode: 'fitted' | 'wideClipped';
  /** 'cuboid': gravity along the cuboid's local -Y. 'world': real-world down. */
  gravityMode: 'cuboid' | 'world';
  /** Extra width as a fraction of footprint per side in 'wideClipped' (unused in 'fitted'). */
  overhang: number;
  /** Particles per side; cost is quadratic and runs synchronously on click (UI caps it). */
  resolution: number;
  /** Constraint relaxation iterations per step; higher = stiffer. */
  stiffness: number;
  /** Settle steps before baking; more = fewer "still falling" kinks, proportionally slower. */
  settleSteps: number;
  /** World-unit distance cloth particles keep from colliders. */
  thickness: number;
  /** Render-time Laplacian smoothing (0-1) on the baked result; live, does NOT re-drape. May
   *  reintroduce poke-through (see `postDrapeLift`). */
  smoothing: number;
  /** Render-time uniform offset along local +Y applied after smoothing, to hide residual poke-through. Live, no re-drape. */
  postDrapeLift: number;
}

export const DEFAULT_BLANKET_CONFIG = (): BlanketConfig => ({
  mode: 'fitted',
  gravityMode: 'cuboid',
  overhang: 0.5,
  resolution: 24,
  stiffness: 6,
  settleSteps: 200,
  thickness: 0.03,
  smoothing: 0.3,
  postDrapeLift: 0,
});

export interface BlanketObject extends SceneObjectBase {
  kind: 'blanket';
  config: BlanketConfig;
  /** Last "Drape" result (undefined = render the cuboid wireframe only). Baked in the blanket's
   *  OWN LOCAL space (unlike CSG's world space) so moving the cuboid moves the drape. */
  drapedGeometry?: CsgGeometryData;
}

export const DEFAULT_WATER_WAVE = (): WaterWaveConfig => ({
  seed: 1,
  waveCount: 6,
  amplitude: 0.25,
  wavelength: 15,
  speed: 1,
  steepness: 0.5,
  directionSpread: 0.6,
  size: 40,
});

/** Directed blend declaration from one scene object/group to another, stored in a `HeightFieldCapture`
 *  (not on the object, since captures from different viewpoints may need different blending).
 *  `targetId` is a `SceneObject.id` or `GroupObject.id`.
 *
 *  `symmetric` (default true): both sides round together (shared smooth-minimum). When false, blend
 *  THIS shape into the target and leave the target's silhouette untouched; a naive smin/raw switch
 *  would leave a crease, so the rounding correction term must fade smoothly to zero on the preserved
 *  side. NOT YET IMPLEMENTED (see `ROADMAP_SDF_BLEND.md`). */
export interface HeightFieldBlendEdge {
  targetId: string;
  width: number;
  symmetric: boolean;
}

/** Per-object blend config in one `HeightFieldCapture`. `propagation`: 'transitive' (default) relays
 *  a blend cluster past this object to its partners' partners; 'direct' stops here (own edges still apply). */
export interface HeightFieldObjectBlendConfig {
  edges: HeightFieldBlendEdge[];
  propagation: 'transitive' | 'direct';
}

/** Camera-independent height-field capture recipe. NOT a `SceneObject` and not rendered in the
 *  viewport (scene-level auxiliary entity like `CameraBookmark`/`SceneProjector`; see
 *  `Panels/HeightFieldPanel.tsx`). Blending happens on independently captured PER-OBJECT height
 *  fields, so only objects covering a pixel can blend there.
 *
 *  Membership is implicit: every visible `SceneObject` at capture time participates.
 *  `objectBlendConfig` is sparse; no entry = no blending (hard seams).
 *
 *  The capture algorithm (depth-peel per object, then per-pixel composite via the blend graph) is
 *  NOT YET BUILT; this type only carries the recipe. See `ROADMAP_SDF_BLEND.md`. */
export interface HeightFieldCapture {
  id: string;
  name: string;
  /** World-space position, normalized look direction, and frustum half-size (world units). */
  viewpoint: {
    position: Vec3;
    direction: Vec3;
    frustumHalfSize: number;
    /** Rays travelling this far without a hit count as a miss (NaN). Undefined/0/negative = no floor. */
    maxDistance?: number;
    /** 'orthographic' (default): parallel rays, so ray length equals true elevation. 'perspective'
     *  fans rays from `position` (`fovDegrees`), which bakes a false dome into flat surfaces from
     *  camera geometry alone (HeightFieldPanel warns the user). */
    projectionMode?: 'orthographic' | 'perspective';
    /** Full vertical FOV in degrees; perspective only. */
    fovDegrees?: number;
  };
  /** Sparse, keyed by `SceneObject.id` or `GroupObject.id`; absent = no declared edges. */
  objectBlendConfig: Record<string, HeightFieldObjectBlendConfig>;
  /** Voxel count along the longest axis. */
  resolution: number;
  /** `capturedHeightFieldRegistry` id of the last successful capture; importing into the 2D editor
   *  is a separate action in `AddHeightLayerPanel`. */
  lastCapturedLayerId?: string;
}

export type SceneObject = PrimitiveObject | MeshObject | GroupObject | CsgMeshObject | WaterObject | Image2DObject | BlanketObject;

export type CsgOperation = 'union' | 'subtract' | 'intersect';

export type LightKind = 'ambient' | 'directional' | 'point';

export interface SceneLight {
  id: string;
  name: string;
  kind: LightKind;
  position: Vec3;
  color: string;
  intensity: number;
}

/** Per-light entry in a `LightSetting` (kept in sync by `addLight`/`removeLight`); undefined fields
 *  inherit the light's base value at render time. */
export interface LightSettingOverride {
  /** false = off (intensity 0) while this setting is active. */
  active?: boolean;
  position?: Vec3;
  color?: string;
  intensity?: number;
}

/** Switchable lighting configuration; a render-time overlay (`lightSettings.ts`) that never mutates `SceneLight`s. */
export interface LightSetting {
  id: string;
  name: string;
  overrides: Record<string, LightSettingOverride>;
}

/** Per-attribute transition seconds for one light in a step; unset falls back to the step's
 *  `transitionSec`. `active` has no entry: its cross-fade rides on `intensity`'s transition. */
export type AttributeTransitionOverride = Partial<{ position: number; color: number; intensity: number }>;

/** Timeline step: transition into `settingId` over `transitionSec`, then hold for the rest of `durationSec`. */
export interface LightScheduleStep {
  id: string;
  settingId: string;
  durationSec: number;
  transitionSec: number;
  /** Keyed by light id; absent = uniform `transitionSec`. */
  attributeTransitions?: Record<string, AttributeTransitionOverride>;
}

/** A repeating (or one-shot) timeline through a sequence of `LightSetting`s. */
export interface LightSchedule {
  id: string;
  name: string;
  repeat: boolean;
  steps: LightScheduleStep[];
}

export type CameraPreset = 'orbit' | 'front' | 'top' | 'side' | 'object';

/** drei's `<Environment preset="...">` bundled HDRI presets (fetched from Poly Haven at runtime --
 *  requires network access; falls back to the plain scene background if that fetch fails). */
export type EnvironmentPreset = 'none' | 'city' | 'sunset' | 'dawn' | 'night' | 'warehouse' | 'forest' | 'apartment' | 'studio' | 'park' | 'lobby';

export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';

/** 'individual' = each object renders its own stored `material`. 'global' = every primitive/CSG
 *  object renders `globalMaterial` instead, overriding its own stored material at render time
 *  only -- switching back to 'individual' restores each object's own settings untouched. */
export type MaterialMode = 'individual' | 'global';

/** A `THREE.SpotLight` with an image `map`: lights any surface in its cone with correct occlusion,
 *  unlike the per-object box-projected `DecalConfig` (see `ROADMAP_R3F.md`). Aimed via world-space
 *  `targetPosition`, matching SpotLight's `target`. */
export interface SceneProjector {
  id: string;
  name: string;
  position: Vec3;
  targetPosition: Vec3;
  /** Cone half-angle in radians (`THREE.SpotLight.angle`, max PI/2). */
  angle: number;
  /** Soft-edge fraction of the cone, 0 (hard edge) - 1. */
  penumbra: number;
  /** Max range the light/image reaches; 0 = no falloff limit (`THREE.SpotLight.distance`). */
  distance: number;
  intensity: number;
  color: string;
  /** Uploaded image; mutually exclusive with `layerId`. Neither = plain colored spotlight. */
  imageUrl?: string;
  /** Live 2D layer, same as `DecalConfig.layerId`. */
  layerId?: string;
  layerResolution?: number;
  enabled: boolean;
  /** Opt-out list: objects that ignore this projector even inside its cone (layer masking, see
   *  `Scene/ProjectorLight.tsx`). */
  excludedObjectIds: string[];
}

/** A saved camera view — position + orbit target, enough to restore the exact framing (not just
 *  re-center like "Focus Selected" does). */
export interface CameraBookmark {
  id: string;
  name: string;
  position: Vec3;
  target: Vec3;
}

export const DEFAULT_TRANSFORM = (): Transform3D => ({
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: [1, 1, 1],
});

export const DEFAULT_MATERIAL = (): MaterialProps => ({
  color: '#8899aa',
  roughness: 0.6,
  metalness: 0.1,
});

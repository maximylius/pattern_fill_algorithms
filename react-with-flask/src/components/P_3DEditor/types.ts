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

/** How the geometry's UV coordinates (which the texture actually maps against) are generated.
 *  'native' keeps each primitive's own built-in UVs (e.g. a sphere's default lat-long, a box's
 *  per-face unwrap). The other three recompute UVs from vertex positions regardless of primitive
 *  type, so e.g. a box can be given a spherical (lat-long) wrap instead of its native per-face one:
 *  'planar' projects along Z (flattens X/Y into U/V, ignoring depth -- no wrap, a surface facing
 *  away from Z just gets a stretched/compressed edge, not a seam), 'cylindrical' wraps around the Y
 *  axis (`atan2(z,x)` for U, height for V -- one seam line, no pole distortion, poor fit on a
 *  flat top/bottom), 'spherical' is standard equirectangular lat-long from the object's center
 *  (matches a sphere's native mapping, but usable on any shape -- has the classic
 *  Mercator-projection pole-pinching distortion near the top/bottom of the bounding sphere). */
export type UvProjection = 'native' | 'planar' | 'cylindrical' | 'spherical';

export interface MaterialProps {
  color: string;
  roughness: number;
  metalness: number;
  /** Object URL or data URL for an uploaded texture image, applied as the material's color map. */
  textureUrl?: string;
  /** Repeat count (tiling) along each UV axis. Undefined/1,1 = no tiling, image mapped once across
   *  the surface (the default `THREE.Texture` behavior). Only meaningful with `textureUrl` set. */
  textureScale?: { x: number; y: number };
  /** Offset along each UV axis (0-1 wraps around). Lets the same tiling/scale be shifted to land
   *  a specific part of the image on a specific part of the surface. */
  textureOffset?: { x: number; y: number };
  uvProjection?: UvProjection;
}

/** A single "projector" decal: an image pasted onto one spot of an object's surface from a given
 *  local position/rotation/size, independent of the object's own material/UV mapping -- the
 *  "movie theater projector" mode (drei's `<Decal>`), not a wrap: a decal simply doesn't appear on
 *  geometry outside its projection frustum (the object's far side, say), which is the point --
 *  unlike `uvProjection`, there's no attempt to cover the whole surface. */
export interface DecalConfig {
  /** Set for an uploaded-image decal; mutually exclusive with `layerId`. */
  imageUrl?: string;
  /** Set to project a live 2D-editor shapes layer instead of an uploaded image -- "stays
   *  connected": rendering reads the layer's current shapes fresh each time (see
   *  `import2DLayer.ts`), so drawing a new shape and coming back to the 3D editor just shows up,
   *  no re-import step. Mutually exclusive with `imageUrl`. */
  layerId?: string;
  /** Raster resolution (max dimension in px) to rasterize `layerId` at -- higher gives a sharper
   *  projection at the cost of a bigger texture. Only meaningful alongside `layerId`; an uploaded
   *  `imageUrl` is used at its own native resolution regardless. Defaults to 512 if unset. */
  layerResolution?: number;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  /** Id of the auto-managed camera bookmark that mirrors "the view looking through this projector"
   *  -- created the first time the projector is adjusted via its own gizmo, then updated in place
   *  on every subsequent adjustment (never a growing pile of stale bookmarks). See
   *  `Scene/DecalTransformGizmo.tsx`/`upsertProjectorBookmark`. */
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
  /** Projector-mode image decal, independent of `material` -- see `DecalConfig`'s doc comment.
   *  Only rendered for primitive/csg objects (single-mesh solids), same scope limit as Outlines/
   *  textures on imported glTF groups. */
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

/** Serialized `THREE.BufferGeometry` attributes -- plain number arrays so a CSG result is a normal
 *  JSON-serializable object (survives localStorage persistence directly, unlike a mesh's `blob:`
 *  glTF URL which needs the data-URL conversion in `persistence.ts`). Vertex positions are already
 *  baked in world space at the moment the boolean op ran (see `csgOps.ts`), so this object's own
 *  `transform` starts at identity. */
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

export type SceneObject = PrimitiveObject | MeshObject | GroupObject | CsgMeshObject;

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

export type CameraPreset = 'orbit' | 'front' | 'top' | 'side';

/** drei's `<Environment preset="...">` bundled HDRI presets (fetched from Poly Haven at runtime --
 *  requires network access; falls back to the plain scene background if that fetch fails). */
export type EnvironmentPreset = 'none' | 'city' | 'sunset' | 'dawn' | 'night' | 'warehouse' | 'forest' | 'apartment' | 'studio' | 'park' | 'lobby';

export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';

/** 'individual' = each object renders its own stored `material`. 'global' = every primitive/CSG
 *  object renders `globalMaterial` instead, overriding its own stored material at render time
 *  only -- switching back to 'individual' restores each object's own settings untouched. */
export type MaterialMode = 'individual' | 'global';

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

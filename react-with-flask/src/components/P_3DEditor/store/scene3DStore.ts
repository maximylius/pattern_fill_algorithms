import { create } from 'zustand';
import type {
  AttributeTransitionOverride,
  BlanketConfig,
  CameraBookmark,
  CameraPreset,
  CsgGeometryData,
  CsgOperation,
  DecalConfig,
  EnvironmentPreset,
  LightKind,
  LightSchedule,
  LightScheduleStep,
  LightSetting,
  LightSettingOverride,
  MaterialMode,
  MaterialProps,
  HeightFieldCapture,
  HeightFieldObjectBlendConfig,
  PrimitiveKind,
  SceneLight,
  SceneObject,
  SceneProjector,
  ShadowQuality,
  Transform3D,
  Vec3,
  WaterRipple,
  WaterWaveConfig,
} from '../types';
import { DEFAULT_BLANKET_CONFIG, DEFAULT_MATERIAL, DEFAULT_TRANSFORM, DEFAULT_WATER_WAVE } from '../types';
import { createLightingSlice, type LightingSlice } from './lightingSlice';
import type { ScenePayload } from '../persistence';

/** One of a project's scenes. The open one lives in the store's own fields (`objects`, `lights`, ...) and has `data: null`; the others keep their content here. */
export interface SceneEntry { id: string; name: string; data: ScenePayload | null }
import { createMeshWrapSlice, type MeshWrapSlice } from './meshWrapSlice';

export type { MeshWrapMergedMesh, MeshWrapUnwrapped, MeshWrapProjectResult, MeshWrapWorldPoints } from './meshWrapSlice';

const uid = () => crypto.randomUUID();

const PRIMITIVE_LABEL: Record<PrimitiveKind, string> = {
  box: 'Box',
  sphere: 'Sphere',
  cylinder: 'Cylinder',
  cone: 'Cone',
  torus: 'Torus',
  plane: 'Plane',
  torusKnot: 'Torus Knot',
  capsule: 'Capsule',
  ring: 'Ring',
  circle: 'Circle',
  tetrahedron: 'Tetrahedron',
  octahedron: 'Octahedron',
  dodecahedron: 'Dodecahedron',
  icosahedron: 'Icosahedron',
};

interface SceneSnapshot {
  objects: SceneObject[];
  lights: SceneLight[];
}

export type TransformMode = 'translate' | 'rotate' | 'scale';

/** History is capped by an approximate serialized-size budget rather than entry count, so a scene
 *  with many/large objects doesn't grow undo memory unboundedly -- but at least
 *  MIN_HISTORY_ENTRIES stay available even if a single snapshot alone exceeds the budget. */
const MAX_HISTORY_BYTES = 8 * 1024 * 1024;
const MIN_HISTORY_ENTRIES = 2;

export interface Scene3DState extends MeshWrapSlice, LightingSlice {
  objects: SceneObject[];
  lights: SceneLight[];
  /** Full multi-selection. `selectedObjectId` (the last-clicked one) stays in sync with this and
   *  drives single-object panels (Material, per-object Transform); bulk actions read this array. */
  selectedObjectIds: string[];
  selectedObjectId: string | null;
  selectedLightId: string | null;
  transformMode: TransformMode;
  cameraPreset: CameraPreset;
  focusRequestId: number;
  past: SceneSnapshot[];
  future: SceneSnapshot[];
  clipboard: SceneObject[];

  snapEnabled: boolean;
  snapSize: number;
  wireframe: boolean;
  /** The grid of the zero plane (the floor) is drawn. On by default. */
  showGrid: boolean;
  toggleGrid: () => void;
  shadowQuality: ShadowQuality;
  /** `THREE.LightShadow.intensity` (0 = shadows invisible, 1 = fully dark) -- a genuinely separate
   *  axis from `shadowQuality`: quality controls the shadow MAP's resolution/crispness (the
   *  standard "shadow quality: low/medium/high" knob in most renderers/games, same idea as texture
   *  or antialiasing quality settings), intensity controls how DARK the shadow renders regardless
   *  of resolution. Global (applies to every shadow-casting light/projector), not per-light --
   *  no per-light shadow customization UI exists yet. */
  shadowIntensity: number;
  environmentPreset: EnvironmentPreset;
  /** When true, left-drag pans the camera instead of orbiting (right-drag still pans either way --
   *  this is purely about making panning discoverable/usable without a mouse, e.g. on a trackpad). */
  panMode: boolean;
  materialMode: MaterialMode;
  globalMaterial: MaterialProps;
  exportGltfRequestId: number;
  exportScreenshotRequestId: number;
  /** A photo of the scene asked for (see `Scene/PhotoHandler.tsx`): fired once per `id`. */
  photoRequest: { id: number; width: number; height: number; fov: number; view?: { position: Vec3; target: Vec3 } } | null;
  /** Monotonic, never reset back to 0 -- see `requestCsgOperation`'s comment for why that matters
   *  (a naive "increment relative to the current pending request" counter resets to 1 every time
   *  the request is cleared after resolving, so a second real request looks identical to the
   *  first one CsgHandler already handled and gets silently skipped). */
  csgRequestId: number;
  csgRequestPayload: { operation: CsgOperation; ids: [string, string] } | null;
  /** Only reached at all when a boolean-op result comes back genuinely non-watertight (a messy
   *  `three-bvh-csg` output -- see `csgOps.ts`'s `cleanCsgGeometryData`/`mesh_prep.py`'s
   *  `repair_to_watertight`); a no-op for an already-clean result. Persisted here (not a one-shot
   *  request param) since it's a "how should repairs behave in general" setting the user tunes via
   *  `BooleanOpsPanel`, not something that varies per boolean op. */
  csgRepairVoxelResolution: number;
  csgRepairSmoothingIterations: number;
  csgRepairTargetFaceCount: number;
  setCsgRepairSettings: (settings: Partial<{ voxelResolution: number; smoothingIterations: number; targetFaceCount: number }>) => void;

  /** Scene-level capture recipes -- see `HeightFieldCapture`'s own doc comment. Not `SceneObject`s
   *  (not rendered/positioned in the viewport), same category as `cameraBookmarks`/`projectors`. */
  heightFields: HeightFieldCapture[];
  selectedHeightFieldId: string | null;
  selectHeightField: (id: string | null) => void;

  /** See `requestHeightFieldCapture`'s doc comment. Monotonic counter, same reasoning as
   *  `csgRequestId`. */
  heightFieldCaptureRequestId: number;
  heightFieldCapturePayload: { heightFieldId: string } | null;

  /** The 3D->2D vector-projection round-trip -- see `Scene/WarpHandler.tsx`. Monotonic counter,
   *  same reasoning as `csgRequestId`. */
  warpRequestId: number;
  warpPayload: { targetObjectId: string; outputLayerId: string } | null;
  warpResult: { loading?: boolean; error?: string; created?: number } | null;


  /** `Scene/WaterRippleHandler.tsx`'s request counter -- see `requestAddRipple`'s doc comment. */
  rippleRequestId: number;
  ripplePayload: { objectId: string; position: [number, number] } | null;

  /** `Scene/WaterFreezeHandler.tsx`'s request counter -- see `requestFreezeWaterNow`'s doc comment. */
  freezeWaterRequestId: number;
  freezeWaterPayload: { objectId: string } | null;

  /** `Scene/BlanketHandler.tsx`'s request counter -- see `requestDrapeBlanket`'s doc comment. */
  drapeRequestId: number;
  drapePayload: { objectId: string } | null;
  blanketDrapeStatus: { objectId: string; loading?: boolean; error?: string } | null;

  cameraBookmarks: CameraBookmark[];
  /** Monotonic, never reset -- same "counter as fire-once trigger" reasoning as `csgRequestId`. */
  captureBookmarkRequestId: number;
  captureBookmarkName: string | null;
  goToBookmarkRequestId: number;
  goToBookmarkPayload: { position: Vec3; target: Vec3 } | null;

  addPrimitive: (kind: PrimitiveKind) => void;
  addMesh: (url: string, fileName: string) => void;
  /** Direct ask ("can you make it s.t. the height maps can be imported into the 3d scene" ->
   *  "the 3d scene has a button to say import height map"): pushes a real displaced-grid mesh
   *  built from a Height Map layer's own sampled grid (`ROADMAP_HEIGHTMAPS.md`'s "3D inspection"
   *  item, `heightMapImport.ts`'s `buildHeightMapGeometryData`) -- reuses the exact same `csg`
   *  SceneObject kind/rendering path `resolveCsgOperation` already uses below, since a baked
   *  height mesh is just another plain vertex/index buffer, no new SceneObject kind needed. */
  addHeightMapMesh: (geometryData: CsgGeometryData, name: string) => void;
  addGroup: () => void;
  addWater: () => void;
  updateWaterWave: (id: string, patch: Partial<WaterWaveConfig>) => void;
  /** Sets/clears the freeze point directly -- e.g. typing an exact reproducible time value.
   *  `undefined` resumes live animation. */
  setWaterFrozen: (id: string, frozenAt: number | undefined) => void;
  /** Asks `Scene/WaterRippleHandler.tsx` (renamed in spirit, not just for ripples anymore) to read
   *  the live clock and freeze at whatever `uWaterTime` the surface is showing RIGHT NOW -- a
   *  side-panel "Freeze" button has no clock access of its own, same reasoning as
   *  `requestAddRipple`. */
  requestFreezeWaterNow: (id: string) => void;
  /** `atTime` must be the r3f clock's own `clock.elapsedTime` -- `WaterSurfaceMesh`'s shader ticks
   *  its `uWaterTime` uniform from that exact same clock, so a ripple's `startTime` has to share its
   *  time base or `elapsed = uWaterTime - startTime` comes out wrong (this is NOT the same as
   *  `performance.now()`/`Date.now()`, which start counting from page load, not from whenever the
   *  Canvas's clock happened to start). Called by `Scene/WaterRippleHandler.tsx`, the only place
   *  that actually has clock access -- UI code should call `requestAddRipple` instead. */
  addRipple: (id: string, position: [number, number], atTime: number) => void;
  removeRipple: (id: string, rippleId: string) => void;

  addImage2D: () => void;
  updateImage2D: (id: string, patch: { imageUrl?: string; imageLayerId?: string }) => void;

  /** See `HeightFieldCapture`'s own doc comment for the full design -- supersedes the earlier
   *  live-3D-raymarched SDF blend proof of concept (removed; see `ROADMAP_SDF_BLEND.md`). Adds one
   *  new capture recipe with no blend edges declared yet (every object defaults to a hard seam)
   *  and a default orthographic viewpoint looking straight down (`direction: [0, -1, 0]`). */
  addHeightField: () => void;
  removeHeightField: (id: string) => void;
  updateHeightFieldViewpoint: (id: string, patch: Partial<HeightFieldCapture['viewpoint']>) => void;
  updateHeightFieldResolution: (id: string, resolution: number) => void;
  /** Sets (width > 0) or removes (width <= 0, or omitted) `objectId`'s own directly-declared edge
   *  to `targetId` within this capture -- same "an edge is declared from one side" convention the
   *  original blend-graph design used, `targetId` may be another object's id OR a group's id. */
  setHeightFieldBlendEdge: (heightFieldId: string, objectId: string, targetId: string, width: number | null, symmetric?: boolean) => void;
  setHeightFieldPropagation: (heightFieldId: string, objectId: string, propagation: 'transitive' | 'direct') => void;
  /** Direct ask ("a shortcut dont blend and blend with all... for each shape... and for all
   *  shapes"): `objectId: null` applies to every object in `allObjectIds` at once (the "for all
   *  shapes" global shortcut); a specific `objectId` applies to just that one. "Blend with all"
   *  declares a full-width edge from the target(s) to every OTHER id in `allObjectIds`; "don't
   *  blend" clears every edge the target(s) own. */
  applyHeightFieldBlendShortcut: (heightFieldId: string, objectId: string | null, action: 'blendWithAll' | 'dontBlend', allObjectIds: string[], defaultWidth: number) => void;
  /** Asks `Scene/HeightFieldCaptureHandler.tsx` to run the actual depth-peel + blend-graph
   *  compositing capture -- needs the live scene's real mesh geometries, which only exist in the
   *  Canvas tree, not the store. Same "counter-driven request consumed by an in-Canvas handler"
   *  pattern as `requestCsgOperation`/`requestDrapeBlanket`. */
  requestHeightFieldCapture: (heightFieldId: string) => void;
  resolveHeightFieldCapture: (heightFieldId: string, layerId: string) => void;

  addBlanket: () => void;
  updateBlanketConfig: (id: string, patch: Partial<BlanketConfig>) => void;
  /** Asks `Scene/BlanketHandler.tsx` to run the drape simulation -- needs the live scene's real
   *  mesh geometries/`matrixWorld`s, which only exist in the Canvas tree, not the store. Same
   *  "counter-driven request consumed by an in-Canvas handler" pattern as `requestCsgOperation`. */
  requestDrapeBlanket: (id: string) => void;
  resolveDrapeBlanket: (id: string, geometryData: CsgGeometryData) => void;
  setBlanketDrapeStatus: (status: { objectId: string; loading?: boolean; error?: string } | null) => void;
  /** Asks the in-Canvas `WaterRippleHandler` to read the live clock and call `addRipple` --
   *  same "counter as fire-once trigger, consumed by an in-Canvas handler" pattern as
   *  `requestCaptureBookmark`/`CameraBookmarkHandler`, needed because a side-panel button has no
   *  clock access of its own. */
  requestAddRipple: (id: string, position: [number, number]) => void;
  setParent: (id: string, parentId: string | null) => void;
  reorderObject: (draggedId: string, targetId: string | null, placement: 'before' | 'after' | 'inside') => void;
  removeObject: (id: string) => void;
  removeObjects: (ids: string[]) => void;
  duplicateObject: (id: string) => void;
  duplicateObjects: (ids: string[]) => void;
  copySelection: (ids: string[]) => void;
  pasteClipboard: () => void;
  renameObject: (id: string, name: string) => void;
  updateTransform: (id: string, transform: Partial<Transform3D>) => void;
  updateMaterial: (id: string, material: Partial<MaterialProps>) => void;
  updateMaterialForMany: (ids: string[], material: Partial<MaterialProps>) => void;
  setDecal: (id: string, decal: DecalConfig | undefined) => void;
  /** Which object's projector is currently shown/draggable in the viewport via its own gizmo --
   *  null = none. Only one at a time, same as the object transform gizmo. */
  decalGizmoTargetId: string | null;
  decalGizmoMode: 'translate' | 'rotate';
  setDecalGizmoTarget: (objectId: string | null) => void;
  setDecalGizmoMode: (mode: 'translate' | 'rotate') => void;
  /** Creates (first time) or updates (every time after) the ONE camera bookmark that mirrors "the
   *  view looking through this object's projector" -- keyed by `decal.bookmarkId`, never a growing
   *  pile of stale bookmarks from repeated adjustments. */
  upsertProjectorBookmark: (objectId: string, worldPosition: Vec3, worldTarget: Vec3) => void;
  requestWarp: (targetObjectId: string, outputLayerId: string) => void;
  setWarpResult: (result: { loading?: boolean; error?: string; created?: number } | null) => void;
  toggleVisibility: (id: string) => void;
  /** `additive: true` (ctrl/shift-click) toggles `id` in the current selection instead of
   *  replacing it; passing `null` always clears the whole selection regardless of `additive`. */
  selectObject: (id: string | null, additive?: boolean) => void;
  setTransformMode: (mode: TransformMode) => void;

  addLight: (kind: LightKind) => void;
  removeLight: (id: string) => void;
  updateLight: (id: string, patch: Partial<SceneLight>) => void;
  selectLight: (id: string | null) => void;

  setCameraPreset: (preset: CameraPreset) => void;
  requestFocus: () => void;

  toggleSnap: () => void;
  setSnapSize: (size: number) => void;
  toggleWireframe: () => void;
  togglePanMode: () => void;
  setShadowQuality: (quality: ShadowQuality) => void;
  setShadowIntensity: (intensity: number) => void;
  setMaterialMode: (mode: MaterialMode) => void;
  updateGlobalMaterial: (material: Partial<MaterialProps>) => void;
  setEnvironmentPreset: (preset: EnvironmentPreset) => void;
  requestExportGltf: () => void;
  requestExportScreenshot: () => void;
  /** Takes a photo of the scene through the current camera at the given size and field of view (degrees), and offers it to the 2D editor as an image. */
  requestPhoto: (settings: { width: number; height: number; fov: number; view?: { position: Vec3; target: Vec3 } }) => void;

  requestCsgOperation: (operation: CsgOperation, ids: [string, string]) => void;
  /** Called by `CsgHandler` once the boolean op has actually run -- removes the two source
   *  objects, adds the result as a new top-level `csg` object (identity transform; the result
   *  geometry is already baked in world space, see `csgOps.ts`), selects it. */
  resolveCsgOperation: (geometryData: CsgGeometryData, sourceIds: [string, string]) => void;

  /** Asks the in-Canvas handler to read the live camera/orbit-target and save it as a bookmark
   *  named `name` -- the store has no Object3D access itself, same reasoning as the CSG/export
   *  request patterns above. */
  requestCaptureBookmark: (name: string) => void;
  /** Called by `Scene/CameraBookmarkHandler.tsx` once it's actually read the live camera state. */
  commitCameraBookmark: (position: Vec3, target: Vec3) => void;
  renameCameraBookmark: (id: string, name: string) => void;
  removeCameraBookmark: (id: string) => void;
  requestGoToBookmark: (id: string) => void;
  /** Direct ask ("in 3d i should have the option to look through it to understand what it
   *  captures"): reuses the SAME `goToBookmarkRequestId`/`goToBookmarkPayload` dispatch a camera
   *  bookmark already uses (consumed by the existing `CameraBookmarkHandler`, zero new wiring
   *  needed there) -- moves the viewport's own camera to the Height Field's `viewpoint.position`,
   *  looking toward `position + direction`. Simplification, stated plainly rather than silently:
   *  this moves the viewport's own PERSPECTIVE camera there, it doesn't switch the viewport itself
   *  to a true orthographic projection matching the capture's own frustum -- so framing won't be
   *  pixel-identical to what the capture actually samples, but position/aim/general composition
   *  will be, which is the useful part ("what does this capture roughly see"). */
  requestGoToHeightFieldViewpoint: (id: string) => void;

  commitHistory: () => void;
  undo: () => void;
  redo: () => void;

  /** Bulk-replaces the scene (used by the localStorage load flow) -- resets selection and clears
   *  undo/redo history, matching this app's "opening a project" convention elsewhere. */
  loadSceneData: (
    objects: SceneObject[],
    lights: SceneLight[],
    cameraBookmarks?: CameraBookmark[],
    lightSettings?: LightSetting[],
    lightSchedules?: LightSchedule[],
    projectors?: SceneProjector[],
  ) => void;
  /** An empty scene with the two default lights, as the project's only scene: what a new project starts with. */
  resetScene: () => void;

  // ---- several scenes per project
  scenes: SceneEntry[];
  activeSceneId: string;
  /** Makes `id` the open scene (the open one is kept as it is). The undo history is per open scene: it starts empty. */
  switchScene: (id: string) => void;
  /** A new scene, opened at once: empty with the default lights, or made of `data`. Returns its id. The name is made unique. */
  addScene: (name?: string, data?: ScenePayload) => string;
  /** A new scene named after a glTF asset, holding that mesh, opened at once. */
  addSceneFromMesh: (url: string, fileName: string) => string;
  renameScene: (id: string, name: string) => void;
  /** Removes a scene; the last one cannot be removed. Removing the open one opens its neighbour. */
  removeScene: (id: string) => void;
  /** Every scene with its content (the open one's from the live fields): what a project save needs. */
  getAllScenes: () => { activeId: string; scenes: { id: string; name: string; data: ScenePayload }[] };
  /** Replaces all scenes (a project was opened). */
  loadScenes: (scenes: { id: string; name: string; data: ScenePayload }[], activeId: string) => void;
}

function snapshotOf(state: Scene3DState): SceneSnapshot {
  return {
    objects: state.objects.map(o => ({ ...o, transform: { ...o.transform }, material: { ...o.material } })),
    lights: state.lights.map(l => ({ ...l })),
  };
}

const sceneFields = (d: ScenePayload) => ({
  objects: d.objects,
  lights: d.lights,
  cameraBookmarks: d.cameraBookmarks ?? [],
  lightSettings: d.lightSettings ?? [],
  lightSchedules: d.lightSchedules ?? [],
  activeLightSettingId: null,
  activeScheduleId: null,
  scheduleRunning: false,
  scheduleElapsedSec: 0,
  projectors: d.projectors ?? [],
  selectedProjectorId: null,
  selectedObjectIds: [] as string[],
  selectedObjectId: null,
  selectedLightId: null,
  past: [],
  future: [],
});
const liveScene = (s: Scene3DState): ScenePayload => ({ objects: s.objects, lights: s.lights, cameraBookmarks: s.cameraBookmarks, lightSettings: s.lightSettings, lightSchedules: s.lightSchedules, projectors: s.projectors });
const INITIAL_SCENE_ID = uid();
const uniqueSceneName = (base: string, taken: string[]) => {
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
};

const defaultLights = (): SceneLight[] => [
  { id: uid(), name: 'Ambient Light', kind: 'ambient', position: [0, 0, 0], color: '#ffffff', intensity: 0.5 },
  { id: uid(), name: 'Directional Light', kind: 'directional', position: [5, 8, 5], color: '#ffffff', intensity: 1 },
];

function byteSize(snap: SceneSnapshot): number {
  // Rough estimate (chars ~= bytes for our mostly-ASCII JSON) -- good enough for a soft budget.
  return JSON.stringify(snap).length;
}

/** Appends `snap` to `past`, then drops the oldest entries while the stack's total estimated size
 *  exceeds MAX_HISTORY_BYTES -- but never below MIN_HISTORY_ENTRIES, so undo always has somewhere
 *  to go even for a scene whose snapshots individually blow the budget. */
function pushHistoryCapped(past: SceneSnapshot[], snap: SceneSnapshot): SceneSnapshot[] {
  const next = [...past, snap];
  let total = next.reduce((sum, s) => sum + byteSize(s), 0);
  while (total > MAX_HISTORY_BYTES && next.length > MIN_HISTORY_ENTRIES) {
    total -= byteSize(next[0]);
    next.shift();
  }
  return next;
}

export const useScene3DStore = create<Scene3DState>((set, get, api) => ({
  ...createMeshWrapSlice(set, get, api),
  ...createLightingSlice(set, get, api),
  objects: [],
  lights: defaultLights(),
  selectedObjectIds: [],
  selectedObjectId: null,
  selectedLightId: null,
  transformMode: 'translate',
  cameraPreset: 'orbit',
  focusRequestId: 0,
  past: [],
  future: [],
  clipboard: [],

  snapEnabled: false,
  snapSize: 0.5,
  wireframe: false,
  showGrid: true,
  shadowQuality: 'medium',
  shadowIntensity: 1,
  environmentPreset: 'none',
  panMode: false,
  materialMode: 'individual',
  globalMaterial: DEFAULT_MATERIAL(),
  exportGltfRequestId: 0,
  exportScreenshotRequestId: 0,
  photoRequest: null,
  csgRequestId: 0,
  csgRequestPayload: null,
  csgRepairVoxelResolution: 96,
  csgRepairSmoothingIterations: 12,
  csgRepairTargetFaceCount: 800,
  setCsgRepairSettings: settings => set(state => ({
    csgRepairVoxelResolution: settings.voxelResolution ?? state.csgRepairVoxelResolution,
    csgRepairSmoothingIterations: settings.smoothingIterations ?? state.csgRepairSmoothingIterations,
    csgRepairTargetFaceCount: settings.targetFaceCount ?? state.csgRepairTargetFaceCount,
  })),

  heightFields: [],
  selectedHeightFieldId: null,
  selectHeightField: id => set({ selectedHeightFieldId: id, selectedLightId: null, selectedProjectorId: null, selectedObjectId: null, selectedObjectIds: [] }),
  heightFieldCaptureRequestId: 0,
  heightFieldCapturePayload: null,

  warpRequestId: 0,
  warpPayload: null,

  rippleRequestId: 0,
  ripplePayload: null,

  freezeWaterRequestId: 0,
  freezeWaterPayload: null,

  drapeRequestId: 0,
  drapePayload: null,
  blanketDrapeStatus: null,
  warpResult: null,

  decalGizmoTargetId: null,
  decalGizmoMode: 'translate',

  cameraBookmarks: [],
  captureBookmarkRequestId: 0,
  captureBookmarkName: null,
  goToBookmarkRequestId: 0,
  goToBookmarkPayload: null,

  commitHistory: () => {
    const snap = snapshotOf(get());
    set(state => ({ past: pushHistoryCapped(state.past, snap), future: [] }));
  },

  addPrimitive: kind => {
    get().commitHistory();
    const id = uid();
    const count = get().objects.filter(o => o.kind === 'primitive' && o.primitiveType === kind).length;
    set(state => ({
      objects: [
        ...state.objects,
        {
          id,
          kind: 'primitive',
          primitiveType: kind,
          name: `${PRIMITIVE_LABEL[kind]} ${count + 1}`,
          transform: DEFAULT_TRANSFORM(),
          material: DEFAULT_MATERIAL(),
          visible: true,
        },
      ],
      selectedObjectId: id,
      selectedObjectIds: [id],
      selectedLightId: null,
    }));
  },

  addMesh: (url, fileName) => {
    get().commitHistory();
    const id = uid();
    set(state => ({
      objects: [
        ...state.objects,
        {
          id,
          kind: 'mesh',
          url,
          fileName,
          name: fileName.replace(/\.[^/.]+$/, ''),
          transform: DEFAULT_TRANSFORM(),
          material: DEFAULT_MATERIAL(),
          visible: true,
        },
      ],
      selectedObjectId: id,
      selectedObjectIds: [id],
      selectedLightId: null,
    }));
  },

  addHeightMapMesh: (geometryData, name) => {
    get().commitHistory();
    const id = uid();
    set(state => ({
      objects: [
        ...state.objects,
        {
          id,
          kind: 'csg',
          name,
          geometryData,
          transform: DEFAULT_TRANSFORM(),
          // Same reasoning `resolveCsgOperation` already uses: a baked grid mesh has no reliable
          // 'native' UV layout worth assuming, so default to a generated wrap.
          material: { ...DEFAULT_MATERIAL(), uvProjection: 'spherical' },
          visible: true,
        },
      ],
      selectedObjectId: id,
      selectedObjectIds: [id],
      selectedLightId: null,
    }));
  },

  addGroup: () => {
    get().commitHistory();
    const id = uid();
    const count = get().objects.filter(o => o.kind === 'group').length;
    set(state => ({
      objects: [
        ...state.objects,
        {
          id,
          kind: 'group',
          name: `Group ${count + 1}`,
          transform: DEFAULT_TRANSFORM(),
          material: DEFAULT_MATERIAL(),
          visible: true,
        },
      ],
      selectedObjectId: id,
      selectedObjectIds: [id],
      selectedLightId: null,
    }));
  },

  addWater: () => {
    get().commitHistory();
    const id = uid();
    const count = get().objects.filter(o => o.kind === 'water').length;
    set(state => ({
      objects: [
        ...state.objects,
        {
          id,
          kind: 'water',
          name: `Water ${count + 1}`,
          transform: DEFAULT_TRANSFORM(),
          material: { ...DEFAULT_MATERIAL(), color: '#2b6a8f', roughness: 0.15, metalness: 0.6 },
          visible: true,
          wave: DEFAULT_WATER_WAVE(),
          ripples: [],
        },
      ],
      selectedObjectId: id,
      selectedObjectIds: [id],
      selectedLightId: null,
    }));
  },

  updateWaterWave: (id, patch) => {
    set(state => ({
      objects: state.objects.map(o => (o.id === id && o.kind === 'water' ? { ...o, wave: { ...o.wave, ...patch } } : o)),
    }));
  },

  setWaterFrozen: (id, frozenAt) => {
    set(state => ({
      objects: state.objects.map(o => (o.id === id && o.kind === 'water' ? { ...o, frozenAt } : o)),
    }));
  },

  requestFreezeWaterNow: id => set(state => ({
    freezeWaterRequestId: state.freezeWaterRequestId + 1,
    freezeWaterPayload: { objectId: id },
  })),

  addRipple: (id, position, atTime) => {
    const ripple: WaterRipple = { id: uid(), position, startTime: atTime, amplitude: 0.4, wavelength: 1.5, speed: 3, decay: 0.4 };
    set(state => ({
      objects: state.objects.map(o => {
        if (o.id !== id || o.kind !== 'water') return o;
        // Cap the active list rather than let it grow forever across a long session -- a ripple's
        // own exponential decay makes it visually negligible long before this cap would ever bite.
        const MAX_RIPPLES = 12;
        const ripples = [...o.ripples, ripple].slice(-MAX_RIPPLES);
        return { ...o, ripples };
      }),
    }));
  },

  removeRipple: (id, rippleId) => {
    set(state => ({
      objects: state.objects.map(o => (o.id === id && o.kind === 'water' ? { ...o, ripples: o.ripples.filter(r => r.id !== rippleId) } : o)),
    }));
  },

  requestAddRipple: (id, position) => set(state => ({
    rippleRequestId: state.rippleRequestId + 1,
    ripplePayload: { objectId: id, position },
  })),

  addImage2D: () => {
    get().commitHistory();
    const id = uid();
    const count = get().objects.filter(o => o.kind === 'image2d').length;
    set(state => ({
      objects: [
        ...state.objects,
        {
          id,
          kind: 'image2d',
          name: `Image ${count + 1}`,
          transform: DEFAULT_TRANSFORM(),
          material: DEFAULT_MATERIAL(),
          visible: true,
        },
      ],
      selectedObjectId: id,
      selectedObjectIds: [id],
      selectedLightId: null,
    }));
  },

  updateImage2D: (id, patch) => {
    set(state => ({
      objects: state.objects.map(o => (o.id === id && o.kind === 'image2d' ? { ...o, ...patch } : o)),
    }));
  },

  addHeightField: () => {
    get().commitHistory();
    const id = uid();
    const count = get().heightFields.length;
    const newField: HeightFieldCapture = {
      id,
      name: `Height Field ${count + 1}`,
      // Straight down, matching the "camera exactly above the scene" convention discussed for
      // orthographic capture -- avoids the false perspective-foreshortening bulge a raw-distance
      // capture would otherwise bake in.
      viewpoint: { position: [0, 10, 0], direction: [0, -1, 0], frustumHalfSize: 5 },
      objectBlendConfig: {},
      resolution: 128,
    };
    set(state => ({
      heightFields: [...state.heightFields, newField],
      selectedHeightFieldId: id,
      selectedObjectId: null,
      selectedObjectIds: [],
      selectedLightId: null,
      selectedProjectorId: null,
    }));
  },

  removeHeightField: id => {
    get().commitHistory();
    set(state => ({
      heightFields: state.heightFields.filter(f => f.id !== id),
      selectedHeightFieldId: state.selectedHeightFieldId === id ? null : state.selectedHeightFieldId,
    }));
  },

  updateHeightFieldViewpoint: (id, patch) => {
    set(state => ({
      heightFields: state.heightFields.map(f => (f.id === id ? { ...f, viewpoint: { ...f.viewpoint, ...patch } } : f)),
    }));
  },

  updateHeightFieldResolution: (id, resolution) => {
    set(state => ({
      heightFields: state.heightFields.map(f => (f.id === id ? { ...f, resolution } : f)),
    }));
  },

  /** Sets (width > 0) or removes (width <= 0, or omitted) `objectId`'s own directly-declared edge
   *  to `targetId` -- direct ask: "for each shape you can list other shapes with which to
   *  transition." An edge is declared from one side (matching the original blend-graph design);
   *  `symmetric` defaults to true when creating a fresh edge, preserved as-is when just updating an
   *  existing edge's width. */
  setHeightFieldBlendEdge: (heightFieldId, objectId, targetId, width, symmetric) => {
    set(state => ({
      heightFields: state.heightFields.map(f => {
        if (f.id !== heightFieldId) return f;
        const existing = f.objectBlendConfig[objectId] ?? { edges: [], propagation: 'transitive' as const };
        const existingEdge = existing.edges.find(e => e.targetId === targetId);
        const withoutTarget = existing.edges.filter(e => e.targetId !== targetId);
        const nextEdges = width && width > 0
          ? [...withoutTarget, { targetId, width, symmetric: symmetric ?? existingEdge?.symmetric ?? true }]
          : withoutTarget;
        return { ...f, objectBlendConfig: { ...f.objectBlendConfig, [objectId]: { ...existing, edges: nextEdges } } };
      }),
    }));
  },

  setHeightFieldPropagation: (heightFieldId, objectId, propagation) => {
    set(state => ({
      heightFields: state.heightFields.map(f => {
        if (f.id !== heightFieldId) return f;
        const existing = f.objectBlendConfig[objectId] ?? { edges: [], propagation: 'transitive' as const };
        return { ...f, objectBlendConfig: { ...f.objectBlendConfig, [objectId]: { ...existing, propagation } } };
      }),
    }));
  },

  applyHeightFieldBlendShortcut: (heightFieldId, objectId, action, allObjectIds, defaultWidth) => {
    const targets = objectId ? [objectId] : allObjectIds;
    set(state => ({
      heightFields: state.heightFields.map(f => {
        if (f.id !== heightFieldId) return f;
        const nextConfig = { ...f.objectBlendConfig };
        for (const t of targets) {
          const existing = nextConfig[t] ?? { edges: [], propagation: 'transitive' as const };
          if (action === 'dontBlend') {
            nextConfig[t] = { ...existing, edges: [] };
          } else {
            const others = allObjectIds.filter(other => other !== t);
            nextConfig[t] = { ...existing, edges: others.map(other => ({ targetId: other, width: defaultWidth, symmetric: true })) };
          }
        }
        return { ...f, objectBlendConfig: nextConfig };
      }),
    }));
  },

  requestHeightFieldCapture: heightFieldId => set(state => ({
    heightFieldCaptureRequestId: state.heightFieldCaptureRequestId + 1,
    heightFieldCapturePayload: { heightFieldId },
  })),

  resolveHeightFieldCapture: (heightFieldId, layerId) => {
    set(state => ({
      heightFields: state.heightFields.map(f => (f.id === heightFieldId ? { ...f, lastCapturedLayerId: layerId } : f)),
    }));
  },

  addBlanket: () => {
    get().commitHistory();
    const id = uid();
    const count = get().objects.filter(o => o.kind === 'blanket').length;
    set(state => ({
      objects: [
        ...state.objects,
        {
          id,
          kind: 'blanket',
          name: `Blanket ${count + 1}`,
          // A tall-ish default box (drop height > footprint) reads more obviously as "a volume to
          // drape from" than a perfect cube would.
          transform: { position: [0, 2, 0], rotation: [0, 0, 0], scale: [3, 4, 3] },
          material: { ...DEFAULT_MATERIAL(), color: '#c9c3b0', roughness: 0.85, metalness: 0 },
          visible: true,
          config: DEFAULT_BLANKET_CONFIG(),
        },
      ],
      selectedObjectId: id,
      selectedObjectIds: [id],
      selectedLightId: null,
    }));
  },

  updateBlanketConfig: (id, patch) => {
    set(state => ({
      objects: state.objects.map(o => (o.id === id && o.kind === 'blanket' ? { ...o, config: { ...o.config, ...patch } } : o)),
    }));
  },

  requestDrapeBlanket: id => set(state => ({
    drapeRequestId: state.drapeRequestId + 1,
    drapePayload: { objectId: id },
    blanketDrapeStatus: { objectId: id, loading: true },
  })),

  resolveDrapeBlanket: (id, geometryData) => {
    get().commitHistory();
    set(state => ({
      objects: state.objects.map(o => (o.id === id && o.kind === 'blanket' ? { ...o, drapedGeometry: geometryData } : o)),
      blanketDrapeStatus: null,
    }));
  },

  setBlanketDrapeStatus: status => set({ blanketDrapeStatus: status }),

  setParent: (id, parentId) => {
    if (id === parentId) return;
    // guard against creating a cycle (assigning a group under its own descendant)
    if (parentId) {
      let cursor: string | undefined = parentId;
      const byId = new Map(get().objects.map(o => [o.id, o]));
      while (cursor) {
        if (cursor === id) return;
        cursor = byId.get(cursor)?.parentId;
      }
    }
    get().commitHistory();
    set(state => ({
      objects: state.objects.map(o => (o.id === id ? { ...o, parentId: parentId ?? undefined } : o)),
    }));
  },

  /** Drag-and-drop hierarchy reorder/reparent. `placement: 'inside'` reparents `draggedId` under
   * `targetId` (or to root if `targetId` is null); `'before'`/`'after'` moves `draggedId` to be a
   * sibling of `targetId` (adopting `targetId`'s own parent) without necessarily changing parent if
   * it's already there. Reuses the exact same ancestor-walk cycle guard as `setParent`. */
  reorderObject: (draggedId, targetId, placement) => {
    if (draggedId === targetId) return;
    const objects = get().objects;
    const byId = new Map(objects.map(o => [o.id, o]));
    const dragged = byId.get(draggedId);
    if (!dragged) return;

    let newParentId: string | undefined;
    if (placement === 'inside') {
      if (targetId) {
        const t = byId.get(targetId);
        if (!t || t.kind !== 'group') return; // can only drop "inside" a group
      }
      newParentId = targetId ?? undefined;
    } else if (targetId) {
      newParentId = byId.get(targetId)?.parentId;
    } else {
      newParentId = undefined;
    }

    // cycle guard: newParentId must not be draggedId or one of its own descendants
    if (newParentId) {
      let cursor: string | undefined = newParentId;
      while (cursor) {
        if (cursor === draggedId) return;
        cursor = byId.get(cursor)?.parentId;
      }
    }

    get().commitHistory();
    set(state => {
      const withoutDragged = state.objects.filter(o => o.id !== draggedId);
      const updatedDragged = { ...dragged, parentId: newParentId };
      let insertIndex = withoutDragged.length;
      if (placement !== 'inside' && targetId) {
        const idx = withoutDragged.findIndex(o => o.id === targetId);
        insertIndex = idx === -1 ? withoutDragged.length : placement === 'before' ? idx : idx + 1;
      } else if (placement === 'inside' && targetId) {
        let lastChildIdx = -1;
        withoutDragged.forEach((o, i) => {
          if ((o.parentId ?? undefined) === targetId) lastChildIdx = i;
        });
        insertIndex = lastChildIdx === -1 ? withoutDragged.length : lastChildIdx + 1;
      }
      const newObjects = [
        ...withoutDragged.slice(0, insertIndex),
        updatedDragged,
        ...withoutDragged.slice(insertIndex),
      ];
      return { objects: newObjects };
    });
  },

  removeObject: id => get().removeObjects([id]),

  removeObjects: ids => {
    if (ids.length === 0) return;
    get().commitHistory();
    // cascade: dropping a group takes its descendants with it
    const idsToRemove = new Set<string>(ids);
    let grew = true;
    while (grew) {
      grew = false;
      for (const o of get().objects) {
        if (o.parentId && idsToRemove.has(o.parentId) && !idsToRemove.has(o.id)) {
          idsToRemove.add(o.id);
          grew = true;
        }
      }
    }
    set(state => {
      const remainingSelected = state.selectedObjectIds.filter(sid => !idsToRemove.has(sid));
      return {
        objects: state.objects.filter(o => !idsToRemove.has(o.id)),
        selectedObjectIds: remainingSelected,
        selectedObjectId: remainingSelected.length > 0 ? remainingSelected[remainingSelected.length - 1] : null,
      };
    });
  },

  duplicateObject: id => get().duplicateObjects([id]),

  duplicateObjects: ids => {
    const srcs = get().objects.filter(o => ids.includes(o.id));
    if (srcs.length === 0) return;
    get().commitHistory();
    const clones = srcs.map(src => ({
      ...src,
      id: uid(),
      name: `${src.name} copy`,
      transform: {
        ...src.transform,
        position: [src.transform.position[0] + 0.5, src.transform.position[1], src.transform.position[2] + 0.5] as Vec3,
      },
      material: { ...src.material },
    }));
    const newIds = clones.map(c => c.id);
    set(state => ({
      objects: [...state.objects, ...clones],
      selectedObjectIds: newIds,
      selectedObjectId: newIds[newIds.length - 1],
    }));
  },

  copySelection: ids => {
    const srcs = get().objects.filter(o => ids.includes(o.id));
    set({ clipboard: srcs.map(o => ({ ...o, transform: { ...o.transform }, material: { ...o.material } })) });
  },

  pasteClipboard: () => {
    const clipboard = get().clipboard;
    if (clipboard.length === 0) return;
    get().commitHistory();
    const clones = clipboard.map(src => ({
      ...src,
      id: uid(),
      name: `${src.name} copy`,
      // paste always drops group membership -- the source group may no longer exist, or may not
      // be what the user wants pasted copies nested under.
      parentId: undefined,
      transform: {
        ...src.transform,
        position: [src.transform.position[0] + 0.5, src.transform.position[1], src.transform.position[2] + 0.5] as Vec3,
      },
      material: { ...src.material },
    }));
    const newIds = clones.map(c => c.id);
    set(state => ({
      objects: [...state.objects, ...clones],
      selectedObjectIds: newIds,
      selectedObjectId: newIds[newIds.length - 1],
      selectedLightId: null,
    }));
  },

  renameObject: (id, name) => {
    set(state => ({ objects: state.objects.map(o => (o.id === id ? { ...o, name } : o)) }));
  },

  updateTransform: (id, transform) => {
    set(state => ({
      objects: state.objects.map(o => (o.id === id ? { ...o, transform: { ...o.transform, ...transform } } : o)),
    }));
  },

  updateMaterial: (id, material) => {
    set(state => ({
      objects: state.objects.map(o => (o.id === id ? { ...o, material: { ...o.material, ...material } } : o)),
    }));
  },

  updateMaterialForMany: (ids, material) => {
    const idSet = new Set(ids);
    set(state => ({
      objects: state.objects.map(o => (idSet.has(o.id) ? { ...o, material: { ...o.material, ...material } } : o)),
    }));
  },

  setDecal: (id, decal) => {
    set(state => ({ objects: state.objects.map(o => (o.id === id ? { ...o, decal } : o)) }));
  },

  setDecalGizmoTarget: objectId => set({ decalGizmoTargetId: objectId }),
  setDecalGizmoMode: mode => set({ decalGizmoMode: mode }),

  upsertProjectorBookmark: (objectId, worldPosition, worldTarget) => {
    const object = get().objects.find(o => o.id === objectId);
    if (!object?.decal) return;
    const existingId = object.decal.bookmarkId;
    set(state => {
      if (existingId && state.cameraBookmarks.some(b => b.id === existingId)) {
        return {
          cameraBookmarks: state.cameraBookmarks.map(b => (b.id === existingId ? { ...b, position: worldPosition, target: worldTarget } : b)),
        };
      }
      const newId = uid();
      return {
        cameraBookmarks: [...state.cameraBookmarks, { id: newId, name: `Projector: ${object.name}`, position: worldPosition, target: worldTarget }],
        objects: state.objects.map(o => (o.id === objectId && o.decal ? { ...o, decal: { ...o.decal, bookmarkId: newId } } : o)),
      };
    });
  },

  requestWarp: (targetObjectId, outputLayerId) => set(state => ({
    warpRequestId: state.warpRequestId + 1,
    warpPayload: { targetObjectId, outputLayerId },
  })),
  setWarpResult: result => set({ warpResult: result }),

  toggleVisibility: id => {
    set(state => ({ objects: state.objects.map(o => (o.id === id ? { ...o, visible: !o.visible } : o)) }));
  },

  selectObject: (id, additive) => {
    if (id === null) {
      set({ selectedObjectIds: [], selectedObjectId: null });
      return;
    }
    if (additive) {
      const current = get().selectedObjectIds;
      const isSelected = current.includes(id);
      const nextIds = isSelected ? current.filter(sid => sid !== id) : [...current, id];
      set({
        selectedObjectIds: nextIds,
        selectedObjectId: nextIds.length > 0 ? nextIds[nextIds.length - 1] : null,
        selectedLightId: nextIds.length > 0 ? null : get().selectedLightId,
        selectedProjectorId: nextIds.length > 0 ? null : get().selectedProjectorId,
      });
      return;
    }
    set({ selectedObjectIds: [id], selectedObjectId: id, selectedLightId: null, selectedProjectorId: null });
  },

  setTransformMode: mode => set({ transformMode: mode }),

  addLight: kind => {
    get().commitHistory();
    const id = uid();
    const count = get().lights.filter(l => l.kind === kind).length;
    const position: Vec3 = kind === 'ambient' ? [0, 0, 0] : [4, 5, 4];
    set(state => ({
      lights: [
        ...state.lights,
        { id, name: `${kind[0].toUpperCase()}${kind.slice(1)} Light ${count + 1}`, kind, position, color: '#ffffff', intensity: kind === 'ambient' ? 0.5 : 1 },
      ],
      selectedLightId: id,
      selectedObjectId: null,
      selectedObjectIds: [],
      // Keep the "every light has an entry in every setting" invariant -- a fresh, empty override
      // (undefined fields) just means "use this light's own base values", not "off".
      lightSettings: state.lightSettings.map(s => ({ ...s, overrides: { ...s.overrides, [id]: {} } })),
    }));
  },

  removeLight: id => {
    get().commitHistory();
    set(state => ({
      lights: state.lights.filter(l => l.id !== id),
      selectedLightId: state.selectedLightId === id ? null : state.selectedLightId,
      lightSettings: state.lightSettings.map(s => {
        if (!(id in s.overrides)) return s;
        const overrides = { ...s.overrides };
        delete overrides[id];
        return { ...s, overrides };
      }),
    }));
  },

  updateLight: (id, patch) => {
    set(state => ({ lights: state.lights.map(l => (l.id === id ? { ...l, ...patch } : l)) }));
  },

  selectLight: id => set({
    selectedLightId: id,
    selectedObjectId: id ? null : get().selectedObjectId,
    selectedObjectIds: id ? [] : get().selectedObjectIds,
    selectedProjectorId: id ? null : get().selectedProjectorId,
  }),

  setCameraPreset: preset => set({ cameraPreset: preset }),
  requestFocus: () => set(state => ({ focusRequestId: state.focusRequestId + 1 })),

  toggleSnap: () => set(state => ({ snapEnabled: !state.snapEnabled })),
  setSnapSize: size => set({ snapSize: size }),
  toggleWireframe: () => set(state => ({ wireframe: !state.wireframe })),
  toggleGrid: () => set(state => ({ showGrid: !state.showGrid })),
  togglePanMode: () => set(state => ({ panMode: !state.panMode })),
  setMaterialMode: mode => set({ materialMode: mode }),
  updateGlobalMaterial: material => set(state => ({ globalMaterial: { ...state.globalMaterial, ...material } })),
  setShadowQuality: quality => set({ shadowQuality: quality }),
  setShadowIntensity: intensity => set({ shadowIntensity: Math.min(1, Math.max(0, intensity)) }),
  setEnvironmentPreset: preset => set({ environmentPreset: preset }),
  requestExportGltf: () => set(state => ({ exportGltfRequestId: state.exportGltfRequestId + 1 })),
  requestExportScreenshot: () => set(state => ({ exportScreenshotRequestId: state.exportScreenshotRequestId + 1 })),
  requestPhoto: settings => set(state => ({ photoRequest: { id: (state.photoRequest?.id ?? 0) + 1, ...settings } })),

  requestCsgOperation: (operation, ids) => set(state => ({
    csgRequestId: state.csgRequestId + 1,
    csgRequestPayload: { operation, ids },
  })),

  resolveCsgOperation: (geometryData, sourceIds) => {
    get().commitHistory();
    const id = uid();
    // exclude the sources being consumed by this op -- otherwise chaining a boolean op onto a
    // prior result (itself a `csg` object) double-counts it and the new result collides with the
    // name of the very object it's replacing.
    const count = get().objects.filter(o => o.kind === 'csg' && !sourceIds.includes(o.id)).length;
    set(state => ({
      objects: [
        ...state.objects.filter(o => !sourceIds.includes(o.id)),
        {
          id,
          kind: 'csg',
          name: `Boolean Result ${count + 1}`,
          geometryData,
          transform: DEFAULT_TRANSFORM(),
          // 'native' UVs aren't reliable for a CSG result (the evaluator doesn't guarantee them
          // for every operation) -- default to a generated wrap so texturing works out of the box.
          material: { ...DEFAULT_MATERIAL(), uvProjection: 'spherical' },
          visible: true,
        },
      ],
      selectedObjectIds: [id],
      selectedObjectId: id,
      selectedLightId: null,
    }));
  },

  requestCaptureBookmark: name => set(state => ({
    captureBookmarkRequestId: state.captureBookmarkRequestId + 1,
    captureBookmarkName: name,
  })),

  commitCameraBookmark: (position, target) => {
    const name = get().captureBookmarkName;
    if (!name) return;
    set(state => ({
      cameraBookmarks: [...state.cameraBookmarks, { id: uid(), name, position, target }],
    }));
  },

  renameCameraBookmark: (id, name) => {
    set(state => ({ cameraBookmarks: state.cameraBookmarks.map(b => (b.id === id ? { ...b, name } : b)) }));
  },

  removeCameraBookmark: id => {
    set(state => ({ cameraBookmarks: state.cameraBookmarks.filter(b => b.id !== id) }));
  },

  requestGoToBookmark: id => {
    const bookmark = get().cameraBookmarks.find(b => b.id === id);
    if (!bookmark) return;
    set(state => ({
      goToBookmarkRequestId: state.goToBookmarkRequestId + 1,
      goToBookmarkPayload: { position: bookmark.position, target: bookmark.target },
    }));
  },

  requestGoToHeightFieldViewpoint: id => {
    const field = get().heightFields.find(f => f.id === id);
    if (!field) return;
    const { position, direction } = field.viewpoint;
    // Any positive distance works for the "look at" target -- only the DIRECTION from position to
    // target matters to `OrbitControls`, not this distance itself (same convention the aim-handle
    // gizmo's own `AIM_HANDLE_DISTANCE` already established for the identical "position + look
    // direction, no roll" shape of problem).
    const target: Vec3 = [position[0] + direction[0] * 10, position[1] + direction[1] * 10, position[2] + direction[2] * 10];
    set(state => ({
      goToBookmarkRequestId: state.goToBookmarkRequestId + 1,
      goToBookmarkPayload: { position, target },
    }));
  },

  undo: () => {
    const { past } = get();
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    const currentSnap = snapshotOf(get());
    const validIds = new Set(previous.objects.map(o => o.id));
    set(state => {
      const survivingSelection = state.selectedObjectIds.filter(id => validIds.has(id));
      return {
        objects: previous.objects,
        lights: previous.lights,
        past: state.past.slice(0, -1),
        future: [...state.future, currentSnap],
        selectedObjectIds: survivingSelection,
        selectedObjectId: survivingSelection.length > 0 ? survivingSelection[survivingSelection.length - 1] : null,
      };
    });
  },

  redo: () => {
    const { future } = get();
    if (future.length === 0) return;
    const next = future[future.length - 1];
    const currentSnap = snapshotOf(get());
    const validIds = new Set(next.objects.map(o => o.id));
    set(state => {
      const survivingSelection = state.selectedObjectIds.filter(id => validIds.has(id));
      return {
        objects: next.objects,
        lights: next.lights,
        future: state.future.slice(0, -1),
        past: [...state.past, currentSnap],
        selectedObjectIds: survivingSelection,
        selectedObjectId: survivingSelection.length > 0 ? survivingSelection[survivingSelection.length - 1] : null,
      };
    });
  },

  scenes: [{ id: INITIAL_SCENE_ID, name: 'Scene 1', data: null }],
  activeSceneId: INITIAL_SCENE_ID,

  resetScene: () => {
    const id = uid();
    set({ scenes: [{ id, name: 'Scene 1', data: null }], activeSceneId: id });
    get().loadSceneData([], defaultLights());
  },

  switchScene: id => set(state => {
    if (id === state.activeSceneId) return state;
    const target = state.scenes.find(s => s.id === id);
    if (!target || !target.data) return state;
    const live = liveScene(state);
    return {
      scenes: state.scenes.map(s => s.id === state.activeSceneId ? { ...s, data: live } : s.id === id ? { ...s, data: null } : s),
      activeSceneId: id,
      ...sceneFields(target.data),
    };
  }),

  addScene: (name, data) => {
    const id = uid();
    set(state => {
      const live = liveScene(state);
      const scenes = state.scenes.map(s => s.id === state.activeSceneId ? { ...s, data: live } : s);
      const unique = uniqueSceneName((name ?? '').trim() || `Scene ${state.scenes.length + 1}`, scenes.map(s => s.name));
      return {
        scenes: [...scenes, { id, name: unique, data: null }],
        activeSceneId: id,
        ...sceneFields(data ?? { objects: [], lights: defaultLights(), cameraBookmarks: [], lightSettings: [], lightSchedules: [], projectors: [] }),
      };
    });
    return id;
  },

  addSceneFromMesh: (url, fileName) => {
    const id = get().addScene(fileName.replace(/\.[^.]+$/, ''));
    get().addMesh(url, fileName);
    return id;
  },

  renameScene: (id, name) => set(state => {
    const trimmed = name.trim();
    if (!trimmed) return state;
    const unique = uniqueSceneName(trimmed, state.scenes.filter(s => s.id !== id).map(s => s.name));
    return { scenes: state.scenes.map(s => s.id === id ? { ...s, name: unique } : s) };
  }),

  removeScene: id => {
    const state = get();
    if (state.scenes.length <= 1) return;
    const index = state.scenes.findIndex(s => s.id === id);
    if (index < 0) return;
    if (id === state.activeSceneId) get().switchScene(state.scenes[index === 0 ? 1 : index - 1].id);
    set(s => ({ scenes: s.scenes.filter(x => x.id !== id) }));
  },

  getAllScenes: () => {
    const state = get();
    const live = liveScene(state);
    return {
      activeId: state.activeSceneId,
      scenes: state.scenes.map(s => ({ id: s.id, name: s.name, data: s.id === state.activeSceneId || !s.data ? live : s.data })),
    };
  },

  loadScenes: (scenes, activeId) => {
    const active = scenes.find(s => s.id === activeId) ?? scenes[0];
    set({ scenes: scenes.map(s => ({ id: s.id, name: s.name, data: s.id === active.id ? null : s.data })), activeSceneId: active.id, ...sceneFields(active.data) });
  },


  loadSceneData: (objects, lights, cameraBookmarks, lightSettings, lightSchedules, projectors) => set({
    objects,
    lights,
    cameraBookmarks: cameraBookmarks ?? [],
    lightSettings: lightSettings ?? [],
    lightSchedules: lightSchedules ?? [],
    activeLightSettingId: null,
    activeScheduleId: null,
    scheduleRunning: false,
    scheduleElapsedSec: 0,
    projectors: projectors ?? [],
    selectedProjectorId: null,
    selectedObjectIds: [],
    selectedObjectId: null,
    selectedLightId: null,
    past: [],
    future: [],
  }),
}));

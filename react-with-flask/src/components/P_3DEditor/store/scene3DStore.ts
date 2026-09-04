import { create } from 'zustand';
import type {
  CameraBookmark,
  CameraPreset,
  CsgGeometryData,
  CsgOperation,
  DecalConfig,
  EnvironmentPreset,
  LightKind,
  MaterialMode,
  MaterialProps,
  PrimitiveKind,
  SceneLight,
  SceneObject,
  ShadowQuality,
  Transform3D,
  Vec3,
} from '../types';
import { DEFAULT_MATERIAL, DEFAULT_TRANSFORM } from '../types';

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

interface Scene3DState {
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
  shadowQuality: ShadowQuality;
  environmentPreset: EnvironmentPreset;
  /** When true, left-drag pans the camera instead of orbiting (right-drag still pans either way --
   *  this is purely about making panning discoverable/usable without a mouse, e.g. on a trackpad). */
  panMode: boolean;
  materialMode: MaterialMode;
  globalMaterial: MaterialProps;
  exportGltfRequestId: number;
  exportScreenshotRequestId: number;
  /** Monotonic, never reset back to 0 -- see `requestCsgOperation`'s comment for why that matters
   *  (a naive "increment relative to the current pending request" counter resets to 1 every time
   *  the request is cleared after resolving, so a second real request looks identical to the
   *  first one CsgHandler already handled and gets silently skipped). */
  csgRequestId: number;
  csgRequestPayload: { operation: CsgOperation; ids: [string, string] } | null;

  /** The 3D->2D vector-projection round-trip -- see `Scene/WarpHandler.tsx`. Monotonic counter,
   *  same reasoning as `csgRequestId`. */
  warpRequestId: number;
  warpPayload: { targetObjectId: string; outputLayerId: string } | null;
  warpResult: { loading?: boolean; error?: string; created?: number } | null;

  cameraBookmarks: CameraBookmark[];
  /** Monotonic, never reset -- same "counter as fire-once trigger" reasoning as `csgRequestId`. */
  captureBookmarkRequestId: number;
  captureBookmarkName: string | null;
  goToBookmarkRequestId: number;
  goToBookmarkPayload: { position: Vec3; target: Vec3 } | null;

  addPrimitive: (kind: PrimitiveKind) => void;
  addMesh: (url: string, fileName: string) => void;
  addGroup: () => void;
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
  setMaterialMode: (mode: MaterialMode) => void;
  updateGlobalMaterial: (material: Partial<MaterialProps>) => void;
  setEnvironmentPreset: (preset: EnvironmentPreset) => void;
  requestExportGltf: () => void;
  requestExportScreenshot: () => void;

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

  commitHistory: () => void;
  undo: () => void;
  redo: () => void;

  /** Bulk-replaces the scene (used by the localStorage load flow) -- resets selection and clears
   *  undo/redo history, matching this app's "opening a project" convention elsewhere. */
  loadSceneData: (objects: SceneObject[], lights: SceneLight[], cameraBookmarks?: CameraBookmark[]) => void;
}

function snapshotOf(state: Scene3DState): SceneSnapshot {
  return {
    objects: state.objects.map(o => ({ ...o, transform: { ...o.transform }, material: { ...o.material } })),
    lights: state.lights.map(l => ({ ...l })),
  };
}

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

export const useScene3DStore = create<Scene3DState>((set, get) => ({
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
  shadowQuality: 'medium',
  environmentPreset: 'none',
  panMode: false,
  materialMode: 'individual',
  globalMaterial: DEFAULT_MATERIAL(),
  exportGltfRequestId: 0,
  exportScreenshotRequestId: 0,
  csgRequestId: 0,
  csgRequestPayload: null,

  warpRequestId: 0,
  warpPayload: null,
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
      });
      return;
    }
    set({ selectedObjectIds: [id], selectedObjectId: id, selectedLightId: null });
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
    }));
  },

  removeLight: id => {
    get().commitHistory();
    set(state => ({
      lights: state.lights.filter(l => l.id !== id),
      selectedLightId: state.selectedLightId === id ? null : state.selectedLightId,
    }));
  },

  updateLight: (id, patch) => {
    set(state => ({ lights: state.lights.map(l => (l.id === id ? { ...l, ...patch } : l)) }));
  },

  selectLight: id => set({
    selectedLightId: id,
    selectedObjectId: id ? null : get().selectedObjectId,
    selectedObjectIds: id ? [] : get().selectedObjectIds,
  }),

  setCameraPreset: preset => set({ cameraPreset: preset }),
  requestFocus: () => set(state => ({ focusRequestId: state.focusRequestId + 1 })),

  toggleSnap: () => set(state => ({ snapEnabled: !state.snapEnabled })),
  setSnapSize: size => set({ snapSize: size }),
  toggleWireframe: () => set(state => ({ wireframe: !state.wireframe })),
  togglePanMode: () => set(state => ({ panMode: !state.panMode })),
  setMaterialMode: mode => set({ materialMode: mode }),
  updateGlobalMaterial: material => set(state => ({ globalMaterial: { ...state.globalMaterial, ...material } })),
  setShadowQuality: quality => set({ shadowQuality: quality }),
  setEnvironmentPreset: preset => set({ environmentPreset: preset }),
  requestExportGltf: () => set(state => ({ exportGltfRequestId: state.exportGltfRequestId + 1 })),
  requestExportScreenshot: () => set(state => ({ exportScreenshotRequestId: state.exportScreenshotRequestId + 1 })),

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

  loadSceneData: (objects, lights, cameraBookmarks) => set({
    objects,
    lights,
    cameraBookmarks: cameraBookmarks ?? [],
    selectedObjectIds: [],
    selectedObjectId: null,
    selectedLightId: null,
    past: [],
    future: [],
  }),
}));

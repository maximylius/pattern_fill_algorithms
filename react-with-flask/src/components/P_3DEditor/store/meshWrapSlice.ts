import type { StateCreator } from 'zustand';
import type { SceneObject, Vec3 } from '../types';
import { sampleMeshAtUv } from '../meshSampling';
import type { Scene3DState } from './scene3DStore';


export interface MeshWrapMergedMesh {
  vertices: [number, number, number][];
  faces: [number, number, number][];
  hasBoundary: boolean;
}

export interface MeshWrapUnwrapped {
  vertices: [number, number, number][];
  faces: [number, number, number][];
  uv: [number, number][];
}

export interface MeshWrapProjectResult {
  screenPoints: [number, number][];
  valid: boolean[];
  visibleFaces: boolean[];
  faceIndices: number[];
  /** Echoed straight back from the request payload (see `requestMeshWrapProject`) -- lengths of
   *  each source ring/polyline within the flat `screenPoints`/`valid` arrays, so a caller that sent
   *  real vector-shape rings (not the synthetic debug grid, which has none) can reconstruct
   *  connected polylines for the preview instead of an unordered dot cloud. */
  ringLengths?: number[];
  /** Set ONLY for the synthetic debug grid (mutually exclusive with `ringLengths`) -- the grid is a
   *  `(gridResolution+1) x (gridResolution+1)` lattice of VERTICES, row-major flattened, so a
   *  consumer can reconstruct cell quads (and their area-ratio coloring) instead of either a dot
   *  cloud or a polyline ring. */
  gridResolution?: number;
}

export interface MeshWrapWorldPoints {
  worldPoints: [number, number, number][];
  valid: boolean[];
  faceIndices: number[];
  /** See `MeshWrapProjectResult.ringLengths` -- same idea, needed by the live viewport overlay to
   *  draw connected polylines instead of a dot cloud. */
  ringLengths?: number[];
  /** See `MeshWrapProjectResult.gridResolution`. */
  gridResolution?: number;
  /** The UV-space points that were SENT in (echoed straight back) -- needed alongside `worldPoints`
   *  to compute each grid cell's UV-vs-real-world area ratio (`meshSampling.ts`'s
   *  `computeGridCellAreaRatios`), which is only meaningful comparing the SAME points' before/after
   *  positions, not derivable from either array alone. */
  uvPoints?: [number, number][];
}

/** One target-object-set's saved mesh-wrap progress -- request-id counters/payloads/loading flags
 *  are deliberately NOT part of this (see `switchMeshWrapSession`'s doc comment for why): only the
 *  actual results and user-facing settings survive a session swap. */
interface MeshWrapSessionSnapshot {
  mergedMesh: MeshWrapMergedMesh | null;
  seamPath: number[];
  correctAreaDistortion: boolean;
  farFraction: number;
  anchorStrength: number;
  unwrapped: MeshWrapUnwrapped | null;
  unwrapDirty: boolean;
  projectResult: MeshWrapProjectResult | null;
  worldPoints: MeshWrapWorldPoints | null;
  cameraPosition: Vec3 | null;
  cameraDirection: Vec3 | null;
  placementOffsetU: number;
  placementOffsetV: number;
  placementScale: number;
  placementRotationDeg: number;
  paintedWeights: Record<number, number>;
  paintBrushRadius: number;
  mlsGrid: { original: [number, number]; current: [number, number] }[] | null;
  mlsEnabled: boolean;
  /** See `meshWrapTransformFingerprint`'s doc comment. */
  sourceTransformFingerprint: string;
}

/** Canonical, order-independent identity for a set of target objects -- a GROUP of {A, B} is a
 *  genuinely different "thing" for pattern-wrap purposes than A or B alone (merging changes the
 *  geometry), so it gets its own independent session, same as any single object does. */
function meshWrapSessionKey(objectIds: string[]): string {
  return [...objectIds].sort().join('|');
}

/** Real bug caught live: `switchMeshWrapSession` restoring a cached session by object-ID-set alone
 *  meant reselecting the SAME objects after moving or rescaling one of them silently brought back
 *  the STALE pre-move/pre-rescale merged mesh -- the id set hadn't changed, so the cache had no way
 *  to know the underlying geometry had. This fingerprints each object's own transform (order-
 *  independent, same reasoning as `meshWrapSessionKey`) so a cache entry can be compared against
 *  the CURRENT live transforms before being trusted -- a mismatch means "this cache is stale,"
 *  not "restore it anyway." */
function meshWrapTransformFingerprint(objects: SceneObject[], objectIds: string[]): string {
  return [...objectIds].sort().map(id => {
    const o = objects.find(obj => obj.id === id);
    if (!o) return `${id}:missing`;
    const t = o.transform;
    return `${id}:${t.position.join(',')}:${t.rotation.join(',')}:${t.scale.join(',')}`;
  }).join('|');
}

export interface MeshWrapSlice {
  /** The arbitrary-mesh pattern-wrap pipeline (merge -> seam pick -> unwrap -> project), the
   *  mesh-based successor to the height-field pipeline above -- see the backend's
   *  `py_patterns/models/mesh_prep.py`/`mesh_uv.py`/`mesh_pattern_project.py`/`mesh_visibility.py`
   *  module doc comments for the actual algorithms. The height-field pipeline is deliberately kept
   *  untouched alongside this one as a fallback, not replaced by it.
   *  Same "counter-driven request consumed by an in-Canvas handler" pattern as `csgRequestId`
   *  (`Scene/MeshPatternWrapHandler.tsx` is the consumer) -- each stage has its own counter since
   *  they're triggered independently and at different times (merge once per object-selection
   *  change, unwrap once per seam change, project repeatedly as placement/camera changes). */
  meshWrapTargetIds: string[];
  meshWrapMergeRequestId: number;
  meshWrapMergePayload: { objectIds: string[] } | null;
  meshWrapMerging: boolean;
  meshWrapMergedMesh: MeshWrapMergedMesh | null;
  /** True while the viewport is in "click a vertex on the merged mesh to extend the seam" mode --
   *  read by `Scene/ObjectMesh.tsx`'s click handler to divert clicks away from normal selection. */
  meshWrapSeamPicking: boolean;
  meshWrapSeamPath: number[];
  /** Index into `meshWrapSeamPath` currently being DRAGGED (nudging an existing point instead of
   *  clearing and re-picking from scratch), or `null` when no drag is active -- independent of
   *  `meshWrapSeamPicking` (dragging an existing marker works regardless of whether "Pick Seam
   *  Points" mode is toggled on). `Scene/ObjectMesh.tsx`'s pointer-move handler reads this to know
   *  whether to keep retargeting the dragged point to the nearest vertex under the cursor. */
  meshWrapDraggingSeamIndex: number | null;
  /** Direct ask ("color the shape in a gradient telling it how stretchy it shall be"): a sparse
   *  per-vertex override for `correct_uv_area_distortion`'s `explicit_weights` (see its own doc
   *  comment) -- keyed by MERGED-mesh vertex index, painted via a brush in the 3D viewport. Part of
   *  the per-session snapshot (tied to that mesh's own vertex numbering, unlike the brush tool
   *  settings below, which are global preferences reused across objects). */
  meshWrapPaintedWeights: Record<number, number>;
  /** True while the viewport is in "click/drag on the merged mesh to paint area-distortion weight"
   *  mode -- same convention as `meshWrapSeamPicking`. */
  meshWrapPainting: boolean;
  /** The value newly-painted vertices get (0 = free/let it stretch, 1 = pin to true size). */
  meshWrapPaintBrushValue: number;
  /** World-space radius around the cursor's raycast hit -- every merged-mesh vertex within this
   *  distance gets painted per stroke sample, not just the single nearest one, so a stroke reads as
   *  a real brush rather than a thin one-vertex-wide trail. */
  meshWrapPaintBrushRadius: number;
  /** True while the mouse button is held during a paint stroke -- `ObjectMesh.tsx`'s pointer-move
   *  only keeps painting while this is true (a plain hover shouldn't paint). */
  meshWrapPaintBrushDown: boolean;
  /** The draggable/pinnable helper grid (direct ask: "a helper grid projected over the pattern...
   *  drag reposition its nodes or fix some nodes in place") -- a sparse set of MLS control points
   *  (`meshSampling.ts`'s `mlsAffineDeform`) spanning the mesh's own UV bounds, applied to every
   *  pattern point AFTER placement, BEFORE sampling/projection. A node whose `current` still equals
   *  its `original` (never dragged) acts as a natural anchor in the MLS math itself -- "pinning" a
   *  node is purely a UI restriction (forbid dragging it), not a different code path. `null` means
   *  no grid has been created yet for this session (MLS warp is a no-op until one exists). */
  meshWrapMlsGrid: { original: [number, number]; current: [number, number] }[] | null;
  /** Whether the grid (if one exists) actually gets applied -- lets a user build a grid, try it,
   *  and toggle it off without losing the dragged state. */
  meshWrapMlsEnabled: boolean;
  /** Tunables for `mesh_uv.correct_uv_area_distortion` (see its own doc comment) -- exposed per
   *  the direct ask that the right trade-off between "far region stays true-to-size" and "how much
   *  of the mesh counts as near-seam, don't care" is mesh/seam-specific, not a fixed constant. */
  meshWrapCorrectAreaDistortion: boolean;
  meshWrapFarFraction: number;
  meshWrapAnchorStrength: number;
  /** The pattern's placement within the mesh's UV space -- applied ON TOP OF the default
   *  fit-to-contain-and-center baseline (`scale: 1, rotationDeg: 0, offsetU/V: 0` exactly reproduces
   *  that baseline unchanged), around the mesh's own UV-bounds center. Real drag/resize/rotate
   *  placement, deferred earlier in this pipeline's build-out -- built now. */
  meshWrapPlacementOffsetU: number;
  meshWrapPlacementOffsetV: number;
  meshWrapPlacementScale: number;
  meshWrapPlacementRotationDeg: number;
  meshWrapUnwrapRequestId: number;
  meshWrapUnwrapping: boolean;
  meshWrapUnwrapped: MeshWrapUnwrapped | null;
  /** True whenever something the unwrap depends on (seam, area-distortion params) has changed
   *  since the last successful unwrap -- read by `MeshPatternWrapPanel` to decide whether hitting
   *  "Preview" needs to unwrap again first, so the user never has to notice/manage that dependency
   *  by hand (no separate "Unwrap" button to remember to re-click). */
  meshWrapUnwrapDirty: boolean;
  meshWrapProjectRequestId: number;
  meshWrapProjectPayload: { patternPoints: [number, number][]; ringLengths?: number[]; gridResolution?: number } | null;
  meshWrapProjecting: boolean;
  meshWrapProjectResult: MeshWrapProjectResult | null;
  /** The camera-INDEPENDENT bake the live viewport overlay reprojects from every frame, entirely
   *  client-side -- see `Scene/MeshWrapLiveOverlay.tsx`. Computed SYNCHRONOUSLY client-side via
   *  `meshSampling.ts`'s `sampleMeshAtUv` (a verified port of the Python original -- see its own
   *  doc comment), not a backend round-trip -- it only needs `meshWrapUnwrapped`, already shipped
   *  down after `/api/mesh-pattern/unwrap`, so there's nothing for a server call to add here.
   *  Separate from `meshWrapProject*` above (which still backs the flat side-panel preview via the
   *  backend, unaffected by this) since they serve two different consumers.
   *  DEFERRED IDEA (not built): while this is stale/being recomputed, the affected object could
   *  show a placeholder "texture loading" material in the viewport instead of just leaving the
   *  overlay blank/stale -- noted for later, not implemented. */
  meshWrapWorldPoints: MeshWrapWorldPoints | null;
  meshWrapError: string | null;
  /** A dedicated, STABLE camera for this session -- unlike the live viewport overlay (which always
   *  tracks wherever you're actually orbiting to, by design), the flat debug preview and "Insert as
   *  Shapes" use this EXPLICIT captured position/direction when set, so the final reproduced result
   *  doesn't silently change just because you orbited away afterward. `null` (not yet captured)
   *  means those two still fall back to the live camera at their own trigger time, same as before
   *  this existed. `requestCaptureMeshWrapCamera` (consumed by `MeshPatternWrapHandler`, which
   *  already has live camera access) reads the live camera into these fields;
   *  `requestGoToMeshWrapCamera` does the reverse -- moves the viewport TO these fields, reusing the
   *  exact same `goToBookmarkRequestId`/`goToBookmarkPayload` dispatch `requestGoToHeightFieldViewpoint`
   *  already established for this identical "position + look direction, no roll" shape of problem. */
  meshWrapCameraPosition: Vec3 | null;
  meshWrapCameraDirection: Vec3 | null;
  meshWrapCaptureCameraRequestId: number;
  requestCaptureMeshWrapCamera: () => void;
  captureMeshWrapCamera: (position: Vec3, direction: Vec3) => void;
  requestGoToMeshWrapCamera: () => void;
  /** Saved progress per target-object-set (see `meshWrapSessionKey`) -- lets `switchMeshWrapSession`
   *  swap the single "active" set of `meshWrap*` fields above in and out as the current selection
   *  changes, without any other consumer (the handler, seam indicators, live overlay) needing to
   *  know sessions exist at all -- they just keep reading the same flat fields, which now always
   *  reflect whichever object-set is currently selected. */
  meshWrapSessionCache: Record<string, MeshWrapSessionSnapshot>;

  /** The actual "finish the feature" step -- everything else in this pipeline (the flat debug
   *  preview, the live viewport overlay) was preview-only and wrote nothing back. Needs the live
   *  `THREE.Camera` (to reproject `meshWrapWorldPoints` fresh, the same WYSIWYG way the live overlay
   *  already does every frame) so, same "counter-driven request consumed by an in-Canvas handler"
   *  pattern as `csgRequestId` -- `Scene/MeshWrapMaterializeHandler.tsx` is the consumer. */
  meshWrapMaterializeRequestId: number;
  meshWrapMaterializePayload: { outputLayerId: string } | null;
  meshWrapMaterializing: boolean;
  meshWrapMaterializeResult: { created: number; error?: string } | null;
  requestMeshWrapMaterialize: (outputLayerId: string) => void;
  resolveMeshWrapMaterialize: (result: { created: number; error?: string }) => void;

  requestMeshWrapMerge: (objectIds: string[]) => void;
  resolveMeshWrapMerge: (result: MeshWrapMergedMesh | null, error?: string) => void;
  setMeshWrapSeamPicking: (active: boolean) => void;
  addMeshWrapSeamPoint: (vertexIndex: number) => void;
  startDraggingMeshWrapSeamPoint: (index: number) => void;
  updateDraggingMeshWrapSeamPoint: (vertexIndex: number) => void;
  stopDraggingMeshWrapSeamPoint: () => void;
  setMeshWrapPainting: (active: boolean) => void;
  setMeshWrapPaintBrushValue: (value: number) => void;
  setMeshWrapPaintBrushRadius: (radius: number) => void;
  setMeshWrapPaintBrushDown: (down: boolean) => void;
  /** Paints the CURRENT brush value onto every given vertex -- called with every merged-mesh vertex
   *  within brush radius of a stroke sample, not just one at a time. */
  paintMeshWrapVertices: (vertexIndices: number[]) => void;
  clearMeshWrapPaintedWeights: () => void;
  /** Creates a fresh `gridSize x gridSize` control grid spanning `[uMin,uMax]x[vMin,vMax]`, all
   *  nodes initially un-dragged (`current === original`, i.e. a no-op transform). Replaces any
   *  existing grid. */
  initMeshWrapMlsGrid: (gridSize: number, bounds: { uMin: number; uMax: number; vMin: number; vMax: number }) => void;
  dragMeshWrapMlsPoint: (index: number, current: [number, number]) => void;
  resetMeshWrapMlsPoint: (index: number) => void;
  clearMeshWrapMlsGrid: () => void;
  setMeshWrapMlsEnabled: (enabled: boolean) => void;
  clearMeshWrapSeam: () => void;
  setMeshWrapCorrectAreaDistortion: (enabled: boolean) => void;
  setMeshWrapFarFraction: (value: number) => void;
  setMeshWrapAnchorStrength: (value: number) => void;
  setMeshWrapPlacement: (patch: Partial<{ offsetU: number; offsetV: number; scale: number; rotationDeg: number }>) => void;
  resetMeshWrapPlacement: () => void;
  requestMeshWrapUnwrap: () => void;
  resolveMeshWrapUnwrap: (result: MeshWrapUnwrapped | null, error?: string) => void;
  requestMeshWrapProject: (patternPoints: [number, number][], meta?: { ringLengths?: number[]; gridResolution?: number }) => void;
  resolveMeshWrapProject: (result: MeshWrapProjectResult | null, error?: string) => void;
  /** Synchronous -- computes and stores `meshWrapWorldPoints` immediately via client-side
   *  `sampleMeshAtUv`, using the CURRENT `meshWrapUnwrapped` mesh. No request/loading state needed
   *  (there's no async work to track); a no-op (clears the result with an error) if there's no
   *  unwrapped mesh to sample yet. */
  computeMeshWrapWorldPoints: (patternPoints: [number, number][], meta?: { ringLengths?: number[]; gridResolution?: number }) => void;
  /** Removes what the preview shows (the flat projection and the painted-on overlay) without touching the unwrap: used when the pattern layer it was made from has no shapes left. */
  clearMeshWrapPreview: () => void;
  /** The one thing `MeshPatternWrapPanel` needs to call when the eligible selection changes to a
   *  DIFFERENT object/group than the currently-active session: saves the outgoing session's
   *  progress into `meshWrapSessionCache` (keyed by its own `meshWrapSessionKey`) and restores (or
   *  freshly resets, if none cached yet) the incoming one -- see its own doc comment for exactly
   *  what is/isn't preserved. A no-op if `objectIds` resolves to the same key that's already
   *  active. */
  switchMeshWrapSession: (objectIds: string[]) => void;
  resetMeshWrap: () => void;
}

export const createMeshWrapSlice: StateCreator<Scene3DState, [], [], MeshWrapSlice> = (set, get) => ({
  meshWrapTargetIds: [],
  meshWrapMergeRequestId: 0,
  meshWrapMergePayload: null,
  meshWrapMerging: false,
  meshWrapMergedMesh: null,
  meshWrapSeamPicking: false,
  meshWrapSeamPath: [],
  meshWrapDraggingSeamIndex: null,
  meshWrapPaintedWeights: {},
  meshWrapPainting: false,
  meshWrapPaintBrushValue: 1.0,
  meshWrapPaintBrushRadius: 0.3,
  meshWrapPaintBrushDown: false,
  meshWrapMlsGrid: null,
  meshWrapMlsEnabled: false,
  meshWrapCorrectAreaDistortion: true,
  meshWrapFarFraction: 0.5,
  meshWrapAnchorStrength: 10.0,
  meshWrapPlacementOffsetU: 0,
  meshWrapPlacementOffsetV: 0,
  meshWrapPlacementScale: 1,
  meshWrapPlacementRotationDeg: 0,
  meshWrapUnwrapRequestId: 0,
  meshWrapUnwrapping: false,
  meshWrapUnwrapped: null,
  meshWrapUnwrapDirty: true,
  meshWrapProjectRequestId: 0,
  meshWrapProjectPayload: null,
  meshWrapProjecting: false,
  meshWrapProjectResult: null,
  meshWrapWorldPoints: null,
  meshWrapError: null,
  meshWrapCameraPosition: null,
  meshWrapCameraDirection: null,
  meshWrapCaptureCameraRequestId: 0,
  meshWrapSessionCache: {},
  meshWrapMaterializeRequestId: 0,
  meshWrapMaterializePayload: null,
  meshWrapMaterializing: false,
  meshWrapMaterializeResult: null,

  requestMeshWrapMerge: objectIds => set(state => ({
    meshWrapTargetIds: objectIds,
    meshWrapMergeRequestId: state.meshWrapMergeRequestId + 1,
    meshWrapMergePayload: { objectIds },
    meshWrapMerging: true,
    // A fresh merge invalidates any seam/unwrap/preview from a previous merge -- their vertex
    // indices/UVs no longer correspond to anything.
    meshWrapMergedMesh: null,
    meshWrapSeamPicking: false,
    meshWrapSeamPath: [],
    meshWrapDraggingSeamIndex: null,
    meshWrapPaintedWeights: {},
    meshWrapMlsGrid: null,
    meshWrapMlsEnabled: false,
    meshWrapUnwrapped: null,
    meshWrapUnwrapDirty: true,
    meshWrapProjectResult: null,
    meshWrapWorldPoints: null,
    meshWrapError: null,
  })),

  resolveMeshWrapMerge: (result, error) => set(state => {
    // Real bug caught live: a fixed brush radius (0.3) made no sense for every object size -- on
    // the default sphere primitive (radius 0.6), that's HALF the object's own size, so a single
    // drag stroke swept across nearly the entire visible surface instead of painting a small, local
    // area. Scale the default to the mesh's own actual size instead (5% of its bounding-box
    // diagonal) -- still just a starting point the "Radius" field can override, but now a
    // reasonable one regardless of whether the wrapped object is tiny or huge.
    let paintBrushRadius = state.meshWrapPaintBrushRadius;
    if (result) {
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const [x, y, z] of result.vertices) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      const diagonal = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
      if (diagonal > 1e-9) paintBrushRadius = diagonal * 0.05;
    }
    return {
      meshWrapMerging: false,
      meshWrapMergedMesh: result,
      meshWrapPaintBrushRadius: paintBrushRadius,
      meshWrapError: error ?? null,
    };
  }),

  setMeshWrapSeamPicking: active => set({ meshWrapSeamPicking: active }),

  addMeshWrapSeamPoint: vertexIndex => set(state => {
    // Ignore an immediate repeat click on the same vertex -- a degenerate zero-length seam edge.
    if (state.meshWrapSeamPath[state.meshWrapSeamPath.length - 1] === vertexIndex) return state;
    return { meshWrapSeamPath: [...state.meshWrapSeamPath, vertexIndex], meshWrapUnwrapDirty: true };
  }),

  startDraggingMeshWrapSeamPoint: index => set({ meshWrapDraggingSeamIndex: index }),

  updateDraggingMeshWrapSeamPoint: vertexIndex => set(state => {
    const index = state.meshWrapDraggingSeamIndex;
    if (index === null) return state;
    // Ignore a retarget onto the SAME vertex an adjacent point already occupies -- a degenerate
    // zero-length edge, same guard `addMeshWrapSeamPoint` applies for a fresh click.
    const path = state.meshWrapSeamPath;
    if (path[index - 1] === vertexIndex || path[index + 1] === vertexIndex || path[index] === vertexIndex) return state;
    const next = [...path];
    next[index] = vertexIndex;
    return { meshWrapSeamPath: next, meshWrapUnwrapDirty: true };
  }),

  stopDraggingMeshWrapSeamPoint: () => set({ meshWrapDraggingSeamIndex: null }),

  setMeshWrapPainting: active => set({ meshWrapPainting: active }),
  setMeshWrapPaintBrushValue: value => set({ meshWrapPaintBrushValue: value }),
  setMeshWrapPaintBrushRadius: radius => set({ meshWrapPaintBrushRadius: radius }),
  setMeshWrapPaintBrushDown: down => set({ meshWrapPaintBrushDown: down }),

  paintMeshWrapVertices: vertexIndices => set(state => {
    if (vertexIndices.length === 0) return state;
    const next = { ...state.meshWrapPaintedWeights };
    for (const idx of vertexIndices) next[idx] = state.meshWrapPaintBrushValue;
    return { meshWrapPaintedWeights: next, meshWrapUnwrapDirty: true };
  }),

  clearMeshWrapPaintedWeights: () => set({ meshWrapPaintedWeights: {}, meshWrapUnwrapDirty: true }),

  initMeshWrapMlsGrid: (gridSize, bounds) => {
    const grid: { original: [number, number]; current: [number, number] }[] = [];
    for (let i = 0; i < gridSize; i++) {
      for (let j = 0; j < gridSize; j++) {
        const u = bounds.uMin + (i / (gridSize - 1)) * (bounds.uMax - bounds.uMin);
        const v = bounds.vMin + (j / (gridSize - 1)) * (bounds.vMax - bounds.vMin);
        grid.push({ original: [u, v], current: [u, v] });
      }
    }
    set({ meshWrapMlsGrid: grid, meshWrapMlsEnabled: true });
  },

  dragMeshWrapMlsPoint: (index, current) => set(state => {
    if (!state.meshWrapMlsGrid) return state;
    const next = [...state.meshWrapMlsGrid];
    next[index] = { ...next[index], current };
    return { meshWrapMlsGrid: next };
  }),

  resetMeshWrapMlsPoint: index => set(state => {
    if (!state.meshWrapMlsGrid) return state;
    const next = [...state.meshWrapMlsGrid];
    next[index] = { ...next[index], current: next[index].original };
    return { meshWrapMlsGrid: next };
  }),

  clearMeshWrapMlsGrid: () => set({ meshWrapMlsGrid: null, meshWrapMlsEnabled: false }),

  setMeshWrapMlsEnabled: enabled => set({ meshWrapMlsEnabled: enabled }),

  clearMeshWrapSeam: () => set({
    meshWrapSeamPath: [], meshWrapDraggingSeamIndex: null, meshWrapUnwrapped: null, meshWrapUnwrapDirty: true,
    meshWrapProjectResult: null, meshWrapWorldPoints: null,
  }),

  setMeshWrapCorrectAreaDistortion: enabled => set({ meshWrapCorrectAreaDistortion: enabled, meshWrapUnwrapDirty: true }),
  setMeshWrapFarFraction: value => set({ meshWrapFarFraction: value, meshWrapUnwrapDirty: true }),
  setMeshWrapAnchorStrength: value => set({ meshWrapAnchorStrength: value, meshWrapUnwrapDirty: true }),

  // Placement doesn't touch the unwrap (it's applied purely at pattern-point-generation time in
  // the panel, after the mesh's own UV space already exists) -- no dirty flag needed, just re-click
  // Preview to see the update, same as changing which pattern layer is picked already works.
  setMeshWrapPlacement: patch => set(state => ({
    meshWrapPlacementOffsetU: patch.offsetU ?? state.meshWrapPlacementOffsetU,
    meshWrapPlacementOffsetV: patch.offsetV ?? state.meshWrapPlacementOffsetV,
    meshWrapPlacementScale: patch.scale ?? state.meshWrapPlacementScale,
    meshWrapPlacementRotationDeg: patch.rotationDeg ?? state.meshWrapPlacementRotationDeg,
  })),

  resetMeshWrapPlacement: () => set({
    meshWrapPlacementOffsetU: 0, meshWrapPlacementOffsetV: 0, meshWrapPlacementScale: 1, meshWrapPlacementRotationDeg: 0,
  }),

  requestMeshWrapUnwrap: () => set(state => ({
    meshWrapUnwrapRequestId: state.meshWrapUnwrapRequestId + 1,
    meshWrapUnwrapping: true,
    meshWrapSeamPicking: false,
    meshWrapUnwrapped: null,
    meshWrapProjectResult: null,
    meshWrapWorldPoints: null,
    meshWrapError: null,
  })),

  resolveMeshWrapUnwrap: (result, error) => set({
    meshWrapUnwrapping: false,
    meshWrapUnwrapped: result,
    meshWrapUnwrapDirty: !result,
    meshWrapError: error ?? null,
  }),

  requestMeshWrapProject: (patternPoints, meta) => set(state => ({
    meshWrapProjectRequestId: state.meshWrapProjectRequestId + 1,
    meshWrapProjectPayload: { patternPoints, ringLengths: meta?.ringLengths, gridResolution: meta?.gridResolution },
    meshWrapProjecting: true,
    meshWrapError: null,
  })),

  resolveMeshWrapProject: (result, error) => set(state => ({
    meshWrapProjecting: false,
    // Echo the request's own ringLengths/gridResolution through onto the result --
    // `resolveMeshWrapProject` only ever gets called from the handler consuming
    // `meshWrapProjectPayload` above, so it's always the metadata belonging to the request that
    // just resolved.
    meshWrapProjectResult: result
      ? { ...result, ringLengths: state.meshWrapProjectPayload?.ringLengths, gridResolution: state.meshWrapProjectPayload?.gridResolution }
      : result,
    meshWrapError: error ?? null,
  })),

  clearMeshWrapPreview: () => set({ meshWrapProjectResult: null, meshWrapWorldPoints: null }),

  computeMeshWrapWorldPoints: (patternPoints, meta) => set(state => {
    const mesh = state.meshWrapUnwrapped;
    if (!mesh) {
      return { meshWrapWorldPoints: null, meshWrapError: 'No unwrapped mesh to sample -- run unwrap first.' };
    }
    const result = sampleMeshAtUv(mesh.vertices, mesh.faces, mesh.uv, patternPoints);
    return {
      meshWrapWorldPoints: { ...result, ringLengths: meta?.ringLengths, gridResolution: meta?.gridResolution, uvPoints: patternPoints },
      meshWrapError: null,
    };
  }),

  switchMeshWrapSession: objectIds => set(state => {
    const newKey = meshWrapSessionKey(objectIds);
    const oldKey = meshWrapSessionKey(state.meshWrapTargetIds);
    if (newKey === oldKey) return state;

    const cache = { ...state.meshWrapSessionCache };
    // Save the OUTGOING session's progress -- only meaningful once something real has happened
    // (a bare, never-merged selection has nothing worth remembering).
    if (oldKey && state.meshWrapMergedMesh) {
      cache[oldKey] = {
        mergedMesh: state.meshWrapMergedMesh,
        seamPath: state.meshWrapSeamPath,
        correctAreaDistortion: state.meshWrapCorrectAreaDistortion,
        farFraction: state.meshWrapFarFraction,
        anchorStrength: state.meshWrapAnchorStrength,
        unwrapped: state.meshWrapUnwrapped,
        unwrapDirty: state.meshWrapUnwrapDirty,
        projectResult: state.meshWrapProjectResult,
        worldPoints: state.meshWrapWorldPoints,
        cameraPosition: state.meshWrapCameraPosition,
        cameraDirection: state.meshWrapCameraDirection,
        placementOffsetU: state.meshWrapPlacementOffsetU,
        placementOffsetV: state.meshWrapPlacementOffsetV,
        placementScale: state.meshWrapPlacementScale,
        placementRotationDeg: state.meshWrapPlacementRotationDeg,
        paintedWeights: state.meshWrapPaintedWeights,
        paintBrushRadius: state.meshWrapPaintBrushRadius,
        mlsGrid: state.meshWrapMlsGrid,
        mlsEnabled: state.meshWrapMlsEnabled,
        sourceTransformFingerprint: meshWrapTransformFingerprint(state.objects, state.meshWrapTargetIds),
      };
    }

    // A cache hit whose source object(s) have since moved/rescaled is WORSE than no cache at all --
    // it would silently restore geometry baked from a transform that no longer matches reality
    // (the exact bug this fingerprint exists to catch). Discard it rather than trust it.
    const currentFingerprint = meshWrapTransformFingerprint(state.objects, objectIds);
    let restored: MeshWrapSessionSnapshot | undefined = cache[newKey];
    if (restored && restored.sourceTransformFingerprint !== currentFingerprint) {
      delete cache[newKey];
      restored = undefined;
    }
    return {
      meshWrapSessionCache: cache,
      meshWrapTargetIds: objectIds,
      // Request-id counters/payloads are deliberately left untouched (still global/monotonic --
      // restoring an OLDER value here would break the handler's `requestId === lastHandled.current`
      // no-op check, which only guards against exact repeats, not going backwards). Loading flags
      // always reset to false -- a switch itself is never "in flight."
      meshWrapMerging: false,
      meshWrapUnwrapping: false,
      meshWrapProjecting: false,
      meshWrapMaterializing: false,
      meshWrapMaterializeResult: null,
      meshWrapSeamPicking: false,
      meshWrapDraggingSeamIndex: null,
      meshWrapMergedMesh: restored?.mergedMesh ?? null,
      meshWrapSeamPath: restored?.seamPath ?? [],
      meshWrapCorrectAreaDistortion: restored?.correctAreaDistortion ?? true,
      meshWrapFarFraction: restored?.farFraction ?? 0.5,
      meshWrapAnchorStrength: restored?.anchorStrength ?? 10.0,
      meshWrapUnwrapped: restored?.unwrapped ?? null,
      meshWrapUnwrapDirty: restored?.unwrapDirty ?? true,
      meshWrapProjectResult: restored?.projectResult ?? null,
      meshWrapWorldPoints: restored?.worldPoints ?? null,
      meshWrapCameraPosition: restored?.cameraPosition ?? null,
      meshWrapCameraDirection: restored?.cameraDirection ?? null,
      meshWrapPlacementOffsetU: restored?.placementOffsetU ?? 0,
      meshWrapPlacementOffsetV: restored?.placementOffsetV ?? 0,
      meshWrapPlacementScale: restored?.placementScale ?? 1,
      meshWrapPlacementRotationDeg: restored?.placementRotationDeg ?? 0,
      meshWrapPainting: false,
      meshWrapPaintedWeights: restored?.paintedWeights ?? {},
      meshWrapPaintBrushRadius: restored?.paintBrushRadius ?? state.meshWrapPaintBrushRadius,
      meshWrapMlsGrid: restored?.mlsGrid ?? null,
      meshWrapMlsEnabled: restored?.mlsEnabled ?? false,
      meshWrapError: null,
    };
  }),

  requestMeshWrapMaterialize: outputLayerId => set(state => ({
    meshWrapMaterializeRequestId: state.meshWrapMaterializeRequestId + 1,
    meshWrapMaterializePayload: { outputLayerId },
    meshWrapMaterializing: true,
    meshWrapMaterializeResult: null,
  })),

  resolveMeshWrapMaterialize: result => set({ meshWrapMaterializing: false, meshWrapMaterializeResult: result }),

  requestCaptureMeshWrapCamera: () => set(state => ({ meshWrapCaptureCameraRequestId: state.meshWrapCaptureCameraRequestId + 1 })),

  captureMeshWrapCamera: (position, direction) => set({ meshWrapCameraPosition: position, meshWrapCameraDirection: direction }),

  requestGoToMeshWrapCamera: () => {
    const { meshWrapCameraPosition: position, meshWrapCameraDirection: direction } = get();
    if (!position || !direction) return;
    // Same "any positive distance works, only the direction matters to OrbitControls" convention
    // as `requestGoToHeightFieldViewpoint`.
    const target: Vec3 = [position[0] + direction[0] * 10, position[1] + direction[1] * 10, position[2] + direction[2] * 10];
    set(state => ({
      goToBookmarkRequestId: state.goToBookmarkRequestId + 1,
      goToBookmarkPayload: { position, target },
    }));
  },

  // "Start over" must actually forget, not just clear the visible fields -- otherwise the next
  // time this exact object-set gets deselected then reselected, `switchMeshWrapSession` would
  // silently restore the stale pre-reset progress from the cache. Drops that cache entry too.
  resetMeshWrap: () => set(state => {
    const key = meshWrapSessionKey(state.meshWrapTargetIds);
    const cache = { ...state.meshWrapSessionCache };
    delete cache[key];
    return {
    meshWrapSessionCache: cache,
    meshWrapTargetIds: [],
    meshWrapMergePayload: null,
    meshWrapMerging: false,
    meshWrapMergedMesh: null,
    meshWrapSeamPicking: false,
    meshWrapSeamPath: [],
    meshWrapDraggingSeamIndex: null,
    meshWrapPaintedWeights: {},
    meshWrapPainting: false,
    meshWrapMlsGrid: null,
    meshWrapMlsEnabled: false,
    meshWrapUnwrapping: false,
    meshWrapUnwrapped: null,
    meshWrapUnwrapDirty: true,
    meshWrapProjectPayload: null,
    meshWrapProjecting: false,
    meshWrapProjectResult: null,
    meshWrapWorldPoints: null,
    meshWrapCameraPosition: null,
    meshWrapCameraDirection: null,
    meshWrapPlacementOffsetU: 0,
    meshWrapPlacementOffsetV: 0,
    meshWrapPlacementScale: 1,
    meshWrapPlacementRotationDeg: 0,
    meshWrapMaterializePayload: null,
    meshWrapMaterializing: false,
    meshWrapMaterializeResult: null,
    meshWrapError: null,
    };
  }),
});

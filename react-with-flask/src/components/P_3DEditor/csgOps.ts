import * as THREE from 'three';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import type { CsgGeometryData, CsgOperation } from './types';
import { meshToWorldSpaceArrays } from './meshWorldSpace';

const OPERATION_MAP = { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION };

/** Runs a boolean op between two live meshes already in the scene (their current `matrixWorld`,
 *  whatever their transform/nesting) and returns the result as a plain, JSON-serializable
 *  geometry snapshot -- see `CsgGeometryData`'s doc comment for why. `meshA`/`meshB` must have
 *  up-to-date world matrices (call `updateMatrixWorld()` on the scene root before this if in
 *  doubt; React Three Fiber keeps this current every frame during normal rendering).
 *
 *  Two real bugs caught live here (confirmed with a direct reproduction against the installed
 *  library before fixing, not just from reading its source) -- both from a standalone `Brush`
 *  (never added to a scene, so nothing else ever calls `updateMatrixWorld()` on it for us):
 *  1. Setting `brush.matrix` directly does NOT update `brush.matrixWorld` -- that only happens
 *     inside `updateMatrixWorld()`. Without calling it here, `three-bvh-csg`'s own operations
 *     (which read `matrixWorld` directly) treated BOTH inputs as sitting at the identity transform
 *     the entire time -- not just losing the SECOND object's scale, but silently ignoring BOTH
 *     objects' actual position/rotation/scale for the whole boolean computation. Confirmed: without
 *     this fix, unioning a box at (2,0,0) scaled 2x with a box at (2.5,0,0) scaled 3x produced a
 *     result sized as if neither had ever been moved or scaled at all.
 *  2. The evaluator's own result Brush carries its geometry in Brush A's LOCAL frame plus a
 *     `matrixWorld` (copied from Brush A) needed to bring it back to true world space -- confirmed
 *     live that extracting the raw geometry without applying `result.matrixWorld` is wrong
 *     whenever brush A itself has a non-identity transform (only happened to look right in the
 *     reported case because the first-selected object there was untouched/at identity). */
export function evaluateCsgOperation(meshA: THREE.Mesh, meshB: THREE.Mesh, operation: CsgOperation): CsgGeometryData {
  const brushA = new Brush(meshA.geometry);
  brushA.matrix.copy(meshA.matrixWorld);
  brushA.matrixAutoUpdate = false;
  brushA.updateMatrixWorld(true);

  const brushB = new Brush(meshB.geometry);
  brushB.matrix.copy(meshB.matrixWorld);
  brushB.matrixAutoUpdate = false;
  brushB.updateMatrixWorld(true);

  const evaluator = new Evaluator();
  const result = evaluator.evaluate(brushA, brushB, OPERATION_MAP[operation]);
  const geometry = result.geometry;

  const posAttr = geometry.getAttribute('position');
  const normalAttr = geometry.getAttribute('normal');
  const uvAttr = geometry.getAttribute('uv');
  const index = geometry.getIndex();

  // Bring the raw (Brush-A-local) geometry into true world space -- positions transform by the
  // matrix directly, normals by its inverse-transpose (the standard normal-matrix rule; using the
  // same matrix directly would be wrong under non-uniform scale, which is exactly the case that
  // exposed bug #1 above).
  const v = new THREE.Vector3();
  const position: number[] = new Array(posAttr.count * 3);
  for (let i = 0; i < posAttr.count; i++) {
    v.fromBufferAttribute(posAttr, i).applyMatrix4(result.matrixWorld);
    position[i * 3] = v.x; position[i * 3 + 1] = v.y; position[i * 3 + 2] = v.z;
  }

  let normal: number[] | undefined;
  if (normalAttr) {
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(result.matrixWorld);
    normal = new Array(normalAttr.count * 3);
    for (let i = 0; i < normalAttr.count; i++) {
      v.fromBufferAttribute(normalAttr, i).applyMatrix3(normalMatrix).normalize();
      normal[i * 3] = v.x; normal[i * 3 + 1] = v.y; normal[i * 3 + 2] = v.z;
    }
  }

  return {
    position,
    normal,
    uv: uvAttr ? Array.from(uvAttr.array) : undefined,
    index: index ? Array.from(index.array) : undefined,
  };
}

/** `three-bvh-csg`'s raw `evaluate()` output is not just occasionally imperfect -- its own
 *  triangle-clipping step routinely leaves behind near-duplicate/hairline-offset vertices and
 *  degenerate slivers right along the cut boundary (worse the more complex the inputs), which is
 *  exactly the class of defect `api/py_patterns/models/mesh_prep.py`'s `clean_mesh` already exists
 *  to repair (robust trimesh-based vertex welding + degenerate/duplicate-face removal + winding
 *  fix) for the mesh-wrap pipeline. Reusing it here, right after every boolean op, is the "restore
 *  an arbitrary shape to its clean version" fix -- rather than inventing a second, JS-side repair
 *  pass for the same class of problem. Normals/UVs are intentionally dropped: cleanup can add/drop/
 *  reorder vertices, so any per-vertex normal or UV computed before cleanup no longer lines up
 *  afterward -- `ObjectMesh.tsx`'s `CsgGeometry` already recomputes normals and reprojects UVs for
 *  a `CsgGeometryData` with neither present. Throws on failure (e.g. backend unreachable, or the
 *  result is genuinely not a single manifold piece) -- callers should fall back to the raw,
 *  uncleaned geometry rather than block the whole operation on this best-effort repair step. */
export interface CsgRepairOptions {
  /** Voxel count along the mesh's longest axis, only used if the raw result isn't watertight (see
   *  `repair_to_watertight`'s own doc comment) -- higher preserves more shape detail before
   *  smoothing/decimation, at real O(n^3) memory/time cost. Backend default: 96. */
  voxelResolution?: number;
  /** Taubin smoothing passes removing the voxel-grid "blocky" look; 0 keeps the raw voxel-stepped
   *  look. Backend default: 12. */
  smoothingIterations?: number;
  /** Final triangle count after decimation (only reached if a repair ran at all). Backend default:
   *  max(original face count, 500). */
  targetFaceCount?: number;
}

export async function cleanCsgGeometryData(data: CsgGeometryData, repairOptions?: CsgRepairOptions): Promise<CsgGeometryData> {
  const vertexCount = data.position.length / 3;
  const vertices: number[][] = new Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) {
    vertices[i] = [data.position[i * 3], data.position[i * 3 + 1], data.position[i * 3 + 2]];
  }
  const indexArray = data.index ?? Array.from({ length: vertexCount }, (_, i) => i);
  const faceCount = indexArray.length / 3;
  const faces: number[][] = new Array(faceCount);
  for (let i = 0; i < faceCount; i++) {
    faces[i] = [indexArray[i * 3], indexArray[i * 3 + 1], indexArray[i * 3 + 2]];
  }

  const res = await fetch('/api/mesh-pattern/merge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      meshes: [{ vertices, faces }],
      densify: false,
      repairVoxelResolution: repairOptions?.voxelResolution,
      repairSmoothingIterations: repairOptions?.smoothingIterations,
      repairTargetFaceCount: repairOptions?.targetFaceCount,
    }),
  });
  const responseData = await res.json();
  if (!res.ok) throw new Error(responseData.error ?? `Cleanup request failed (${res.status})`);

  const cleanedVertices: number[][] = responseData.vertices;
  const cleanedFaces: number[][] = responseData.faces;
  return {
    position: cleanedVertices.flat(),
    index: cleanedFaces.flat(),
  };
}

/** The primary way `BooleanOpsPanel`'s Union/Subtract/Intersect now compute a result -- via the
 *  backend's `/api/mesh-boolean` (`mesh_prep.boolean_op`, `trimesh.boolean` preferring the
 *  `manifold3d` engine) instead of client-side `three-bvh-csg`. Real reason for the swap, not a
 *  style preference: `evaluateCsgOperation` above was confirmed live (direct Node.js reproduction
 *  against the installed library) to come back non-watertight/broken for perfectly ordinary inputs
 *  (a sphere unioned with a rescaled box), a documented limitation of that library -- whereas the
 *  backend engine produces an EXACT, watertight result for the same case, with no lossy voxel-
 *  repair approximation needed at all (see `mesh_prep.boolean_op`'s own doc comment for the
 *  verified comparison). Normals/UVs are omitted from the result for the same reason as
 *  `cleanCsgGeometryData`: `ObjectMesh.tsx`'s `CsgGeometry` recomputes/reprojects both for any
 *  `CsgGeometryData` that doesn't carry them, and a real boolean op can't reuse the inputs' own
 *  per-vertex data 1:1 anyway (new vertices appear exactly on the cut). Throws on failure (network,
 *  or a genuinely degenerate result the backend's own `repair_to_watertight` fallback couldn't
 *  save) -- `CsgHandler.tsx` falls back to the old client-side path if this rejects, so a backend
 *  hiccup doesn't block the feature entirely. */
export async function evaluateCsgOperationViaBackend(meshA: THREE.Mesh, meshB: THREE.Mesh, operation: CsgOperation, repairOptions?: CsgRepairOptions): Promise<CsgGeometryData> {
  const worldA = meshToWorldSpaceArrays(meshA);
  const worldB = meshToWorldSpaceArrays(meshB);

  const res = await fetch('/api/mesh-boolean', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      meshA: worldA, meshB: worldB, operation,
      repairVoxelResolution: repairOptions?.voxelResolution,
      repairSmoothingIterations: repairOptions?.smoothingIterations,
      repairTargetFaceCount: repairOptions?.targetFaceCount,
    }),
  });
  const responseData = await res.json();
  if (!res.ok) throw new Error(responseData.error ?? `Boolean op request failed (${res.status})`);

  const resultVertices: number[][] = responseData.vertices;
  const resultFaces: number[][] = responseData.faces;
  return {
    position: resultVertices.flat(),
    index: resultFaces.flat(),
  };
}

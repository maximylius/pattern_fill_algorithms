import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { Object3D } from 'three';
import { useThree } from '@react-three/fiber';
import { useScene3DStore } from '../store/scene3DStore';
import { meshToWorldSpaceArrays } from '../meshWorldSpace';

interface MeshPatternWrapHandlerProps {
  objectRefs: Record<string, Object3D>;
  onOrbitEnabledChange: (enabled: boolean) => void;
}

/** Builds a vertex-adjacency map (with real edge lengths as weights) from a face list -- used to
 *  turn the user's clicked seam WAYPOINTS (arbitrary vertices, not necessarily mesh-edge-adjacent)
 *  into a real seam PATH where every consecutive pair genuinely is a mesh edge, which is what
 *  `mesh_uv.cut_seam` (and `/api/mesh-pattern/unwrap`) requires. */
function buildAdjacency(vertices: [number, number, number][], faces: [number, number, number][]): Map<number, Map<number, number>> {
  const adj = new Map<number, Map<number, number>>();
  const addEdge = (a: number, b: number) => {
    const dx = vertices[a][0] - vertices[b][0];
    const dy = vertices[a][1] - vertices[b][1];
    const dz = vertices[a][2] - vertices[b][2];
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!adj.has(a)) adj.set(a, new Map());
    if (!adj.has(b)) adj.set(b, new Map());
    adj.get(a)!.set(b, dist);
    adj.get(b)!.set(a, dist);
  };
  for (const [a, b, c] of faces) { addEdge(a, b); addEdge(b, c); addEdge(c, a); }
  return adj;
}

/** Plain Dijkstra over the mesh's own edge graph -- meshes in this pipeline's first-slice scope
 *  (single objects / small merged groups) are small enough that an array-based priority queue is
 *  plenty fast; no need for a heap here. */
function shortestPath(adj: Map<number, Map<number, number>>, from: number, to: number): number[] | null {
  const dist = new Map<number, number>([[from, 0]]);
  const prev = new Map<number, number>();
  const visited = new Set<number>();
  while (true) {
    let u = -1;
    let best = Infinity;
    for (const [node, d] of dist) {
      if (!visited.has(node) && d < best) { best = d; u = node; }
    }
    if (u === -1) return null; // unreachable
    if (u === to) break;
    visited.add(u);
    for (const [v, w] of adj.get(u) ?? []) {
      const alt = best + w;
      if (alt < (dist.get(v) ?? Infinity)) { dist.set(v, alt); prev.set(v, u); }
    }
  }
  const path = [to];
  let cur = to;
  while (cur !== from) {
    const p = prev.get(cur);
    if (p === undefined) return null;
    path.push(p);
    cur = p;
  }
  return path.reverse();
}

/** Expands the user's clicked seam waypoints into one full open path where every consecutive pair
 *  is a real mesh edge -- concatenates the shortest-path segment between each pair of consecutive
 *  waypoints, dropping the duplicate vertex at each segment boundary. */
function expandSeamWaypoints(
  vertices: [number, number, number][], faces: [number, number, number][], waypoints: number[],
): number[] {
  if (waypoints.length < 2) return waypoints;
  const adj = buildAdjacency(vertices, faces);
  const full: number[] = [waypoints[0]];
  for (let i = 0; i < waypoints.length - 1; i++) {
    const segment = shortestPath(adj, waypoints[i], waypoints[i + 1]);
    if (!segment) throw new Error(`No mesh-edge path found between the picked seam points ${waypoints[i]} and ${waypoints[i + 1]}.`);
    full.push(...segment.slice(1));
  }
  return full;
}

function collectMeshes(root: Object3D): THREE.Mesh[] {
  // `ObjectMesh.tsx` registers the ref directly ON the mesh itself for primitive/csg objects (not
  // a wrapping group) -- return it as-is rather than traversing, since a SELECTED primitive/csg
  // also has drei's `<Outlines>` mounted as a child `<group>` containing its own extra outline
  // `THREE.Mesh` (a real, if surprising, bug caught live: traversing would count that outline mesh
  // too, tripping "must resolve to exactly one mesh" on the very first selected primitive tried).
  if (root instanceof THREE.Mesh) return [root];
  const meshes: THREE.Mesh[] = [];
  root.traverse(child => { if (child instanceof THREE.Mesh) meshes.push(child); });
  return meshes;
}

/** Lives inside `<Canvas>` (needs live `objectRefs`' real `matrixWorld`s and, for project, the
 *  viewport's own live camera via `useThree`) -- the store only holds plain data. Same
 *  "counter-driven request consumed by an in-Canvas handler" pattern as `CsgHandler`, but three
 *  independent counters (merge/unwrap/project) since those stages fire at different times -- see
 *  `scene3DStore.ts`'s own doc comment on the mesh-wrap state block. */
export default function MeshPatternWrapHandler({ objectRefs, onOrbitEnabledChange }: MeshPatternWrapHandlerProps) {
  const camera = useThree(s => s.camera);

  const mergeRequestId = useScene3DStore(s => s.meshWrapMergeRequestId);
  const mergePayload = useScene3DStore(s => s.meshWrapMergePayload);
  const resolveMeshWrapMerge = useScene3DStore(s => s.resolveMeshWrapMerge);
  const lastMergeHandled = useRef(0);

  const unwrapRequestId = useScene3DStore(s => s.meshWrapUnwrapRequestId);
  const mergedMesh = useScene3DStore(s => s.meshWrapMergedMesh);
  const seamPath = useScene3DStore(s => s.meshWrapSeamPath);
  const correctAreaDistortion = useScene3DStore(s => s.meshWrapCorrectAreaDistortion);
  const farFraction = useScene3DStore(s => s.meshWrapFarFraction);
  const anchorStrength = useScene3DStore(s => s.meshWrapAnchorStrength);
  const paintedWeights = useScene3DStore(s => s.meshWrapPaintedWeights);
  const resolveMeshWrapUnwrap = useScene3DStore(s => s.resolveMeshWrapUnwrap);
  const lastUnwrapHandled = useRef(0);

  // Paint-brush stroke lifecycle: disable orbit controls while a stroke is active (same reasoning
  // as `MeshWrapSeamIndicators`' own drag handling -- R3F's `stopPropagation` doesn't reach
  // OrbitControls' native DOM listeners), and end the stroke on a global pointerup wherever it
  // happens to land, not just over the mesh.
  const paintBrushDown = useScene3DStore(s => s.meshWrapPaintBrushDown);
  const setMeshWrapPaintBrushDown = useScene3DStore(s => s.setMeshWrapPaintBrushDown);
  useEffect(() => {
    if (!paintBrushDown) return;
    onOrbitEnabledChange(false);
    const handlePointerUp = () => { setMeshWrapPaintBrushDown(false); onOrbitEnabledChange(true); };
    window.addEventListener('pointerup', handlePointerUp);
    return () => window.removeEventListener('pointerup', handlePointerUp);
  }, [paintBrushDown, setMeshWrapPaintBrushDown, onOrbitEnabledChange]);

  const projectRequestId = useScene3DStore(s => s.meshWrapProjectRequestId);
  const projectPayload = useScene3DStore(s => s.meshWrapProjectPayload);
  const unwrapped = useScene3DStore(s => s.meshWrapUnwrapped);
  const storedCameraPosition = useScene3DStore(s => s.meshWrapCameraPosition);
  const storedCameraDirection = useScene3DStore(s => s.meshWrapCameraDirection);
  const resolveMeshWrapProject = useScene3DStore(s => s.resolveMeshWrapProject);
  const lastProjectHandled = useRef(0);

  const captureCameraRequestId = useScene3DStore(s => s.meshWrapCaptureCameraRequestId);
  const captureMeshWrapCamera = useScene3DStore(s => s.captureMeshWrapCamera);
  const lastCaptureCameraHandled = useRef(0);

  useEffect(() => {
    if (captureCameraRequestId === lastCaptureCameraHandled.current || captureCameraRequestId === 0) return;
    lastCaptureCameraHandled.current = captureCameraRequestId;
    const forward = new THREE.Vector3();
    camera.getWorldDirection(forward);
    captureMeshWrapCamera([camera.position.x, camera.position.y, camera.position.z], [forward.x, forward.y, forward.z]);
  }, [captureCameraRequestId, camera, captureMeshWrapCamera]);

  useEffect(() => {
    if (mergeRequestId === lastMergeHandled.current || !mergePayload) return;
    lastMergeHandled.current = mergeRequestId;

    (async () => {
      try {
        const meshSpecs = mergePayload.objectIds.map(id => {
          const root = objectRefs[id];
          if (!root) throw new Error(`Object ${id} not found in the live scene.`);
          const meshes = collectMeshes(root);
          if (meshes.length !== 1) {
            throw new Error('Each selected object must resolve to exactly one mesh (imported glTF groups and empty groups are not supported yet).');
          }
          return meshToWorldSpaceArrays(meshes[0]);
        });

        const res = await fetch('/api/mesh-pattern/merge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ meshes: meshSpecs }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
        resolveMeshWrapMerge({ vertices: data.vertices, faces: data.faces, hasBoundary: data.hasBoundary });
      } catch (err) {
        resolveMeshWrapMerge(null, err instanceof Error ? err.message : String(err));
      }
    })();
  }, [mergeRequestId, mergePayload, objectRefs, resolveMeshWrapMerge]);

  useEffect(() => {
    if (unwrapRequestId === lastUnwrapHandled.current || unwrapRequestId === 0) return;
    lastUnwrapHandled.current = unwrapRequestId;
    if (!mergedMesh) {
      resolveMeshWrapUnwrap(null, 'No merged mesh to unwrap -- run merge first.');
      return;
    }

    (async () => {
      try {
        const expandedSeamPath = mergedMesh.hasBoundary
          ? null
          : expandSeamWaypoints(mergedMesh.vertices, mergedMesh.faces, seamPath);
        const res = await fetch('/api/mesh-pattern/unwrap', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vertices: mergedMesh.vertices,
            faces: mergedMesh.faces,
            seamPath: expandedSeamPath,
            correctAreaDistortion,
            farFraction,
            anchorStrength,
            paintedWeights,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
        resolveMeshWrapUnwrap({ vertices: data.vertices, faces: data.faces, uv: data.uv });
      } catch (err) {
        resolveMeshWrapUnwrap(null, err instanceof Error ? err.message : String(err));
      }
    })();
  }, [unwrapRequestId, mergedMesh, seamPath, correctAreaDistortion, farFraction, anchorStrength, paintedWeights, resolveMeshWrapUnwrap]);

  useEffect(() => {
    if (projectRequestId === lastProjectHandled.current || !projectPayload) return;
    lastProjectHandled.current = projectRequestId;
    if (!unwrapped) {
      resolveMeshWrapProject(null, 'No unwrapped mesh to project onto -- run unwrap first.');
      return;
    }

    (async () => {
      try {
        // A dedicated captured camera (see `requestCaptureMeshWrapCamera`'s doc comment) takes
        // priority -- the whole point is a STABLE, reproducible viewpoint that doesn't silently
        // change just because you orbited elsewhere since capturing it. Falls back to the live
        // camera at click-time when none has been captured yet (this preview's original behavior).
        let cameraPosition: [number, number, number];
        let cameraDirection: [number, number, number];
        if (storedCameraPosition && storedCameraDirection) {
          cameraPosition = storedCameraPosition;
          cameraDirection = storedCameraDirection;
        } else {
          cameraPosition = [camera.position.x, camera.position.y, camera.position.z];
          const forward = new THREE.Vector3();
          camera.getWorldDirection(forward);
          cameraDirection = [forward.x, forward.y, forward.z];
        }

        const res = await fetch('/api/mesh-pattern/project', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vertices: unwrapped.vertices,
            faces: unwrapped.faces,
            uv: unwrapped.uv,
            patternPoints: projectPayload.patternPoints,
            cameraPosition,
            cameraDirection,
            requireConvex: false,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
        resolveMeshWrapProject({
          screenPoints: data.screenPoints,
          valid: data.valid,
          visibleFaces: data.visibleFaces,
          faceIndices: data.faceIndices,
        });
      } catch (err) {
        resolveMeshWrapProject(null, err instanceof Error ? err.message : String(err));
      }
    })();
  }, [projectRequestId, projectPayload, unwrapped, camera, storedCameraPosition, storedCameraDirection, resolveMeshWrapProject]);

  return null;
}

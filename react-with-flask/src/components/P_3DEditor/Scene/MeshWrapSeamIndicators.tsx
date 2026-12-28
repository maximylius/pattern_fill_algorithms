import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { useScene3DStore } from '../store/scene3DStore';

const MARKER_RADIUS = 0.06;
const DRAG_MARKER_RADIUS = 0.09; // slightly larger hit target/visual while actively dragging
const START_COLOR = '#2ecc71'; // green -- first click
const END_COLOR = '#e74c3c'; // red -- most recent click
const MID_COLOR = '#f39c12'; // orange -- everything in between

interface MeshWrapSeamIndicatorsProps {
  onOrbitEnabledChange: (enabled: boolean) => void;
}

/** Visual feedback for seam-point picking: a small sphere at each clicked waypoint (green = seam
 *  start, red = most recent/end, orange = anything picked in between) plus a straight guide line
 *  connecting them in click order. The guide line is a straight-line APPROXIMATION, not the real
 *  cut -- the actual seam is the shortest mesh-edge path between consecutive waypoints, only
 *  computed at Unwrap time (`MeshPatternWrapHandler`'s `expandSeamWaypoints`); this is just "where
 *  did I click," not a preview of the exact cut. Lives inside `<Canvas>` since it needs the merged
 *  mesh's own world-space vertex positions (already resolved by Stage 1's merge).
 *
 *  Each marker is also draggable -- pointer-down here starts the drag (`startDraggingMeshWrapSeamPoint`),
 *  `ObjectMesh.tsx`'s own pointer-move keeps retargeting it to the nearest vertex under the cursor
 *  as long as the drag is active, and a global `pointerup` (not a per-object handler -- the cursor
 *  may well end the drag off the mesh entirely) ends it. Orbit controls are explicitly disabled for
 *  the duration (same `onOrbitEnabledChange` convention `DecalGizmoBox`/`TransformGizmo` already
 *  use) -- react-three-fiber's `stopPropagation` only blocks OTHER R3F object handlers, not
 *  OrbitControls' own native DOM listeners, so without this an orbit-drag would fight the seam
 *  drag for the same mouse motion. */
export default function MeshWrapSeamIndicators({ onOrbitEnabledChange }: MeshWrapSeamIndicatorsProps) {
  const seamPath = useScene3DStore(s => s.meshWrapSeamPath);
  const mergedMesh = useScene3DStore(s => s.meshWrapMergedMesh);
  const seamPicking = useScene3DStore(s => s.meshWrapSeamPicking);
  const draggingIndex = useScene3DStore(s => s.meshWrapDraggingSeamIndex);
  const startDraggingMeshWrapSeamPoint = useScene3DStore(s => s.startDraggingMeshWrapSeamPoint);
  const stopDraggingMeshWrapSeamPoint = useScene3DStore(s => s.stopDraggingMeshWrapSeamPoint);

  useEffect(() => {
    if (draggingIndex === null) return;
    const handlePointerUp = () => {
      stopDraggingMeshWrapSeamPoint();
      onOrbitEnabledChange(true);
    };
    window.addEventListener('pointerup', handlePointerUp);
    return () => window.removeEventListener('pointerup', handlePointerUp);
  }, [draggingIndex, stopDraggingMeshWrapSeamPoint, onOrbitEnabledChange]);

  const points = useMemo(() => {
    if (!mergedMesh) return [];
    return seamPath.map(idx => mergedMesh.vertices[idx]).filter((v): v is [number, number, number] => !!v);
  }, [seamPath, mergedMesh]);

  // Built as a plain `THREE.Line` and rendered via `<primitive>` rather than JSX's `<line>` --
  // react-three-fiber's `line` intrinsic collides with the DOM/SVG `<line>` element's own TS types
  // in this project's setup, which `<primitive>` sidesteps entirely.
  const lineObject = useMemo(() => {
    if (points.length < 2) return null;
    const geo = new THREE.BufferGeometry();
    geo.setFromPoints(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
    const material = new THREE.LineBasicMaterial({ color: '#f39c12', depthTest: false });
    return new THREE.Line(geo, material);
  }, [points]);

  // Only show once there's something to show, or while actively picking (so the very first click
  // gets immediate feedback even before a second point exists).
  if (points.length === 0 && !seamPicking) return null;

  const handleMarkerPointerDown = (index: number) => (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    startDraggingMeshWrapSeamPoint(index);
    onOrbitEnabledChange(false);
  };

  return (
    <group renderOrder={999}>
      {points.map(([x, y, z], i) => (
        <mesh key={i} position={[x, y, z]} onPointerDown={handleMarkerPointerDown(i)}>
          <sphereGeometry args={[i === draggingIndex ? DRAG_MARKER_RADIUS : MARKER_RADIUS, 12, 12]} />
          <meshBasicMaterial
            color={i === 0 ? START_COLOR : i === points.length - 1 ? END_COLOR : MID_COLOR}
            depthTest={false}
            transparent
            opacity={i === draggingIndex ? 0.7 : 1}
          />
        </mesh>
      ))}
      {lineObject && <primitive object={lineObject} />}
    </group>
  );
}

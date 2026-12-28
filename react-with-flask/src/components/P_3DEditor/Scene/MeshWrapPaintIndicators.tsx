import * as THREE from 'three';
import { useScene3DStore } from '../store/scene3DStore';

const MARKER_RADIUS = 0.05;
// weight 0 (free -- let it stretch) = warm orange, weight 1 (pinned -- hold true size) = cool teal.
const FREE_COLOR = new THREE.Color('#e67e22');
const PINNED_COLOR = new THREE.Color('#16a085');

/** Visual feedback for `meshWrapPaintedWeights` -- a small colored dot at every painted vertex,
 *  color interpolated between "free" (orange) and "pinned to true size" (teal) by its own weight.
 *  Same "lives inside `<Canvas>` for the merged mesh's own world-space vertex positions" reasoning
 *  as `MeshWrapSeamIndicators`. Also shows a translucent sphere at the current brush size/position
 *  isn't attempted here (would need live cursor raycast tracking outside of a pointer event) --
 *  the painted dots themselves are the feedback. */
export default function MeshWrapPaintIndicators() {
  const paintedWeights = useScene3DStore(s => s.meshWrapPaintedWeights);
  const mergedMesh = useScene3DStore(s => s.meshWrapMergedMesh);
  const painting = useScene3DStore(s => s.meshWrapPainting);

  const entries = Object.entries(paintedWeights);
  if (entries.length === 0 && !painting) return null;
  if (!mergedMesh) return null;

  return (
    <group renderOrder={999}>
      {entries.map(([idxStr, weight]) => {
        const idx = Number(idxStr);
        const v = mergedMesh.vertices[idx];
        if (!v) return null;
        const color = FREE_COLOR.clone().lerp(PINNED_COLOR, weight);
        return (
          <mesh key={idx} position={v}>
            <sphereGeometry args={[MARKER_RADIUS, 8, 8]} />
            <meshBasicMaterial color={color} depthTest={false} transparent opacity={0.85} />
          </mesh>
        );
      })}
    </group>
  );
}

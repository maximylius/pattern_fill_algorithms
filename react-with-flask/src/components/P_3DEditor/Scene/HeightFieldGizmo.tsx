import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useScene3DStore } from '../store/scene3DStore';
import TransformGizmo from './TransformGizmo';

/** How far in front of the position handle the "aim" handle sits, purely for the gizmo's own
 *  visual/interaction geometry -- has no effect on the actual capture (only the NORMALIZED
 *  direction derived from position->aim matters, not this distance). Picked short enough to stay
 *  close to the position handle (easy to grab, doesn't clutter a small scene) but far enough to
 *  give a stable, easy-to-see aiming line. Shortened (direct catch: "the arrow shall be shorter")
 *  from an earlier 3. */
const AIM_HANDLE_DISTANCE = 1.2;
const AIM_CONE_RADIUS = 0.12;
const AIM_CONE_HEIGHT = 0.3;

/** Direct ask ("the viewpoint: it should be visible as a camera in the 3d scene... interactive.
 *  only show selected height fields"): a `HeightFieldCapture` isn't a `SceneObject` (see its own
 *  doc comment) so it has no `objectRefs` slot / no generic `TransformGizmo` target the way an
 *  ordinary object does -- this is its own small, self-contained gizmo, shown only while its own
 *  height field is selected (`selectedHeightFieldId`), same "only the selected one, not every one
 *  at once" scoping `CameraBookmarkIndicators.tsx` deliberately does NOT do (bookmarks show ALL of
 *  them always) -- a scene could accumulate several capture recipes, and only one is being
 *  actively edited at a time.
 *
 *  Aimed via a draggable TARGET point (`position + direction * AIM_HANDLE_DISTANCE`), not a
 *  rotation handle -- same "point it at this thing" convention `SceneProjector.targetPosition`
 *  already established in this app for exactly the same "position + look direction, no roll"
 *  shape of problem (see that field's own doc comment). Dragging the ORANGE handle moves the whole
 *  capture (both position and, since the aim handle is drawn relative to it, effectively the aim
 *  point together); dragging the BLUE handle only changes `direction` (re-normalized from the new
 *  handle position), leaving `position` untouched. The blue handle is a literal arrowhead cone
 *  (not a sphere) rotated to point along `direction` -- direct follow-up ("maybe the blue handle
 *  could be an arrow then?") after a sphere read ambiguously, easy to mistake for a second capture
 *  location rather than a pure aiming control. The capture RAYS originate across the orange
 *  wireframe box's own plane and travel toward/through wherever the arrow points, hitting whatever
 *  real geometry is actually there (at whatever distance that truly is) -- the arrow's own fixed
 *  `AIM_HANDLE_DISTANCE` is not where anything gets captured, it's purely a grabbable point far
 *  enough out to drag comfortably.
 *
 *  The wireframe box is a plain visual reference for the orthographic capture frustum (sized by
 *  `frustumHalfSize`, oriented to face `direction`) -- not itself interactive; resizing it is done
 *  via the existing numeric "Frustum half-size" field in `HeightFieldPanel.tsx`, not by dragging a
 *  face here (a resize handle on a rotated box is real added complexity for a rarely-touched
 *  number, not worth it for this pass). */
export default function HeightFieldGizmo({ onOrbitEnabledChange }: { onOrbitEnabledChange: (enabled: boolean) => void }) {
  const heightFields = useScene3DStore(s => s.heightFields);
  const selectedHeightFieldId = useScene3DStore(s => s.selectedHeightFieldId);
  const updateHeightFieldViewpoint = useScene3DStore(s => s.updateHeightFieldViewpoint);
  const commitHistory = useScene3DStore(s => s.commitHistory);

  const positionHandleRef = useRef<THREE.Mesh>(null);
  const aimHandleRef = useRef<THREE.Mesh>(null);

  const selected = heightFields.find(f => f.id === selectedHeightFieldId);

  const aimPosition = useMemo(() => {
    if (!selected) return new THREE.Vector3();
    const dir = new THREE.Vector3(...selected.viewpoint.direction).normalize();
    return new THREE.Vector3(...selected.viewpoint.position).addScaledVector(dir, AIM_HANDLE_DISTANCE);
  }, [selected]);

  // Direct follow-up ("so maybe the blue handle could be an arrow then?" -- a plain sphere didn't
  // read as "this is a direction," easy to mistake for a second capture location rather than a
  // pure aiming control): a cone's apex, by default, points along local +Y -- rotating that to
  // align with the actual `direction` vector makes the handle itself visually BE an arrowhead
  // pointing the way rays actually travel, no separate arrow-helper object needed.
  const aimQuaternion = useMemo(() => {
    if (!selected) return new THREE.Quaternion();
    const dir = new THREE.Vector3(...selected.viewpoint.direction).normalize();
    return new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  }, [selected]);

  // BUG FIX (direct catch: "the arrow tip of the orthogonal projection: its just a tip of the
  // arrow - the base is missing"): three.js's `ConeGeometry` is centered on its own local origin
  // by default (half the height above, half below) -- rendering it AT `aimPosition` (where the
  // connecting line ends) put HALF the cone behind that point, overlapping/merging into the line
  // itself, leaving only the far half (the pointed tip) visually distinct as an arrowhead.
  // Pre-translating the geometry's own local vertices (BEFORE this mesh's `quaternion`/`position`
  // are applied) moves its BASE to the local origin instead -- so the whole cone now sits fully
  // forward of `aimPosition`, base flush against where the line ends, tip extending further out:
  // a real arrowhead, not a shape straddling the line's endpoint.
  const aimConeGeometry = useMemo(() => {
    const geo = new THREE.ConeGeometry(AIM_CONE_RADIUS, AIM_CONE_HEIGHT, 16);
    geo.translate(0, AIM_CONE_HEIGHT / 2, 0);
    return geo;
  }, []);

  const isPerspective = selected?.viewpoint.projectionMode === 'perspective';

  const frustumBoxProps = useMemo(() => {
    if (!selected || isPerspective) return null;
    const dir = new THREE.Vector3(...selected.viewpoint.direction).normalize();
    const pos = new THREE.Vector3(...selected.viewpoint.position);
    const size = selected.viewpoint.frustumHalfSize * 2;
    // A thin box centered on the viewpoint's own plane, oriented so its "depth" axis (local Z)
    // points along `direction` -- a flat visual reference for where the orthographic capture
    // plane sits and how wide it is, not a true rendered frustum volume (which would need to
    // extend indefinitely along `direction`, unhelpful to actually look at).
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    return { position: pos, quaternion, size };
  }, [selected, isPerspective]);

  // Direct ask ("why not both"): a real angular wireframe cone for the perspective capture mode,
  // apex at `position` widening along `direction` -- unlike the orthographic box (a flat plane
  // reference, since parallel rays never converge), this genuinely shows the diverging capture
  // volume, which is exactly WHY perspective mode has the edge-distortion tradeoff its own panel
  // copy warns about. Reaches to `maxDistance` when set (the floor), otherwise a fixed fallback
  // reach (there's no natural "how far" for an unbounded perspective capture to visualize).
  const perspectiveConeProps = useMemo(() => {
    if (!selected || !isPerspective) return null;
    const dir = new THREE.Vector3(...selected.viewpoint.direction).normalize();
    const pos = new THREE.Vector3(...selected.viewpoint.position);
    const reach = selected.viewpoint.maxDistance && selected.viewpoint.maxDistance > 0
      ? selected.viewpoint.maxDistance
      : selected.viewpoint.frustumHalfSize * 4;
    const fovRad = ((selected.viewpoint.fovDegrees ?? 60) * Math.PI) / 180;
    const radius = reach * Math.tan(fovRad / 2);
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    return { position: pos, quaternion, height: reach, radius };
  }, [selected, isPerspective]);

  const perspectiveConeGeometry = useMemo(() => {
    if (!perspectiveConeProps) return null;
    const geo = new THREE.ConeGeometry(perspectiveConeProps.radius, perspectiveConeProps.height, 24, 1, true);
    // Same apex-at-origin translation as the aim arrow -- the cone's APEX (not its center) should
    // sit at `position`, widening forward from there, not straddling it.
    geo.translate(0, -perspectiveConeProps.height / 2, 0);
    return geo;
  }, [perspectiveConeProps]);

  // Direct ask: "the height field in the 3d shall also receive a floor: the maximum distance that
  // is captured... adjustable" -- a flat plane at exactly `maxDistance` along `direction`, same
  // visual treatment as the orthographic capture plane box, so it reads as "capture stops here."
  const floorPlaneProps = useMemo(() => {
    if (!selected || !selected.viewpoint.maxDistance || selected.viewpoint.maxDistance <= 0) return null;
    const dir = new THREE.Vector3(...selected.viewpoint.direction).normalize();
    const pos = new THREE.Vector3(...selected.viewpoint.position).addScaledVector(dir, selected.viewpoint.maxDistance);
    const size = isPerspective
      ? 2 * selected.viewpoint.maxDistance * Math.tan(((selected.viewpoint.fovDegrees ?? 60) * Math.PI) / 360)
      : selected.viewpoint.frustumHalfSize * 2;
    const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
    return { position: pos, quaternion, size };
  }, [selected, isPerspective]);

  if (!selected) return null;

  return (
    <>
      <mesh ref={positionHandleRef} position={selected.viewpoint.position}>
        <sphereGeometry args={[0.15, 16, 16]} />
        <meshBasicMaterial color="#ff9800" />
      </mesh>
      <mesh ref={aimHandleRef} position={aimPosition.toArray()} quaternion={aimQuaternion} geometry={aimConeGeometry}>
        <meshBasicMaterial color="#2196f3" />
      </mesh>
      <line>
        <bufferGeometry>
          <bufferAttribute
            attach="attributes-position"
            args={[new Float32Array([...selected.viewpoint.position, ...aimPosition.toArray()]), 3]}
          />
        </bufferGeometry>
        <lineBasicMaterial color="#2196f3" />
      </line>
      {frustumBoxProps && (
        <mesh position={frustumBoxProps.position} quaternion={frustumBoxProps.quaternion}>
          <boxGeometry args={[frustumBoxProps.size, frustumBoxProps.size, 0.05]} />
          <meshBasicMaterial color="#ff9800" wireframe transparent opacity={0.6} />
        </mesh>
      )}
      {perspectiveConeProps && perspectiveConeGeometry && (
        <mesh position={perspectiveConeProps.position} quaternion={perspectiveConeProps.quaternion} geometry={perspectiveConeGeometry}>
          <meshBasicMaterial color="#ff9800" wireframe transparent opacity={0.6} />
        </mesh>
      )}
      {floorPlaneProps && (
        <mesh position={floorPlaneProps.position} quaternion={floorPlaneProps.quaternion}>
          <planeGeometry args={[floorPlaneProps.size, floorPlaneProps.size]} />
          <meshBasicMaterial color="#e53935" wireframe transparent opacity={0.5} side={THREE.DoubleSide} />
        </mesh>
      )}

      {positionHandleRef.current && (
        <TransformGizmo
          target={positionHandleRef.current}
          mode="translate"
          onDragStart={commitHistory}
          onOrbitEnabledChange={onOrbitEnabledChange}
          onDragEnd={position => updateHeightFieldViewpoint(selected.id, { position })}
        />
      )}
      {aimHandleRef.current && (
        <TransformGizmo
          target={aimHandleRef.current}
          mode="translate"
          onDragStart={commitHistory}
          onOrbitEnabledChange={onOrbitEnabledChange}
          onDragEnd={newAimPosition => {
            const pos = new THREE.Vector3(...selected.viewpoint.position);
            const newDir = new THREE.Vector3(...newAimPosition).sub(pos);
            if (newDir.lengthSq() < 1e-6) return; // dragged onto the position handle itself -- ignore, keep the old direction
            newDir.normalize();
            updateHeightFieldViewpoint(selected.id, { direction: [newDir.x, newDir.y, newDir.z] });
          }}
        />
      )}
    </>
  );
}

import { useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { OrbitControls, Grid, Environment } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { MOUSE, type Object3D } from 'three';
import { useScene3DStore } from '../store/scene3DStore';
import SceneObjectTree from './SceneObjectTree';
import SceneLights from './SceneLights';
import TransformGizmo from './TransformGizmo';
import MultiTransformGizmo from './MultiTransformGizmo';
import CameraRig from './CameraRig';
import FocusHandler from './FocusHandler';
import ExportHandler from './ExportHandler';
import CsgHandler from './CsgHandler';
import CameraBookmarkHandler from './CameraBookmarkHandler';
import WarpHandler from './WarpHandler';
import type { Vec3 } from '../types';

export default function SceneCanvas() {
  const objects = useScene3DStore(s => s.objects);
  const lights = useScene3DStore(s => s.lights);
  const selectedObjectId = useScene3DStore(s => s.selectedObjectId);
  const selectedObjectIds = useScene3DStore(s => s.selectedObjectIds);
  const selectedLightId = useScene3DStore(s => s.selectedLightId);
  const transformMode = useScene3DStore(s => s.transformMode);
  const cameraPreset = useScene3DStore(s => s.cameraPreset);
  const focusRequestId = useScene3DStore(s => s.focusRequestId);
  const selectObject = useScene3DStore(s => s.selectObject);
  const selectLight = useScene3DStore(s => s.selectLight);
  const updateTransform = useScene3DStore(s => s.updateTransform);
  const updateLight = useScene3DStore(s => s.updateLight);
  const commitHistory = useScene3DStore(s => s.commitHistory);
  const snapEnabled = useScene3DStore(s => s.snapEnabled);
  const snapSize = useScene3DStore(s => s.snapSize);
  const wireframe = useScene3DStore(s => s.wireframe);
  const shadowQuality = useScene3DStore(s => s.shadowQuality);
  const environmentPreset = useScene3DStore(s => s.environmentPreset);
  const exportGltfRequestId = useScene3DStore(s => s.exportGltfRequestId);
  const exportScreenshotRequestId = useScene3DStore(s => s.exportScreenshotRequestId);
  const captureBookmarkRequestId = useScene3DStore(s => s.captureBookmarkRequestId);
  const goToBookmarkRequestId = useScene3DStore(s => s.goToBookmarkRequestId);
  const goToBookmarkPayload = useScene3DStore(s => s.goToBookmarkPayload);
  const panMode = useScene3DStore(s => s.panMode);
  const materialMode = useScene3DStore(s => s.materialMode);
  const globalMaterial = useScene3DStore(s => s.globalMaterial);

  const objectRefs = useRef<Record<string, Object3D>>({});
  const lightRefs = useRef<Record<string, Object3D>>({});
  const orbitRef = useRef<OrbitControlsImpl | null>(null);
  const [orbitEnabled, setOrbitEnabled] = useState(true);

  const registerObjectRef = (id: string, obj: Object3D | null) => {
    if (obj) objectRefs.current[id] = obj;
    else delete objectRefs.current[id];
  };
  const registerLightRef = (id: string, obj: Object3D | null) => {
    if (obj) lightRefs.current[id] = obj;
    else delete lightRefs.current[id];
  };

  const isMultiSelect = selectedObjectIds.length > 1;

  const selectedTarget = !isMultiSelect && selectedObjectId
    ? objectRefs.current[selectedObjectId]
    : selectedLightId
      ? lightRefs.current[selectedLightId]
      : null;

  const effectiveMode = selectedLightId ? 'translate' : transformMode;
  const effectiveSnapSize = snapEnabled ? snapSize : null;

  return (
    <Canvas shadows={shadowQuality !== 'off'} camera={{ position: [6, 5, 6], fov: 50 }} onPointerMissed={() => { selectObject(null); selectLight(null); }}>
      <CameraRig preset={cameraPreset} controlsRef={orbitRef} />
      <FocusHandler focusRequestId={focusRequestId} targetObject={selectedTarget ?? null} controlsRef={orbitRef} />
      <ExportHandler gltfRequestId={exportGltfRequestId} screenshotRequestId={exportScreenshotRequestId} />
      <CsgHandler objectRefs={objectRefs.current} />
      <WarpHandler objectRefs={objectRefs.current} />
      <CameraBookmarkHandler
        captureRequestId={captureBookmarkRequestId}
        goToRequestId={goToBookmarkRequestId}
        goToPayload={goToBookmarkPayload}
        controlsRef={orbitRef}
      />
      {environmentPreset !== 'none' && <Environment preset={environmentPreset} background />}
      <SceneLights lights={lights} selectedLightId={selectedLightId} registerRef={registerLightRef} shadowQuality={shadowQuality} />
      <Grid args={[20, 20]} cellColor="#cccccc" sectionColor="#999999" fadeDistance={30} infiniteGrid />
      <SceneObjectTree
        objects={objects}
        selectedObjectIds={selectedObjectIds}
        onSelect={selectObject}
        registerRef={registerObjectRef}
        wireframe={wireframe}
        castShadows={shadowQuality !== 'off'}
        materialMode={materialMode}
        globalMaterial={globalMaterial}
        onOrbitEnabledChange={setOrbitEnabled}
      />
      {isMultiSelect ? (
        <MultiTransformGizmo
          selectedObjects={objects.filter(o => selectedObjectIds.includes(o.id))}
          objectRefs={objectRefs.current}
          onDragStart={commitHistory}
          onOrbitEnabledChange={setOrbitEnabled}
          snapSize={effectiveSnapSize}
          onDragEnd={deltas => {
            for (const [id, delta] of Object.entries(deltas)) {
              const obj = objects.find(o => o.id === id);
              if (!obj) continue;
              updateTransform(id, {
                position: [
                  obj.transform.position[0] + delta[0],
                  obj.transform.position[1] + delta[1],
                  obj.transform.position[2] + delta[2],
                ],
              });
            }
          }}
        />
      ) : (
        selectedTarget && (
          <TransformGizmo
            target={selectedTarget}
            mode={effectiveMode}
            onDragStart={commitHistory}
            onOrbitEnabledChange={setOrbitEnabled}
            snapSize={effectiveSnapSize}
            onDragEnd={(position: Vec3, rotation: Vec3, scale: Vec3) => {
              if (selectedObjectId) updateTransform(selectedObjectId, { position, rotation, scale });
              else if (selectedLightId) updateLight(selectedLightId, { position });
            }}
          />
        )
      )}
      <OrbitControls
        ref={orbitRef}
        enabled={orbitEnabled}
        makeDefault
        mouseButtons={panMode
          ? { LEFT: MOUSE.PAN, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE }
          : { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN }}
      />
    </Canvas>
  );
}

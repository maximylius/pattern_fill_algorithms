import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, Environment } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { MOUSE, type Object3D } from 'three';
import { useScene3DStore } from '../store/scene3DStore';
import { resolveScheduleLightProps, resolveStaticLightProps } from '../lightSettings';
import SceneObjectTree from './SceneObjectTree';
import SceneLights from './SceneLights';
import TransformGizmo from './TransformGizmo';
import MultiTransformGizmo from './MultiTransformGizmo';
import CameraRig from './CameraRig';
import FocusHandler from './FocusHandler';
import ExportHandler from './ExportHandler';
import PhotoHandler from './PhotoHandler';
import CsgHandler from './CsgHandler';
import CameraBookmarkHandler from './CameraBookmarkHandler';
import WarpHandler from './WarpHandler';
import LightScheduleController from './LightScheduleController';
import { ProjectorLight, ProjectorObjectLayersController, PROJECTOR_LAYER_BASE } from './ProjectorLight';
import WaterRippleHandler from './WaterRippleHandler';
import WaterFreezeHandler from './WaterFreezeHandler';
import BlanketHandler from './BlanketHandler';
import HeightFieldCaptureHandler from './HeightFieldCaptureHandler';
import MeshPatternWrapHandler from './MeshPatternWrapHandler';
import MeshWrapSeamIndicators from './MeshWrapSeamIndicators';
import MeshWrapPaintIndicators from './MeshWrapPaintIndicators';
import MeshWrapLiveOverlay from './MeshWrapLiveOverlay';
import MeshWrapMaterializeHandler from './MeshWrapMaterializeHandler';
import CameraBookmarkIndicators from './CameraBookmarkIndicators';
import HeightFieldGizmo from './HeightFieldGizmo';
import type { Vec3 } from '../types';

/** The grid of the zero plane: a large floor plane with a tiled grid texture (a line per unit, a heavier one every 10, 200 x 200 units, fading out with the
 *  distance). It replaces drei's `<Grid infiniteGrid>` (drew nothing until the camera had been moved once) and a three.js `GridHelper` (line segments: the ones
 *  near the camera were dropped), both of which left the first view without a grid. */
const GRID_TILE_UNITS = 10;
function makeGridTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024, perUnit = size / GRID_TILE_UNITS;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  for (let i = 0; i <= GRID_TILE_UNITS; i++) {
    const heavy = i === 0 || i === GRID_TILE_UNITS;
    ctx.fillStyle = heavy ? 'rgba(153,153,153,0.95)' : 'rgba(180,180,180,0.8)';
    const w = heavy ? 4 : 2;
    const at = Math.min(size - w, Math.max(0, i * perUnit - w / 2));
    ctx.fillRect(at, 0, w, size);
    ctx.fillRect(0, at, size, w);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(20, 20); // 200 units
  texture.anisotropy = maxAnisotropy;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
function GroundGrid() {
  const gl = useThree(s => s.gl);
  const texture = useMemo(() => makeGridTexture(gl.capabilities.getMaxAnisotropy()), [gl]);
  useEffect(() => () => texture.dispose(), [texture]);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} raycast={() => null} renderOrder={-1} userData={{ editorHelper: true }}>
      <planeGeometry args={[200, 200]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} side={THREE.DoubleSide} polygonOffset polygonOffsetFactor={-1} polygonOffsetUnits={-1} />
    </mesh>
  );
}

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
  const showGrid = useScene3DStore(s => s.showGrid);
  const shadowQuality = useScene3DStore(s => s.shadowQuality);
  const shadowIntensity = useScene3DStore(s => s.shadowIntensity);
  const environmentPreset = useScene3DStore(s => s.environmentPreset);
  const exportGltfRequestId = useScene3DStore(s => s.exportGltfRequestId);
  const exportScreenshotRequestId = useScene3DStore(s => s.exportScreenshotRequestId);
  const captureBookmarkRequestId = useScene3DStore(s => s.captureBookmarkRequestId);
  const goToBookmarkRequestId = useScene3DStore(s => s.goToBookmarkRequestId);
  const goToBookmarkPayload = useScene3DStore(s => s.goToBookmarkPayload);
  const panMode = useScene3DStore(s => s.panMode);
  const materialMode = useScene3DStore(s => s.materialMode);
  const globalMaterial = useScene3DStore(s => s.globalMaterial);
  const lightSettings = useScene3DStore(s => s.lightSettings);
  const activeLightSettingId = useScene3DStore(s => s.activeLightSettingId);
  const lightSchedules = useScene3DStore(s => s.lightSchedules);
  const activeScheduleId = useScene3DStore(s => s.activeScheduleId);
  const scheduleRunning = useScene3DStore(s => s.scheduleRunning);
  const scheduleElapsedSec = useScene3DStore(s => s.scheduleElapsedSec);
  const projectors = useScene3DStore(s => s.projectors);
  const selectedProjectorId = useScene3DStore(s => s.selectedProjectorId);
  const selectProjector = useScene3DStore(s => s.selectProjector);
  const updateProjector = useScene3DStore(s => s.updateProjector);
  const rippleRequestId = useScene3DStore(s => s.rippleRequestId);
  const ripplePayload = useScene3DStore(s => s.ripplePayload);
  const freezeWaterRequestId = useScene3DStore(s => s.freezeWaterRequestId);
  const freezeWaterPayload = useScene3DStore(s => s.freezeWaterPayload);
  const cameraBookmarks = useScene3DStore(s => s.cameraBookmarks);

  // Resolve each light's render props for this frame -- either a running schedule's interpolated
  // point, an active static setting, or (when neither applies) just the light's own base values.
  // Recomputed on every `scheduleElapsedSec` tick while playing (see `LightScheduleController`),
  // otherwise only when the underlying settings/lights actually change.
  const effectiveLights = useMemo(() => {
    const schedule = scheduleRunning ? lightSchedules.find(s => s.id === activeScheduleId) : undefined;
    const scheduleProps = schedule ? resolveScheduleLightProps(lights, lightSettings, schedule, scheduleElapsedSec) : null;
    const propsMap = scheduleProps ?? resolveStaticLightProps(lights, lightSettings, activeLightSettingId);
    return lights.map(l => ({ ...l, ...propsMap[l.id] }));
  }, [lights, lightSettings, activeLightSettingId, lightSchedules, activeScheduleId, scheduleRunning, scheduleElapsedSec]);

  const meshWrapOverlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const objectRefs = useRef<Record<string, Object3D>>({});
  const lightRefs = useRef<Record<string, Object3D>>({});
  const projectorRefs = useRef<Record<string, Object3D>>({});
  const orbitRef = useRef<OrbitControlsImpl | null>(null);
  const [orbitEnabled, setOrbitEnabled] = useState(true);

  // The gizmo of the selected object reads `objectRefs` while rendering, but a new object registers its ref only after that render: without another render the
  // gizmo of a freshly inserted object was missing until something else (the grid toggle, a camera move) re-rendered the canvas. A new registration asks for one.
  // (This function is new on every render, so React calls it with null and then again with the same object each time: only an object not seen before counts.)
  const [, setRefsVersion] = useState(0);
  const lastRegistered = useRef<Record<string, Object3D>>({});
  const registerObjectRef = (id: string, obj: Object3D | null) => {
    if (obj) {
      objectRefs.current[id] = obj;
      if (lastRegistered.current[id] !== obj) { lastRegistered.current[id] = obj; setRefsVersion(v => v + 1); }
    } else delete objectRefs.current[id];
  };
  const registerLightRef = (id: string, obj: Object3D | null) => {
    if (obj) lightRefs.current[id] = obj;
    else delete lightRefs.current[id];
  };
  const registerProjectorRef = (id: string, obj: Object3D | null) => {
    if (obj) projectorRefs.current[id] = obj;
    else delete projectorRefs.current[id];
  };

  const isMultiSelect = selectedObjectIds.length > 1;

  const selectedTarget = !isMultiSelect && selectedObjectId
    ? objectRefs.current[selectedObjectId]
    : selectedLightId
      ? lightRefs.current[selectedLightId]
      : selectedProjectorId
        ? projectorRefs.current[selectedProjectorId]
        : null;

  const effectiveMode = (selectedLightId || selectedProjectorId) ? 'translate' : transformMode;
  const effectiveSnapSize = snapEnabled ? snapSize : null;

  return (
    <div style={{ position: 'relative', width: '100%', height: '100%' }}>
    <Canvas
      shadows={shadowQuality !== 'off'}
      camera={{ position: [6, 5, 6], fov: 50 }}
      onPointerMissed={() => {
        // Real bug caught live: while seam-picking (or painting) is active, an accidental click on
        // empty space used to deselect the object -- since the mesh-wrap panel (which holds "Done
        // Picking"/"Done Painting") only renders for a selected object, that silently stranded the
        // user in the mode with no visible way out. Selection changes make no sense mid-interaction
        // anyway, so suppress them entirely while either is active.
        const meshWrapState = useScene3DStore.getState();
        if (meshWrapState.meshWrapSeamPicking || meshWrapState.meshWrapPainting) return;
        selectObject(null); selectLight(null); selectProjector(null);
      }}
    >
      <CameraRig preset={cameraPreset} controlsRef={orbitRef} objectRefs={objectRefs.current} selectedObjectIds={selectedObjectIds} />
      <FocusHandler focusRequestId={focusRequestId} targetObject={selectedTarget ?? null} controlsRef={orbitRef} />
      <ExportHandler gltfRequestId={exportGltfRequestId} screenshotRequestId={exportScreenshotRequestId} />
      <PhotoHandler />
      <CsgHandler objectRefs={objectRefs.current} />
      <HeightFieldCaptureHandler objectRefs={objectRefs.current} />
      <WarpHandler objectRefs={objectRefs.current} />
      <MeshPatternWrapHandler objectRefs={objectRefs.current} onOrbitEnabledChange={setOrbitEnabled} />
      <MeshWrapSeamIndicators onOrbitEnabledChange={setOrbitEnabled} />
      <MeshWrapPaintIndicators />
      <MeshWrapLiveOverlay canvasRef={meshWrapOverlayCanvasRef} />
      <MeshWrapMaterializeHandler />
      <WaterRippleHandler requestId={rippleRequestId} payload={ripplePayload} />
      <WaterFreezeHandler requestId={freezeWaterRequestId} payload={freezeWaterPayload} />
      <BlanketHandler objectRefs={objectRefs.current} />
      <CameraBookmarkIndicators bookmarks={cameraBookmarks} />
      <HeightFieldGizmo onOrbitEnabledChange={setOrbitEnabled} />
      <CameraBookmarkHandler
        captureRequestId={captureBookmarkRequestId}
        goToRequestId={goToBookmarkRequestId}
        goToPayload={goToBookmarkPayload}
        controlsRef={orbitRef}
      />
      {/* `Environment` suspends (via `useLoader`) while it fetches the HDRI from Poly Haven --
       * react-three-fiber's `<Canvas>` wraps its whole tree in one implicit `<Suspense
       * fallback={null}>`, so an unwrapped suspension here bubbles all the way up and un-mounts
       * EVERYTHING under the canvas (OrbitControls included) until the fetch resolves -- that's
       * what looked like "the camera freezes" when switching presets. Scoping a local Suspense
       * boundary to just this component (same fix already used for `GltfMesh`/texture loads
       * elsewhere in this file) keeps the rest of the scene -- and camera control -- alive while
       * only the environment itself is (briefly) missing. */}
      {environmentPreset !== 'none' && (
        <Suspense fallback={null}>
          <Environment preset={environmentPreset} background />
        </Suspense>
      )}
      <LightScheduleController />
      <SceneLights lights={effectiveLights} selectedLightId={selectedLightId} registerRef={registerLightRef} shadowQuality={shadowQuality} shadowIntensity={shadowIntensity} />
      {projectors.map((p, i) => (
        <ProjectorLight
          key={p.id}
          projector={p}
          layerNumber={PROJECTOR_LAYER_BASE + i}
          registerRef={registerProjectorRef}
          castShadows={shadowQuality !== 'off'}
          shadowIntensity={shadowIntensity}
          showHelper={p.id === selectedProjectorId}
        />
      ))}
      <ProjectorObjectLayersController objects={objects} projectors={projectors} objectRefs={objectRefs.current} />
      {shadowQuality !== 'off' && (
        // `<Grid>` below is a decorative shader effect, not a real receiving surface -- with no
        // actual ground mesh, a directional/point/projector light's shadow had nowhere to land
        // unless you happened to stack one object on top of another, which is exactly why Low vs.
        // High (or even Off) looked identical: there was usually no shadow to see AT ALL, at any
        // quality. `shadowMaterial` renders nothing except the shadow itself (fully transparent
        // everywhere a shadow isn't falling), so this sits invisibly under the visible grid lines
        // without changing the viewport's look. `raycast={() => null}` excludes it from picking so
        // it doesn't break click-on-empty-space-to-deselect (`onPointerMissed`).
        <mesh position={[0, -0.001, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow raycast={() => null}>
          <planeGeometry args={[200, 200]} />
          {/* `opacity={1}`, not a fixed dimmer -- `ShadowMaterial` already factors each light's own
           * `shadow.intensity` (the "Darkness" slider) into the shadow value it renders, so capping
           * opacity below 1 here would double-darken-cap it inconsistently with how the same
           * darkness setting looks on an ordinary object-to-object shadow. */}
          <shadowMaterial transparent opacity={1} />
        </mesh>
      )}
      {showGrid && <GroundGrid />}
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
              else if (selectedProjectorId) updateProjector(selectedProjectorId, { position });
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
    <canvas
      ref={meshWrapOverlayCanvasRef}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    />
    </div>
  );
}

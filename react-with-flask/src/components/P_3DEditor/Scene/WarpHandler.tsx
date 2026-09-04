import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { Object3D } from 'three';
import { useScene3DStore } from '../store/scene3DStore';
import { useEditorStore } from '../../../stores/editorStore';
import { computeLayerBounds, shapesDictToWirePayload } from '../import2DLayer';
import { materializeWarpedShapes } from '../materializeWarpedShapes';

function toBase64(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

interface WarpHandlerProps {
  objectRefs: Record<string, Object3D>;
}

/** The real 3D->2D vector-projection round-trip (see `vector_3d_projection.py`'s module docstring
 *  for the raycast mechanism). Lives inside `<Canvas>` for the live mesh export, same as
 *  `ProjectionBridgeHandler`/`CsgHandler`. Only meaningful for a decal projecting a live 2D layer
 *  (`decal.layerId` set) -- warping an uploaded photo back to vector shapes makes no sense. */
export default function WarpHandler({ objectRefs }: WarpHandlerProps) {
  const requestId = useScene3DStore(s => s.warpRequestId);
  const payload = useScene3DStore(s => s.warpPayload);
  const setResult = useScene3DStore(s => s.setWarpResult);
  const lastHandled = useRef(0);

  useEffect(() => {
    if (requestId === lastHandled.current || !payload) return;
    lastHandled.current = requestId;
    const { targetObjectId, outputLayerId } = payload;

    const target = objectRefs[targetObjectId];
    const decal = useScene3DStore.getState().objects.find(o => o.id === targetObjectId)?.decal;
    if (!(target instanceof THREE.Mesh) || !decal?.layerId) {
      setResult({ error: 'Select an object that is projecting a live 2D layer first.' });
      return;
    }

    const shapesDict = useEditorStore.getState().shapesPerLayer[decal.layerId];
    const bounds = computeLayerBounds(shapesDict);
    if (!bounds || !shapesDict) {
      setResult({ error: 'The projected 2D layer has no shapes to warp.' });
      return;
    }
    const shapesPayload = shapesDictToWirePayload(shapesDict);

    setResult({ loading: true });
    const exporter = new GLTFExporter();
    exporter.parse(
      target,
      async result => {
        if (!(result instanceof ArrayBuffer)) {
          setResult({ error: 'glTF export did not return binary data.' });
          return;
        }
        try {
          const res = await fetch('/api/project-2d-layer/warp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              gltfBase64: toBase64(result),
              camera: { position: decal.position, rotation: decal.rotation, scale: decal.scale },
              patternBounds: bounds,
              shapes: shapesPayload,
            }),
          });
          const data = await res.json();
          if (!res.ok) {
            setResult({ error: data.error ?? `Request failed (${res.status})` });
            return;
          }
          const { created, error } = materializeWarpedShapes(outputLayerId, data.shapes);
          setResult(error ? { error } : { created });
        } catch (err) {
          setResult({ error: err instanceof Error ? err.message : String(err) });
        }
      },
      error => setResult({ error: String(error) }),
      { binary: true },
    );
  }, [requestId, payload, objectRefs, setResult]);

  return null;
}

import { useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

interface ExportHandlerProps {
  gltfRequestId: number;
  screenshotRequestId: number;
}

/** Lives inside the `<Canvas>` (needs `useThree` for the live `scene`/`gl`) and reacts to the two
 *  request-id counters bumped by the toolbar's Export buttons -- same "counter as a fire-once
 *  trigger" pattern as `FocusHandler`/`CameraRig`. */
export default function ExportHandler({ gltfRequestId, screenshotRequestId }: ExportHandlerProps) {
  const { scene, gl } = useThree();
  const lastGltf = useRef(0);
  const lastScreenshot = useRef(0);

  useEffect(() => {
    if (gltfRequestId === lastGltf.current) return;
    lastGltf.current = gltfRequestId;
    const exporter = new GLTFExporter();
    exporter.parse(
      scene,
      result => {
        const blob = result instanceof ArrayBuffer
          ? new Blob([result], { type: 'model/gltf-binary' })
          : new Blob([JSON.stringify(result)], { type: 'model/gltf+json' });
        downloadBlob(blob, result instanceof ArrayBuffer ? 'scene.glb' : 'scene.gltf');
      },
      error => console.error('glTF export failed', error),
      { binary: true },
    );
  }, [gltfRequestId, scene]);

  useEffect(() => {
    if (screenshotRequestId === lastScreenshot.current) return;
    lastScreenshot.current = screenshotRequestId;
    // Render happens on the next frame after the request; grab the canvas right after so the
    // screenshot reflects the current view rather than a stale buffer.
    requestAnimationFrame(() => {
      gl.domElement.toBlob(blob => {
        if (blob) downloadBlob(blob, 'scene.png');
      }, 'image/png');
    });
  }, [screenshotRequestId, gl]);

  return null;
}

import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useThree } from '@react-three/fiber';
import { useScene3DStore } from '../store/scene3DStore';
import { useEditorStore } from '../../../stores/editorStore';

/** Takes a photo of the scene: renders it once through a copy of the current camera (same position and direction, the asked field of view and picture shape)
 *  into an off-screen target of the asked size, and hands the picture to the 2D editor like a pasted image (`pendingImage`: it asks which image layer gets it).
 *  Lives inside the `<Canvas>` for the live `gl` / `scene` / `camera`; fired once per `photoRequest.id`, the same counter pattern as `ExportHandler`. */
export default function PhotoHandler() {
  const { gl, scene, camera } = useThree();
  const request = useScene3DStore(s => s.photoRequest);
  const lastHandled = useRef(0);

  useEffect(() => {
    if (!request || request.id === lastHandled.current) return;
    lastHandled.current = request.id;
    const maxSize = gl.capabilities.maxTextureSize;
    const width = Math.max(16, Math.min(maxSize, Math.round(request.width)));
    const height = Math.max(16, Math.min(maxSize, Math.round(request.height)));

    // not recursive: whatever hangs on the viewport's camera (gizmos, helpers) must not come along
    const photoCamera = ((camera as THREE.PerspectiveCamera).isPerspectiveCamera
      ? new THREE.PerspectiveCamera().copy(camera as THREE.PerspectiveCamera, false)
      : camera.clone()) as THREE.PerspectiveCamera;
    if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
      photoCamera.fov = request.fov;
      photoCamera.aspect = width / height;
      photoCamera.updateProjectionMatrix();
    }
    // A saved camera view: the photo is taken from there instead of from where the viewport is looking.
    if (request.view) {
      photoCamera.position.set(...request.view.position);
      photoCamera.lookAt(...request.view.target);
    }
    photoCamera.updateMatrixWorld(true);

    const target = new THREE.WebGLRenderTarget(width, height, { samples: 4 });
    target.texture.colorSpace = THREE.SRGBColorSpace; // the picture is written in sRGB, like what the viewport shows
    // The editor's own helpers stay out of the picture: the floor grid (flagged `userData.editorHelper`) and the selection outline (the scene's only
    // shader-material mesh; everything made of shapes uses standard materials).
    const hiddenHelpers: THREE.Object3D[] = [];
    scene.traverse(o => {
      const material = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (o.visible && (o.userData.editorHelper || ((o as THREE.Mesh).isMesh && material?.type === 'ShaderMaterial'))) { o.visible = false; hiddenHelpers.push(o); }
    });
    const previousTarget = gl.getRenderTarget();
    const buffer = new Uint8Array(width * height * 4);
    try {
      gl.setRenderTarget(target);
      gl.render(scene, photoCamera);
      gl.readRenderTargetPixels(target, 0, 0, width, height, buffer);
    } finally {
      hiddenHelpers.forEach(o => { o.visible = true; });
      gl.setRenderTarget(previousTarget);
      target.dispose();
    }

    // WebGL rows run bottom to top: flip them into the canvas
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      image.data.set(buffer.subarray((height - 1 - y) * width * 4, (height - y) * width * 4), y * width * 4);
    }
    ctx.putImageData(image, 0, 0);
    canvas.toBlob(blob => { if (blob) useEditorStore.getState().setPendingImage({ blob, name: '3D photo.png' }); }, 'image/png');
  }, [request, gl, scene, camera]);

  return null;
}

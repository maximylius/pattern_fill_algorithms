import { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { CameraBookmark } from '../types';

/** A small static frustum wireframe marking one saved `CameraBookmark`'s position+aim, so you can
 *  see where your bookmarks "live" while orbiting the scene -- per your explicit "cameras... should
 *  receive something to indicate which direction they are pointing" ask. Uses three's own
 *  `CameraHelper` against a throwaway (never rendered-through) `PerspectiveCamera` built from the
 *  bookmark's position/target -- the same "reuse the built-in helper class" convention already used
 *  for lights (`useHelper`) and the projector (`SpotLightHelper`), rather than hand-rolling a cone.
 *  A bookmark has no saved FOV/near/far (see `CameraBookmark`'s doc comment in types.ts), so this
 *  uses a fixed representative FOV/range purely for the visual -- it's a locator icon, not a
 *  preview of exactly what that view will show. */
function BookmarkIndicator({ bookmark }: { bookmark: CameraBookmark }) {
  const camera = useMemo(() => new THREE.PerspectiveCamera(50, 1, 0.3, 2), []);
  const helper = useMemo(() => new THREE.CameraHelper(camera), [camera]);

  useEffect(() => {
    camera.position.set(...bookmark.position);
    camera.lookAt(...bookmark.target);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    helper.update();
  }, [camera, helper, bookmark.position, bookmark.target]);

  useEffect(() => () => helper.dispose(), [helper]);

  return <primitive object={helper} />;
}

export default function CameraBookmarkIndicators({ bookmarks }: { bookmarks: CameraBookmark[] }) {
  return (
    <>
      {bookmarks.map(b => <BookmarkIndicator key={b.id} bookmark={b} />)}
    </>
  );
}

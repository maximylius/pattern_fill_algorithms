import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type { Object3D } from 'three';
import { useScene3DStore } from '../store/scene3DStore';
import { simulateBlanketDrape } from '../blanketSim';
import type { BlanketObject } from '../types';

interface BlanketHandlerProps {
  objectRefs: Record<string, Object3D>;
}

/** Lives inside `<Canvas>` -- draping needs the live scene's real mesh geometries and up-to-date
 *  `matrixWorld`s (the store only holds plain data), same "counter-driven request consumed by an
 *  in-Canvas handler" pattern as `CsgHandler`. Runs synchronously on the main thread for
 *  `settleSteps` physics steps -- a deliberate blocking "click and wait" per the one-shot design,
 *  not spread across frames; a brief freeze is the expected cost, not a bug. */
export default function BlanketHandler({ objectRefs }: BlanketHandlerProps) {
  const drapeRequestId = useScene3DStore(s => s.drapeRequestId);
  const drapePayload = useScene3DStore(s => s.drapePayload);
  const objects = useScene3DStore(s => s.objects);
  const resolveDrapeBlanket = useScene3DStore(s => s.resolveDrapeBlanket);
  const setBlanketDrapeStatus = useScene3DStore(s => s.setBlanketDrapeStatus);
  const lastHandled = useRef(0);

  useEffect(() => {
    if (drapeRequestId === lastHandled.current || !drapePayload) return;
    lastHandled.current = drapeRequestId;

    const blanketId = drapePayload.objectId;
    const blanketObject = objects.find(o => o.id === blanketId) as BlanketObject | undefined;
    const blanketRef = objectRefs[blanketId];
    if (!blanketObject || !blanketRef) return;

    // Collide against every OTHER primitive/csg object's real live mesh -- imported glTF groups
    // are typically multiple meshes and aren't supported here yet, same scope limit `CsgHandler`
    // already has for boolean ops; water/image2d/other blankets/groups aren't solid collidable
    // surfaces either.
    const colliders = objects
      .filter(o => o.id !== blanketId && o.visible && (o.kind === 'primitive' || o.kind === 'csg'))
      .map(o => objectRefs[o.id])
      .filter((ref): ref is THREE.Mesh => ref instanceof THREE.Mesh)
      .map(mesh => {
        mesh.updateWorldMatrix(true, false);
        return { geometry: mesh.geometry, matrixWorld: mesh.matrixWorld };
      });

    blanketRef.updateWorldMatrix(true, false);

    try {
      const geometryData = simulateBlanketDrape(blanketObject.config, blanketRef.matrixWorld, colliders);
      resolveDrapeBlanket(blanketId, geometryData);
    } catch (err) {
      console.error('Blanket drape simulation failed', err);
      setBlanketDrapeStatus({ objectId: blanketId, error: err instanceof Error ? err.message : String(err) });
    }
  }, [drapeRequestId, drapePayload, objects, objectRefs, resolveDrapeBlanket, setBlanketDrapeStatus]);

  return null;
}

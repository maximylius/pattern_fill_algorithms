import { useMemo, useRef, useState } from 'react';
import { TransformControls } from '@react-three/drei';
import * as THREE from 'three';
import type { Object3D } from 'three';
import type { SceneObject, Vec3 } from '../types';

interface MultiTransformGizmoProps {
  selectedObjects: SceneObject[];
  objectRefs: Record<string, Object3D>;
  onDragStart: () => void;
  onDragEnd: (deltas: Record<string, Vec3>) => void;
  onOrbitEnabledChange: (enabled: boolean) => void;
  snapSize?: number | null;
}

/** Translate-only multi-select drag: a proxy group sits at the selection's centroid, and moving it
 *  applies the same position delta to every selected object's own `transform.position`. This is a
 *  local-space delta, not a true world-space one -- correct for the common case of selecting
 *  top-level (non-parented) objects together, but only an approximation if a selected object sits
 *  under a rotated/scaled group ancestor. Rotate/scale aren't offered for multi-select since
 *  "rotate/scale around what pivot" has no single obvious answer here. */
export default function MultiTransformGizmo({ selectedObjects, objectRefs, onDragStart, onDragEnd, onOrbitEnabledChange, snapSize }: MultiTransformGizmoProps) {
  const proxyRef = useRef<THREE.Group>(null);
  const [proxyMounted, setProxyMounted] = useState<THREE.Group | null>(null);
  const startPositions = useRef<Record<string, Vec3>>({});
  const proxyStartPosition = useRef(new THREE.Vector3());

  const centroid = useMemo(() => {
    const c = new THREE.Vector3();
    for (const o of selectedObjects) c.add(new THREE.Vector3(...o.transform.position));
    if (selectedObjects.length > 0) c.divideScalar(selectedObjects.length);
    return c;
  }, [selectedObjects]);

  const handleMouseDown = () => {
    onOrbitEnabledChange(false);
    onDragStart();
    proxyStartPosition.current.copy(proxyRef.current!.position);
    startPositions.current = {};
    for (const o of selectedObjects) startPositions.current[o.id] = [...o.transform.position];
  };

  const handleChange = () => {
    if (!proxyRef.current) return;
    const delta = proxyRef.current.position.clone().sub(proxyStartPosition.current);
    for (const o of selectedObjects) {
      const start = startPositions.current[o.id];
      const obj = objectRefs[o.id];
      if (start && obj) obj.position.set(start[0] + delta.x, start[1] + delta.y, start[2] + delta.z);
    }
  };

  const handleMouseUp = () => {
    onOrbitEnabledChange(true);
    if (!proxyRef.current) return;
    const delta = proxyRef.current.position.clone().sub(proxyStartPosition.current);
    const deltas: Record<string, Vec3> = {};
    for (const o of selectedObjects) deltas[o.id] = [delta.x, delta.y, delta.z];
    onDragEnd(deltas);
  };

  return (
    <>
      <group
        ref={obj => {
          proxyRef.current = obj;
          setProxyMounted(obj);
        }}
        position={centroid}
      />
      {proxyMounted && (
        <TransformControls
          object={proxyMounted}
          mode="translate"
          translationSnap={snapSize ?? undefined}
          onMouseDown={handleMouseDown}
          onObjectChange={handleChange}
          onMouseUp={handleMouseUp}
        />
      )}
    </>
  );
}

import type { Object3D } from 'three';
import type { MaterialMode, MaterialProps, SceneObject } from '../types';
import ObjectMesh from './ObjectMesh';

interface SceneObjectTreeProps {
  objects: SceneObject[];
  selectedObjectIds: string[];
  onSelect: (id: string, additive: boolean) => void;
  registerRef: (id: string, obj: Object3D | null) => void;
  wireframe: boolean;
  castShadows: boolean;
  materialMode: MaterialMode;
  globalMaterial: MaterialProps;
  onOrbitEnabledChange: (enabled: boolean) => void;
}

/** Renders top-level objects, recursing into `group` objects so their children nest as real
 * child <group>s (relative transforms), matching `parentId` assignments from the store. */
export default function SceneObjectTree({ objects, selectedObjectIds, onSelect, registerRef, wireframe, castShadows, materialMode, globalMaterial, onOrbitEnabledChange }: SceneObjectTreeProps) {
  const renderChildrenOf = (parentId: string | undefined) =>
    objects
      .filter(o => (o.parentId ?? undefined) === parentId)
      .map(o => {
        if (!o.visible) return null;
        if (o.kind === 'group') {
          return (
            <group
              key={o.id}
              position={o.transform.position}
              rotation={o.transform.rotation}
              scale={o.transform.scale}
              onClick={e => {
                e.stopPropagation();
                onSelect(o.id, e.ctrlKey || e.metaKey || e.shiftKey);
              }}
              ref={obj => registerRef(o.id, obj)}
            >
              {renderChildrenOf(o.id)}
            </group>
          );
        }
        return (
          <ObjectMesh
            key={o.id}
            object={o}
            selected={selectedObjectIds.includes(o.id)}
            onSelect={onSelect}
            registerRef={registerRef}
            wireframe={wireframe}
            castShadows={castShadows}
            materialMode={materialMode}
            globalMaterial={globalMaterial}
            onOrbitEnabledChange={onOrbitEnabledChange}
          />
        );
      });

  return <>{renderChildrenOf(undefined)}</>;
}

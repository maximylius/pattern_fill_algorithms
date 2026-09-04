import * as THREE from 'three';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import type { CsgGeometryData, CsgOperation } from './types';

const OPERATION_MAP = { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION };

/** Runs a boolean op between two live meshes already in the scene (their current `matrixWorld`,
 *  whatever their transform/nesting) and returns the result as a plain, JSON-serializable
 *  geometry snapshot -- see `CsgGeometryData`'s doc comment for why. `meshA`/`meshB` must have
 *  up-to-date world matrices (call `updateMatrixWorld()` on the scene root before this if in
 *  doubt; React Three Fiber keeps this current every frame during normal rendering). */
export function evaluateCsgOperation(meshA: THREE.Mesh, meshB: THREE.Mesh, operation: CsgOperation): CsgGeometryData {
  const brushA = new Brush(meshA.geometry);
  brushA.matrix.copy(meshA.matrixWorld);
  brushA.matrixAutoUpdate = false;

  const brushB = new Brush(meshB.geometry);
  brushB.matrix.copy(meshB.matrixWorld);
  brushB.matrixAutoUpdate = false;

  const evaluator = new Evaluator();
  const result = evaluator.evaluate(brushA, brushB, OPERATION_MAP[operation]);
  const geometry = result.geometry;

  const position = Array.from(geometry.getAttribute('position').array);
  const normalAttr = geometry.getAttribute('normal');
  const uvAttr = geometry.getAttribute('uv');
  const index = geometry.getIndex();

  return {
    position,
    normal: normalAttr ? Array.from(normalAttr.array) : undefined,
    uv: uvAttr ? Array.from(uvAttr.array) : undefined,
    index: index ? Array.from(index.array) : undefined,
  };
}

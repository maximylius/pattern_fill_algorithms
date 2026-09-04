import { SVG } from '@svgdotjs/svg.js';
import { createSvgShape } from '../P_Shapes/VectorShape/svg_shape';
import { useEditorStore } from '../../stores/editorStore';
import type { Point, ShapeRecord, ShapeRings } from '../../types';

export interface WarpedShapeResult {
  id: string;
  rings: { exterior: Point[]; holes: Point[][] }[] | null;
}

/** Mesh-UV space (what the backend's raycast warp returns) is unitless [0,1]x[0,1] -- scaled up
 *  into a coordinate range that's actually usable/visible alongside this app's other pattern
 *  geometry rather than a tiny sub-1-unit speck. */
const OUTPUT_SCALE = 1000;

/** Materializes a set of warped rings (from `/api/project-2d-layer/warp`) as REAL, visible,
 *  interactive shapes in the 2D editor's `outputLayerId` layer.
 *
 *  Deliberately NOT just writing into `useEditorStore`'s `shapesPerLayer` directly: shapes in this
 *  app are created by appending a real path into the target layer's live SVG `<g>` DOM container
 *  (`useCreateShapes.ts`'s `createSvgShape(getActiveContainer(), ...)`) -- there's no reactive
 *  effect that creates DOM nodes from state changes alone, so a `ShapeRecord` added to state with
 *  a detached (never-attached) `shapeInstance` would exist in data but never actually render,
 *  a confusing "phantom shape" bug. Instead this queries the live layer group by the same stable
 *  DOM id `useShapesLayerGroups.ts` already gives it (`shapes-layer-${layerId}`) -- reachable even
 *  while the 2D editor page is the CSS-hidden one, since the app keeps every page mounted -- wraps
 *  it as a real svg.js container, and goes through the exact same `createSvgShape` path drawing
 *  new shapes normally does, so the resulting shape is indistinguishable from one drawn by hand. */
export function materializeWarpedShapes(outputLayerId: string, warped: WarpedShapeResult[], sourceLabel = 'Warped'): { created: number; error?: string } {
  const containerEl = document.getElementById(`shapes-layer-${outputLayerId}`);
  if (!containerEl) {
    return {
      created: 0,
      error: `No live layer group found for that layer -- open the 2D editor and make sure it has been rendered at least once (e.g. select it there) before warping into it.`,
    };
  }
  const container = SVG(containerEl as unknown as SVGElement);

  const newRecords: Record<string, ShapeRecord> = {};
  let created = 0;
  for (const shape of warped) {
    if (!shape.rings || shape.rings.length === 0) continue;
    const rings: ShapeRings = shape.rings.map(r => ({
      exterior: r.exterior.map(([x, y]) => [x * OUTPUT_SCALE, y * OUTPUT_SCALE] as Point),
      holes: r.holes.map(h => h.map(([x, y]) => [x * OUTPUT_SCALE, y * OUTPUT_SCALE] as Point)),
    }));
    const shapeInstance = createSvgShape(container, rings);
    const id = crypto.randomUUID();
    newRecords[id] = {
      id,
      shapeClass: 'warped-projection',
      shapeInstance,
      label: `${sourceLabel} ${shape.id}`,
      layerId: outputLayerId,
    };
    created++;
  }

  if (created > 0) {
    useEditorStore.getState().setShapesPerLayer(prev => ({
      ...prev,
      [outputLayerId]: { ...(prev[outputLayerId] ?? {}), ...newRecords },
    }));
  }

  return { created };
}

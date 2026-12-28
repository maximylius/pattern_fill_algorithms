import { SVG } from '@svgdotjs/svg.js';
import { createSvgShape } from '../P_Shapes/VectorShape/svg_shape';
import { useEditorStore } from '../../stores/editorStore';
import type { Point, ShapeRecord } from '../../types';

/** NDC coordinates (-1..1) scaled up into a reasonably-sized, resolution-INDEPENDENT editor unit
 *  range -- deliberately not tied to the current browser window's pixel dimensions (unlike the
 *  live viewport overlay, which must match the actual rendered canvas exactly): a materialized
 *  shape has to stay the same regardless of whatever size the 3D viewport happened to be at the
 *  moment "Insert as Shapes" was clicked. Same idea as the height-field pipeline's own
 *  `materializeWarpedShapes.ts` `OUTPUT_SCALE`, independently chosen since that one scales its own
 *  differently-normalized [0,1]x[0,1] UV space, not NDC. */
const OUTPUT_SCALE = 500;

export interface MeshWrapMaterializeRun {
  /** NDC (-1..1) coordinates, one contiguous visible run of an original pattern ring. */
  points: [number, number][];
  /** True only when this run covers a ring's ENTIRE original point sequence (nothing was clipped
   *  by occlusion/backface-culling/going outside the mesh's own UV footprint) -- materialized as a
   *  real closed, fillable shape. A partial run (part of the ring was clipped away) is materialized
   *  as an OPEN polyline instead (`createSvgShape`'s own `isLine` option) -- a broken ring has no
   *  well-defined "inside" to fill, so pretending it does would be misleading, not just imprecise. */
  closed: boolean;
}

/** Materializes the mesh-pattern-wrap pipeline's CURRENT projected result as real, visible,
 *  interactive shapes in the 2D editor's `outputLayerId` layer -- the actual "finish the feature"
 *  step; everything built before this (the flat debug preview, the live viewport overlay) was
 *  preview-only and wrote nothing back. Follows the exact same convention
 *  `materializeWarpedShapes.ts` (the height-field pipeline's own equivalent) already established --
 *  append real shapes into the target layer's live SVG `<g>` container via `createSvgShape`, not
 *  just into `shapesPerLayer` state alone (which would create an invisible "phantom shape" with no
 *  actual DOM node, since this app has no reactive effect that creates shape DOM from state). Kept
 *  as its OWN function (not a shared extension of `materializeWarpedShapes`) specifically so the
 *  height-field pipeline's own working, tested code stays completely untouched, per this session's
 *  explicit "keep the old approach as a fallback" decision. */
export function materializeMeshWrapShapes(
  outputLayerId: string, runs: MeshWrapMaterializeRun[], sourceLabel = 'Mesh Wrap',
): { created: number; error?: string } {
  const containerEl = document.getElementById(`shapes-layer-${outputLayerId}`);
  if (!containerEl) {
    return {
      created: 0,
      error: 'No live layer group found for that layer -- open the 2D editor and select it there '
        + 'at least once (so its layer group actually renders) before inserting into it.',
    };
  }
  const container = SVG(containerEl as unknown as SVGElement);

  const newRecords: Record<string, ShapeRecord> = {};
  let created = 0;
  for (const run of runs) {
    if (run.points.length < 2) continue;
    const exterior: Point[] = run.points.map(([x, y]) => [x * OUTPUT_SCALE, y * OUTPUT_SCALE]);
    const shapeInstance = createSvgShape(container, [{ exterior, holes: [] }], !run.closed);
    const id = crypto.randomUUID();
    newRecords[id] = {
      id,
      shapeClass: 'mesh-wrap-projection',
      shapeInstance,
      label: `${sourceLabel} ${created + 1}`,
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

import type { RefObject } from 'react';
import { createSvgNestedGroupShape, backendPolygonsToRings } from '../VectorShape/svg_shape';
import type { PatternCell } from '../VectorShape/svg_shape';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import type { ShapeOriginData, ShapesDict, ShapeObjItem, OriginType } from '../../../types';

export interface UsePatternInsertionArgs {
    // drawInstance/getActiveContainer/shapeLayerGroupsRef hold untyped svg.js instances, matching
    // svg_shape.ts's own established convention.
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapeLayerGroupsRef: RefObject<Map<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapesRef: RefObject<ShapesDict>;
    uniActiveIdRef: RefObject<string>;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
    setGhostPolygons: (polys: number[][][][] | null) => void;
}

/** Inserts a `PatternModule` build result as a two-level nested SVG group: one outer
 *  `<g id="patternId">` containing one `<g id="cellId">` per cell (ungrouping the outer group
 *  yields per-cell shapes). Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes extraction
 *  item — pick up opportunistically whenever a handler is touched/self-contained). Last piece of
 *  the original insert/update-shape cluster. */
export function usePatternInsertion(args: UsePatternInsertionArgs) {
    const {
        drawInstance, getActiveContainer, shapeLayerGroupsRef, shapesRef, uniActiveIdRef,
        createShapes, setGhostPolygons,
    } = args;

    /** Per-cell seed reuse (ROADMAP 2.46): clone a face element's own origin recipe for one
     *  generated cell, folding in the actual seed the backend used for that cell so the geometry
     *  is reproducible if the ungrouped shape is later re-edited/rebuilt. 'smart' shapes carry
     *  their seed as an ordinary generator arg (`args.seed`, consumed by each smart_shapes
     *  function's own `np.random.seed(seed)` call — see func_interface's auto-generated 'seed'
     *  param); 'module' chains have no such field on ShapeModuleData/ChainNodeData today, so it's
     *  folded into the chain node's new root-only `seed` field instead (mirrors ShapeModule's own
     *  `seed` constructor param — see `_chain_node_to_module_data`/`_shape_module_data_to_py` in
     *  api.py). Returns undefined when there's no source origin to clone from (e.g. the original
     *  face-element shape was since deleted) or nothing to reproduce (seed is null/undefined —
     *  a static/non-random face element). */
    const buildCellOrigin = (sourceOrigin: ShapeOriginData | undefined, seed: number | null | undefined): ShapeOriginData | undefined => {
        if (!sourceOrigin) return undefined;
        if (seed == null) return structuredClone(sourceOrigin);
        if (sourceOrigin.type === 'smart') {
            return { type: 'smart', shapeName: sourceOrigin.shapeName, args: { ...sourceOrigin.args, seed } };
        }
        if (sourceOrigin.type === 'module') {
            return {
                type: 'module',
                module: structuredClone(sourceOrigin.module),
                chainNode: { ...structuredClone(sourceOrigin.chainNode), seed },
            };
        }
        return structuredClone(sourceOrigin);
    };

    const insertPatternGrouped = (patternId: string, cells: { cell_id: string; polygons: number[][][][]; source_id?: string; seed?: number | null }[], targetLayerId?: string, isBackground = false, name?: string) => {
        if (!drawInstance.current || cells.length === 0) return;
        const container = targetLayerId
            ? (shapeLayerGroupsRef.current.get(targetLayerId) ?? drawInstance.current!)
            : getActiveContainer();

        const patternCells: PatternCell[] = cells
            .map(c => ({
                id: c.cell_id,
                rings: backendPolygonsToRings(c.polygons),
                origin: buildCellOrigin(c.source_id ? shapesRef.current[c.source_id]?.origin : undefined, c.seed),
            }))
            .filter(c => c.rings.length > 0);

        if (patternCells.length === 0) return;

        const inst = createSvgNestedGroupShape(container, patternId, patternCells);
        (inst.node as SVGElement).classList.add('smart-shape');
        const existingLabels = Object.values(shapesRef.current).map(s => s.label ?? '');
        // A name the user typed is used as it is unless taken (then numbered); without one the shapes are numbered 'Pattern 1', 'Pattern 2', ...
        const typed = name?.trim();
        const uniqueLabel = typed && !existingLabels.includes(typed) ? typed : nextShapeLabel(typed || 'Pattern', existingLabels);
        createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: 'smart-shape', id: '', label: uniqueLabel, ...(isBackground ? { isBackground: true } : {}) }], 'action', targetLayerId ?? uniActiveIdRef.current);
        setGhostPolygons(null);
    };

    return { insertPatternGrouped };
}

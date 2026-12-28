import { useEffect } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import type { ShapeId, ShapeRecord } from '../../../types';

export interface UseSubtractEraseExemptStripingArgs {
    shapeType: string;
    substractMode: boolean;
    eraserMode: 'shapes' | 'polygons' | 'vertices' | 'edges';
    isShapeExemptFromSubtractErase: (shapeId: ShapeId, shapeRecord: ShapeRecord) => boolean;
}

/** ROADMAP ("when the substract tool or erase vertices is active not all shapes are able to be
 *  modified by it... those shapes that are not interactable shall receive a different style (a
 *  striped pattern) and... a lower z-index... to indicate that we wont modify them"): toggles
 *  `.subtract-erase-exempt` (a distinct hatch, see svg_grid.tsx's `hatch-pattern-exempt` /
 *  index.css) on every shape `isShapeExemptFromSubtractErase` returns true for, live, whenever
 *  Substract (Split Path) or the Eraser's `vertices`/`edges` modes is the active tool -- same
 *  toggle-a-class-from-a-plain-effect precedent as `Channels/useChannelDependencyHighlight.ts`'s
 *  `.channel-dependent-highlight`. The class itself is removed (not left dangling) the instant
 *  neither mode is active, since re-running with an empty-effectively predicate on every other
 *  shapeType/eraserMode change already clears it -- no separate cleanup effect needed. */
export function useSubtractEraseExemptStriping({
    shapeType, substractMode, eraserMode, isShapeExemptFromSubtractErase,
}: UseSubtractEraseExemptStripingArgs) {
    const shapesPerLayer = useEditorStore(s => s.shapesPerLayer);
    useEffect(() => {
        const active = substractMode || (shapeType === 'eraser' && (eraserMode === 'vertices' || eraserMode === 'edges'));
        for (const dict of Object.values(shapesPerLayer)) {
            for (const [id, record] of Object.entries(dict)) {
                const node = record.shapeInstance.node as SVGElement;
                const exempt = active && isShapeExemptFromSubtractErase(id as ShapeId, record);
                node.classList.toggle('subtract-erase-exempt', exempt);
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps -- isShapeExemptFromSubtractErase is
        // a plain function recreated every render (not memoized), including it would re-run this
        // effect every render for no reason; substractMode/shapeType/eraserMode/shapesPerLayer are
        // the only real triggers, same reasoning as useChannelDependencyHighlight.ts's own deps.
    }, [substractMode, shapeType, eraserMode, shapesPerLayer]);
}

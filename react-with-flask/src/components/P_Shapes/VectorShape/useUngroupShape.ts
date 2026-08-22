import type { RefObject } from 'react';
import { SvgNestedGroupShape, createSvgShape, createSvgShapeGroup } from './svg_shape';
import { useEditorStore } from '../../../stores/editorStore';
import type { ShapeId, ShapeRecord, ShapesDict, SelectedShapeEntry, SvgShape } from '../../../types';

export interface UseUngroupShapeArgs {
    shapes: ShapesDict;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drawInstance/getActiveContainer
    // return untyped svg.js instances, matching svg_shape.ts's own established convention for
    // this library (see its ~25 deliberate any casts).
    drawInstance: RefObject<any>;
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
}

/** Ungroups a multi-part shape one level: a nested-group pattern (`SvgNestedGroupShape`, e.g. an
 *  inserted lattice pattern) explodes into one real shape per cell; a flat multi-ring shape
 *  explodes into one shape per ring. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's P_Shapes
 *  extraction item — pick up opportunistically whenever a handler is touched/self-contained). */
export function useUngroupShape(args: UseUngroupShapeArgs) {
    const {
        shapes, drawInstance, getActiveContainer, elementToShapeIdRef, setShapes,
        addHoverListeners,
    } = args;

    return (id: ShapeId) => {
        const record = shapes[id];
        if (!record) return;
        if (!drawInstance.current) return;
        useEditorStore.getState().cleanRedoStack();

        // Nested group (pattern): ungroup one level → one shape per cell
        if (record.shapeInstance instanceof SvgNestedGroupShape) {
            const cells = record.shapeInstance.cells.filter(c => c.rings.length > 0);
            if (cells.length === 0) return;
            const container = getActiveContainer();
            const newRecords: ShapeRecord[] = cells.map((cell, i) => {
                const newId = `${Date.now()}_${i}`;
                const inst = cell.rings.length > 1
                    ? createSvgShapeGroup(container, cell.rings)
                    : createSvgShape(container, cell.rings);
                (inst.node as SVGElement).id = cell.id;
                (inst.node as SVGElement).classList.add(record.shapeClass);
                addHoverListeners(inst, newId);
                return {
                    id: newId,
                    shapeClass: record.shapeClass,
                    shapeInstance: inst,
                    label: record.label ? `${record.label}_${i + 1}` : undefined,
                    layerId: record.layerId,
                    // Per-cell seed reuse (ROADMAP 2.46): if this cell carries a captured
                    // generation recipe (origin, with the actual per-cell seed folded in), the
                    // ungrouped shape keeps it, so it stays re-editable/reproducible instead of
                    // becoming a plain dumb shape.
                    origin: cell.origin,
                };
            });
            record.shapeInstance.remove();
            const originalRings = record.shapeInstance.rings;
            useEditorStore.getState().pushUndoableAction({
                label: 'UNGROUP_SHAPE',
                undo: () => {
                    record.shapeInstance.plot(originalRings);
                    newRecords.forEach(rec => rec.shapeInstance.hide());
                    elementToShapeIdRef.current.set(record.shapeInstance.node, record.id);
                    setShapes(prev => {
                        const next = { ...prev, [record.id]: record };
                        for (const rec of newRecords) delete next[rec.id];
                        return next;
                    });
                },
                redo: () => {
                    record.shapeInstance.plot([originalRings[0]]);
                    elementToShapeIdRef.current.set(record.shapeInstance.node, record.id);
                    for (const rec of newRecords) {
                        elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                        rec.shapeInstance.show();
                    }
                    setShapes(prev => {
                        const next = { ...prev, [record.id]: { ...record } };
                        for (const rec of newRecords) next[rec.id] = rec;
                        return next;
                    });
                },
            });
            setShapes(prev => {
                const next = { ...prev };
                delete next[id];
                for (const rec of newRecords) next[rec.id] = rec;
                return next;
            });
            useEditorStore.getState().setSelectedShapeIds(newRecords.map(r => [r.id, [], []] as SelectedShapeEntry));
            return;
        }

        // Flat group: ungroup into individual ring shapes (existing behaviour)
        if (record.shapeInstance.rings.length < 2) return;
        if (record.shapeClass === 'smart-shape') return;

        const rings = record.shapeInstance.rings;
        const newRecords: ShapeRecord[] = rings.slice(1).map((ring, i) => {
            const newId = `${Date.now()}_${i + 1}`;
            const inst = createSvgShape(getActiveContainer(), [ring]);
            (inst.node as SVGElement).classList.add(record.shapeClass);
            addHoverListeners(inst, newId);
            return {
                id: newId,
                shapeClass: record.shapeClass,
                shapeInstance: inst,
                label: record.label ? `${record.label}_${i + 2}` : undefined,
            };
        });

        // Update primary to only have first ring
        record.shapeInstance.plot([rings[0]]);
        const updatedPrimary: ShapeRecord = {
            ...record,
            label: record.label ? `${record.label}_1` : record.label,
        };

        useEditorStore.getState().pushUndoableAction({
            label: 'UNGROUP_SHAPE',
            undo: () => {
                record.shapeInstance.plot(rings);
                newRecords.forEach(rec => rec.shapeInstance.hide());
                elementToShapeIdRef.current.set(record.shapeInstance.node, record.id);
                setShapes(prev => {
                    const next = { ...prev, [record.id]: record };
                    for (const rec of newRecords) delete next[rec.id];
                    return next;
                });
            },
            redo: () => {
                record.shapeInstance.plot([rings[0]]);
                elementToShapeIdRef.current.set(record.shapeInstance.node, record.id);
                for (const rec of newRecords) {
                    elementToShapeIdRef.current.set(rec.shapeInstance.node, rec.id);
                    rec.shapeInstance.show();
                }
                setShapes(prev => {
                    const next = { ...prev, [record.id]: { ...record } };
                    for (const rec of newRecords) next[rec.id] = rec;
                    return next;
                });
            },
        });
        setShapes(prev => {
            const next = { ...prev, [id]: updatedPrimary };
            for (const rec of newRecords) next[rec.id] = rec;
            return next;
        });
        useEditorStore.getState().setSelectedShapeIds([[id, [], []], ...newRecords.map(r => [r.id, [], []] as SelectedShapeEntry)]);
    };
}

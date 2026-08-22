import type { RefObject } from 'react';
import { createSvgShape, createSvgShapeGroup, backendPolygonsToRings, getAllInstances } from '../VectorShape/svg_shape';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeId, ShapeRecord, ShapeOriginData, ShapesDict, ShapeObjItem, SelectedShapeEntry,
    SvgShape, OriginType,
} from '../../../types';

export interface UseSmartShapeInsertionArgs {
    shapes: ShapesDict;
    selectedShapeIds: SelectedShapeEntry[];
    // drawInstance/getActiveContainer/shapeLayerGroupsRef hold untyped svg.js instances, matching
    // svg_shape.ts's own established convention.
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapeLayerGroupsRef: RefObject<Map<string, any>>; // eslint-disable-line @typescript-eslint/no-explicit-any
    shapesRef: RefObject<ShapesDict>;
    uniActiveIdRef: RefObject<string>;
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    setGhostPolygons: (polys: number[][][][] | null) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
    createShapes: (e: MouseEvent | KeyboardEvent, shapeObjArr: ShapeObjItem[], originType?: OriginType, layerId?: string, allowAutoMerge?: boolean) => void;
}

/** Insert-as-new / replace-selected-in-place for smart shapes — the two entry points
 *  SmartShapeForm's Insert/Update buttons call. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's
 *  P_Shapes extraction item — pick up opportunistically whenever a handler is touched/self-
 *  contained). */
export function useSmartShapeInsertion(args: UseSmartShapeInsertionArgs) {
    const {
        shapes, selectedShapeIds, drawInstance, getActiveContainer, shapeLayerGroupsRef,
        shapesRef, uniActiveIdRef, elementToShapeIdRef, setShapes, setGhostPolygons,
        addHoverListeners, createShapes,
    } = args;

    /** Scale + translate raw shapely coordinates into SVG space and insert as shapes.
     *  ROADMAP: multi-part results insert as ONE combined path by default (`createSvgShape`
     *  already draws every part as its own subpath within a single `d` string — see
     *  `ringsToPathD`), matching how `updateSmartShape` below already behaved unconditionally.
     *  `keepPartsSeparate: true` (SmartShapeForm's lock/unlock toggle) reproduces the old
     *  always-grouped behavior instead (`<g>` with one independently-selectable `<path>` per
     *  part) for whoever wants to edit sub-parts individually.
     *  treatLabelAsFinal: when true, `label` is already a complete, possibly user-edited name
     *  (e.g. SmartShapeForm's instanceName, itself pre-suggested via nextShapeLabel) — use it
     *  verbatim unless it collides, instead of numbering it again on top of its own number. */
    const insertSmartShape = (polygons: number[][][][], label: string, dumb = false, shapeName?: string, args?: Record<string, unknown>, targetLayerId?: string, transform?: { scale: number; tx: number; ty: number }, treatLabelAsFinal = false, keepPartsSeparate = false, isBackground = false) => {
        if (!drawInstance.current || polygons.length === 0) return;
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {} } : undefined;

        const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x, y] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x, y] as Point)),
        }));

        const container = targetLayerId
            ? (shapeLayerGroupsRef.current.get(targetLayerId) ?? drawInstance.current!)
            : getActiveContainer();

        const inst = (keepPartsSeparate && rings.length > 1)
            ? createSvgShapeGroup(container, rings)
            : createSvgShape(container, rings);
        (inst.node as SVGElement).classList.add(cls);
        const existingLabels = Object.values(shapesRef.current).map(s => s.label ?? '');
        // The suggested `label` can be stale (e.g. SmartShapeForm's instance-name field only
        // re-suggests when the shape type or its "n" changes, not on every keystroke/insert), so
        // it may already carry a trailing " N" from a previous suggestion. Strip that before
        // treating it as a fresh base — otherwise a collision falls back to numbering the
        // already-numbered string itself ("...Polygon 1" + " 1" -> "...Polygon 1 1") instead of
        // incrementing ("...Polygon 1" -> "...Polygon 2").
        const uniqueLabel = treatLabelAsFinal && !existingLabels.includes(label)
            ? label
            : nextShapeLabel(label.replace(/ \d+$/, ''), existingLabels);
        createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: cls, id: '', label: uniqueLabel, origin, ...(isBackground ? { isBackground: true } : {}) }], 'action', targetLayerId ?? uniActiveIdRef.current);
        setGhostPolygons(null);
    };

    /** Replace the currently selected smart shape with newly generated polygons (from the Edit
     *  shape form). */
    const updateSmartShape = (polygons: number[][][][], dumb = false, shapeName?: string, args?: Record<string, unknown>) => {
        if (selectedShapeIds.length !== 1 || !drawInstance.current || polygons.length === 0) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape) return;
        useEditorStore.getState().cleanRedoStack();
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {} } : undefined;
        const rings = backendPolygonsToRings(polygons).map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x, y] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x, y] as Point)),
        }));
        getAllInstances(shape).forEach(inst => inst.hide());
        const newId = Date.now().toString();
        const newInst = createSvgShape(getActiveContainer(), rings);
        (newInst.node as SVGElement).classList.add(cls);
        addHoverListeners(newInst, newId);
        const newRecord: ShapeRecord = {
            id: newId, shapeClass: cls,
            shapeInstance: newInst,
            label: shape.label,
            origin,
            // ROADMAP: shape creation/last-modified date tracking -- editing an existing smart
            // shape replaces its ShapeRecord under a brand-new id (see above), so `createdAt` must
            // be carried over explicitly here or it reads as freshly-created on every edit;
            // `updatedAt` is genuinely new each time, since this IS the real "shape modified"
            // commit point for smart-shape edits.
            createdAt: shape.createdAt ?? new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };
        useEditorStore.getState().pushUndoableAction({
            label: 'UNION_SHAPES',
            undo: () => {
                newRecord.shapeInstance.hide();
                elementToShapeIdRef.current.set(shape.shapeInstance.node, shape.id);
                shape.shapeInstance.show();
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[newRecord.id];
                    next[shape.id] = shape;
                    return next;
                });
            },
            redo: () => {
                shape.shapeInstance.hide();
                newRecord.shapeInstance.show();
                elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newRecord.id);
                setShapes(prev => {
                    const next = { ...prev, [newRecord.id]: newRecord };
                    delete next[shape.id];
                    return next;
                });
            },
        });
        setShapes(prev => { const next = { ...prev, [newId]: newRecord }; delete next[id]; return next; });
        useEditorStore.getState().setSelectedShapeIds([[newId, [], []]]);
        setGhostPolygons(null);
    };

    return { insertSmartShape, updateSmartShape };
}

import type { RefObject } from 'react';
import { createSvgShape, createSvgShapeGroup, backendPolygonsToRings, getAllInstances, createSvgColorGroupedShape, groupRingsByColor } from '../VectorShape/svg_shape';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { useEditorStore } from '../../../stores/editorStore';
import { recomputeGroupMembers, recomputeGroupColorRule } from './useGroupExplode';
import type {
    Point, ShapeId, ShapeRecord, ShapeOriginData, ShapesDict, ShapeObjItem, SelectedShapeEntry,
    SvgShape, OriginType, ShapeGrouping, GroupColorRule,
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
    /** ROADMAP: "the smart shape anchor shall be the middle of current view... only for newly
     *  created shapes" -- a freshly generated smart shape's own geometry always sits at its
     *  backend-native, anchor-relative coordinates (centered near world origin); `insertSmartShape`
     *  centers a brand-new shape here and records the offset it used (`ShapeRecord.positionOffset`)
     *  so `updateSmartShape`/re-roll can REAPPLY the same offset later instead of recomputing (or
     *  losing) it -- see `positionOffset`'s own doc comment in types.ts. */
    viewBoxCenter: { x: number; y: number };
}

/** Insert-as-new / replace-selected-in-place for smart shapes — the two entry points
 *  SmartShapeForm's Insert/Update buttons call. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's
 *  P_Shapes extraction item — pick up opportunistically whenever a handler is touched/self-
 *  contained). */
export function useSmartShapeInsertion(args: UseSmartShapeInsertionArgs) {
    const {
        shapes, selectedShapeIds, drawInstance, getActiveContainer, shapeLayerGroupsRef,
        shapesRef, uniActiveIdRef, elementToShapeIdRef, setShapes, setGhostPolygons,
        addHoverListeners, createShapes, viewBoxCenter,
    } = args;

    /** Bounding-box-center-to-`target` translation for a set of rings, `{x:0,y:0}` when empty. */
    const centeringOffset = (rings: { exterior: Point[]; holes: Point[][] }[], target: { x: number; y: number }) => {
        const pts = rings.flatMap(r => [...r.exterior, ...r.holes.flat()]);
        if (pts.length === 0) return { x: 0, y: 0 };
        const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
        return {
            x: target.x - (Math.min(...xs) + Math.max(...xs)) / 2,
            y: target.y - (Math.min(...ys) + Math.max(...ys)) / 2,
        };
    };
    const translateRings = (rings: { exterior: Point[]; holes: Point[][] }[], off: { x: number; y: number }) =>
        rings.map(({ exterior, holes }) => ({
            exterior: exterior.map(([x, y]) => [x + off.x, y + off.y] as Point),
            holes: holes.map(hole => hole.map(([x, y]) => [x + off.x, y + off.y] as Point)),
        }));

    /** Scale + translate raw shapely coordinates into SVG space and insert as shapes.
     *  ROADMAP: multi-part results insert as ONE combined path by default (`createSvgShape`
     *  already draws every part as its own subpath within a single `d` string — see
     *  `ringsToPathD`), matching how `updateSmartShape` below already behaved unconditionally.
     *  `keepPartsSeparate: true` (SmartShapeForm's lock/unlock toggle) reproduces the old
     *  always-grouped behavior instead (`<g>` with one independently-selectable `<path>` per
     *  part) for whoever wants to edit sub-parts individually.
     *  treatLabelAsFinal: when true, `label` is already a complete, possibly user-edited name
     *  (e.g. SmartShapeForm's instanceName, itself pre-suggested via nextShapeLabel) — use it
     *  verbatim unless it collides, instead of numbering it again on top of its own number.
     *  groupColorRule/resolvedColors: SmartShapeForm's pre-insert Color section -- when both are
     *  present alongside `grouping`, the shape is drawn straight away as an `SvgColorGroupedShape`
     *  (same rendering `useGroupColorRule.ts`'s post-insert apply already uses) instead of a plain
     *  flat-fill shape, so the color rule the user configured before Insert actually shows up on
     *  the committed shape immediately rather than needing a follow-up edit in ShapePropsPanel to
     *  trigger the first resolve. `resolvedColors` here is `pendingResolvedColors` from
     *  SmartShapeForm's own last live-preview fetch (same request, same resolution the ghost
     *  preview itself used) -- not a fresh round trip. Takes priority over `keepPartsSeparate`
     *  (a color-grouped shape is already one selectable `<g>` per Phase 5's own convention). */
    const insertSmartShape = (polygons: number[][][][], label: string, dumb = false, shapeName?: string, args?: Record<string, unknown>, targetLayerId?: string, transform?: { scale: number; tx: number; ty: number }, treatLabelAsFinal = false, keepPartsSeparate = false, isBackground = false, grouping?: ShapeGrouping, groupColorRule?: GroupColorRule, resolvedColors?: Record<string, string>) => {
        if (!drawInstance.current || polygons.length === 0) return;
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {} } : undefined;

        const rawRings = backendPolygonsToRings(polygons);
        const positionOffset = centeringOffset(rawRings, viewBoxCenter);
        const rings = translateRings(rawRings, positionOffset);

        const container = targetLayerId
            ? (shapeLayerGroupsRef.current.get(targetLayerId) ?? drawInstance.current!)
            : getActiveContainer();

        const inst = (grouping && groupColorRule && resolvedColors)
            ? createSvgColorGroupedShape(container, groupRingsByColor(rings, grouping.groupKeys, grouping.groupBy, groupColorRule, resolvedColors))
            : (keepPartsSeparate && rings.length > 1)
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
        createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: cls, id: '', label: uniqueLabel, origin, ...(isBackground ? { isBackground: true } : {}), ...(grouping ? { grouping } : {}), ...(groupColorRule ? { groupColorRule } : {}), ...(resolvedColors ? { resolvedColors } : {}), positionOffset }], 'action', targetLayerId ?? uniActiveIdRef.current);
        setGhostPolygons(null);
    };

    /** Replace the currently selected smart shape with newly generated polygons (from the Edit
     *  shape form). `groupColorRule`/`resolvedColors`, when passed (SmartShapeForm's Color section
     *  pending state, carried forward through an update-mode auto-commit -- see
     *  `autoCommitIfUpdate` in SmartShapeForm.tsx), take priority over the old shape's own
     *  carried-forward rule (`recomputeGroupColorRule`) -- the user actively configured a rule in
     *  THIS session, so it should win over whatever the shape had before this edit started. */
    const updateSmartShape = (polygons: number[][][][], dumb = false, shapeName?: string, args?: Record<string, unknown>, grouping?: ShapeGrouping, groupColorRule?: GroupColorRule, resolvedColors?: Record<string, string>) => {
        if (selectedShapeIds.length !== 1 || !drawInstance.current || polygons.length === 0) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape) return;
        useEditorStore.getState().cleanRedoStack();
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {} } : undefined;
        // REAPPLY the shape's own existing positionOffset (don't recompute it) so an edit doesn't
        // silently snap the shape back to world origin -- see positionOffset's doc comment.
        const positionOffset = shape.positionOffset ?? { x: 0, y: 0 };
        const rings = translateRings(backendPolygonsToRings(polygons), positionOffset);
        getAllInstances(shape).forEach(inst => inst.hide());
        const newId = Date.now().toString();
        const colorFields = groupColorRule
            ? { groupColorRule, resolvedColors: resolvedColors ?? {} }
            : recomputeGroupColorRule(shape, grouping);
        const newInst = (grouping && colorFields.groupColorRule && colorFields.resolvedColors)
            ? createSvgColorGroupedShape(getActiveContainer(), groupRingsByColor(rings, grouping.groupKeys, grouping.groupBy, colorFields.groupColorRule, colorFields.resolvedColors))
            : createSvgShape(getActiveContainer(), rings);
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
            grouping,
            ...(shape.positionOffset ? { positionOffset: shape.positionOffset } : {}),
            ...colorFields,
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
        // Phase 4: same re-point-and-recompute as useRerollSmartShape.ts's reroll -- an Update-form
        // commit replaces the shape under a new id too, so any exploded leaves need to follow it.
        if (grouping) {
            recomputeGroupMembers(id, newId, grouping, newInst.rings, setShapes);
        }
    };

    return { insertSmartShape, updateSmartShape };
}

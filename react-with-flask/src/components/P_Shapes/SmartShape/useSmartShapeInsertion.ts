import { getLastGeneratedAnchor } from './lastGeneratedAnchor';
import type { RefObject } from 'react';
import { createSvgShape, createSvgShapeGroup, backendPolygonsToRings, getAllInstances, createSvgColorGroupedShape, groupRingsByColor, allShapePoints } from '../VectorShape/svg_shape';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { minMax } from '../../../utils/mathUtils';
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
    setShapes: (updater: (prev: ShapesDict) => ShapesDict, layerId?: string) => void;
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
    /** Set by Stamp/Draw (`useShapeInsertGestures.ts`) to place the next inserted shape's bbox centre here
     *  instead of at the camera; reset to null as soon as it is used. */
    centerOverrideRef?: { current: { x: number; y: number } | null };
    /** How far the anchor marker was dragged in Manual mode (zero otherwise): the shape is placed that far from its target
     *  centre, as the preview showed it. */
    anchorOffsetRef?: { current: { x: number; y: number } };
}

/** Insert-as-new / replace-selected-in-place for smart shapes — the two entry points
 *  SmartShapeForm's Insert/Update buttons call. Extracted verbatim from `P_Shapes.tsx` (ROADMAP's
 *  P_Shapes extraction item — pick up opportunistically whenever a handler is touched/self-
 *  contained). */
export function useSmartShapeInsertion(args: UseSmartShapeInsertionArgs) {
    const {
        shapes, selectedShapeIds, drawInstance, getActiveContainer, shapeLayerGroupsRef,
        shapesRef, uniActiveIdRef, elementToShapeIdRef, setShapes, setGhostPolygons,
        addHoverListeners, createShapes, viewBoxCenter, centerOverrideRef, anchorOffsetRef,
    } = args;

    /** Bounding-box center of a set of rings, `null` when empty. */
    const boundingBoxCenter = (rings: { exterior: Point[]; holes: Point[][] }[]): { x: number; y: number } | null => {
        const pts = rings.flatMap(r => [...r.exterior, ...r.holes.flat()]);
        if (pts.length === 0) return null;
        // BUG FIX ("RangeError: Maximum call stack size exceeded"): a shape-module bound to a
        // lattice cell (or any other large generated point set) can exceed the JS engine's
        // per-call spread-argument limit -- confirmed live in the sibling ghost-preview bbox
        // computation, same underlying pattern. `minMax` has no such limit.
        const [minXv, maxXv] = minMax(pts.map(p => p[0]));
        const [minYv, maxYv] = minMax(pts.map(p => p[1]));
        return { x: (minXv + maxXv) / 2, y: (minYv + maxYv) / 2 };
    };
    /** Bounding-box-center-to-`target` translation for a set of rings, `{x:0,y:0}` when empty. */
    const centeringOffset = (rings: { exterior: Point[]; holes: Point[][] }[], target: { x: number; y: number }) => {
        const center = boundingBoxCenter(rings);
        if (!center) return { x: 0, y: 0 };
        return { x: target.x - center.x, y: target.y - center.y };
    };
    /** Vector from the bounding-box centre of `rings` to the anchor point of the last preview result, `null` when the generator reported none. */
    const anchorVectorFromBox = (rings: { exterior: Point[]; holes: Point[][] }[]): { x: number; y: number } | null => {
        const anchor = getLastGeneratedAnchor();
        const c = boundingBoxCenter(rings);
        return anchor && c ? { x: anchor.x - c.x, y: anchor.y - c.y } : null;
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
    const insertSmartShape = (polygons: number[][][][], label: string, dumb = false, shapeName?: string, args?: Record<string, unknown>, targetLayerId?: string, transform?: { scale: number; tx: number; ty: number }, treatLabelAsFinal = false, keepPartsSeparate = false, isBackground = false, grouping?: ShapeGrouping, groupColorRule?: GroupColorRule, resolvedColors?: Record<string, string>, presetId?: string) => {
        if (!drawInstance.current || polygons.length === 0) return;
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {}, ...(presetId ? { presetId } : {}) } : undefined;

        const rawRings = backendPolygonsToRings(polygons);
        const overrideCenter = centerOverrideRef?.current ?? null;
        if (centerOverrideRef) centerOverrideRef.current = null;
        const base = overrideCenter ?? viewBoxCenter;
        const ao = anchorOffsetRef?.current;
        const positionOffset = centeringOffset(rawRings, { x: base.x + (ao?.x ?? 0), y: base.y + (ao?.y ?? 0) });
        const rings = translateRings(rawRings, positionOffset);
        const anchorFromBox = anchorVectorFromBox(rawRings);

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
        createShapes(new MouseEvent('click'), [{ shapeInstance: inst, shapeClass: cls, id: '', label: uniqueLabel, origin, ...(isBackground ? { isBackground: true } : {}), ...(grouping ? { grouping } : {}), ...(groupColorRule ? { groupColorRule } : {}), ...(resolvedColors ? { resolvedColors } : {}), positionOffset, ...(anchorFromBox ? { anchorFromBox } : {}) }], 'action', targetLayerId ?? uniActiveIdRef.current);
        // The preview stays after inserting (no `setGhostPolygons(null)`): more insertions are likely, and the
        // user can close the panel when done.
    };

    /** Replace the currently selected smart shape with newly generated polygons (from the Edit
     *  shape form). `groupColorRule`/`resolvedColors`, when passed (SmartShapeForm's Color section
     *  pending state, carried forward through an update-mode auto-commit -- see
     *  `autoCommitIfUpdate` in SmartShapeForm.tsx), take priority over the old shape's own
     *  carried-forward rule (`recomputeGroupColorRule`) -- the user actively configured a rule in
     *  THIS session, so it should win over whatever the shape had before this edit started. */
    const updateSmartShape = (polygons: number[][][][], dumb = false, shapeName?: string, args?: Record<string, unknown>, grouping?: ShapeGrouping, groupColorRule?: GroupColorRule, resolvedColors?: Record<string, string>, presetId?: string, asCopy = false) => {
        if (selectedShapeIds.length !== 1 || !drawInstance.current || polygons.length === 0) return;
        const id = selectedShapeIds[0][0];
        const shape = shapes[id];
        if (!shape) return;
        useEditorStore.getState().cleanRedoStack();
        const cls = dumb ? 'dumb-shape' : 'smart-shape';
        const origin: ShapeOriginData | undefined = (!dumb && shapeName) ? { type: 'smart', shapeName, args: args ?? {}, ...(presetId ? { presetId } : {}) } : undefined;
        // BUG FIX (direct ask: "when i have anchored a shape on the center or centroid - then
        // changing the shape scale (or radius) would not alter the center or centroid... but
        // changing the radius for circle sectors alters the position drastically. look at the
        // anchor math and fix it"): this used to REAPPLY the shape's frozen `positionOffset`
        // (recorded once at the ORIGINAL insert) verbatim onto the NEW geometry -- but a raw
        // backend shape's own bounding-box-center-to-local-origin relationship is not fixed as
        // radius/params change (confirmed for circle_sectors specifically: its anchor is stored as
        // a FRACTION OF RADIUS, so the raw geometry's own local position shifts with radius even
        // before any frontend offset is applied). Reapplying the old absolute offset therefore
        // translated the new geometry to the wrong place -- the fix is to keep the shape's
        // bounding-box center pinned at wherever it CURRENTLY sits on screen (recomputed fresh
        // against the OLD instance's real on-canvas position), not to reuse a stale number.
        const oldWorldCenter = boundingBoxCenter(
            (() => { const p = allShapePoints(shape.shapeInstance.rings); return [{ exterior: p, holes: [] }]; })(),
        ) ?? { x: 0, y: 0 };
        // The shape's anchor point (when the generator reports one) is what stays put, not its box centre: that moves when a parameter changes the extent
        // unevenly (circle rays n=4 -> n=3 grows no ray on one side). The old anchor lies where the old box centre is plus the stored box-to-anchor vector.
        const newRaw = backendPolygonsToRings(polygons);
        const newAnchorFromBox = anchorVectorFromBox(newRaw);
        const baseOffset = (shape.anchorFromBox && newAnchorFromBox && boundingBoxCenter(newRaw))
            ? (() => {
                const nc = boundingBoxCenter(newRaw)!;
                const oldAnchorWorld = { x: oldWorldCenter.x + shape.anchorFromBox.x, y: oldWorldCenter.y + shape.anchorFromBox.y };
                return { x: oldAnchorWorld.x - (nc.x + newAnchorFromBox.x), y: oldAnchorWorld.y - (nc.y + newAnchorFromBox.y) };
            })()
            : centeringOffset(newRaw, oldWorldCenter);
        // A copy sits a little beside the original (about 3% of the view) so both can be seen.
        const copyShift = asCopy ? 300 / (useEditorStore.getState().zoom || 1) : 0;
        const positionOffset = { x: baseOffset.x + copyShift, y: baseOffset.y + copyShift };
        const rings = translateRings(backendPolygonsToRings(polygons), positionOffset);
        if (!asCopy) getAllInstances(shape).forEach(inst => inst.hide());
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
            label: asCopy ? `${shape.label ?? 'Shape'} copy` : shape.label,
            origin,
            // ROADMAP: shape creation/last-modified date tracking -- editing an existing smart
            // shape replaces its ShapeRecord under a brand-new id (see above), so `createdAt` must
            // be carried over explicitly here or it reads as freshly-created on every edit;
            // `updatedAt` is genuinely new each time, since this IS the real "shape modified"
            // commit point for smart-shape edits.
            createdAt: shape.createdAt ?? new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            grouping,
            // Store the freshly-recomputed offset (not the stale `shape.positionOffset`) -- this
            // record's own geometry was translated by `positionOffset` above, so THIS is the value
            // that actually corresponds to it now.
            positionOffset,
            ...(newAnchorFromBox ? { anchorFromBox: newAnchorFromBox } : {}),
            ...colorFields,
        };
        if (asCopy) {
            // The original stays as it is; the edited shape is added next to it.
            useEditorStore.getState().pushUndoableAction({
                label: 'CREATE_SHAPES',
                undo: () => {
                    newRecord.shapeInstance.hide();
                    setShapes(prev => { const next = { ...prev }; delete next[newRecord.id]; return next; });
                },
                redo: () => {
                    newRecord.shapeInstance.show();
                    elementToShapeIdRef.current.set(newRecord.shapeInstance.node, newRecord.id);
                    setShapes(prev => ({ ...prev, [newRecord.id]: newRecord }), shape.layerId);
                },
            });
            setShapes(prev => ({ ...prev, [newId]: newRecord }), shape.layerId);
            useEditorStore.getState().setSelectedShapeIds([[newId, [], []]]);
            setGhostPolygons(null);
            return;
        }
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

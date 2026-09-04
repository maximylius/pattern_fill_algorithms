import type { RefObject } from 'react';
import { createSvgShape } from '../VectorShape/svg_shape';
import { useEditorStore } from '../../../stores/editorStore';
import type {
    Point, ShapeId, ShapeRecord, ShapesDict, ShapeRings, SvgShape, ShapeGrouping,
} from '../../../types';

/** Carry a `groupColorRule`/`resolvedColors` forward from the OLD shape onto its replacement's
 *  `ShapeRecord` literal when a smart shape gets replaced under a new id (edit/re-roll) -- the
 *  color-rule counterpart to `recomputeGroupMembers` below, but for the shape's own color cache
 *  rather than its "Explode" leaves. `groupColorRule` carries forward UNCHANGED (it's keyed by
 *  axis name, not by any specific ring/key, so it's still meaningful against a fresh grouping);
 *  `resolvedColors` is re-resolved against the NEW shape's `grouping` -- any cached entry whose
 *  projected key (per `groupColorRule.groupBy`, same projection `groupRingsByColor`/
 *  `resolve_group_color_rule` already use) no longer appears anywhere in the new
 *  `grouping.groupKeys` is DROPPED, not frozen/defaulted -- matches this codebase's "if the ring
 *  is gone, it's gone, undo is the recovery path" convention `recomputeGroupMembers` already
 *  applies to leaves. Unlike `recomputeGroupMembers`, this never touches any OTHER shape record,
 *  so it runs synchronously and returns the fields to spread onto the same `newRecord` literal
 *  `useSmartShapeInsertion.ts`/`useRerollSmartShape.ts` already build -- no separate `setShapes`
 *  call needed. */
export function recomputeGroupColorRule(
    oldShape: ShapeRecord,
    newGrouping: ShapeGrouping | undefined,
): Pick<ShapeRecord, 'groupColorRule' | 'resolvedColors'> {
    const { groupColorRule, resolvedColors } = oldShape;
    if (!groupColorRule || !resolvedColors) return {};
    if (!newGrouping) return { groupColorRule, resolvedColors: {} };

    const axes = groupColorRule.groupBy && groupColorRule.groupBy.length ? groupColorRule.groupBy : newGrouping.groupBy;
    const axisIdx = axes.map(a => newGrouping.groupBy.indexOf(a));
    if (axisIdx.some(i => i === -1)) return { groupColorRule, resolvedColors: {} }; // axis gone/renamed, nothing to project against

    const validKeys = new Set(newGrouping.groupKeys.map(gk => JSON.stringify(axisIdx.map(i => gk[i]))));
    const resolvedColorsNext = Object.fromEntries(
        Object.entries(resolvedColors).filter(([jkey]) => validKeys.has(jkey)),
    );
    return { groupColorRule, resolvedColors: resolvedColorsNext };
}

export interface UseGroupExplodeArgs {
    shapes: ShapesDict;
    drawInstance: RefObject<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
}

/** Phase 4 (per-polygon color/optimization architecture) -- "Explode" a `meld:false` smart shape
 *  (one with `grouping` populated, see ShapeGrouping in types.ts) into one leaf shape per distinct
 *  value along its FIRST grouping axis (`grouping.groupBy[0]`) -- single-axis only for this first
 *  slice, per the phase's own scope (a compound-axis Explode is a follow-up). Each leaf is a
 *  perfectly ordinary shape rendered through the normal svg_shape.ts pipeline (`createSvgShape`) --
 *  no new rendering path -- carrying a `group-member` origin so it can be re-resolved against the
 *  parent shape's own generator + a fresh `grouping` (see `recomputeGroupMembers` below).
 *
 *  Live-link behavior mirrors `useRerollSmartShape`/`useSmartShapeInsertion`'s existing precedent:
 *  re-resolution is NOT automatic-on-every-render -- it happens at the same explicit commit points
 *  those hooks already have (a smart-shape re-roll or an Update-form commit), via
 *  `recomputeGroupMembers`, called there for whichever shape id just got replaced. */
export function useGroupExplode(args: UseGroupExplodeArgs) {
    const {
        shapes, drawInstance, getActiveContainer, elementToShapeIdRef, setShapes, addHoverListeners,
    } = args;

    /** Explode the single selected shape (must have `grouping` set) into per-`groupBy[0]`-value
     *  leaf shapes. The parent shape itself is hidden (not deleted) -- same "hide, don't delete"
     *  convention `updateSmartShape`/re-roll already use for the shape being replaced -- so undo
     *  is a straightforward re-show + remove-leaves. */
    const explodeShape = (id: ShapeId) => {
        const shape = shapes[id];
        if (!shape?.grouping || shape.origin?.type !== 'smart' || !drawInstance.current) return;
        const parentOrigin = shape.origin;
        const { groupBy, groupKeys } = shape.grouping;
        const parentRings = shape.shapeInstance.rings;
        if (groupKeys.length !== parentRings.length) return; // out of sync, refuse rather than misdraw

        const axisValues = Array.from(new Set(groupKeys.map(k => k[0]))).sort((a, b) => a - b);
        if (axisValues.length === 0) return;

        const container = getActiveContainer();
        const cls = shape.shapeClass;
        const newRecords: ShapeRecord[] = axisValues.map((value, n) => {
            const rings: ShapeRings = parentRings.filter((_, i) => groupKeys[i][0] === value);
            const inst = createSvgShape(container, rings);
            (inst.node as SVGElement).classList.add(cls);
            const newId = `${Date.now()}_${n}`;
            addHoverListeners(inst, newId);
            return {
                id: newId,
                shapeClass: cls,
                shapeInstance: inst,
                label: `${shape.label ?? 'Shape'} (${groupBy[0]} ${value})`,
                layerId: shape.layerId,
                origin: {
                    type: 'group-member',
                    parentId: id,
                    parentShapeName: parentOrigin.shapeName,
                    parentArgs: parentOrigin.args,
                    selection: { groupBy: [groupBy[0]], keys: [[value]] },
                },
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            };
        });

        useEditorStore.getState().pushUndoableAction({
            label: 'UNION_SHAPES',
            undo: () => {
                newRecords.forEach(r => r.shapeInstance.hide());
                elementToShapeIdRef.current.set(shape.shapeInstance.node, shape.id);
                shape.shapeInstance.show();
                setShapes(prev => {
                    const next = { ...prev };
                    newRecords.forEach(r => delete next[r.id]);
                    next[shape.id] = shape;
                    return next;
                });
            },
            redo: () => {
                shape.shapeInstance.hide();
                newRecords.forEach(r => {
                    r.shapeInstance.show();
                    elementToShapeIdRef.current.set(r.shapeInstance.node, r.id);
                });
                setShapes(prev => {
                    const next = { ...prev };
                    delete next[shape.id];
                    newRecords.forEach(r => { next[r.id] = r; });
                    return next;
                });
            },
        });

        shape.shapeInstance.hide();
        setShapes(prev => {
            const next = { ...prev };
            delete next[id];
            newRecords.forEach(r => { next[r.id] = r; });
            return next;
        });
        useEditorStore.getState().setSelectedShapeIds(newRecords.map(r => [r.id, [], []]));
    };

    return { explodeShape };
}

/** Re-resolve every `group-member` leaf whose `origin.parentId === parentId` against the parent's
 *  freshly-rebuilt `grouping`/rings (parentRings index-aligned with `newGrouping.groupKeys`, same
 *  contract `explodeShape` relies on above). Called from `useRerollSmartShape`/
 *  `useSmartShapeInsertion.updateSmartShape` right after they replace a parent smart shape under a
 *  new id, so exploded leaves stay in sync with whatever the parent just regenerated to.
 *
 *  A leaf whose selection no longer matches ANY position in the new `groupKeys` is DELETED (not
 *  frozen/left stale) -- matches this codebase's existing "if the ring is gone, delete it, undo is
 *  the recovery path" convention (see ROADMAP). A leaf that still matches gets its rings replaced
 *  in place (same shape id, so anything selecting/styling it by id is unaffected).
 *
 *  Returns the set of shape ids that changed (updated in place or removed) purely for callers that
 *  want to log/no-op when nothing needed recomputing -- not required for correctness. */
export function recomputeGroupMembers(
    oldParentId: ShapeId,
    newParentId: ShapeId,
    newGrouping: ShapeGrouping,
    newParentRings: ShapeRings,
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void,
): void {
    // Reads/writes entirely against `prev` (the updater's own snapshot), not any closed-over
    // `shapes` variable -- `setShapes` callers (useRerollSmartShape/updateSmartShape) have
    // already queued their own state update replacing the parent's id, and React batches/state
    // updates are async, so a stale outer `shapes` reference would miss shapes added in that same
    // batch. This runs as its own separate `setShapes` call right after that one, but still reads
    // `prev` fresh rather than trusting a closure.
    setShapes(prev => {
        const members = Object.values(prev).filter(
            s => s.origin?.type === 'group-member' && s.origin.parentId === oldParentId,
        );
        if (members.length === 0) return prev;

        const { groupKeys } = newGrouping;
        const next = { ...prev };
        for (const member of members) {
            const origin = member.origin;
            if (!origin || origin.type !== 'group-member') continue;
            const axisIdx = newGrouping.groupBy.indexOf(origin.selection.groupBy[0]);
            if (axisIdx === -1) {
                member.shapeInstance.hide();
                delete next[member.id];
                continue;
            }
            const wantedValues = new Set(origin.selection.keys.map(k => k[0]));
            const matchedRings: ShapeRings = newParentRings.filter((_, i) => wantedValues.has(groupKeys[i]?.[axisIdx]));
            if (matchedRings.length === 0) {
                member.shapeInstance.hide();
                delete next[member.id];
            } else {
                member.shapeInstance.plot(matchedRings);
                next[member.id] = { ...member, origin: { ...origin, parentId: newParentId } };
            }
        }
        return next;
    });
}

import { useRef, type RefObject } from 'react';
import { createSvgColorGroupedShape, groupRingsByColor } from '../VectorShape/svg_shape';
import { applyShapeStyleOverride } from '../VectorShape/svg_shape';
import { useEditorStore } from '../../../stores/editorStore';
import { getEffectiveGrouping } from '../../../types';
import { buildInputLayersPayload } from '../LatticePattern/patternImageLayers';
import type { ImageLayerOption } from '../LatticePattern/CreatePatternPanel';
import type { GroupColorRule, HierarchicalGroupColorRule, ShapeId, ShapesDict, SvgShape } from '../../../types';

export interface UseGroupColorRuleArgs {
    shapes: ShapesDict;
    getActiveContainer: () => any; // eslint-disable-line @typescript-eslint/no-explicit-any
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    setShapes: (updater: (prev: ShapesDict) => ShapesDict) => void;
    addHoverListeners: (shape: SvgShape, id: ShapeId) => void;
    /** The project's image layers: a rule with `imageFit` colours every piece from the image under the shape, so its pixels travel with the request. */
    getImageLayers?: () => ImageLayerOption[];
}

/** Phase 5 (per-polygon color/optimization architecture), extended by the "implicit single-group"
 *  fix: apply (or update) a `GroupColorRule` on ANY shape, grouped or not.
 *
 *  A shape whose origin is a rebuildable smart shape (`origin.type === 'smart'`) AND has REAL
 *  `grouping` calls the SAME `/api/load-interface/smart-shapes/generate` endpoint it was
 *  originally built through, this time with `group_color_rule` (and the shape's own last
 *  `resolvedColors`, so a dangling per-key reference degrades to "last known color" server-side
 *  per `resolve_group_color_rule`'s contract) -- the response's `resolvedColors` becomes the new
 *  persisted snapshot. This is the only case that also needs a real geometry rebuild (a smart
 *  shape's structural grouping can change if its generation params do).
 *
 *  Every other shape (a plain dumb shape, or a smart shape with no real `grouping` -- `meld`
 *  collapsed everything to one part, or it's a shape type that never produces `GroupedGeom`)
 *  doesn't need a rebuild at all: its geometry is fixed, only the color needs resolving. These go
 *  through the standalone `/api/resolve-group-color-rule` endpoint instead, using
 *  `getEffectiveGrouping` (`types.ts`'s `IMPLICIT_SINGLE_GROUP` fallback -- one slot covering the
 *  whole shape) as the `group_by`/`group_keys` to resolve against -- the exact same
 *  `resolve_group_color_rule` function either path calls, just without a geometry rebuild
 *  alongside it. This is what lets Random/Reactive/Optimizing/Calc/`exact_assignment` color rules
 *  work as a genuinely LIVE binding on ANY shape, not just ones with real structural grouping.
 *
 *  Rendering: swaps the shape's `shapeInstance` from a plain single-path shape to an
 *  `SvgColorGroupedShape` (one <path> per distinct resolved color, see svg_shape.ts) -- same
 *  "replace shapeInstance, re-register in elementToShapeIdRef, same shape id" pattern
 *  `useGroupExplode.ts`'s explode/recompute already use when swapping a shape's rendering
 *  in place, so hover/click/selection keep working unchanged (they resolve by walking DOM
 *  ancestors up to whichever node is registered -- see useShapeHoverAndClick.ts).
 *
 *  **Live-testing catch**: the color picker's underlying native `<input type="color">` fires
 *  several `onChange` events in quick succession while a user drags the picker (or even just two
 *  events -- an `input` then a `change` -- for a single deliberate pick in some browsers), each of
 *  which calls this function again for the SAME shape id before the previous call's fetch has
 *  resolved. With no ordering guard, an OLDER call's response could resolve AFTER a NEWER call had
 *  already swapped in its own `SvgColorGroupedShape` and updated state: the older call would then
 *  overwrite `shapes[id]` with its own stale rule/instance (silently reverting the just-applied
 *  color) while never removing the newer call's now-orphaned DOM node (still attached, no longer
 *  referenced by `shapes[id].shapeInstance`) -- exactly the "static color pick doesn't visibly
 *  apply" failure a live click-through surfaced (a direct HTTP call against the resolve endpoint
 *  alone can't catch this, since there's only ever one request in flight). Fixed with a per-shape
 *  monotonic request counter (`requestSeqRef`): only the LATEST call for a given id is allowed to
 *  touch the DOM/state once its response comes back -- any older, now-superseded call's response is
 *  dropped. */
export function useGroupColorRule(args: UseGroupColorRuleArgs) {
    const { shapes, getActiveContainer, elementToShapeIdRef, setShapes, addHoverListeners, getImageLayers } = args;
    const requestSeqRef = useRef<Record<ShapeId, number>>({});

    /** `rule` is the FLATTENED rule actually sent to the backend/rendered (see
     *  `GroupColorRuleSection.tsx::flattenHierarchicalRule`); `hierarchicalRule`, when passed, is
     *  additionally persisted onto the shape record (`groupColorRuleLevels`) purely so re-opening
     *  the panel later can reconstruct the real per-level authoring intent instead of only the
     *  flattened form -- see that field's own doc in types.ts for the known "not yet threaded
     *  through save/load" gap. */
    const applyGroupColorRule = async (id: ShapeId, rule: GroupColorRule, hierarchicalRule?: HierarchicalGroupColorRule): Promise<void> => {
        const shape = shapes[id];
        if (!shape || !getActiveContainer()) return;
        const effectiveGrouping = getEffectiveGrouping(shape.grouping);
        const { groupBy, groupKeys } = effectiveGrouping;

        const mySeq = (requestSeqRef.current[id] ?? 0) + 1;
        requestSeqRef.current[id] = mySeq;

        // Only a shape with REAL grouping on a rebuildable smart-shape origin needs a full
        // regenerate (its structural grouping could itself change if its params do). Everything
        // else -- a plain dumb shape, or a smart shape whose grouping is only the implicit
        // whole-shape fallback -- has fixed geometry; only the color needs resolving, via the
        // standalone endpoint, no rebuild.
        // A colour fit reads the image under the shape AS PLACED on the canvas, so it always goes through the standalone endpoint with the shape's current
        // geometry (the regenerated shape would be at the origin).
        const needsRebuild = !!shape.grouping && shape.origin?.type === 'smart' && !rule.imageFit;
        const res = needsRebuild
            ? await fetch('/api/load-interface/smart-shapes/generate', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    shape_name: (shape.origin as { shapeName: string; args: Record<string, unknown> }).shapeName,
                    args: (shape.origin as { shapeName: string; args: Record<string, unknown> }).args,
                    channels: useEditorStore.getState().channels,
                    group_color_rule: rule,
                    previous_resolved_colors: shape.resolvedColors ?? {},
                }),
            })
            : await fetch('/api/resolve-group-color-rule', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    group_color_rule: rule,
                    group_by: groupBy, group_keys: groupKeys,
                    channels: useEditorStore.getState().channels,
                    previous_resolved_colors: shape.resolvedColors ?? {},
                    ...(rule.imageFit ? {
                        group_geoms: shape.shapeInstance.rings.map(r => ({ exterior: r.exterior, holes: r.holes })),
                        input_layers: buildInputLayersPayload(getImageLayers?.(), [[{ image_layer: rule.imageFit.layerId }], rule.imageFit.palette]),
                    } : {}),
                }),
            });
        const gen = await res.json();
        // A newer call for this same shape has since been fired -- this response is stale, drop it
        // (don't touch the DOM or overwrite whatever the newer call has since applied).
        if (requestSeqRef.current[id] !== mySeq) return;
        if (!res.ok || gen.error) return;
        const resolvedColors: Record<string, string> = gen.resolvedColors ?? {};

        const container = getActiveContainer();
        const colorGroups = groupRingsByColor(shape.shapeInstance.rings, groupKeys, groupBy, rule, resolvedColors);
        const newInst = createSvgColorGroupedShape(container, colorGroups);
        (newInst.node as SVGElement).classList.add(shape.shapeClass);
        // preserveFill: true -- each path's fill is already set to its own resolved group color
        // (see createSvgColorGroupedShape/_buildPaths); applyShapeStyleOverride's default
        // fill-clearing behavior would otherwise wipe every one of those colors back to the CSS
        // default the instant shape.styleOverride has no .color of its own (the common case) --
        // this only needs to apply stroke/width/linestyle/opacity here, never fill.
        applyShapeStyleOverride(newInst.node, shape.styleOverride, true);
        addHoverListeners(newInst, id);
        elementToShapeIdRef.current.set(newInst.node, id);

        shape.shapeInstance.remove();
        setShapes(prev => ({
            ...prev,
            [id]: {
                ...(prev[id] ?? shape), shapeInstance: newInst, groupColorRule: rule,
                ...(hierarchicalRule ? { groupColorRuleLevels: hierarchicalRule } : {}),
                resolvedColors, updatedAt: new Date().toISOString(),
            },
        }));
    };

    return { applyGroupColorRule };
}

import { useCallback } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import { getEffectiveGrouping } from '../../../types';
import type { ShapeId, ShapesDict, ShapeStyleOverride, GroupColorRule, ChannelBindingLike } from '../../../types';

/** Color Fill tool (ROADMAP): Simple/Dynamic color modes, reusing the exact channel-binding
 *  machinery `GroupColorRuleSection`/`useGroupColorRule.ts` (Phase 5's per-group color
 *  architecture) already built for a different feature (per-group shape coloring), rather than
 *  building a parallel resolution path.
 *
 *  Each of Fill/Border independently holds either: a plain hex string (Simple/Static -- today's
 *  unchanged behavior), `'transparent'` (explicit None), or a real `ChannelBinding` (Dynamic --
 *  configured via the same `ChannelParamEditorModal` `GroupColorRuleSection` uses).
 *
 *  DESIGN CORRECTION (ungrouped vs grouped Dynamic Fill): an earlier pass baked an ungrouped
 *  shape's Dynamic Fill once at click time (no live channel) reasoning that `groupColorRule` only
 *  makes sense for a shape with real `grouping`. That reasoning no longer holds: `types.ts`'s
 *  `IMPLICIT_SINGLE_GROUP`/`getEffectiveGrouping` gives every shape -- grouped or not -- a
 *  `groupBy`/`groupKeys` to key off (a plain shape gets the implicit `['shape']`/`[[0]]` single
 *  slot), and `resolve_group_color_rule`/`svg_shape.ts`'s rendering already handle that case with
 *  zero special-casing. So Dynamic FILL now ALWAYS sets `groupColorRule.defaultBinding` to the
 *  RAW, UNRESOLVED channel binding (using `getEffectiveGrouping(shape.grouping)` for `groupBy`)
 *  and re-resolves through the existing `applyGroupColorRule` (`useGroupColorRule.ts`, backed by
 *  `/api/load-interface/smart-shapes/generate`'s `group_color_rule` handling, or
 *  `/api/resolve-group-color-rule` when the shape's geometry doesn't need rebuilding) -- staying
 *  live (re-resolves on every future re-roll/rule update/optimizer re-run) for EVERY shape, not
 *  just grouped ones. This is exactly what makes "choose the best of N candidate colors to match
 *  the background image" (an `exact_assignment` rule) meaningful on a plain shape: it has to
 *  re-evaluate against live context, not freeze from a single click.
 *
 *  Border still always resolves+bakes into `styleOverride.edgecolor` via the standalone
 *  `/api/resolve-color-binding` endpoint (`channels.py::_resolve_color_binding_spec`) -- there is
 *  no "group border rule" concept anywhere in this architecture, grouped or not, so Border has no
 *  live path to route through regardless of grouping.
 *
 *  Any existing `perKeyBindings` on the shape's current rule are preserved untouched -- Color Fill
 *  painting the whole shape only ever touches the default, same "broader paint action doesn't
 *  silently destroy more specific per-key settings" precedent the layer-color-vs-individual-style
 *  priority chain already follows elsewhere in this app. A SIMPLE/Static Fill is intentionally
 *  left exactly as it worked before this feature (plain `styleOverride.color`, `groupColorRule`
 *  untouched) -- Simple mode is explicitly "today's behavior unchanged" per the ask, and a static
 *  color has no channel to keep "live" anyway. */
export type ColorFillFieldValue = ChannelBindingLike | 'transparent';
export type ColorFillConfig = Partial<Record<'color' | 'edgecolor', ColorFillFieldValue>>;

export interface UseColorFillApplyArgs {
    shapes: ShapesDict;
    applyStyleToIds: (ids: ShapeId[], patch: Partial<ShapeStyleOverride>) => void;
    applyGroupColorRule: (id: ShapeId, rule: GroupColorRule) => Promise<void>;
}

async function resolveBinding(binding: ChannelBindingLike): Promise<string> {
    const res = await fetch('/api/resolve-color-binding', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ binding, channels: useEditorStore.getState().channels }),
    });
    const data = await res.json();
    if (!res.ok || data.error) throw new Error(data.error ?? `resolve-color-binding failed (${res.status})`);
    return data.color as string;
}

export function useColorFillApply({ shapes, applyStyleToIds, applyGroupColorRule }: UseColorFillApplyArgs) {
    const applyColorFill = useCallback(async (id: ShapeId, config: ColorFillConfig): Promise<void> => {
        const shape = shapes[id];
        if (!shape) return;
        const patch: Partial<ShapeStyleOverride> = {};

        const colorVal = config.color;
        if (colorVal !== undefined) {
            // A real ChannelBinding is an object; 'transparent'/a plain hex string are both
            // plain strings -- only the object case is "Dynamic".
            const isDynamic = typeof colorVal !== 'string';
            if (isDynamic) {
                const existingRule = shape.groupColorRule;
                const effectiveGrouping = getEffectiveGrouping(shape.grouping);
                await applyGroupColorRule(id, {
                    groupBy: existingRule?.groupBy ?? effectiveGrouping.groupBy,
                    perKeyBindings: existingRule?.perKeyBindings,
                    defaultBinding: colorVal,
                });
            } else {
                patch.color = colorVal;
            }
        }

        const edgeVal = config.edgecolor;
        if (edgeVal !== undefined) {
            patch.edgecolor = typeof edgeVal === 'string' ? edgeVal : await resolveBinding(edgeVal);
        }

        if (Object.keys(patch).length > 0) applyStyleToIds([id], patch);
    }, [shapes, applyStyleToIds, applyGroupColorRule]);

    return { applyColorFill };
}

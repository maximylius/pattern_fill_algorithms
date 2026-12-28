import type { GroupColorRule, ChannelBindingLike, HierarchicalGroupColorRule } from '../../../types';

/** Pure logic for the hierarchical/cascading group-color rule, split out of
 *  `GroupColorRuleSection.tsx` so that file only exports React components -- Vite's Fast Refresh
 *  requires every export of a file to be a component to hot-reload without a full page reload;
 *  mixing plain functions in with `GroupColorRuleSection`/`GroupColorBindingRow` forced a full
 *  reload on every edit to that file, silently wiping `useEditorStore`'s in-memory state
 *  (including any just-created Channel!) whenever it changed during a live session -- found live
 *  when a channel referenced moments after being created showed as "unknown channelId" server-
 *  side, which made no sense for a channel that had genuinely just been added to the store. */

/** ROADMAP: "rule for full shape / ring / cut / element" -- every non-empty subset of the shape's
 *  own `groupBy` axes that's worth offering as a one-click choice: "Whole shape" (no per-key
 *  override at all), each single axis alone, and (when there's more than one axis) the full
 *  compound key. Deliberately NOT the full power set for 3+ axes -- combinatorial explosion for
 *  no real use case seen yet; revisit if a shape ever has 3+ real grouping axes at once.
 *  Naming: multiple axes join with "×" (real multiplication-sign glyph, not a spelled-out "x" or
 *  "+" -- e.g. "Ring×Element"), and the FULL axis set specifically is labeled "Polygon" (what
 *  full granularity actually means -- one slot per original polygon -- rather than spelling out
 *  every axis name, which reads worse the more axes a shape has). */
export function axisLabel(axis: string) { return axis[0].toUpperCase() + axis.slice(1); }
export function axisSubsetOptions(fullAxes: string[]): { label: string; groupBy: string[] }[] {
  const opts: { label: string; groupBy: string[] }[] = [{ label: 'Whole shape', groupBy: [] }];
  for (const axis of fullAxes) opts.push({ label: axisLabel(axis), groupBy: [axis] });
  if (fullAxes.length > 1) opts.push({ label: 'Polygon', groupBy: fullAxes });
  return opts;
}

// A `meld=True` build fuses structurally-touching parts into one polygon under a *compound* group
// key -- a tuple of the fused parts' original keys, e.g. `((0,0), (0,1))` (see `assemble_grouped`/
// `_shares_seam` in api/py_patterns/smart_shapes/smart_shape_helpers.py). The backend serializes
// that as a nested array (`[[0,0],[0,1]]`) rather than the flat `number[]` an ordinary singleton
// key is (`[0,0]`) -- detected here purely by shape (first element itself being an array), since
// `ShapeGrouping.groupKeys` is typed `number[][]` for the common case and a compound entry doesn't
// get its own TS type.
export function asCompoundKey(key: number[]): number[][] | null {
  return (Array.isArray(key) && key.length > 0 && Array.isArray(key[0])) ? (key as unknown as number[][]) : null;
}

/** Every subset of `axes`, most-specific (the full set) to least (empty), `axes`' own order kept
 *  within one size -- mirrors `channels.py::_axis_subsets_by_specificity` exactly (same tiebreak:
 *  when two same-size subsets are both candidates for one key, whichever axis comes first in
 *  `axes` wins, since it's produced first here and callers take the first match). */
export function axisSubsetsBySpecificity(axes: string[]): string[][] {
  function combos(arr: string[], k: number): string[][] {
    if (k === 0) return [[]];
    if (arr.length < k) return [];
    const [head, ...rest] = arr;
    return [...combos(rest, k - 1).map(c => [head, ...c]), ...combos(rest, k)];
  }
  const out: string[][] = [];
  for (let size = axes.length; size >= 0; size--) out.push(...combos(axes, size));
  return out;
}

export function levelKeyOf(subset: string[]): string { return subset.join(','); }

/** Collapses a `HierarchicalGroupColorRule` (several sparse levels) down to the plain, flat
 *  `GroupColorRule` the backend/rendering pipeline actually consumes today
 *  (`resolve_group_color_rule`, `svg_shape.ts::groupRingsByColor`) -- computed ENTIRELY client-side
 *  by mirroring `channels.py::resolve_hierarchical_color_rule`'s own cascade lookup (same subset
 *  order, same "perKeyBindings match, else this level's own defaultBinding, else keep walking up"
 *  logic, same compound-key "match any constituent" semantics), just picking WHICH binding spec
 *  applies to each finest-granularity key instead of resolving it to a color -- no channel needs
 *  evaluating to do this, so no backend round-trip is needed for the cascade itself to take
 *  effect. This is what makes the hierarchical editor actually work end-to-end today even though
 *  `resolve_hierarchical_color_rule` itself isn't wired into any route yet: the flattening happens
 *  before the rule ever leaves the browser. */
export function flattenHierarchicalRule(
  hierarchical: HierarchicalGroupColorRule, groupBy: string[], groupKeys: number[][],
): GroupColorRule {
  const subsets = axisSubsetsBySpecificity(groupBy);
  const axisIdxBySubset = subsets.map(s => s.map(a => groupBy.indexOf(a)));
  const perKeyBindings: Record<string, ChannelBindingLike> = {};
  for (const gk of groupKeys) {
    const compound = asCompoundKey(gk);
    const constituents: number[][] = compound ?? [gk];
    let resolved: ChannelBindingLike | undefined;
    for (let i = 0; i < subsets.length; i++) {
      const level = hierarchical.levels[levelKeyOf(subsets[i])];
      if (!level) continue;
      const idxs = axisIdxBySubset[i];
      const perKey = level.perKeyBindings ?? {};
      let match: ChannelBindingLike | undefined;
      for (const c of constituents) {
        const jkey = JSON.stringify(idxs.map(ix => c[ix]));
        if (jkey in perKey) { match = perKey[jkey]; break; }
      }
      if (match !== undefined) { resolved = match; break; }
      if (level.defaultBinding !== undefined) { resolved = level.defaultBinding; break; }
    }
    if (resolved !== undefined) perKeyBindings[JSON.stringify(gk)] = resolved;
  }
  // `groupBy: groupBy` (the full axis set) -- every finest-key entry above is already keyed by the
  // full, un-projected key, so the flat rule's own projection must be a no-op; any key with no
  // resolved entry at all falls through to the flat rule's own `defaultBinding` fallback, same
  // "flat gray" contract `resolve_group_color_rule` already has.
  return { groupBy, perKeyBindings, defaultBinding: '#808080', ...(hierarchical.imageFit ? { imageFit: hierarchical.imageFit } : {}) };
}

/** Reads an already-persisted flat `GroupColorRule` (`ShapeRecord.groupColorRule`) back into the
 *  hierarchical shape, as a single level at whatever axis subset the flat rule's own `groupBy`
 *  already was -- lets a shape saved/rerolled before the hierarchical editor existed (or edited
 *  through some other path that still only knows the flat shape) still open correctly here,
 *  instead of showing empty. Known gap (flagged in types.ts): a shape's real per-level authoring
 *  intent isn't persisted yet (`groupColorRuleLevels` isn't threaded through save/load), so this
 *  is a best-effort reconstruction, not a guaranteed round trip. */
export function migrateFlatToHierarchical(flat: GroupColorRule | undefined): HierarchicalGroupColorRule | undefined {
  if (!flat) return undefined;
  return {
    levels: {
      [levelKeyOf(flat.groupBy)]: { perKeyBindings: flat.perKeyBindings, defaultBinding: flat.defaultBinding },
    },
    ...(flat.imageFit ? { imageFit: flat.imageFit } : {}),
  };
}

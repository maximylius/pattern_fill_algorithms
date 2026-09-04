import { useState } from 'react';
import { Form } from 'react-bootstrap';
import ChannelParamEditorModal from './ChannelParamEditorModal';
import { TooltipLabel } from '../SmartShape/ParameterRenderer';
import ColorPicker from '../InputFields/ColorPicker';
import type {
  ShapeGrouping, GroupColorRule, ChannelBindingLike,
  HierarchicalGroupColorRule, GroupColorRuleLevel,
} from '../../../types';
import { isChannelBoundValue, type ChannelBoundValue, type RandomizersData } from '../../../parameterHelpers';
import type { LayerOption } from '../../../reactiveHelpers';

/** Extracted out of ShapePropsPanel.tsx (Phase 5 follow-up: pre-insert color configuration in
 *  SmartShapeForm.tsx needed the exact same per-group-key Static/Channel editor that ShapePropsPanel
 *  already used for an ALREADY-COMMITTED shape's `groupColorRule` -- rather than duplicate the UI,
 *  both now share this file. SmartShapeForm.tsx operates on local component state (a pending rule
 *  the user is configuring before the shape exists); ShapePropsPanel.tsx dispatches straight onto
 *  the committed ShapeRecord. Both just need `onApply` to receive the next GroupColorRule -- neither
 *  caller's storage model leaks into this file. */

/** Phase 5 (per-polygon color/optimization architecture) + follow-up "Random/Reactive/Optimizing/
 *  Calc UI for group color bindings" pass -- one binding row (default OR a specific group key).
 *  Static (plain hex, `ColorPicker`) is still the default/simplest case, but a "Channel" button
 *  opens the SAME `ChannelParamEditorModal` SmartShapeForm's own dynamic-value params use (New/Use/
 *  Copy a Random/Reactive/Optimizing/Manual/Calc channel) -- reused as-is for CONFIGURING the
 *  underlying numeric distribution/expression, since the backend maps a resolved [0,1]-normalized
 *  float onto a two-color GRADIENT (`gradientFrom`/`gradientTo`, see channels.py's
 *  `_resolve_color_binding_spec`) rather than a raw numeric param value. This REPLACES an earlier
 *  hue-wheel placeholder that gave a Reactive/Random/Calc/Optimizing binding no controllable color
 *  outcome at all -- the gradient's two endpoints are picked here via two more `ColorPicker`s. */
export function GroupColorBindingRow({
  label, value, onChange, randomizersData, imageLayers, shapeLayers, moduleName,
}: {
  label: string;
  value: ChannelBindingLike;
  onChange: (v: ChannelBindingLike) => void;
  randomizersData?: RandomizersData;
  imageLayers?: LayerOption[];
  shapeLayers?: LayerOption[];
  moduleName?: string;
}) {
  const [showModal, setShowModal] = useState(false);
  const isChannel = isChannelBoundValue(value);
  const staticColor = typeof value === 'string' ? value : '#cccccc';
  const gradFrom = isChannel ? (value.gradientFrom ?? '#000000') : '#000000';
  const gradTo = isChannel ? (value.gradientTo ?? '#ffffff') : '#ffffff';

  return (
    <div className="d-flex align-items-center gap-2 mb-1">
      <span style={{ fontSize: '0.7rem', color: '#777', flex: 1 }}>{label}</span>

      {!isChannel && (
        <ColorPicker value={staticColor} onChange={onChange} title={`Static color for ${label}`} />
      )}
      {isChannel && (
        <>
          <div title={`${gradFrom} -> ${gradTo}, driven by channel`}
            style={{ width: 22, height: 18, borderRadius: 3, border: '1px solid #ccc', flexShrink: 0, background: `linear-gradient(90deg, ${gradFrom}, ${gradTo})` }} />
          <ColorPicker size={16} value={gradFrom} title="Gradient start (channel value = 0)"
            onChange={hex => onChange({ ...(value as ChannelBoundValue), gradientFrom: hex })} />
          <ColorPicker size={16} value={gradTo} title="Gradient end (channel value = 1)"
            onChange={hex => onChange({ ...(value as ChannelBoundValue), gradientTo: hex })} />
        </>
      )}

      <div className="btn-group btn-group-sm" role="group">
        <button type="button"
          className={`btn ${!isChannel ? 'btn-secondary' : 'btn-outline-secondary'}`}
          style={{ fontSize: '0.62rem', padding: '1px 6px' }}
          onClick={() => { if (isChannel) onChange(staticColor); }}>
          Static
        </button>
        <button type="button"
          className={`btn ${isChannel ? 'btn-secondary' : 'btn-outline-secondary'}`}
          style={{ fontSize: '0.62rem', padding: '1px 6px' }}
          onClick={() => setShowModal(true)}>
          Channel
        </button>
      </div>

      {showModal && (
        <ChannelParamEditorModal
          show={showModal}
          onHide={() => setShowModal(false)}
          onCommit={v => onChange({ ...v, gradientFrom: gradFrom, gradientTo: gradTo })}
          value={isChannel ? value : undefined}
          randomizersData={randomizersData}
          paramName={label}
          moduleName={moduleName}
          imageLayers={imageLayers}
          shapeLayers={shapeLayers}
        />
      )}
    </div>
  );
}

/** Phase 5 (per-polygon color/optimization architecture): a default binding (`GroupColorBindingRow`)
 *  plus one override row per distinct group key. Every channel kind is editable here (Static, or
 *  New/Use/Copy a Random/Reactive/Optimizing/Manual/Calc channel via `ChannelParamEditorModal`) --
 *  see `GroupColorBindingRow`'s own doc for how a non-Static binding's resolved value becomes a
 *  color. */
/** ROADMAP: "rule for full shape / ring / cut / element" -- every non-empty subset of the shape's
 *  own `groupBy` axes that's worth offering as a one-click choice: "Whole shape" (no per-key
 *  override at all), each single axis alone, and (when there's more than one axis) the full
 *  compound key. Deliberately NOT the full power set for 3+ axes -- combinatorial explosion for
 *  no real use case seen yet; revisit if a shape ever has 3+ real grouping axes at once.
 *  Naming: multiple axes join with "×" (real multiplication-sign glyph, not a spelled-out "x" or
 *  "+" -- e.g. "Ring×Element"), and the FULL axis set specifically is labeled "Polygon" (what
 *  full granularity actually means -- one slot per original polygon -- rather than spelling out
 *  every axis name, which reads worse the more axes a shape has). */
function axisLabel(axis: string) { return axis[0].toUpperCase() + axis.slice(1); }
function axisSubsetOptions(fullAxes: string[]): { label: string; groupBy: string[] }[] {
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
function asCompoundKey(key: number[]): number[][] | null {
  return (Array.isArray(key) && key.length > 0 && Array.isArray(key[0])) ? (key as unknown as number[][]) : null;
}

/** Every subset of `axes`, most-specific (the full set) to least (empty), `axes`' own order kept
 *  within one size -- mirrors `channels.py::_axis_subsets_by_specificity` exactly (same tiebreak:
 *  when two same-size subsets are both candidates for one key, whichever axis comes first in
 *  `axes` wins, since it's produced first here and callers take the first match). */
function axisSubsetsBySpecificity(axes: string[]): string[][] {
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

function levelKeyOf(subset: string[]): string { return subset.join(','); }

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
  return { groupBy, perKeyBindings, defaultBinding: '#808080' };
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
  };
}

export function GroupColorRuleSection({
  grouping, rule, onApply, randomizersData, imageLayers, shapeLayers,
}: {
  grouping: ShapeGrouping; rule?: HierarchicalGroupColorRule; onApply: (rule: HierarchicalGroupColorRule) => void;
  randomizersData?: RandomizersData; imageLayers?: LayerOption[]; shapeLayers?: LayerOption[];
}) {
  const levelOptions = axisSubsetOptions(grouping.groupBy); // [{label, groupBy}] -- reused as the level tabs
  const [activeIdx, setActiveIdx] = useState(levelOptions.length - 1); // default: finest level (old behavior's default)
  const activeOption = levelOptions[Math.min(activeIdx, levelOptions.length - 1)] ?? levelOptions[0];
  const activeSubset = activeOption?.groupBy ?? [];
  const activeLevelKey = levelKeyOf(activeSubset);

  const levels = rule?.levels ?? {};
  const activeLevel: GroupColorRuleLevel = levels[activeLevelKey] ?? {};

  const axisIndices = activeSubset.map(axis => grouping.groupBy.indexOf(axis));
  const projectKey = (key: number[]): number[] | number[][] => {
    const compound = asCompoundKey(key);
    if (compound) return compound;
    return axisIndices.map(i => key[i]);
  };
  const distinctKeys = Array.from(new Set(grouping.groupKeys.map(k => JSON.stringify(projectKey(k)))))
    .map(s => JSON.parse(s) as number[]);

  const applyLevel = (next: GroupColorRuleLevel) => {
    onApply({ levels: { ...levels, [activeLevelKey]: next } });
  };
  const setLevelDefault = (v: ChannelBindingLike | undefined) => {
    applyLevel({ ...activeLevel, defaultBinding: v });
  };
  const setKeyOverride = (jkey: string, v: ChannelBindingLike | undefined) => {
    const nextPerKey = { ...(activeLevel.perKeyBindings ?? {}) };
    if (v === undefined) delete nextPerKey[jkey]; else nextPerKey[jkey] = v;
    applyLevel({ ...activeLevel, perKeyBindings: nextPerKey });
  };

  const hasLevelDefault = activeLevel.defaultBinding !== undefined;

  return (
    <div className="mb-2 pb-2 border-bottom">
      {grouping.groupBy.length > 0 && (
        <div className="d-flex align-items-center gap-1 mb-1">
          <span style={{ fontSize: '0.7rem', color: '#777' }}>Level:</span>
          <div className="btn-group btn-group-sm" role="group">
            {levelOptions.map((opt, i) => (
              <button key={opt.label} type="button"
                className={`btn ${i === activeIdx ? 'btn-secondary' : 'btn-outline-secondary'}`}
                style={{ fontSize: '0.62rem', padding: '1px 6px' }}
                onClick={() => setActiveIdx(i)}>
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="d-flex align-items-center gap-1 mb-1">
        <Form.Check type="checkbox" checked={hasLevelDefault}
          onChange={e => setLevelDefault(e.target.checked ? (activeLevel.defaultBinding ?? '#cccccc') : undefined)}
          style={{ margin: 0 }} />
        {hasLevelDefault ? (
          <div style={{ flex: 1, minWidth: 0 }}>
            <GroupColorBindingRow label={`Default for ${activeOption?.label ?? 'this level'}`}
              value={activeLevel.defaultBinding as ChannelBindingLike} onChange={setLevelDefault}
              randomizersData={randomizersData} imageLayers={imageLayers} shapeLayers={shapeLayers} moduleName="Group Color" />
          </div>
        ) : (
          <TooltipLabel text={`No default at ${activeOption?.label ?? 'this level'} -- inherits from a coarser level`}
            description="Empty by default. Check the box to set a color for this level -- it applies to every key here that isn't itself overridden below, and to any finer level's key that has nothing more specific set." />
        )}
      </div>

      {activeSubset.length > 0 && distinctKeys.map(key => {
        const jkey = JSON.stringify(key);
        const compoundKey = asCompoundKey(key);
        const override = (activeLevel.perKeyBindings ?? {})[jkey];
        const label = compoundKey
          ? compoundKey.map(subKey => grouping.groupBy.map((axis, i) => `${axis} ${subKey[i]}`).join(', ')).join(' + ')
          : activeSubset.map((axis, i) => `${axis} ${key[i]}`).join(', ');
        return (
          <div key={jkey} className="d-flex align-items-center gap-1">
            <Form.Check type="checkbox" checked={override !== undefined}
              onChange={e => setKeyOverride(jkey, e.target.checked ? (override ?? activeLevel.defaultBinding ?? '#cccccc') : undefined)}
              style={{ margin: 0 }} />
            {compoundKey && (
              <TooltipLabel
                text=""
                badge={`×${compoundKey.length} fused`}
                description={`This row represents ${compoundKey.length} originally-separate parts fused into one polygon by meld: ${
                  compoundKey.map(subKey => `(${grouping.groupBy.map((axis, i) => `${axis} ${subKey[i]}`).join(', ')})`).join(', ')
                }.`}
                minWidth="0"
              />
            )}
            <div style={{ flex: 1, minWidth: 0 }}>
              {override !== undefined ? (
                <GroupColorBindingRow label={label} value={override} onChange={v => setKeyOverride(jkey, v)}
                  randomizersData={randomizersData} imageLayers={imageLayers} shapeLayers={shapeLayers} moduleName="Group Color" />
              ) : (
                <span style={{ fontSize: '0.72rem', color: '#999' }}>{label} — inherited</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

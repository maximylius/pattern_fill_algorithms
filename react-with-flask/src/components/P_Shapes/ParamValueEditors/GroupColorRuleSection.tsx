import { PanelChoice } from '../GlassForm/PanelChoice';
import { useState } from 'react';
import ChannelParamEditorModal from './ChannelParamEditorModal';
import { TooltipLabel } from '../SmartShape/ParameterRenderer';
import ColorPicker from '../InputFields/ColorPicker';
import { GlassCheck } from '../GlassForm/GlassInput';
import { GlassButton } from '../GlassForm/GlassButton';
import type {
  ShapeGrouping, GroupColorRule, ChannelBindingLike,
  HierarchicalGroupColorRule, GroupColorRuleLevel, ImageFit,
} from '../../../types';
import { PaletteInput } from '../SmartShape/ColorSourceInput';
import { axisSubsetOptions, asCompoundKey, levelKeyOf } from './groupColorRuleHelpers';
import { GlassSelect } from '../GlassForm/GlassInput';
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
      <span style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.53)', flex: 1 }}>{label}</span>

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

      <PanelChoice value={isChannel ? 'channel' : 'static'}
        onChange={v => { if (v === 'channel') setShowModal(true); else if (isChannel) onChange(staticColor); }}
        options={[
          { value: 'static' as const, title: 'Static', label: 'Static', hint: 'One fixed colour.' },
          { value: 'channel' as const, title: 'Channel', label: 'Channel', hint: 'Colour driven by a channel.' },
        ]} />

      {showModal && (
        <ChannelParamEditorModal
          variant="inline"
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
export function GroupColorRuleSection({
  grouping, rule, onApply, randomizersData, imageLayers, shapeLayers, allowImageFit = true,
}: {
  grouping: ShapeGrouping; rule?: HierarchicalGroupColorRule; onApply: (rule: HierarchicalGroupColorRule) => void;
  randomizersData?: RandomizersData; imageLayers?: LayerOption[]; shapeLayers?: LayerOption[];
  /** False before the shape exists (its place on the canvas, which decides what image lies under it, is not known yet): the fit is offered on the placed shape. */
  allowImageFit?: boolean;
}) {
  const levelOptions = axisSubsetOptions(grouping.groupBy); // [{label, groupBy}] -- reused as the level tabs
  // BUG FIX (direct ask: "make the default color option whole shape"): was `levelOptions.length -
  // 1` (the FINEST grouping level, e.g. per-polygon) -- `axisSubsetOptions` always puts "Whole
  // shape" (`groupBy: []`) first, so index 0 is that level regardless of how many real grouping
  // axes the shape has.
  const [activeIdx, setActiveIdx] = useState(0);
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
    onApply({ levels: { ...levels, [activeLevelKey]: next }, ...(rule?.imageFit ? { imageFit: rule.imageFit } : {}) });
  };
  const setImageFit = (imageFit: ImageFit | undefined) => {
    onApply({ levels, ...(imageFit ? { imageFit } : {}) });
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

  const fit = rule?.imageFit;
  const layers = imageLayers ?? [];
  return (
    <div className="mb-2 pb-2 border-bottom">
      {/* Colour fitting: colour every piece by the image under it */}
      {allowImageFit && <div className="mb-2 pb-2 border-bottom" data-testid="group-color-image-fit">
        <div className="d-flex align-items-center gap-1 mb-1">
          <GlassCheck type="switch" id="group-color-image-fit-switch" checked={!!fit} disabled={layers.length === 0}
            label={<span style={{ fontSize: '0.72rem' }}>Fit colours to an image</span>}
            onChange={e => setImageFit(e.target.checked ? { layerId: layers[0]?.id ?? '', palette: [] } : undefined)} />
        </div>
        {layers.length === 0 && <div style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.45)' }}>Needs an image layer: the colour of each piece is read from the image under it.</div>}
        {fit && (
          <div className="d-flex flex-column gap-1">
            <GlassSelect size="sm" value={fit.layerId} onChange={e => setImageFit({ ...fit, layerId: e.target.value })}>
              {layers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </GlassSelect>
            <GlassCheck type="switch" id="group-color-image-fit-palette" checked={fit.palette.length > 0}
              label={<span style={{ fontSize: '0.72rem' }}>Only use these colours (or colour images)</span>}
              onChange={e => setImageFit({ ...fit, palette: e.target.checked ? ['#000000', '#ffffff'] : [] })} />
            {fit.palette.length > 0 && <PaletteInput value={fit.palette} onChange={palette => setImageFit({ ...fit, palette })} imageLayers={layers} />}
            <div style={{ fontSize: '0.66rem', color: 'rgba(0,0,0,0.45)' }}>
              {fit.palette.length > 0 ? 'Each piece takes the colour that is nearest to the image under it.' : 'Each piece takes the average colour of the image under it.'} Re-apply after moving the shape.
            </div>
          </div>
        )}
      </div>}
      {grouping.groupBy.length > 0 && (
        <div className="d-flex align-items-center gap-1 mb-1">
          <PanelChoice label="Level" labelWidth="3rem" value={activeIdx} onChange={setActiveIdx}
            options={levelOptions.map((opt, i) => ({ value: i, title: opt.label, label: opt.label }))} />
        </div>
      )}

      <div className="d-flex align-items-center gap-1 mb-1">
        <GlassCheck checked={hasLevelDefault}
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
            <GlassCheck checked={override !== undefined}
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
                <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.4)' }}>{label} — inherited</span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

import { useState } from 'react';
import { Button, ButtonGroup, Dropdown, Form, ListGroup } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';
import ColorSwatchPicker from '../../ColorSwatchPicker';
import type { LightSetting, Vec3 } from '../types';

function Vec3MiniRow({ label, value, step, onChange }: { label: string; value: Vec3; step: number; onChange: (v: Vec3) => void }) {
  return (
    <div className="d-flex align-items-center gap-1">
      <span className="small text-muted" style={{ width: 16 }}>{label}</span>
      {(['x', 'y', 'z'] as const).map((axis, i) => (
        <Form.Control
          key={axis}
          size="sm"
          type="number"
          step={step}
          style={{ width: 52 }}
          value={Number(value[i].toFixed(2))}
          onChange={e => {
            const next: Vec3 = [...value] as Vec3;
            next[i] = Number(e.target.value) || 0;
            onChange(next);
          }}
        />
      ))}
    </div>
  );
}

/** Per-light override row inside one setting's editor. Always shows the EFFECTIVE value (the
 *  override if set, else the light's own current base value) so a "no change yet" light doesn't
 *  look blank -- editing a control writes an explicit override from there, scoped to THIS `setting`
 *  only (every write goes through `updateLightSettingOverride(setting.id, ...)`, never touching any
 *  other setting or the light's own base values in `LightingPanel`). */
function SettingLightRow({ setting }: { setting: LightSetting }) {
  const lights = useScene3DStore(s => s.lights);
  const updateLightSettingOverride = useScene3DStore(s => s.updateLightSettingOverride);

  return (
    <>
      {lights.map(light => {
        const o = setting.overrides[light.id] ?? {};
        const active = o.active ?? true;
        const color = o.color ?? light.color;
        const intensity = o.intensity ?? light.intensity;
        const position = o.position ?? light.position;
        return (
          <div key={light.id} className="mb-2 pb-2 border-bottom">
            <div className="d-flex align-items-center gap-2 mb-1">
              <Form.Check
                type="checkbox"
                checked={active}
                onChange={e => updateLightSettingOverride(setting.id, light.id, { active: e.target.checked })}
                title="On/off in this setting"
              />
              <span className="small flex-grow-1 text-truncate" style={{ minWidth: 0 }}>{light.name}</span>
              <ColorSwatchPicker
                size={20}
                value={color}
                onChange={hex => updateLightSettingOverride(setting.id, light.id, { color: hex })}
              />
              <Form.Range
                style={{ width: 70 }}
                min={0}
                max={5}
                step={0.05}
                disabled={!active}
                value={intensity}
                onChange={e => updateLightSettingOverride(setting.id, light.id, { intensity: Number(e.target.value) })}
                title={`Intensity (${intensity.toFixed(2)})`}
              />
            </div>
            {light.kind !== 'ambient' && (
              <Vec3MiniRow
                label="Pos"
                value={position}
                step={0.25}
                onChange={v => updateLightSettingOverride(setting.id, light.id, { position: v })}
              />
            )}
          </div>
        );
      })}
    </>
  );
}

function SettingsSection() {
  const lightSettings = useScene3DStore(s => s.lightSettings);
  const activeLightSettingId = useScene3DStore(s => s.activeLightSettingId);
  const addLightSetting = useScene3DStore(s => s.addLightSetting);
  const duplicateLightSetting = useScene3DStore(s => s.duplicateLightSetting);
  const renameLightSetting = useScene3DStore(s => s.renameLightSetting);
  const removeLightSetting = useScene3DStore(s => s.removeLightSetting);
  const setActiveLightSetting = useScene3DStore(s => s.setActiveLightSetting);

  // Multiple settings' editors can be expanded (and edited) at once, per explicit request -- each
  // still writes only to its own `setting.id` (see `SettingLightRow`'s doc comment), so having
  // several open together is safe, not just visually convenient.
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingName, setRenamingName] = useState('');

  const toggleExpanded = (id: string, force?: boolean) => {
    setExpandedIds(cur => {
      const isOpen = cur.includes(id);
      const wantOpen = force ?? !isOpen;
      if (wantOpen === isOpen) return cur;
      return wantOpen ? [...cur, id] : cur.filter(x => x !== id);
    });
  };

  return (
    <div className="mb-3">
      <div className="d-flex align-items-center justify-content-between mb-1">
        <span className="small fw-semibold">Light Settings</span>
        <Button size="sm" variant="outline-primary" onClick={() => addLightSetting()}>+ New</Button>
      </div>

      {lightSettings.length === 0 && <div className="text-muted small">No settings yet -- "+ New" starts one tracking each light's current/default values.</div>}

      <ListGroup>
        {lightSettings.map(s => {
          const isExpanded = expandedIds.includes(s.id);
          return (
            <ListGroup.Item key={s.id} as="div" className="py-1 px-2">
              <div className="d-flex align-items-center gap-1">
                <Button
                  size="sm"
                  variant={activeLightSettingId === s.id ? 'primary' : 'outline-secondary'}
                  className="flex-grow-1 text-start"
                  onClick={() => {
                    const activating = activeLightSettingId !== s.id;
                    setActiveLightSetting(activating ? s.id : null);
                    // Activating always opens this setting's own editor too -- editing a setting
                    // that ISN'T the one currently active previously had no visible effect in the
                    // viewport, which read as "the input group is stuck / overwriting the wrong
                    // thing." Tying activate+edit together means what you see open is always what
                    // you're looking at live.
                    if (activating) toggleExpanded(s.id, true);
                  }}
                  onDoubleClick={() => { setRenamingId(s.id); setRenamingName(s.name); }}
                  title="Click to activate/deactivate (also opens its editor), double-click to rename"
                >
                  {renamingId === s.id ? (
                    <Form.Control
                      size="sm"
                      autoFocus
                      value={renamingName}
                      onClick={e => e.stopPropagation()}
                      onChange={e => setRenamingName(e.target.value)}
                      onBlur={() => { renameLightSetting(s.id, renamingName.trim() || s.name); setRenamingId(null); }}
                      onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                    />
                  ) : s.name}
                </Button>
                <Button size="sm" variant="outline-secondary" onClick={() => toggleExpanded(s.id)} title="Edit lights in this setting">
                  {isExpanded ? '▲' : '▼'}
                </Button>
                <Button size="sm" variant="outline-secondary" onClick={() => duplicateLightSetting(s.id)} title="Duplicate">⧉</Button>
                <Button size="sm" variant="outline-danger" onClick={() => removeLightSetting(s.id)} title="Delete">✕</Button>
              </div>
              {isExpanded && (
                <div className="border rounded p-2 mt-1">
                  <SettingLightRow setting={s} />
                </div>
              )}
            </ListGroup.Item>
          );
        })}
      </ListGroup>
    </div>
  );
}

/** Per-light X/Y/Z... no -- per-light Position/Color/Intensity transition-duration overrides for
 *  one step, per your explicit "per attribute or per light that differ from the others" ask. Empty
 *  field = inherit the step's own `transitionSec` (shown as its placeholder, so it's clear what
 *  "unset" actually resolves to). */
function StepAttributeTransitions({ scheduleId, step }: { scheduleId: string; step: import('../types').LightScheduleStep }) {
  const lights = useScene3DStore(s => s.lights);
  const updateScheduleStepAttributeTransition = useScene3DStore(s => s.updateScheduleStepAttributeTransition);

  const numField = (lightId: string, attr: 'position' | 'color' | 'intensity') => {
    const value = step.attributeTransitions?.[lightId]?.[attr];
    return (
      <Form.Control
        size="sm"
        type="number"
        min={0}
        step={0.5}
        style={{ width: 55 }}
        placeholder={String(step.transitionSec)}
        value={value ?? ''}
        onChange={e => {
          const raw = e.target.value;
          updateScheduleStepAttributeTransition(scheduleId, step.id, lightId, { [attr]: raw === '' ? undefined : Math.max(0, Number(raw)) });
        }}
      />
    );
  };

  return (
    <div className="border rounded p-2 mt-1 mb-1">
      <div className="text-muted small mb-1">Per-light transition override (seconds) -- blank = use this step's default ({step.transitionSec}s)</div>
      <div className="d-flex align-items-center gap-1 mb-1">
        <span className="small flex-grow-1" />
        <span className="small text-muted" style={{ width: 55 }}>Pos</span>
        <span className="small text-muted" style={{ width: 55 }}>Color</span>
        <span className="small text-muted" style={{ width: 55 }}>Intens.</span>
      </div>
      {lights.map(l => (
        <div key={l.id} className="d-flex align-items-center gap-1 mb-1">
          <span className="small text-truncate flex-grow-1" style={{ minWidth: 0 }}>{l.name}</span>
          {numField(l.id, 'position')}
          {numField(l.id, 'color')}
          {numField(l.id, 'intensity')}
        </div>
      ))}
    </div>
  );
}

function ScheduleStepsEditor({ scheduleId }: { scheduleId: string }) {
  const schedule = useScene3DStore(s => s.lightSchedules.find(sch => sch.id === scheduleId));
  const lightSettings = useScene3DStore(s => s.lightSettings);
  const addScheduleStep = useScene3DStore(s => s.addScheduleStep);
  const updateScheduleStep = useScene3DStore(s => s.updateScheduleStep);
  const removeScheduleStep = useScene3DStore(s => s.removeScheduleStep);
  const moveScheduleStep = useScene3DStore(s => s.moveScheduleStep);
  const [advancedStepId, setAdvancedStepId] = useState<string | null>(null);

  if (!schedule) return null;

  return (
    <div className="border rounded p-2 mt-1">
      {schedule.steps.length === 0 && <div className="text-muted small mb-1">No steps yet.</div>}
      {schedule.steps.map((step, i) => {
        const setting = lightSettings.find(s => s.id === step.settingId);
        return (
          <div key={step.id}>
            <div className="d-flex align-items-center gap-1 mb-1">
              <Form.Select
                size="sm"
                style={{ maxWidth: 130 }}
                value={step.settingId}
                onChange={e => updateScheduleStep(scheduleId, step.id, { settingId: e.target.value })}
              >
                {!setting && <option value={step.settingId}>(deleted setting)</option>}
                {lightSettings.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Form.Select>
              <Form.Control
                size="sm"
                type="number"
                min={0}
                step={0.5}
                style={{ width: 60 }}
                value={step.durationSec}
                onChange={e => updateScheduleStep(scheduleId, step.id, { durationSec: Math.max(0, Number(e.target.value)) })}
                title="Hold duration (seconds)"
              />
              <Form.Control
                size="sm"
                type="number"
                min={0}
                step={0.5}
                style={{ width: 60 }}
                value={step.transitionSec}
                onChange={e => updateScheduleStep(scheduleId, step.id, { transitionSec: Math.max(0, Number(e.target.value)) })}
                title="Default transition-in duration (seconds), used by any light/attribute without its own override below"
              />
              <ButtonGroup size="sm">
                <Button variant="outline-secondary" disabled={i === 0} onClick={() => moveScheduleStep(scheduleId, step.id, 'up')} title="Move up">↑</Button>
                <Button variant="outline-secondary" disabled={i === schedule.steps.length - 1} onClick={() => moveScheduleStep(scheduleId, step.id, 'down')} title="Move down">↓</Button>
              </ButtonGroup>
              <Button
                size="sm"
                variant="outline-secondary"
                onClick={() => setAdvancedStepId(advancedStepId === step.id ? null : step.id)}
                title="Per-light/per-attribute transition overrides"
              >
                {advancedStepId === step.id ? '▲' : '⚙'}
              </Button>
              <Button size="sm" variant="outline-danger" onClick={() => removeScheduleStep(scheduleId, step.id)} title="Remove step">✕</Button>
            </div>
            {advancedStepId === step.id && <StepAttributeTransitions scheduleId={scheduleId} step={step} />}
          </div>
        );
      })}
      <Dropdown>
        <Dropdown.Toggle size="sm" variant="outline-primary" disabled={lightSettings.length === 0}>+ Add Step</Dropdown.Toggle>
        <Dropdown.Menu>
          {lightSettings.map(s => (
            <Dropdown.Item key={s.id} onClick={() => addScheduleStep(scheduleId, s.id)}>{s.name}</Dropdown.Item>
          ))}
        </Dropdown.Menu>
      </Dropdown>
    </div>
  );
}

function SchedulesSection() {
  const lightSchedules = useScene3DStore(s => s.lightSchedules);
  const activeScheduleId = useScene3DStore(s => s.activeScheduleId);
  const scheduleRunning = useScene3DStore(s => s.scheduleRunning);
  const addLightSchedule = useScene3DStore(s => s.addLightSchedule);
  const renameLightSchedule = useScene3DStore(s => s.renameLightSchedule);
  const removeLightSchedule = useScene3DStore(s => s.removeLightSchedule);
  const toggleLightScheduleRepeat = useScene3DStore(s => s.toggleLightScheduleRepeat);
  const setActiveSchedule = useScene3DStore(s => s.setActiveSchedule);
  const startScheduleRunning = useScene3DStore(s => s.startScheduleRunning);
  const stopScheduleRunning = useScene3DStore(s => s.stopScheduleRunning);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renamingName, setRenamingName] = useState('');

  return (
    <div>
      <div className="d-flex align-items-center justify-content-between mb-1">
        <span className="small fw-semibold">Light Schedules</span>
        <Button size="sm" variant="outline-primary" onClick={() => addLightSchedule()}>+ New</Button>
      </div>

      {lightSchedules.length === 0 && <div className="text-muted small">No schedules yet.</div>}

      <ListGroup>
        {lightSchedules.map(sch => {
          const isActive = activeScheduleId === sch.id;
          const isPlaying = isActive && scheduleRunning;
          return (
            <ListGroup.Item key={sch.id} as="div" className="py-1 px-2">
              <div className="d-flex align-items-center gap-1">
                {renamingId === sch.id ? (
                  <Form.Control
                    size="sm"
                    autoFocus
                    value={renamingName}
                    onChange={e => setRenamingName(e.target.value)}
                    onBlur={() => { renameLightSchedule(sch.id, renamingName.trim() || sch.name); setRenamingId(null); }}
                    onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
                  />
                ) : (
                  <span className="flex-grow-1 small text-truncate" onDoubleClick={() => { setRenamingId(sch.id); setRenamingName(sch.name); }} title="Double-click to rename">
                    {sch.name}
                  </span>
                )}
                <Form.Check
                  type="switch"
                  label="Repeat"
                  className="small text-nowrap"
                  checked={sch.repeat}
                  onChange={() => toggleLightScheduleRepeat(sch.id)}
                />
                <Button
                  size="sm"
                  variant={isPlaying ? 'danger' : 'outline-success'}
                  onClick={() => {
                    if (isPlaying) { stopScheduleRunning(); return; }
                    setActiveSchedule(sch.id);
                    startScheduleRunning();
                  }}
                  disabled={sch.steps.length === 0}
                  title={isPlaying ? 'Stop' : 'Play'}
                >
                  {isPlaying ? '■' : '▶'}
                </Button>
                <Button size="sm" variant="outline-secondary" onClick={() => setEditingId(editingId === sch.id ? null : sch.id)} title="Edit steps">
                  {editingId === sch.id ? '▲' : '▼'}
                </Button>
                <Button size="sm" variant="outline-danger" onClick={() => removeLightSchedule(sch.id)} title="Delete">✕</Button>
              </div>
              {editingId === sch.id && <ScheduleStepsEditor scheduleId={sch.id} />}
            </ListGroup.Item>
          );
        })}
      </ListGroup>
    </div>
  );
}

export default function LightSettingsPanel() {
  return (
    <div className="px-1" id="light-settings-panel">
      <SettingsSection />
      <SchedulesSection />
    </div>
  );
}

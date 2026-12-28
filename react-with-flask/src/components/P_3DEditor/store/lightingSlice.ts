import type { StateCreator } from 'zustand';
import type {
  AttributeTransitionOverride,
  LightSchedule,
  LightScheduleStep,
  LightSetting,
  LightSettingOverride,
  SceneProjector,
} from '../types';
import type { Scene3DState } from './scene3DStore';

const uid = () => crypto.randomUUID();

export interface LightingSlice {
  /** Switchable lighting configurations -- purely a render-time overlay on `lights` (see
   *  `lightSettings.ts`), never mutates the underlying light objects. `null` = no setting active,
   *  every light just renders its own base values. Every light in the scene always has an entry
   *  (even if it's an empty "no change" override) in every setting -- kept in sync by
   *  `addLight`/`removeLight` below, so a setting is never silently missing a light. */
  lightSettings: LightSetting[];
  activeLightSettingId: string | null;
  /** Repeating (or one-shot) timelines through a sequence of `lightSettings`. */
  lightSchedules: LightSchedule[];
  activeScheduleId: string | null;
  scheduleRunning: boolean;
  /** Seconds into the active schedule's playback -- ticked by `Scene/LightScheduleController.tsx`
   *  (needs `useFrame`, which only works inside the `<Canvas>` tree, hence living there instead of
   *  as a plain store action called on an interval). Reset to 0 whenever playback (re)starts. */
  scheduleElapsedSec: number;

  /** Real perspective "movie projector" light sources -- see `SceneProjector`'s doc comment for how
   *  this differs from a per-object `DecalConfig`. Independent list, not nested under `objects`
   *  (a projector isn't a mesh/solid, it's a light). */
  projectors: SceneProjector[];
  selectedProjectorId: string | null;

  /** Snapshots every current light's live values as a new setting's baseline overrides (all
   *  `active: true`, matching the light's own current position/color/intensity -- editing one from
   *  there is then a deliberate deviation, not a blank slate). */
  addLightSetting: (name?: string) => void;
  duplicateLightSetting: (id: string) => void;
  renameLightSetting: (id: string, name: string) => void;
  removeLightSetting: (id: string) => void;
  updateLightSettingOverride: (settingId: string, lightId: string, patch: Partial<LightSettingOverride>) => void;
  /** null = deactivate (every light falls back to its own base values). Also stops any running
   *  schedule -- a static setting and a live schedule are mutually exclusive views. */
  setActiveLightSetting: (id: string | null) => void;

  addLightSchedule: (name?: string) => void;
  renameLightSchedule: (id: string, name: string) => void;
  removeLightSchedule: (id: string) => void;
  toggleLightScheduleRepeat: (id: string) => void;
  addScheduleStep: (scheduleId: string, settingId: string) => void;
  updateScheduleStep: (scheduleId: string, stepId: string, patch: Partial<LightScheduleStep>) => void;
  /** Merges `patch` into one step's per-light attribute-transition overrides (undefined fields
   *  clear back to "inherit the step's own `transitionSec`", same convention as
   *  `updateLightSettingOverride`). */
  updateScheduleStepAttributeTransition: (scheduleId: string, stepId: string, lightId: string, patch: AttributeTransitionOverride) => void;
  removeScheduleStep: (scheduleId: string, stepId: string) => void;
  moveScheduleStep: (scheduleId: string, stepId: string, direction: 'up' | 'down') => void;
  /** Selects `id` as the schedule to play from next `startScheduleRunning()` (does not itself start
   *  playback) and deactivates any active static setting -- mirrors `setActiveLightSetting`. */
  setActiveSchedule: (id: string | null) => void;
  /** Always restarts from t=0 -- this is a "play the sequence" button, not pause/resume; a schedule
   *  is short and repeatable by design, so resume-from-pause wasn't worth the extra state. */
  startScheduleRunning: () => void;
  stopScheduleRunning: () => void;

  addProjector: () => void;
  removeProjector: (id: string) => void;
  updateProjector: (id: string, patch: Partial<SceneProjector>) => void;
  /** Toggles `objectId` in/out of `id`'s `excludedObjectIds` opt-out list. */
  toggleProjectorExclusion: (id: string, objectId: string) => void;
  selectProjector: (id: string | null) => void;
}

export const createLightingSlice: StateCreator<Scene3DState, [], [], LightingSlice> = (set, get) => ({
  lightSettings: [],
  activeLightSettingId: null,
  lightSchedules: [],
  activeScheduleId: null,
  scheduleRunning: false,
  scheduleElapsedSec: 0,

  projectors: [],
  selectedProjectorId: null,

  addLightSetting: name => {
    const lights = get().lights;
    const count = get().lightSettings.length;
    // Empty overrides ({} = "no change, inherit the light's own current value"), NOT a snapshot of
    // today's concrete numbers -- a new setting should track each light's DEFAULT/live base value
    // until a field is explicitly overridden, same convention `addLight` already uses for adding a
    // light to EXISTING settings. Snapshotting concrete values here was the earlier design and
    // caused real confusion: if you later changed a light's base color in `LightingPanel`, every
    // setting created before that edit stayed frozen at the old color instead of tracking it,
    // which read as settings "overwriting"/fighting each other.
    const overrides: Record<string, LightSettingOverride> = {};
    for (const l of lights) overrides[l.id] = {};
    const id = uid();
    set(state => ({
      lightSettings: [...state.lightSettings, { id, name: name?.trim() || `Setting ${count + 1}`, overrides }],
    }));
  },

  duplicateLightSetting: id => {
    const src = get().lightSettings.find(s => s.id === id);
    if (!src) return;
    const newId = uid();
    const overrides: Record<string, LightSettingOverride> = {};
    for (const [lightId, o] of Object.entries(src.overrides)) overrides[lightId] = { ...o };
    set(state => ({
      lightSettings: [...state.lightSettings, { id: newId, name: `${src.name} copy`, overrides }],
    }));
  },

  renameLightSetting: (id, name) => {
    set(state => ({ lightSettings: state.lightSettings.map(s => (s.id === id ? { ...s, name } : s)) }));
  },

  removeLightSetting: id => {
    set(state => ({
      lightSettings: state.lightSettings.filter(s => s.id !== id),
      activeLightSettingId: state.activeLightSettingId === id ? null : state.activeLightSettingId,
      // dangling schedule steps pointing at a deleted setting are left as-is (resolveOverride
      // treats a missing setting the same as "no override" -- fails soft, not a crash) but they'd
      // silently show base lights, so drop them here rather than leave a confusing dead step.
      lightSchedules: state.lightSchedules.map(sch => ({ ...sch, steps: sch.steps.filter(st => st.settingId !== id) })),
    }));
  },

  updateLightSettingOverride: (settingId, lightId, patch) => {
    set(state => ({
      lightSettings: state.lightSettings.map(s => (s.id === settingId
        ? { ...s, overrides: { ...s.overrides, [lightId]: { ...s.overrides[lightId], ...patch } } }
        : s)),
    }));
  },

  setActiveLightSetting: id => set({ activeLightSettingId: id, scheduleRunning: false }),

  addLightSchedule: name => {
    const count = get().lightSchedules.length;
    const id = uid();
    set(state => ({
      lightSchedules: [...state.lightSchedules, { id, name: name?.trim() || `Schedule ${count + 1}`, repeat: true, steps: [] }],
    }));
  },

  renameLightSchedule: (id, name) => {
    set(state => ({ lightSchedules: state.lightSchedules.map(s => (s.id === id ? { ...s, name } : s)) }));
  },

  removeLightSchedule: id => {
    set(state => ({
      lightSchedules: state.lightSchedules.filter(s => s.id !== id),
      activeScheduleId: state.activeScheduleId === id ? null : state.activeScheduleId,
      scheduleRunning: state.activeScheduleId === id ? false : state.scheduleRunning,
    }));
  },

  toggleLightScheduleRepeat: id => {
    set(state => ({ lightSchedules: state.lightSchedules.map(s => (s.id === id ? { ...s, repeat: !s.repeat } : s)) }));
  },

  addScheduleStep: (scheduleId, settingId) => {
    const step: LightScheduleStep = { id: uid(), settingId, durationSec: 5, transitionSec: 1 };
    set(state => ({
      lightSchedules: state.lightSchedules.map(s => (s.id === scheduleId ? { ...s, steps: [...s.steps, step] } : s)),
    }));
  },

  updateScheduleStep: (scheduleId, stepId, patch) => {
    set(state => ({
      lightSchedules: state.lightSchedules.map(s => (s.id === scheduleId
        ? { ...s, steps: s.steps.map(st => (st.id === stepId ? { ...st, ...patch } : st)) }
        : s)),
    }));
  },

  updateScheduleStepAttributeTransition: (scheduleId, stepId, lightId, patch) => {
    set(state => ({
      lightSchedules: state.lightSchedules.map(s => (s.id === scheduleId
        ? {
          ...s,
          steps: s.steps.map(st => (st.id === stepId
            ? { ...st, attributeTransitions: { ...st.attributeTransitions, [lightId]: { ...st.attributeTransitions?.[lightId], ...patch } } }
            : st)),
        }
        : s)),
    }));
  },

  removeScheduleStep: (scheduleId, stepId) => {
    set(state => ({
      lightSchedules: state.lightSchedules.map(s => (s.id === scheduleId ? { ...s, steps: s.steps.filter(st => st.id !== stepId) } : s)),
    }));
  },

  moveScheduleStep: (scheduleId, stepId, direction) => {
    set(state => ({
      lightSchedules: state.lightSchedules.map(s => {
        if (s.id !== scheduleId) return s;
        const idx = s.steps.findIndex(st => st.id === stepId);
        const swapWith = direction === 'up' ? idx - 1 : idx + 1;
        if (idx === -1 || swapWith < 0 || swapWith >= s.steps.length) return s;
        const steps = [...s.steps];
        [steps[idx], steps[swapWith]] = [steps[swapWith], steps[idx]];
        return { ...s, steps };
      }),
    }));
  },

  setActiveSchedule: id => set({ activeScheduleId: id, activeLightSettingId: null, scheduleRunning: false }),

  startScheduleRunning: () => set({ scheduleRunning: true, scheduleElapsedSec: 0 }),
  stopScheduleRunning: () => set({ scheduleRunning: false, scheduleElapsedSec: 0 }),

  addProjector: () => {
    get().commitHistory();
    const id = uid();
    const count = get().projectors.length;
    // Aim it roughly at the origin from a bit above/in-front by default -- an arbitrary but
    // sensible starting pose, same convention as `addLight`'s default position.
    set(state => ({
      projectors: [
        ...state.projectors,
        {
          id,
          name: `Projector ${count + 1}`,
          position: [4, 5, 4],
          targetPosition: [0, 0, 0],
          angle: Math.PI / 6,
          penumbra: 0.3,
          distance: 0,
          intensity: 2,
          color: '#ffffff',
          enabled: true,
          excludedObjectIds: [],
        },
      ],
      selectedProjectorId: id,
      selectedObjectId: null,
      selectedObjectIds: [],
      selectedLightId: null,
    }));
  },

  removeProjector: id => {
    get().commitHistory();
    set(state => ({
      projectors: state.projectors.filter(p => p.id !== id),
      selectedProjectorId: state.selectedProjectorId === id ? null : state.selectedProjectorId,
    }));
  },

  updateProjector: (id, patch) => {
    set(state => ({ projectors: state.projectors.map(p => (p.id === id ? { ...p, ...patch } : p)) }));
  },

  toggleProjectorExclusion: (id, objectId) => {
    set(state => ({
      projectors: state.projectors.map(p => {
        if (p.id !== id) return p;
        const excluded = p.excludedObjectIds.includes(objectId)
          ? p.excludedObjectIds.filter(oid => oid !== objectId)
          : [...p.excludedObjectIds, objectId];
        return { ...p, excludedObjectIds: excluded };
      }),
    }));
  },

  selectProjector: id => set({
    selectedProjectorId: id,
    selectedObjectId: id ? null : get().selectedObjectId,
    selectedObjectIds: id ? [] : get().selectedObjectIds,
    selectedLightId: id ? null : get().selectedLightId,
  }),
});

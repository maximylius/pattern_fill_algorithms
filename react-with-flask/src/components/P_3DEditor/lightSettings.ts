import * as THREE from 'three';
import type { LightSchedule, LightSetting, SceneLight, Vec3 } from './types';

/** The fully-resolved render props for one light at a given moment -- either the static values of
 *  an active `LightSetting`, or an interpolated point along a running `LightSchedule`'s timeline.
 *  `visible` is separate from `intensity` (rather than just intensity 0) so the light helper /
 *  scene graph can also skip an "off" light entirely if needed later. */
export interface EffectiveLightProps {
  position: Vec3;
  color: string;
  intensity: number;
  visible: boolean;
}

function resolveOverride(light: SceneLight, setting: LightSetting | undefined): EffectiveLightProps {
  const o = setting?.overrides[light.id];
  const active = o?.active ?? true;
  return {
    position: o?.position ?? light.position,
    color: o?.color ?? light.color,
    intensity: active ? (o?.intensity ?? light.intensity) : 0,
    visible: active,
  };
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// Reused scratch instances -- this runs every frame during schedule playback, avoid allocating.
const scratchColorA = new THREE.Color();
const scratchColorB = new THREE.Color();
function lerpColor(a: string, b: string, t: number): string {
  if (t <= 0) return a;
  if (t >= 1) return b;
  scratchColorA.set(a);
  scratchColorB.set(b);
  scratchColorA.lerp(scratchColorB, t);
  return `#${scratchColorA.getHexString()}`;
}

/** No setting active (or the referenced setting no longer exists) just means every light renders
 *  at its own base values -- an empty overrides map naturally falls out of `resolveOverride`. */
export function resolveStaticLightProps(
  lights: SceneLight[],
  settings: LightSetting[],
  activeSettingId: string | null,
): Record<string, EffectiveLightProps> {
  const setting = settings.find(s => s.id === activeSettingId);
  const result: Record<string, EffectiveLightProps> = {};
  for (const l of lights) result[l.id] = resolveOverride(l, setting);
  return result;
}

/** Interpolated props for every light at `elapsedSec` into a `schedule` playback. Returns null if
 *  the schedule has no steps/zero total duration (nothing to resolve -- caller should fall back to
 *  the static/base values). A non-repeating schedule holds its last step's settled state forever
 *  once `elapsedSec` runs past the total duration, rather than returning null (a finished one-shot
 *  schedule should still show its final lighting, not silently revert to "no setting"). */
export function resolveScheduleLightProps(
  lights: SceneLight[],
  settings: LightSetting[],
  schedule: LightSchedule,
  elapsedSec: number,
): Record<string, EffectiveLightProps> | null {
  const steps = schedule.steps;
  if (steps.length === 0) return null;
  const totalDuration = steps.reduce((sum, s) => sum + Math.max(0, s.durationSec), 0);
  if (totalDuration <= 0) return null;

  let t = elapsedSec;
  if (schedule.repeat) {
    t = t % totalDuration;
  } else if (t >= totalDuration) {
    const lastSetting = settings.find(s => s.id === steps[steps.length - 1].settingId);
    const result: Record<string, EffectiveLightProps> = {};
    for (const l of lights) result[l.id] = resolveOverride(l, lastSetting);
    return result;
  }

  let cursor = 0;
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const stepDuration = Math.max(0, step.durationSec);
    const stepStart = cursor;
    const stepEnd = cursor + stepDuration;
    if (t < stepEnd || i === steps.length - 1) {
      // Transition INTO this step from the previous one; step 0 transitions from the schedule's
      // last step when repeating (so a looped playback wraps smoothly), or from itself when not
      // (no meaningful "previous" state exists yet, so from === to and the lerp below is a no-op).
      const fromStep = i === 0 ? steps[schedule.repeat ? steps.length - 1 : 0] : steps[i - 1];
      const fromSetting = settings.find(s => s.id === fromStep.settingId);
      const toSetting = settings.find(s => s.id === step.settingId);
      const timeIntoStep = t - stepStart;
      // Per-light, per-attribute transition duration -- an unset attribute (the common case, no
      // override configured for this step) falls back to the step's own uniform `transitionSec`,
      // so a schedule with no per-attribute overrides behaves exactly as before this feature
      // existed. `fracFor` mirrors the old single `transitionT` computation, just parameterized by
      // whichever duration applies to the attribute being resolved.
      const fracFor = (durationSec: number | undefined) => {
        const d = Math.max(0, Math.min(durationSec ?? step.transitionSec, stepDuration));
        return d > 0 ? Math.min(1, timeIntoStep / d) : 1;
      };

      const result: Record<string, EffectiveLightProps> = {};
      for (const l of lights) {
        const from = resolveOverride(l, fromSetting);
        const to = resolveOverride(l, toSetting);
        const perAttr = step.attributeTransitions?.[l.id];
        const posT = fracFor(perAttr?.position);
        const colT = fracFor(perAttr?.color);
        const intT = fracFor(perAttr?.intensity);
        result[l.id] = {
          position: lerpVec3(from.position, to.position, posT),
          color: lerpColor(from.color, to.color, colT),
          intensity: from.intensity + (to.intensity - from.intensity) * intT,
          // Cross-fade through intensity's OWN transition rather than popping visibility off
          // mid-transition: only treat the light as fully invisible once that transition has
          // actually completed at an "off" target (or started from "off" and hasn't begun yet).
          visible: intT >= 1 ? to.visible : from.visible || to.visible,
        };
      }
      return result;
    }
    cursor = stepEnd;
  }
  return null;
}

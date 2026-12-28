import type { CameraBookmark, LightSchedule, LightSetting, SceneLight, SceneObject, SceneProjector } from './types';

const STORAGE_KEY = 'pattern_fill_3d_editor_scene_v1';

/** `URL.createObjectURL` blob: URLs only live for the current page session -- converting them to
 *  data: URLs is what lets an uploaded mesh/texture actually survive a save + reload rather than
 *  silently breaking. Small assets only (data: URLs bloat localStorage fast); fine for this app's
 *  scale, revisit if that becomes a real constraint (see ROADMAP_R3F.md persistence note). */
async function blobUrlToDataUrl(blobUrl: string): Promise<string> {
  const res = await fetch(blobUrl);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function objectForSave(o: SceneObject): Promise<SceneObject> {
  let next = o;
  if (next.kind === 'mesh' && next.url.startsWith('blob:')) {
    next = { ...next, url: await blobUrlToDataUrl(next.url) };
  }
  if (next.material.textureUrl?.startsWith('blob:')) {
    next = { ...next, material: { ...next.material, textureUrl: await blobUrlToDataUrl(next.material.textureUrl) } };
  }
  if (next.kind === 'image2d' && next.imageUrl?.startsWith('blob:')) {
    next = { ...next, imageUrl: await blobUrlToDataUrl(next.imageUrl) };
  }
  return next;
}

async function projectorForSave(p: SceneProjector): Promise<SceneProjector> {
  if (p.imageUrl?.startsWith('blob:')) {
    return { ...p, imageUrl: await blobUrlToDataUrl(p.imageUrl) };
  }
  return p;
}

export interface ScenePayload {
  objects: SceneObject[];
  lights: SceneLight[];
  cameraBookmarks: CameraBookmark[];
  lightSettings: LightSetting[];
  lightSchedules: LightSchedule[];
  projectors: SceneProjector[];
}

/** The scene as plain JSON (blob: URLs turned into data: URLs): what the localStorage save and the project database both keep. */
export async function serializeScene(
  objects: SceneObject[],
  lights: SceneLight[],
  cameraBookmarks: CameraBookmark[],
  lightSettings: LightSetting[],
  lightSchedules: LightSchedule[],
  projectors: SceneProjector[],
): Promise<ScenePayload> {
  const persistableObjects = await Promise.all(objects.map(objectForSave));
  const persistableProjectors = await Promise.all(projectors.map(projectorForSave));
  return { objects: persistableObjects, lights, cameraBookmarks, lightSettings, lightSchedules, projectors: persistableProjectors };
}

/** Validates/normalizes a stored scene payload (localStorage or project database); null if it isn't one. */
export function parseScenePayload(parsed: unknown): ScenePayload | null {
  const p = parsed as Partial<ScenePayload> | null;
  if (!p || !Array.isArray(p.objects) || !Array.isArray(p.lights)) return null;
  return {
    objects: p.objects,
    lights: p.lights,
    cameraBookmarks: Array.isArray(p.cameraBookmarks) ? p.cameraBookmarks : [],
    lightSettings: Array.isArray(p.lightSettings) ? p.lightSettings : [],
    lightSchedules: Array.isArray(p.lightSchedules) ? p.lightSchedules : [],
    projectors: Array.isArray(p.projectors) ? p.projectors : [],
  };
}

/** A project's scenes as plain JSON: which one is open, and every scene (blob: URLs turned into data: URLs). */
export interface ScenesPayload { activeId: string; scenes: { id: string; name: string; scene: ScenePayload }[] }

export async function serializeScenes(activeId: string, scenes: { id: string; name: string; data: ScenePayload }[]): Promise<ScenesPayload> {
  const out = await Promise.all(scenes.map(async s => ({
    id: s.id, name: s.name,
    scene: await serializeScene(s.data.objects, s.data.lights, s.data.cameraBookmarks, s.data.lightSettings, s.data.lightSchedules, s.data.projectors),
  })));
  return { activeId, scenes: out };
}

/** Validates a stored `ScenesPayload` (project database); null if it isn't one or holds no scene. */
export function parseScenesPayload(raw: unknown): { activeId: string; scenes: { id: string; name: string; data: ScenePayload }[] } | null {
  const p = raw as Partial<ScenesPayload> | null;
  if (!p || !Array.isArray(p.scenes)) return null;
  const scenes = p.scenes
    .map(s => ({ id: String(s?.id ?? ''), name: String(s?.name ?? 'Scene'), data: parseScenePayload(s?.scene) }))
    .filter((s): s is { id: string; name: string; data: ScenePayload } => !!s.id && !!s.data);
  if (scenes.length === 0) return null;
  return { activeId: scenes.some(s => s.id === p.activeId) ? String(p.activeId) : scenes[0].id, scenes };
}

export async function saveSceneToLocalStorage(
  objects: SceneObject[],
  lights: SceneLight[],
  cameraBookmarks: CameraBookmark[],
  lightSettings: LightSetting[],
  lightSchedules: LightSchedule[],
  projectors: SceneProjector[],
): Promise<void> {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(await serializeScene(objects, lights, cameraBookmarks, lightSettings, lightSchedules, projectors)));
}

export function hasSavedScene(): boolean {
  return localStorage.getItem(STORAGE_KEY) !== null;
}

export function loadSceneFromLocalStorage(): {
  objects: SceneObject[];
  lights: SceneLight[];
  cameraBookmarks: CameraBookmark[];
  lightSettings: LightSetting[];
  lightSchedules: LightSchedule[];
  projectors: SceneProjector[];
} | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.objects) || !Array.isArray(parsed.lights)) return null;
    return {
      objects: parsed.objects,
      lights: parsed.lights,
      cameraBookmarks: Array.isArray(parsed.cameraBookmarks) ? parsed.cameraBookmarks : [],
      lightSettings: Array.isArray(parsed.lightSettings) ? parsed.lightSettings : [],
      lightSchedules: Array.isArray(parsed.lightSchedules) ? parsed.lightSchedules : [],
      projectors: Array.isArray(parsed.projectors) ? parsed.projectors : [],
    };
  } catch {
    return null;
  }
}

export function clearSavedScene(): void {
  localStorage.removeItem(STORAGE_KEY);
}

import type { CameraBookmark, SceneLight, SceneObject } from './types';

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
  return next;
}

export async function saveSceneToLocalStorage(objects: SceneObject[], lights: SceneLight[], cameraBookmarks: CameraBookmark[]): Promise<void> {
  const persistableObjects = await Promise.all(objects.map(objectForSave));
  const payload = JSON.stringify({ objects: persistableObjects, lights, cameraBookmarks });
  localStorage.setItem(STORAGE_KEY, payload);
}

export function hasSavedScene(): boolean {
  return localStorage.getItem(STORAGE_KEY) !== null;
}

export function loadSceneFromLocalStorage(): { objects: SceneObject[]; lights: SceneLight[]; cameraBookmarks: CameraBookmark[] } | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.objects) || !Array.isArray(parsed.lights)) return null;
    return { objects: parsed.objects, lights: parsed.lights, cameraBookmarks: Array.isArray(parsed.cameraBookmarks) ? parsed.cameraBookmarks : [] };
  } catch {
    return null;
  }
}

export function clearSavedScene(): void {
  localStorage.removeItem(STORAGE_KEY);
}

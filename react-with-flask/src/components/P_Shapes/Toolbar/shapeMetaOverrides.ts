import { useSyncExternalStore } from 'react';

/** What the user changed about the name / tags / search keywords of an out-of-the-box shape in Browse Shapes (the shape itself stays as
 *  coded; this is only how it is listed). Per browser, like the favorites; keyed by the catalog id (`preset:<id>`, `generator:<name>`). */
export interface ShapeMetaOverride { label?: string; tags?: string[]; aliases?: string[] }

const KEY = 'shapeMetaOverrides.v1';
const listeners = new Set<() => void>();
let cache: Record<string, ShapeMetaOverride> | null = null;

function read(): Record<string, ShapeMetaOverride> {
    if (cache) return cache;
    try { cache = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, ShapeMetaOverride>; } catch { cache = {}; }
    return cache;
}

function write(next: Record<string, ShapeMetaOverride>) {
    cache = next;
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable: the change lasts for this session */ }
    listeners.forEach(l => l());
}

export function setShapeMetaOverride(id: string, patch: ShapeMetaOverride) {
    write({ ...read(), [id]: { ...read()[id], ...patch } });
}

export function clearShapeMetaOverride(id: string) {
    const next = { ...read() };
    delete next[id];
    write(next);
}

export function useShapeMetaOverrides(): Record<string, ShapeMetaOverride> {
    return useSyncExternalStore(cb => { listeners.add(cb); return () => { listeners.delete(cb); }; }, read);
}

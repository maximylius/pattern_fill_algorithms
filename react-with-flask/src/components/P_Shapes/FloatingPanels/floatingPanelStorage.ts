/** Per-panel-KIND remembered position/size, persisted per-browser in localStorage. Keyed by KIND,
 *  not instance id: a second open instance of a kind cascades off the stored position (see
 *  `editorStore.ts` `openPanel`). */

import { getChromeVerticalBounds } from './glassZoom';

export interface FloatingPanelBounds {
    x: number;
    y: number;
    width: number;
    height: number;
    /** Whether the user last left this KIND minimized; move/resize persists leave it untouched. */
    minimized?: boolean;
    /** True (default) = height auto-fits content; false once the user manually resizes vertically
     *  (sticky per kind, then the persisted `height` is used verbatim). */
    autoHeight?: boolean;
}

const STORAGE_KEY = 'floatingPanelBounds';

function readAll(): Record<string, FloatingPanelBounds> {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return {};
        return parsed as Record<string, FloatingPanelBounds>;
    } catch {
        return {};
    }
}

/** Remembered bounds for a kind, or null. Clamps position so >= 80px stays reachable on the
 *  CURRENT viewport (a saved position from a bigger screen must not strand the panel). */
export function getFloatingPanelBounds(kind: string): FloatingPanelBounds | null {
    try {
        const bounds = readAll()[kind];
        if (!bounds) return null;
        const minVisible = 80;
        // Same chrome extent as FloatingPanel's drag/resize clamps; falls back to the full
        // viewport if a chrome piece isn't mounted yet.
        const { top: chromeTop, bottom: chromeBottom, left: chromeLeft } = getChromeVerticalBounds();
        const clampedX = Math.min(Math.max(bounds.x, chromeLeft), window.innerWidth - minVisible);
        const clampedY = Math.min(Math.max(bounds.y, chromeTop), chromeBottom - minVisible);
        return { ...bounds, x: clampedX, y: clampedY };
    } catch {
        return null;
    }
}

export function persistFloatingPanelBounds(kind: string, bounds: FloatingPanelBounds): void {
    try {
        const all = readAll();
        // Keep the stored `minimized` only when the caller doesn't pass one (move/resize); an
        // explicit value from toggleMinimizePanel must win.
        all[kind] = {
            ...bounds,
            minimized: bounds.minimized ?? all[kind]?.minimized,
            autoHeight: bounds.autoHeight ?? all[kind]?.autoHeight,
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch { /* best-effort -- a full/blocked localStorage just means position isn't remembered */ }
}

/** Returns whether the user last left this panel KIND minimized (false if never recorded). */
export function getFloatingPanelMinimized(kind: string): boolean {
    try {
        return readAll()[kind]?.minimized ?? false;
    } catch {
        return false;
    }
}

/** True unless the user has manually resized this KIND vertically. */
export function getFloatingPanelAutoHeight(kind: string): boolean {
    try {
        return readAll()[kind]?.autoHeight ?? true;
    } catch {
        return true;
    }
}

export function persistFloatingPanelAutoHeight(kind: string, autoHeight: boolean): void {
    try {
        const all = readAll();
        all[kind] = { ...(all[kind] ?? { x: 0, y: 0, width: 0, height: 0 }), autoHeight };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch { /* best-effort */ }
}

/** Bubble order is stored by KIND, not instance id (ids are regenerated every mount). */
/** 'tool-config' is ONE shared panel across tools, so the per-kind minimized flag can't be
 *  per-tool; this is a separate map keyed by tool name (`configToolActive` in ShapeToolbar.tsx). */
const TOOL_MINIMIZED_KEY = 'floatingPanelToolConfigMinimizedByTool';

function readToolMinimizedAll(): Record<string, boolean> {
    try {
        const raw = localStorage.getItem(TOOL_MINIMIZED_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed as Record<string, boolean> : {};
    } catch {
        return {};
    }
}

/** Minimized state while this tool was active; defaults to open. */
export function getToolConfigMinimized(tool: string): boolean {
    try {
        return readToolMinimizedAll()[tool] ?? false;
    } catch {
        return false;
    }
}

export function persistToolConfigMinimized(tool: string, minimized: boolean): void {
    try {
        const all = readToolMinimizedAll();
        all[tool] = minimized;
        localStorage.setItem(TOOL_MINIMIZED_KEY, JSON.stringify(all));
    } catch { /* best-effort */ }
}


import { useEffect } from 'react';

const openers = new Map<string, () => void>();

/** Registers "open this tool's panel" callbacks keyed by toolbar button id (`tool-*`).
 *  `GlassFrame` (toolbar) dispatches any double-click on a button to its registered opener. */
export function useToolPanelOpeners(map: Record<string, () => void>) {
    useEffect(() => {
        const entries = Object.entries(map);
        entries.forEach(([id, fn]) => openers.set(id, fn));
        return () => entries.forEach(([id, fn]) => { if (openers.get(id) === fn) openers.delete(id); });
    });
}

export function openToolPanelForButton(target: EventTarget | null) {
    const el = (target as HTMLElement | null)?.closest?.('[id^="tool-"]');
    if (el) openers.get(el.id)?.();
}

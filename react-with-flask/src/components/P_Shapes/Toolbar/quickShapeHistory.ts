/** The Insert Shape panel's quick access row: the shapes used last. The row starts as circle and square; every shape picked
 *  (from the row or from Browse) joins at the right end, and the one not used for the longest time is dropped once the list
 *  is full. How many of them show depends on the width of the row (`visibleQuickIds`): the most recently used ones win, but they
 *  keep their places, so the buttons do not jump around while you work. Kept per browser. */
const STORAGE_KEY = 'shapeQuickAccess.v1';
/** Shapes remembered beyond those currently visible: a wider panel brings the next ones back. */
const MAX_KEPT = 12;

export interface QuickUse { id: string; t: number }

const DEFAULTS: QuickUse[] = [{ id: 'preset:circle', t: 2 }, { id: 'preset:square', t: 1 }];

/** `key` / `defaults` let another picker (the brush tips) keep its own list the same way. */
export function loadQuickHistory(key: string = STORAGE_KEY, defaults: QuickUse[] = DEFAULTS): QuickUse[] {
    try {
        const raw = JSON.parse(localStorage.getItem(key) ?? 'null');
        if (Array.isArray(raw) && raw.length > 0 && raw.every(e => e && typeof e.id === 'string' && typeof e.t === 'number')) return raw as QuickUse[];
    } catch { /* fall through to the defaults */ }
    return defaults.map(e => ({ ...e }));
}

export function recordQuickUse(history: QuickUse[], id: string, key: string = STORAGE_KEY): QuickUse[] {
    const t = Math.max(0, ...history.map(e => e.t)) + 1;
    let next = history.some(e => e.id === id)
        ? history.map(e => (e.id === id ? { ...e, t } : e))
        : [...history, { id, t }];
    if (next.length > MAX_KEPT) {
        const oldest = next.reduce((a, b) => (b.t < a.t ? b : a));
        next = next.filter(e => e !== oldest);
    }
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* best effort */ }
    return next;
}

/** The ids shown when `n` fit: the `n` most recently used, in their stored order. */
export function visibleQuickIds(history: QuickUse[], n: number): string[] {
    const keep = new Set([...history].sort((a, b) => b.t - a.t).slice(0, Math.max(0, n)).map(e => e.id));
    return history.filter(e => keep.has(e.id)).map(e => e.id);
}

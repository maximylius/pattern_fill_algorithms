import type { ShapeStyleOverride } from '../../../types';

/** ROADMAP 45 ("Apply to future dumb/smart/module shapes"): persists the per-class style default
 *  across app restarts via localStorage -- same get/persist/try-catch convention already used by
 *  `SmartShape/smartShapeFavorites.ts`/`Toolbar/simpleShapeFavorites.ts`. Previously plain
 *  in-memory `useState`, resetting on every reload (a real, flagged gap: "persisting the
 *  future-default across app restarts"). */

export type DefaultStyleByClass = Record<'dumb' | 'smart' | 'module', ShapeStyleOverride>;

const STORAGE_KEY = 'futureShapeStyleDefaults';
const EMPTY_DEFAULTS: DefaultStyleByClass = { dumb: {}, smart: {}, module: {} };

export function getFutureStyleDefaults(): DefaultStyleByClass {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { ...EMPTY_DEFAULTS };
        const parsed = JSON.parse(raw);
        if (typeof parsed !== 'object' || parsed === null) return { ...EMPTY_DEFAULTS };
        return {
            dumb: parsed.dumb ?? {},
            smart: parsed.smart ?? {},
            module: parsed.module ?? {},
        };
    } catch {
        return { ...EMPTY_DEFAULTS };
    }
}

export function persistFutureStyleDefaults(defaults: DefaultStyleByClass): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(defaults));
    } catch { /* best-effort -- a full/blocked localStorage just means the default isn't remembered */ }
}

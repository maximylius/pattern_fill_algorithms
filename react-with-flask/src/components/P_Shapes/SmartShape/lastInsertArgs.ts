/** ROADMAP ("Two places modify shapes before/after inserting; changes made in the pre-insert view
 *  should be preserved as defaults for the next insert of the same shape type"): remembers the last
 *  `args` a shape was actually INSERTED with, per generator/shape name, persisted per-browser (same
 *  localStorage-per-key pattern `simpleShapeFavorites.ts`/`floatingPanelStorage.ts` already use).
 *  Read by `SmartShapeForm.tsx`'s `applySelection` to seed a fresh insert-mode selection (only when
 *  there's no preset/initialArgs already driving it -- those already carry their own real intent),
 *  written right when an Insert/Insert Dumb action actually commits a shape. Deliberately keyed by
 *  shape/generator name only, not by preset id -- a preset already gets its own intentional
 *  defaults via `fixedParams`, and generalizing a preset back to its base generator should still see
 *  whatever was last inserted for that generator directly. */

const STORAGE_KEY = 'lastInsertArgsByShape';

function readAll(): Record<string, Record<string, unknown>> {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch {
        return {};
    }
}

export function getLastInsertArgs(shapeName: string): Record<string, unknown> | undefined {
    return readAll()[shapeName];
}

export function persistLastInsertArgs(shapeName: string, args: Record<string, unknown>): void {
    try {
        const all = readAll();
        all[shapeName] = args;
        localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch { /* best-effort -- a full/blocked localStorage just means it isn't remembered */ }
}

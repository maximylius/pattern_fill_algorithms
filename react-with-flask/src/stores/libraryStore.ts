import { create } from 'zustand';

/** The global library (api `library_items`): shapes and patterns the user saved to reuse in ANY project. The payload shape is owned by
 *  the frontend per kind (see `components/P_Shapes/Library/libraryTypes.ts`). */
export type LibraryKind = 'shape' | 'pattern';

export interface LibraryItem<P = unknown> {
    id: string;
    kind: LibraryKind;
    name: string;
    payload: P;
    created_at?: string;
    updated_at?: string;
}

interface LibraryState {
    items: LibraryItem[];
    loaded: boolean;
    /** Fetches the library from the backend (once per session unless `force`). */
    load: (force?: boolean) => Promise<void>;
    /** Saves (insert or replace) an item and refreshes the list. Returns the item id, or null when the backend refused. */
    save: (item: { id?: string; kind: LibraryKind; name: string; payload: unknown }) => Promise<string | null>;
    remove: (id: string) => Promise<void>;
}

const newItemId = () => `lib_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export const useLibraryStore = create<LibraryState>((set, get) => ({
    items: [],
    loaded: false,
    load: async (force = false) => {
        if (get().loaded && !force) return;
        try {
            const res = await fetch('/api/library');
            if (!res.ok) return;
            const data = await res.json();
            set({ items: Array.isArray(data.items) ? data.items as LibraryItem[] : [], loaded: true });
        } catch { /* backend not reachable: the library stays empty */ }
    },
    save: async ({ id, kind, name, payload }) => {
        const itemId = id ?? newItemId();
        try {
            const res = await fetch('/api/library/save', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ item_id: itemId, kind, name, payload }),
            });
            if (!res.ok) return null;
        } catch { return null; }
        await get().load(true);
        return itemId;
    },
    remove: async (id) => {
        try { await fetch(`/api/library/${encodeURIComponent(id)}`, { method: 'DELETE' }); } catch { /* ignore */ }
        await get().load(true);
    },
}));

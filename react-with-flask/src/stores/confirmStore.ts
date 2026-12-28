import { create } from 'zustand';

export interface ConfirmOptions {
    title: string;
    /** Paragraphs are separated by a blank line (`\n\n`). */
    message: string;
    confirmLabel?: string;
    cancelLabel?: string;
    /** The confirm button is drawn as a destructive action (delete, ...). */
    danger?: boolean;
}

interface ConfirmState {
    pending: (ConfirmOptions & { resolve: (ok: boolean) => void }) | null;
    /** Opens the app's own confirmation dialog (ConfirmDialogHost) and resolves with the answer, instead of the browser's native `window.confirm`, which cannot be
     *  styled, blocks the page and looks foreign. A second request while one is open cancels the first. */
    askConfirm: (options: ConfirmOptions) => Promise<boolean>;
    answer: (ok: boolean) => void;
}

export const useConfirmStore = create<ConfirmState>((set, get) => ({
    pending: null,
    askConfirm: options => new Promise<boolean>(resolve => {
        get().pending?.resolve(false);
        set({ pending: { ...options, resolve } });
    }),
    answer: ok => {
        const p = get().pending;
        set({ pending: null });
        p?.resolve(ok);
    },
}));

/** Convenience for call sites that are not React components: `if (await askConfirm({...})) ...`. */
export const askConfirm = (options: ConfirmOptions) => useConfirmStore.getState().askConfirm(options);

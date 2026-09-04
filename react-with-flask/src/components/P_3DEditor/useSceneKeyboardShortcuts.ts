import { useEffect } from 'react';
import { useScene3DStore } from './store/scene3DStore';

const isEditableTarget = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
};

/** Delete/Backspace removes the current selection, Ctrl/Cmd+D duplicates it, Ctrl/Cmd+C/V
 * copy/paste, Ctrl/Cmd+Z undoes, Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes. Skipped while typing in a
 * form field. */
export default function useSceneKeyboardShortcuts() {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      const store = useScene3DStore.getState();
      const mod = e.ctrlKey || e.metaKey;

      if ((e.key === 'Delete' || e.key === 'Backspace') && (store.selectedObjectIds.length > 0 || store.selectedLightId)) {
        e.preventDefault();
        if (store.selectedObjectIds.length > 0) store.removeObjects(store.selectedObjectIds);
        else if (store.selectedLightId) store.removeLight(store.selectedLightId);
        return;
      }
      if (mod && e.key.toLowerCase() === 'd' && store.selectedObjectIds.length > 0) {
        e.preventDefault();
        store.duplicateObjects(store.selectedObjectIds);
        return;
      }
      if (mod && e.key.toLowerCase() === 'c' && store.selectedObjectIds.length > 0) {
        e.preventDefault();
        store.copySelection(store.selectedObjectIds);
        return;
      }
      if (mod && e.key.toLowerCase() === 'v' && store.clipboard.length > 0) {
        e.preventDefault();
        store.pasteClipboard();
        return;
      }
      if (mod && e.key.toLowerCase() === 'z' && e.shiftKey) {
        e.preventDefault();
        store.redo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        store.undo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        store.redo();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);
}

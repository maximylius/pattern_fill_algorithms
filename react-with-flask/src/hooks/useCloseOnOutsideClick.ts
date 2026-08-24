import { useEffect } from 'react';
import type { RefObject } from 'react';

/** Closes a dropdown/menu on an outside `mousedown` -- the exact same 6-line effect
 *  `P_Shapes.tsx` used to repeat once per menu (drawing/brush/dumb-shape/color-fill/selection/
 *  lattice-element), extracted per the ROADMAP "best practice standards" ask (reuse instead of
 *  reinventing, shrink `P_Shapes.tsx`). Generic enough to live at the top-level `hooks/` (not a
 *  P_Shapes-specific concern), for any future page with the same dropdown-menu pattern. */
export function useCloseOnOutsideClick(open: boolean, ref: RefObject<HTMLElement | null>, onClose: () => void) {
    useEffect(() => {
        if (!open) return;
        const handler = (e: MouseEvent) => {
            if (!ref.current?.contains(e.target as Node)) onClose();
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- onClose is a plain setState
        // setter at every call site (setXMenuOpen(false)), stable across renders; re-running this
        // effect on every render (rather than only when `open` flips) would add/remove the
        // document listener needlessly often.
    }, [open, ref]);
}

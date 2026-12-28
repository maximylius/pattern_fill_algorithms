import { useEffect, useRef } from 'react';

export interface WorldBox { minX: number; minY: number; maxX: number; maxY: number }

interface Args {
    /** Only the insert methods other than Manual are gesture-driven. */
    active: boolean;
    mode: 'stamp' | 'fill';
    getArea: () => HTMLElement | null;
    /** Screen pixels -> canvas (world) coordinates; null while the canvas is not ready. */
    clientToWorld: (clientX: number, clientY: number) => { x: number; y: number } | null;
    /** Stamp: a clean click, at this point. */
    onStamp: (at: { x: number; y: number }) => void;
    /** Fill: a dragged box. */
    onFill: (box: WorldBox) => void;
    /** Stamp: the pointer over the canvas (null when it leaves or the gesture ends), so a preview can follow it. */
    onHover?: (at: { x: number; y: number } | null) => void;
}

const MIN_BOX_PX = 4;
const CLICK_SLOP_PX = 4;

/** The canvas gestures of the pattern's insert methods: Stamp (a clean click places the pattern there) and Fill (drag a box from corner to opposite corner,
 *  a dashed rectangle follows the pointer, on release the box is handed over). A press that did not start on the canvas (a panel, the toolbar) never completes
 *  a gesture. */
export function usePatternInsertGestures({ active, mode, getArea, clientToWorld, onStamp, onFill, onHover }: Args) {
    // Everything that changes identity on a render goes through a ref: the listeners below are (re)registered only when `active` / `mode` change, so a
    // re-render in the middle of a drag cannot drop it.
    const cb = useRef({ clientToWorld, onStamp, onFill, getArea, onHover });
    cb.current = { clientToWorld, onStamp, onFill, getArea, onHover };

    useEffect(() => {
        const area = cb.current.getArea();
        if (!area || !active) return;
        let down: { x: number; y: number } | null = null;
        let band: HTMLDivElement | null = null;

        const removeBand = () => { band?.remove(); band = null; };
        const onDown = (e: MouseEvent) => {
            if (e.button !== 0) return;
            down = { x: e.clientX, y: e.clientY };
        };
        const onHoverMove = (e: MouseEvent) => cb.current.onHover?.(cb.current.clientToWorld(e.clientX, e.clientY));
        const onLeave = () => cb.current.onHover?.(null);
        const onMove = (e: MouseEvent) => {
            if (mode !== 'fill' || !down) return;
            if (!band) {
                band = document.createElement('div');
                band.setAttribute('data-testid', 'pattern-fill-box');
                Object.assign(band.style, {
                    position: 'fixed', pointerEvents: 'none', zIndex: '9999', border: '1.5px dashed #0d6efd', background: 'rgba(13,110,253,0.08)',
                });
                document.body.appendChild(band);
            }
            band.style.left = `${Math.min(down.x, e.clientX)}px`;
            band.style.top = `${Math.min(down.y, e.clientY)}px`;
            band.style.width = `${Math.abs(e.clientX - down.x)}px`;
            band.style.height = `${Math.abs(e.clientY - down.y)}px`;
        };
        const onUp = (e: MouseEvent) => {
            if (e.button !== 0 || !down) return;
            const start = down;
            down = null;
            removeBand();
            if (mode === 'stamp') {
                if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > CLICK_SLOP_PX) return;
                const p = cb.current.clientToWorld(e.clientX, e.clientY);
                if (p) cb.current.onStamp(p);
                return;
            }
            if (Math.abs(e.clientX - start.x) < MIN_BOX_PX || Math.abs(e.clientY - start.y) < MIN_BOX_PX) return;
            const a = cb.current.clientToWorld(start.x, start.y), b = cb.current.clientToWorld(e.clientX, e.clientY);
            if (!a || !b) return;
            cb.current.onFill({ minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) });
        };
        area.addEventListener('mousedown', onDown);
        if (mode === 'stamp') { area.addEventListener('mousemove', onHoverMove); area.addEventListener('mouseleave', onLeave); }
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            area.removeEventListener('mousedown', onDown);
            area.removeEventListener('mousemove', onHoverMove);
            area.removeEventListener('mouseleave', onLeave);
            cb.current.onHover?.(null);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            removeBand();
        };
    }, [active, mode]);
}

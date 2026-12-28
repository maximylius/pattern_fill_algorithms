import { useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

/** Lets an inline editor (Add Dynamic, Add Sequence) that opens under an input span the full width of the parameter row it sits in, no more and
 *  no less: it measures the enclosing `.glass-param-row` and offsets/sizes itself to that row's inner box. (A fixed negative margin assumed a
 *  label column of one particular width and ran out of the panel on rows that are laid out differently.) Outside a param row it keeps its
 *  natural width. */
export function RowBreakout({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    const [box, setBox] = useState<{ ml: number; w: number } | null>(null);
    useLayoutEffect(() => {
        const el = ref.current;
        const parent = el?.parentElement;
        const row = el?.closest('.glass-param-row') as HTMLElement | null;
        if (!el || !parent || !row) { setBox(null); return; }
        const measure = () => {
            const cs = getComputedStyle(row);
            const rowRect = row.getBoundingClientRect();
            const padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0;
            const next = { ml: rowRect.left + padL - parent.getBoundingClientRect().left, w: rowRect.width - padL - padR };
            setBox(prev => (prev && Math.abs(prev.ml - next.ml) < 0.5 && Math.abs(prev.w - next.w) < 0.5 ? prev : next));
        };
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(row);
        ro.observe(parent);
        return () => ro.disconnect();
    }, []);
    return <div ref={ref} style={box ? { marginLeft: box.ml, width: box.w } : undefined}>{children}</div>;
}

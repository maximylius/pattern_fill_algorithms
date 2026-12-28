import { useEffect, useLayoutEffect, useRef } from 'react';
import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

interface FitTextProps extends Omit<HTMLAttributes<HTMLSpanElement>, 'children' | 'style'> {
    children: ReactNode;
    /** The font size the text has when it fits (any CSS length, e.g. '0.78rem'). */
    baseSize: string;
    /** The smallest size it may shrink to, as a fraction of `baseSize`; below that the text is cut with an ellipsis. */
    minScale?: number;
    style?: CSSProperties;
}

/** One line of text that shrinks its font size when it would not fit the space it is given (never below `minScale` of the original size, then it is cut
 *  with an ellipsis) and follows that space when it changes (window resize, panel resize). The box takes the width its parent gives it and never asks for
 *  more: its own text counts as zero width for the layout around it (`contain: inline-size`), so a long name cannot widen a panel. */
export function FitText({ children, baseSize, minScale = 0.5, style, ...rest }: FitTextProps) {
    const ref = useRef<HTMLSpanElement | null>(null);

    const fit = () => {
        const el = ref.current;
        if (!el) return;
        el.style.fontSize = baseSize;                 // measured at the original size
        const available = el.clientWidth, needed = el.scrollWidth;
        if (available <= 0 || needed <= available) return;
        const scale = Math.max(minScale, (available / needed) * 0.98);
        el.style.fontSize = `calc(${baseSize} * ${scale.toFixed(3)})`;
    };

    // Every render (the text or its weight may have changed) and every change of the box's own size.
    useLayoutEffect(fit);
    useEffect(() => {
        const el = ref.current;
        if (!el) return;
        const ro = new ResizeObserver(fit);
        ro.observe(el);
        // Web fonts arriving later change the measure.
        void document.fonts?.ready.then(fit);
        return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `fit` only reads the ref and baseSize/minScale
    }, [baseSize, minScale]);

    return (
        <span ref={ref} {...rest}
            style={{ display: 'block', flex: '1 1 0', minWidth: 0, contain: 'inline-size', overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', fontSize: baseSize, ...style }}>
            {children}
        </span>
    );
}

export default FitText;

import type { CSSProperties } from 'react';

/** Glass-styled replacement for react-bootstrap's `Spinner` -- a pure CSS `border-top-color`
 *  spin, no JS animation loop, so it costs nothing extra even inside a moving/dragged panel. */
export function GlassSpinner({ className, style }: { className?: string; style?: CSSProperties }) {
    return <span className={`glass-spinner${className ? ` ${className}` : ''}`} style={style} role="status" aria-label="Loading" />;
}

export default GlassSpinner;

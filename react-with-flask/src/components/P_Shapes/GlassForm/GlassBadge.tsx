import type { HTMLAttributes } from 'react';

/** Glass-styled replacement for react-bootstrap's `Badge` -- a plain `<span>`, no behavior. */
export function GlassBadge({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
    return <span className={`glass-badge${className ? ` ${className}` : ''}`} {...rest} />;
}

export default GlassBadge;

import { forwardRef } from 'react';
import type { ButtonHTMLAttributes } from 'react';
import { Tip, TipText } from '../../ui/Tooltip';

/** Glass-styled replacement for react-bootstrap's `Button` -- see GlassInput.tsx's own doc
 *  comment for the shared "no per-element backdrop-filter" performance contract. Prop shape kept
 *  close to `components/ui/Button.tsx` (this app's earlier, non-glass Bootstrap-removal pass) so
 *  call sites migrate with a minimal diff -- just the import and which variants exist. */
export type GlassButtonVariant = 'primary' | 'outline-primary' | 'outline-secondary' | 'outline-danger' | 'danger' | 'link'
    | 'secondary' | 'outline-success' | 'outline-warning';

export interface GlassButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: GlassButtonVariant;
    size?: 'sm' | 'md';
    /** A second tooltip line under `title`: what the button does, in one short sentence. */
    hint?: string;
}

export const GlassButton = forwardRef<HTMLButtonElement, GlassButtonProps>(function GlassButton(
    { variant = 'primary', size = 'md', className, type = 'button', title, hint, ...rest }, ref,
) {
    const button = (
        <button
            ref={ref}
            type={type}
            className={`glass-btn glass-btn-${variant} glass-btn-${size}${className ? ` ${className}` : ''}`}
            aria-label={rest['aria-label'] ?? title}
            {...rest}
        />
    );
    // A `title` becomes the app's own tooltip (bold title, optional hint line) instead of the browser's plain one. A
    // button that already sits in a `Tip` passes no title, so the two never nest.
    if (!title) return button;
    return <Tip content={<TipText title={title}>{hint}</TipText>}>{button}</Tip>;
});

export default GlassButton;

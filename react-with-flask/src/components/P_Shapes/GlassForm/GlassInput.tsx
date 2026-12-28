import { forwardRef } from 'react';
import type { InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes, ReactNode } from 'react';

/** Direct ask ("get rid of all the bootstrap logic in the forms and implement our glass style"):
 *  plain replacements for react-bootstrap's `Form.Control`/`Form.Select`/`Form.Check` -- same
 *  "no real behavior beyond a native element, so no Radix wrapper needed" reasoning as
 *  `components/ui/FormControl.tsx` (the app's earlier Bootstrap-removal pass), styled via
 *  `glass-forms.css` instead of that file's plain `ui-*` bootstrap-lookalike classes. See
 *  `glass-forms.css`'s own top-of-file doc comment for the performance contract these all share:
 *  NO per-element `backdrop-filter` -- the panel BODY (`.floating-panel-body`, glass.css) carries
 *  the one blur every widget here just sits on top of. */
export interface GlassInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
    size?: 'sm' | 'md';
    invalid?: boolean;
}

export const GlassInput = forwardRef<HTMLInputElement, GlassInputProps>(function GlassInput(
    { size = 'md', invalid, className, ...rest }, ref,
) {
    return (
        <input
            ref={ref}
            className={`glass-input glass-input-${size}${invalid ? ' is-invalid' : ''}${className ? ` ${className}` : ''}`}
            {...rest}
        />
    );
});

export interface GlassSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
    size?: 'sm' | 'md';
}

export const GlassSelect = forwardRef<HTMLSelectElement, GlassSelectProps>(function GlassSelect(
    { size = 'md', className, children, ...rest }, ref,
) {
    return (
        <select ref={ref} className={`glass-select glass-select-${size}${className ? ` ${className}` : ''}`} {...rest}>
            {children}
        </select>
    );
});

export interface GlassTextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'size'> {}

export const GlassTextarea = forwardRef<HTMLTextAreaElement, GlassTextareaProps>(function GlassTextarea(
    { className, ...rest }, ref,
) {
    return <textarea ref={ref} className={`glass-textarea${className ? ` ${className}` : ''}`} {...rest} />;
});

export interface GlassCheckProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
    /** `'switch'` renders the toggle-switch look (react-bootstrap's `Form.Check type="switch"`,
     *  used throughout for "Enable cuts"/"Size follows camera"-style boolean toggles);
     *  `'checkbox'` (default) is a plain checkbox. */
    type?: 'checkbox' | 'switch';
    label?: ReactNode;
}

export function GlassCheck({ type = 'checkbox', label, id, className, ...rest }: GlassCheckProps) {
    return (
        <label className={`glass-check${type === 'switch' ? ' glass-switch' : ''}${className ? ` ${className}` : ''}`}>
            <input type="checkbox" id={id} {...rest} />
            {label}
        </label>
    );
}

export default GlassInput;

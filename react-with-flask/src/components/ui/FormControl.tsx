import { forwardRef } from 'react';
import type { InputHTMLAttributes, SelectHTMLAttributes } from 'react';
import '../../styles/ui.css';

/** ROADMAP (Bootstrap removal, Phase 0): plain replacements for `react-bootstrap`'s
 *  `Form.Control`/`Form.Select`/`Form.Check` -- these are native `<input>`/`<select>`/checkbox
 *  elements with no real behavior of their own, so no Radix wrapper is warranted, just styling. */
export interface FormControlProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
    size?: 'sm' | 'md';
}

export const FormControl = forwardRef<HTMLInputElement, FormControlProps>(function FormControl(
    { size = 'md', className, ...rest }, ref,
) {
    return <input ref={ref} className={`ui-input ui-input-${size}${className ? ` ${className}` : ''}`} {...rest} />;
});

export interface FormSelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
    size?: 'sm' | 'md';
}

export const FormSelect = forwardRef<HTMLSelectElement, FormSelectProps>(function FormSelect(
    { size = 'md', className, children, ...rest }, ref,
) {
    return (
        <select ref={ref} className={`ui-select ui-select-${size}${className ? ` ${className}` : ''}`} {...rest}>
            {children}
        </select>
    );
});

export interface FormCheckProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
    type?: 'checkbox' | 'radio';
    label?: string;
}

export function FormCheck({ type = 'checkbox', label, id, className, ...rest }: FormCheckProps) {
    return (
        <label className={`ui-form-check${className ? ` ${className}` : ''}`}>
            <input type={type} id={id} className="ui-form-check-input" {...rest} />
            {label && <span className="ui-form-check-label">{label}</span>}
        </label>
    );
}

export default FormControl;

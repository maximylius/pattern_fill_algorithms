import { forwardRef } from 'react';
import type { ButtonHTMLAttributes } from 'react';
import '../../styles/ui.css';

/** ROADMAP (Bootstrap removal, Phase 0): plain custom replacement for `react-bootstrap`'s
 *  `Button` -- no behavior worth a dependency here (it's a `<button>`), so this is just a styled
 *  wrapper. Prop shape (`variant`/`size`) kept close to the `react-bootstrap` original so call
 *  sites across the app change minimally during migration -- just the import, not every usage. */
export type ButtonVariant =
    | 'primary' | 'secondary' | 'danger' | 'success' | 'light' | 'dark' | 'link'
    | 'outline-primary' | 'outline-secondary' | 'outline-danger' | 'outline-success' | 'outline-light' | 'outline-dark';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: ButtonVariant;
    size?: 'sm' | 'md' | 'lg';
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
    { variant = 'secondary', size = 'md', className, type = 'button', ...rest }, ref,
) {
    return (
        <button
            ref={ref}
            type={type}
            className={`ui-btn ui-btn-${variant} ui-btn-${size}${className ? ` ${className}` : ''}`}
            {...rest}
        />
    );
});

export default Button;

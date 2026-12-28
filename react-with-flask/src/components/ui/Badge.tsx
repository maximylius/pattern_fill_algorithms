import type { HTMLAttributes } from 'react';
import '../../styles/ui.css';

/** ROADMAP (Bootstrap removal, Phase 0): plain replacement for `react-bootstrap`'s `Badge` /
 *  the `badge rounded-pill bg-secondary` utility-class pattern used for count bubbles
 *  (Layers/Shapes List buttons, etc.). No behavior at all -- just a styled `<span>`. */
export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
    variant?: 'secondary' | 'primary' | 'danger';
    pill?: boolean;
}

export function Badge({ variant = 'secondary', pill = true, className, ...rest }: BadgeProps) {
    return (
        <span
            className={`ui-badge ui-badge-${variant}${pill ? ' ui-badge-pill' : ''}${className ? ` ${className}` : ''}`}
            {...rest}
        />
    );
}

export default Badge;

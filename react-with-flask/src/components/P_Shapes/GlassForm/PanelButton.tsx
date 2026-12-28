import { forwardRef } from 'react';
import type { ButtonHTMLAttributes } from 'react';
import '../../../styles/panel-keys.css';
import { installPanelKeyTexture } from './panelKeyTexture';

installPanelKeyTexture();

export interface PanelButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
    /** Makes it a toggle: true is the lit (crystallised) state. Leave undefined for a plain action. */
    pressed?: boolean;
    /** `primary`: the main action of a form; `icon`: square, icon only; `small`: the compact toggles in a header. */
    look?: 'primary' | 'icon' | 'small';
    children?: React.ReactNode;
}

/** The soft plastic button of the floating panels (see `styles/panel-keys.css`). The frost spreads out from the point
 *  that was pressed, so the press position is handed to the CSS. Accepts a ref and all button props, so it works as the
 *  child of a `Tip`. */
export const PanelButton = forwardRef<HTMLButtonElement, PanelButtonProps>(function PanelButton(
    { pressed, look, className, type = 'button', onPointerDown, children, ...rest }, ref,
) {
    return (
        <button
            ref={ref}
            type={type}
            aria-pressed={pressed}
            className={`panel-key${look ? ` ${look === 'primary' ? 'is-primary' : look === 'icon' ? 'is-icon' : 'is-small'}` : ''}${className ? ` ${className}` : ''}`}
            onPointerDown={e => {
                const r = e.currentTarget.getBoundingClientRect();
                e.currentTarget.style.setProperty('--cx', `${e.clientX - r.left}px`);
                e.currentTarget.style.setProperty('--cy', `${e.clientY - r.top}px`);
                onPointerDown?.(e);
            }}
            {...rest}
        >
            <span className="panel-key-frost" />
            <span className="panel-key-content">{children}</span>
        </button>
    );
});

export default PanelButton;

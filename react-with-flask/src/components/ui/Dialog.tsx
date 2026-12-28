import * as RadixDialog from '@radix-ui/react-dialog';
import type { CSSProperties, ReactNode } from 'react';
import '../../styles/ui.css';

/** ROADMAP (Bootstrap removal, Phase 0): replaces `react-bootstrap`'s `Modal`. Radix supplies the
 *  genuinely-nontrivial behavior (focus trap, escape-to-close, background scroll lock, correct
 *  ARIA), `ui.css` supplies 100% of the look. Controlled component (open/onOpenChange), matching
 *  how `Modal show={..} onHide={..}` was already used everywhere. */
export interface DialogProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    title?: ReactNode;
    children: ReactNode;
    footer?: ReactNode;
    /** `'glass'` applies the SmartShape forms' glass look (`.ui-dialog-content.glass`,
     *  glass-forms.css) instead of the plain default -- a real (if modest) `backdrop-filter` is
     *  fine here, unlike a floating panel's body: a modal doesn't drag continuously, so it doesn't
     *  pay that per-frame-recompute cost. */
    variant?: 'default' | 'glass';
    /** Extra class/style applied to the content box, and extra class applied to the overlay --
     *  e.g. ParamEditorModal.tsx's nested-modal diagonal-offset (`nested-modal-lvl-N` +
     *  `--nest-offset`, index.css) so a Randomizer/Reactive/Calc editor opened FROM INSIDE another
     *  one doesn't render dead-centered exactly on top of its parent. */
    contentClassName?: string;
    contentStyle?: CSSProperties;
    overlayClassName?: string;
}

export function Dialog({
    open, onOpenChange, title, children, footer, variant = 'default',
    contentClassName, contentStyle, overlayClassName,
}: DialogProps) {
    return (
        <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
            <RadixDialog.Portal>
                <RadixDialog.Overlay className={`ui-dialog-overlay${overlayClassName ? ` ${overlayClassName}` : ''}`} />
                <RadixDialog.Content
                    className={`ui-dialog-content${variant === 'glass' ? ' glass' : ''}${contentClassName ? ` ${contentClassName}` : ''}`}
                    style={contentStyle}
                >
                    {title && (
                        <div className="ui-dialog-header">
                            <RadixDialog.Title className="ui-dialog-title">{title}</RadixDialog.Title>
                            <RadixDialog.Close asChild>
                                <button type="button" className="ui-dialog-close" aria-label="Close">×</button>
                            </RadixDialog.Close>
                        </div>
                    )}
                    <div className="ui-dialog-body">{children}</div>
                    {footer && <div className="ui-dialog-footer">{footer}</div>}
                </RadixDialog.Content>
            </RadixDialog.Portal>
        </RadixDialog.Root>
    );
}

export default Dialog;

import type { ReactNode } from 'react';
import { MdCheck, MdClose } from 'react-icons/md';
import { GlassButton } from './GlassButton';

interface IconActionProps {
    onClick: () => void;
    /** Tooltip title and accessible name. */
    title: string;
    /** One sentence for the tooltip: what it does. */
    hint: string;
    disabled?: boolean;
    id?: string;
    testId?: string;
    /** Shown after the check mark (e.g. a link icon). */
    extra?: ReactNode;
}

/** The confirming button of an inline editor or dialog: a check mark (never a bare word), with a tooltip saying what it does. */
export function ConfirmButton({ onClick, title, hint, disabled, id, testId, extra }: IconActionProps) {
    return (
        <GlassButton id={id} data-testid={testId} size="sm" variant="primary" aria-label={title} title={title} hint={hint} onClick={onClick} disabled={disabled}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 2, padding: '0 10px' }}>
            <MdCheck size={16} />{extra}
        </GlassButton>
    );
}

/** The cancelling button: an x, with a tooltip saying what it discards. */
export function CancelButton({ onClick, title, hint, id, testId }: Omit<IconActionProps, 'disabled' | 'extra'>) {
    return (
        <GlassButton id={id} data-testid={testId} size="sm" variant="outline-secondary" aria-label={title} title={title} hint={hint} onClick={onClick}
            style={{ display: 'inline-flex', alignItems: 'center', padding: '0 10px' }}>
            <MdClose size={16} />
        </GlassButton>
    );
}

import type { ReactNode } from 'react';
import { MdLink, MdPhotoCamera } from 'react-icons/md';
import { Tip, TipText } from '../../ui/Tooltip';
import { PanelButton } from '../GlassForm/PanelButton';

interface Props {
    id: string;
    /** Tooltip title, also the accessible name. */
    title: string;
    /** One sentence per state. */
    onText: string;
    offText: string;
    checked: boolean;
    onChange: (checked: boolean) => void;
    /** Leading symbol for what follows the camera (size / position). */
    icon: ReactNode;
    /** Double click: put it back to its default (e.g. the middle of the view) and let it follow. */
    onReset?: () => void;
    resetText?: string;
}

/** Compact panel-key toggle: [symbol] [link] [camera]; link and camera fade while off. Same look as every other toggle in
 *  the Insert Shape panel (crystallised cap while on). */
export function FollowCameraToggle({ id, title, onText, offText, checked, onChange, icon, onReset, resetText }: Props) {
    return (
        <Tip content={<TipText title={title}>{checked ? onText : offText}{onReset && resetText ? ` ${resetText}` : ''}</TipText>}>
            <PanelButton id={id} look="small" role="switch" aria-checked={checked} aria-label={title}
                pressed={checked}
                onClick={() => onChange(!checked)}
                onDoubleClick={onReset}>
                {icon}
                <MdLink style={{ opacity: checked ? 1 : 0.4 }} />
                <MdPhotoCamera style={{ opacity: checked ? 1 : 0.4 }} />
            </PanelButton>
        </Tip>
    );
}

import { Tip } from '../../ui/Tooltip';
import { GlassKey } from './GlassKey';

/** Every simple toolbar tool button: a `Tip` + `GlassKey` composition. */
export function ToolBtn({ tip, active, onClick, children, testId, disabled, group }: {
    tip: string;
    active?: boolean;
    onClick: React.MouseEventHandler;
    children: React.ReactNode;
    testId?: string;
    /** Visual + click disable, not the native `disabled` attribute (breaks tooltip trigger ref forwarding). */
    disabled?: boolean;
    /** Passed through to `GlassKey`. */
    group?: 'first-h' | 'middle-h' | 'last-h' | 'first-v' | 'middle-v' | 'last-v';
}) {
    return (
        <Tip side="right" content={tip}>
            {/* `testId` doubles as the real DOM id (every interactable element needs one). */}
            <GlassKey id={testId} active={active} disabled={disabled} onClick={onClick} group={group}>
                {children}
            </GlassKey>
        </Tip>
    );
}

export const ToolSep = () => <hr style={{ width: '1.5rem', margin: '3px 0', borderColor: '#ccc' }} />;

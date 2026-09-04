import { Button, OverlayTrigger, Tooltip } from 'react-bootstrap';

export function ToolBtn({ tip, active, onClick, children, testId, disabled }: {
    tip: string;
    active?: boolean;
    onClick: React.MouseEventHandler;
    children: React.ReactNode;
    testId?: string;
    /** Greys the button out and blocks clicks (ROADMAP item 10: ModeTools greyed out unless a
     *  Draw tool is selected) -- visual + interaction disable, not the native `disabled` attribute
     *  (which OverlayTrigger's cloned child ref forwarding doesn't always play nicely with). */
    disabled?: boolean;
}) {
    return (
        <OverlayTrigger placement="right" overlay={<Tooltip>{tip}</Tooltip>}>
            {/* ROADMAP: every interactable element needs a real `id` (for a future tutorial to
                highlight specific buttons), not just `data-testid` -- `testId` already follows a
                readable kebab-case scheme (`tool-text`, `tool-smart-shape`, ...), so reusing it as
                the real id here retroactively covers every ToolBtn consumer for free. */}
            <Button variant="link" onClick={disabled ? undefined : onClick} id={testId} data-testid={testId} style={{
                width: '2.25rem', height: '2.25rem', borderRadius: '4px',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                color: active ? '#0d6efd' : '#555',
                background: active ? 'rgba(13,110,253,0.12)' : 'transparent',
                opacity: disabled ? 0.35 : 1,
                pointerEvents: disabled ? 'none' : 'auto',
            }}>{children}</Button>
        </OverlayTrigger>
    );
}

export const ToolSep = () => <hr style={{ width: '1.5rem', margin: '3px 0', borderColor: '#ccc' }} />;

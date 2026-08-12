import { Button, OverlayTrigger, Tooltip } from 'react-bootstrap';

export function ToolBtn({ tip, active, onClick, children, testId }: {
    tip: string;
    active?: boolean;
    onClick: React.MouseEventHandler;
    children: React.ReactNode;
    testId?: string;
}) {
    return (
        <OverlayTrigger placement="right" overlay={<Tooltip>{tip}</Tooltip>}>
            <Button variant="link" onClick={onClick} data-testid={testId} style={{
                width: '2.25rem', height: '2.25rem', borderRadius: '4px',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                color: active ? '#0d6efd' : '#555',
                background: active ? 'rgba(13,110,253,0.12)' : 'transparent',
            }}>{children}</Button>
        </OverlayTrigger>
    );
}

export const ToolSep = () => <hr style={{ width: '1.5rem', margin: '3px 0', borderColor: '#ccc' }} />;

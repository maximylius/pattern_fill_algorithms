import { useConfirmStore } from '../stores/confirmStore';
import { Dialog } from './ui/Dialog';
import { PanelButton } from './P_Shapes/GlassForm/PanelButton';

/** The app's own confirmation dialog (see `confirmStore.askConfirm`): mounted once at the app root; shows whatever is asked, above every panel. Escape and the
 *  backdrop cancel; Enter / the confirm button confirm. */
export default function ConfirmDialogHost() {
    const pending = useConfirmStore(s => s.pending);
    const answer = useConfirmStore(s => s.answer);
    if (!pending) return null;
    const paragraphs = pending.message.split(/\n\s*\n/);
    return (
        <Dialog open variant="glass" onOpenChange={open => { if (!open) answer(false); }}
            title={<span style={{ fontSize: '1rem' }}>{pending.title}</span>}
            footer={(
                <>
                    <PanelButton data-testid="confirm-cancel" onClick={() => answer(false)} style={{ padding: '0 14px' }}>{pending.cancelLabel ?? 'Cancel'}</PanelButton>
                    <PanelButton data-testid="confirm-ok" pressed={!pending.danger} autoFocus onClick={() => answer(true)}
                        style={{ padding: '0 14px', ...(pending.danger ? { background: '#dc3545', color: '#fff', borderColor: '#dc3545' } : {}) }}>
                        {pending.confirmLabel ?? 'OK'}
                    </PanelButton>
                </>
            )}>
            <div data-testid="confirm-dialog" style={{ fontSize: '0.85rem', maxWidth: '28rem' }}>
                {paragraphs.map((p, i) => <p key={i} className={i === paragraphs.length - 1 ? 'mb-0' : 'mb-2'}>{p}</p>)}
            </div>
        </Dialog>
    );
}

import { Button, Modal } from 'react-bootstrap';
import { useEditorStore } from '../stores/editorStore';

/** The database stores times as UTC text ("2026-10-05 12:00:00"); shown in local time. */
function shown(utc: string): string {
  const d = new Date(utc.replace(' ', 'T') + 'Z');
  return isNaN(d.getTime()) ? utc : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
}

/** Asks which version of a project to open when its autosave is newer than its manual save. Either choice leaves the other version
 *  in place (only a manual save deletes the autosave), so you can come back and open the other one; Cancel opens nothing. */
export default function OpenVersionDialog() {
  const prompt = useEditorStore(s => s.versionPrompt);
  if (!prompt) return null;
  const choose = (choice: 'manual' | 'autosave' | null) => prompt.resolve(choice);
  return (
    <Modal show onHide={() => choose(null)} centered className="browse-shapes-modal" backdropClassName="browse-shapes-modal-backdrop" data-testid="open-version-dialog">
      <Modal.Header closeButton><Modal.Title style={{ fontSize: '1.05rem' }}>Open which version of "{prompt.projectName}"?</Modal.Title></Modal.Header>
      <Modal.Body>
        <p className="mb-2" style={{ fontSize: '0.9rem' }}>This project has an autosave that is newer than the version you saved yourself.</p>
        <div className="d-grid gap-2">
          <Button variant="outline-primary" className="text-start" data-testid="open-version-autosave" onClick={() => choose('autosave')}>
            <strong>Autosaved version</strong><br /><span className="small">{shown(prompt.autosaveAt)}</span>
          </Button>
          <Button variant="outline-secondary" className="text-start" data-testid="open-version-manual" onClick={() => choose('manual')}>
            <strong>Version you saved</strong><br /><span className="small">{shown(prompt.manualAt)}</span>
          </Button>
        </div>
        <p className="text-muted mt-2 mb-0" style={{ fontSize: '0.78rem' }}>Neither version is deleted by opening the other; saving the project replaces the autosave.</p>
      </Modal.Body>
      <Modal.Footer><Button variant="secondary" data-testid="open-version-cancel" onClick={() => choose(null)}>Cancel</Button></Modal.Footer>
    </Modal>
  );
}

import { useEffect, useState } from 'react';
import { NavDropdown, Button, Modal, Form, ListGroup, Spinner, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { FaSave, FaFolderOpen } from 'react-icons/fa';
import { MdDeleteForever } from 'react-icons/md';
import { useEditorStore } from '../stores/editorStore';

/** Top-nav File menu (ROADMAP_DATABASE.md's File-menu ask): New/Open/Save/Save As project, plus
 *  quick-action Save/Open icons so laser-cutting workflows that save often don't have to click
 *  through a menu every time. Lives in App.tsx's top-level Navbar, alongside Editor/Repetition
 *  Style/Stencil -- but the actual save/load logic needs the real shape/layer data, which only
 *  P_Shapes.tsx has, so this component only ever calls whatever's currently registered in
 *  useEditorStore's fileMenuHandlers slot (null while not on the Editor page, or before
 *  P_Shapes has mounted -- every action below is disabled in that state). */
export default function FileMenu() {
  const fileMenuHandlers = useEditorStore(s => s.fileMenuHandlers);
  const currentProjectId = useEditorStore(s => s.currentProjectId);
  const currentProjectName = useEditorStore(s => s.currentProjectName);

  const [newModalOpen, setNewModalOpen] = useState(false);
  const [saveAsModalOpen, setSaveAsModalOpen] = useState(false);
  const [openModalOpen, setOpenModalOpen] = useState(false);

  const [newName, setNewName] = useState('Untitled Project');
  const [newWidthMm, setNewWidthMm] = useState(300);
  const [newHeightMm, setNewHeightMm] = useState(200);
  const [newMaterial, setNewMaterial] = useState('');
  const [saveAsName, setSaveAsName] = useState('');

  const [projects, setProjects] = useState<Array<{ id: string; name: string; updated_at: string }> | null>(null);
  const [projectsLoading, setProjectsLoading] = useState(false);

  const enabled = !!fileMenuHandlers;

  const handleSave = () => {
    if (!fileMenuHandlers) return;
    if (!currentProjectId) { setSaveAsName(currentProjectName); setSaveAsModalOpen(true); return; }
    fileMenuHandlers.onSave();
  };

  const refreshProjects = () => {
    setProjectsLoading(true);
    fetch('/api/projects')
      .then(r => r.json())
      .then(data => setProjects(data.projects ?? []))
      .catch(() => setProjects([]))
      .finally(() => setProjectsLoading(false));
  };

  const openOpenModal = () => {
    setOpenModalOpen(true);
    refreshProjects();
  };

  // ROADMAP: delete button behind each project's date in the Open Project list, same
  // confirm-before-destructive-action convention as ShapesList's own shape-delete warning.
  const deleteProject = (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to delete Project "${name}"?`)) return;
    fetch(`/api/projects/${id}`, { method: 'DELETE' })
      .then(r => r.json().catch(() => ({})).then(data => ({ ok: r.ok, data })))
      .then(({ ok, data }) => {
        if (!ok) { useEditorStore.getState().setApiError(`Delete failed: ${data?.error ?? 'unknown error'}`); return; }
        refreshProjects();
      })
      .catch(e => useEditorStore.getState().setApiError(`Delete failed: ${String(e)}`));
  };

  // Ctrl+N / Ctrl+O / Ctrl+S / Shift+Ctrl+S -- only while the File menu's handlers are actually
  // registered (i.e. on the Editor page), so these don't fight with the Repetition/Stencil
  // pages' own keyboard handling.
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'n') { e.preventDefault(); setNewModalOpen(true); }
      else if (key === 'o') { e.preventDefault(); openOpenModal(); }
      else if (key === 's' && e.shiftKey) { e.preventDefault(); setSaveAsName(currentProjectName); setSaveAsModalOpen(true); }
      else if (key === 's') { e.preventDefault(); handleSave(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, currentProjectId, currentProjectName]);

  return (
    <>
      <NavDropdown title="File" id="file-menu-dropdown" disabled={!enabled}>
        <NavDropdown.Item onClick={() => setNewModalOpen(true)} disabled={!enabled}>
          New Project <span className="text-muted small ms-2">Ctrl+N</span>
        </NavDropdown.Item>
        <NavDropdown.Item onClick={openOpenModal} disabled={!enabled}>
          Open Project... <span className="text-muted small ms-2">Ctrl+O</span>
        </NavDropdown.Item>
        <NavDropdown.Divider />
        <NavDropdown.Item onClick={handleSave} disabled={!enabled}>
          Save Project <span className="text-muted small ms-2">Ctrl+S</span>
        </NavDropdown.Item>
        <NavDropdown.Item onClick={() => { setSaveAsName(currentProjectName); setSaveAsModalOpen(true); }} disabled={!enabled}>
          Save Project As... <span className="text-muted small ms-2">Shift+Ctrl+S</span>
        </NavDropdown.Item>
      </NavDropdown>

      {/* Quick-action icons -- laser-cutting workflows save often, don't force a menu click every
          time (ROADMAP_DATABASE.md's own wording). */}
      <OverlayTrigger placement="bottom" overlay={<Tooltip>Save Project (Ctrl+S)</Tooltip>}>
        <span>
          <Button variant="outline-light" size="sm" className="ms-2" disabled={!enabled} onClick={handleSave}>
            <FaSave />
          </Button>
        </span>
      </OverlayTrigger>
      <OverlayTrigger placement="bottom" overlay={<Tooltip>Open Project (Ctrl+O)</Tooltip>}>
        <span>
          <Button variant="outline-light" size="sm" className="ms-1" disabled={!enabled} onClick={openOpenModal}>
            <FaFolderOpen />
          </Button>
        </span>
      </OverlayTrigger>
      {currentProjectId && (
        <span className="text-light small ms-2" style={{ opacity: 0.7 }}>{currentProjectName}</span>
      )}

      {/* New Project modal -- laser-specific params per the roadmap spec: workspace dimensions
          (to match the laser bed), base material/thickness (reference only). */}
      <Modal show={newModalOpen} onHide={() => setNewModalOpen(false)}>
        <Modal.Header closeButton><Modal.Title>New Project</Modal.Title></Modal.Header>
        <Modal.Body>
          <Form.Group className="mb-2">
            <Form.Label>Project Name</Form.Label>
            <Form.Control value={newName} onChange={e => setNewName(e.target.value)} />
          </Form.Group>
          <div className="d-flex gap-2 mb-2">
            <Form.Group className="flex-fill">
              <Form.Label>Workspace Width (mm)</Form.Label>
              <Form.Control type="number" value={newWidthMm} onChange={e => setNewWidthMm(Number(e.target.value) || 0)} />
            </Form.Group>
            <Form.Group className="flex-fill">
              <Form.Label>Workspace Height (mm)</Form.Label>
              <Form.Control type="number" value={newHeightMm} onChange={e => setNewHeightMm(Number(e.target.value) || 0)} />
            </Form.Group>
          </div>
          <Form.Group className="mb-2">
            <Form.Label>Base Material / Thickness <span className="text-muted small">(optional)</span></Form.Label>
            <Form.Control value={newMaterial} onChange={e => setNewMaterial(e.target.value)} placeholder="e.g. 3mm plywood" />
          </Form.Group>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setNewModalOpen(false)}>Cancel</Button>
          <Button variant="primary" onClick={() => {
            fileMenuHandlers?.onNew(newName || 'Untitled Project', {
              workspaceWidthMm: newWidthMm, workspaceHeightMm: newHeightMm, material: newMaterial || undefined,
            });
            setNewModalOpen(false);
          }}>Create</Button>
        </Modal.Footer>
      </Modal>

      {/* Save Project As modal */}
      <Modal show={saveAsModalOpen} onHide={() => setSaveAsModalOpen(false)}>
        <Modal.Header closeButton><Modal.Title>Save Project As</Modal.Title></Modal.Header>
        <Modal.Body>
          <Form.Group>
            <Form.Label>Project Name</Form.Label>
            <Form.Control value={saveAsName} onChange={e => setSaveAsName(e.target.value)} autoFocus />
          </Form.Group>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setSaveAsModalOpen(false)}>Cancel</Button>
          <Button variant="primary" onClick={() => {
            fileMenuHandlers?.onSaveAs(saveAsName || 'Untitled Project');
            setSaveAsModalOpen(false);
          }}>Save</Button>
        </Modal.Footer>
      </Modal>

      {/* Open Project modal */}
      <Modal show={openModalOpen} onHide={() => setOpenModalOpen(false)}>
        <Modal.Header closeButton><Modal.Title>Open Project</Modal.Title></Modal.Header>
        <Modal.Body style={{ minHeight: '4rem' }}>
          {projectsLoading && <div className="text-center py-3"><Spinner animation="border" size="sm" /></div>}
          {!projectsLoading && projects && projects.length === 0 && (
            <div className="text-muted">No saved projects yet.</div>
          )}
          {!projectsLoading && projects && projects.length > 0 && (
            <ListGroup>
              {projects.map(p => (
                <ListGroup.Item key={p.id} action onClick={() => {
                  fileMenuHandlers?.onOpen(p.id);
                  setOpenModalOpen(false);
                }}>
                  <div className="d-flex justify-content-between align-items-center">
                    <span>{p.name}</span>
                    <span className="d-flex align-items-center gap-2">
                      <span className="text-muted small">{p.updated_at}</span>
                      <OverlayTrigger placement="left" overlay={<Tooltip>Delete Project</Tooltip>}>
                        <Button variant="danger" size="sm" style={{ padding: '1px 4px' }}
                          onClick={e => { e.stopPropagation(); deleteProject(p.id, p.name); }}>
                          <MdDeleteForever />
                        </Button>
                      </OverlayTrigger>
                    </span>
                  </div>
                </ListGroup.Item>
              ))}
            </ListGroup>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="secondary" onClick={() => setOpenModalOpen(false)}>Cancel</Button>
        </Modal.Footer>
      </Modal>
    </>
  );
}

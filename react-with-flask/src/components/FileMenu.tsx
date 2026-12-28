import { askConfirm } from '../stores/confirmStore';
import { useEffect, useRef, useState } from 'react';
import { Button, Modal, Form, ListGroup, Spinner, OverlayTrigger, Tooltip } from 'react-bootstrap';
import OpenVersionDialog from './OpenVersionDialog';
import { FaSave, FaFolderOpen } from 'react-icons/fa';
import { MdDeleteForever } from 'react-icons/md';
import { useEditorStore } from '../stores/editorStore';
import { useScene3DStore } from './P_3DEditor/store/scene3DStore';
import { useNavigate } from 'react-router-dom';
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator } from './ui/DropdownMenu';

/** Top-nav File menu (ROADMAP_DATABASE.md's File-menu ask): New/Open/Save/Save As project, plus
 *  quick-action Save/Open icons so laser-cutting workflows that save often don't have to click
 *  through a menu every time. Lives in App.tsx's top-level Navbar, alongside Editor/Repetition
 *  Style/Stencil -- but the actual save/load logic needs the real shape/layer data, which only
 *  P_Shapes.tsx has, so this component only ever calls whatever's currently registered in
 *  useEditorStore's fileMenuHandlers slot (null while not on the Editor page, or before
 *  P_Shapes has mounted -- every action below is disabled in that state). */
export default function FileMenu() {
  const navigate = useNavigate();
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
  const fileInputRef = useRef<HTMLInputElement>(null);

  // File > Open > File: any file on the computer; only images are supported so far, and one is offered to the image layers like a pasted image.
  const openChosenFile = (file: File) => {
    // A glTF / GLB asset becomes a new 3D scene named after it, holding that mesh; the 3D editor opens on it.
    if (/\.(glb|gltf)$/i.test(file.name)) {
      useScene3DStore.getState().addSceneFromMesh(URL.createObjectURL(file), file.name);
      navigate(`/${encodeURIComponent(useEditorStore.getState().currentProjectName)}/3d-editor`);
      return;
    }
    if (!file.type.startsWith('image/')) {
      useEditorStore.getState().setApiError(`"${file.name}" can't be opened: only image and glTF / GLB files are supported so far.`);
      return;
    }
    useEditorStore.getState().setPendingImage({ blob: file, name: file.name });
  };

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
  const deleteProject = async (id: string, name: string) => {
    if (!(await askConfirm({ title: 'Delete project?', message: `Are you sure you want to delete the project "${name}"?`, confirmLabel: 'Delete', danger: true }))) return;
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
      {/* BUG FIX (direct catch: "the navbar file dropdown menu still seems not fixed" -- a plain
          z-index bump on `.dropdown-menu` did NOT fix it, confirmed live: even forcing the menu's
          z-index to 999999 via !important left it hit-testing BEHIND the editor's own glass-chrome
          header bar, which has only z-index:0 -- not a z-index/stacking-context problem at all, but
          the same class of Chromium compositing quirk this app has hit before with SVG url()
          filters (`--glass-chrome-refraction: url(#glass-refraction-header)` on that exact
          element's ancestor promotes it onto its own compositing layer that paints out of normal
          DOM order). The robust fix is the one already used for the "Services" dropdown right next
          to this one: render through a REAL portal to `document.body` (Radix's `DropdownMenu`,
          `components/ui/DropdownMenu.tsx`) instead of react-bootstrap's `NavDropdown`, which
          positions its menu inline in the nav's own DOM subtree with no portal at all. */}
      <DropdownMenu trigger={<button type="button" className="ui-nav-link ui-nav-dropdown-trigger" disabled={!enabled}>File</button>}>
        <DropdownMenuItem onSelect={() => setNewModalOpen(true)} disabled={!enabled}>
          New Project <span className="text-muted small ms-2">Ctrl+N</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={openOpenModal} disabled={!enabled}>
          Open Project... <span className="text-muted small ms-2">Ctrl+O</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={handleSave} disabled={!enabled}>
          Save Project <span className="text-muted small ms-2">Ctrl+S</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => { setSaveAsName(currentProjectName); setSaveAsModalOpen(true); }} disabled={!enabled}>
          Save Project As... <span className="text-muted small ms-2">Shift+Ctrl+S</span>
        </DropdownMenuItem>
      </DropdownMenu>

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
      <Modal show={newModalOpen} onHide={() => setNewModalOpen(false)} className="browse-shapes-modal" backdropClassName="browse-shapes-modal-backdrop">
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
      <Modal show={saveAsModalOpen} onHide={() => setSaveAsModalOpen(false)} className="browse-shapes-modal" backdropClassName="browse-shapes-modal-backdrop">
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
      <input ref={fileInputRef} type="file" accept="*/*" style={{ display: 'none' }} data-testid="open-file-input"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) openChosenFile(f); }} />
      <Modal show={openModalOpen} onHide={() => setOpenModalOpen(false)} className="browse-shapes-modal" backdropClassName="browse-shapes-modal-backdrop">
        <Modal.Header closeButton><Modal.Title>Open</Modal.Title></Modal.Header>
        <Modal.Body style={{ minHeight: '4rem' }}>
          {/* Project (the list below) or File (the computer's file explorer). */}
          <div className="d-flex gap-1 mb-2" role="group" aria-label="What to open">
            <Button size="sm" variant="primary" disabled data-testid="open-choice-project" style={{ opacity: 1 }}>Project</Button>
            <Button size="sm" variant="outline-primary" data-testid="open-choice-file"
              onClick={() => { setOpenModalOpen(false); fileInputRef.current?.click(); }}>File…</Button>
          </div>
          <ListGroup className="mb-2">
            <ListGroup.Item action data-testid="open-new-project" onClick={() => { setOpenModalOpen(false); setNewModalOpen(true); }}>
              <strong>+ New project</strong>
            </ListGroup.Item>
          </ListGroup>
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
      <OpenVersionDialog />
    </>
  );
}

import { ListGroup, Button, Form } from 'react-bootstrap';
import { useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { useScene3DStore } from '../store/scene3DStore';
import type { SceneObject } from '../types';

export default function HierarchyPanel() {
  const objects = useScene3DStore(s => s.objects);
  const lights = useScene3DStore(s => s.lights);
  const selectedObjectIds = useScene3DStore(s => s.selectedObjectIds);
  const selectedLightId = useScene3DStore(s => s.selectedLightId);
  const selectObject = useScene3DStore(s => s.selectObject);
  const selectLight = useScene3DStore(s => s.selectLight);
  const renameObject = useScene3DStore(s => s.renameObject);
  const removeObject = useScene3DStore(s => s.removeObject);
  const removeObjects = useScene3DStore(s => s.removeObjects);
  const removeLight = useScene3DStore(s => s.removeLight);
  const duplicateObject = useScene3DStore(s => s.duplicateObject);
  const duplicateObjects = useScene3DStore(s => s.duplicateObjects);
  const toggleVisibility = useScene3DStore(s => s.toggleVisibility);
  const addGroup = useScene3DStore(s => s.addGroup);
  const setParent = useScene3DStore(s => s.setParent);
  const reorderObject = useScene3DStore(s => s.reorderObject);
  const copySelection = useScene3DStore(s => s.copySelection);
  const pasteClipboard = useScene3DStore(s => s.pasteClipboard);
  const clipboardCount = useScene3DStore(s => s.clipboard.length);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  // Drag-and-drop hierarchy reorder/reparent state (plain HTML5 DnD, no library).
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string | null; placement: 'before' | 'after' | 'inside' } | null>(null);

  const clearDrag = () => {
    setDraggedId(null);
    setDropTarget(null);
  };

  /** Placement is always recomputed from the live pointer position (not read back from React
   * state) — dragenter/dragleave fire in confusing orders when bubbling through a row's child
   * elements (icons, the group `<select>`, buttons), so relying on hover-tracked state for the
   * actual drop decision was flaky; state is only used for the visual indicator. */
  const placementFor = (o: SceneObject, e: DragEvent): 'before' | 'after' | 'inside' => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const fraction = (e.clientY - rect.top) / rect.height;
    if (o.kind === 'group' && fraction > 0.25 && fraction < 0.75) return 'inside';
    return fraction <= 0.5 ? 'before' : 'after';
  };

  const handleRowDragOver = (o: SceneObject) => (e: DragEvent) => {
    if (!draggedId || draggedId === o.id) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const placement = placementFor(o, e);
    setDropTarget(prev => (prev && prev.id === o.id && prev.placement === placement ? prev : { id: o.id, placement }));
  };

  const handleRowDrop = (o: SceneObject) => (e: DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (draggedId && draggedId !== o.id) {
      reorderObject(draggedId, o.id, placementFor(o, e));
    }
    clearDrag();
  };

  const startRename = (id: string, name: string) => {
    setEditingId(id);
    setEditingName(name);
  };
  const commitRename = () => {
    if (editingId) renameObject(editingId, editingName.trim() || 'Object');
    setEditingId(null);
  };

  const groups = objects.filter(o => o.kind === 'group');

  const renderRow = (o: SceneObject, depth: number) => (
    <ListGroup.Item
      key={o.id}
      as="div"
      data-testid={`hierarchy-row-${o.id}`}
      active={selectedObjectIds.includes(o.id)}
      action
      onClick={e => selectObject(o.id, e.ctrlKey || e.metaKey || e.shiftKey)}
      className="d-flex align-items-center justify-content-between py-1"
      style={{
        paddingLeft: 12 + depth * 16,
        opacity: draggedId === o.id ? 0.4 : 1,
        background: dropTarget?.id === o.id && dropTarget.placement === 'inside' ? 'rgba(13,110,253,0.15)' : undefined,
        boxShadow:
          dropTarget?.id === o.id && dropTarget.placement === 'before'
            ? 'inset 0 2px 0 0 #0d6efd'
            : dropTarget?.id === o.id && dropTarget.placement === 'after'
            ? 'inset 0 -2px 0 0 #0d6efd'
            : undefined,
      }}
      draggable
      onDragStart={e => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', o.id);
        setDraggedId(o.id);
      }}
      onDragEnd={clearDrag}
      onDragOver={handleRowDragOver(o)}
      onDragLeave={() => setDropTarget(prev => (prev?.id === o.id ? null : prev))}
      onDrop={handleRowDrop(o)}
    >
      {editingId === o.id ? (
        <Form.Control
          size="sm"
          autoFocus
          value={editingName}
          onChange={e => setEditingName(e.target.value)}
          onBlur={commitRename}
          onKeyDown={e => e.key === 'Enter' && commitRename()}
        />
      ) : (
        <span
          onDoubleClick={e => {
            e.stopPropagation();
            startRename(o.id, o.name);
          }}
          style={{ opacity: o.visible ? 1 : 0.4 }}
        >
          {o.kind === 'group' ? '📁 ' : ''}
          {o.name}
        </span>
      )}
      <span className="d-flex gap-1 align-items-center">
        <Form.Select
          size="sm"
          style={{ width: 100, fontSize: '0.75rem' }}
          value={o.parentId ?? ''}
          onClick={e => e.stopPropagation()}
          onChange={e => setParent(o.id, e.target.value || null)}
        >
          <option value="">(no group)</option>
          {groups.filter(g => g.id !== o.id).map(g => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </Form.Select>
        <Button
          size="sm"
          variant="outline-secondary"
          title="Toggle visibility"
          onClick={e => { e.stopPropagation(); toggleVisibility(o.id); }}
        >
          {o.visible ? '👁' : '🚫'}
        </Button>
        <Button
          size="sm"
          variant="outline-secondary"
          title="Duplicate"
          onClick={e => { e.stopPropagation(); duplicateObject(o.id); }}
        >
          ⧉
        </Button>
        <Button
          size="sm"
          variant="outline-danger"
          title="Delete"
          onClick={e => { e.stopPropagation(); removeObject(o.id); }}
        >
          ✕
        </Button>
      </span>
    </ListGroup.Item>
  );

  const renderTree = (parentId: string | undefined, depth: number): ReactNode[] =>
    objects
      .filter(o => (o.parentId ?? undefined) === parentId)
      .flatMap(o => [renderRow(o, depth), ...(o.kind === 'group' ? renderTree(o.id, depth + 1) : [])]);

  return (
    <div>
      <div className="d-flex align-items-center justify-content-between mt-2">
        <h6 className="mb-0">Objects</h6>
        <span className="d-flex gap-1">
          <Button size="sm" variant="outline-secondary" onClick={addGroup}>+ Group</Button>
          <Button size="sm" variant="outline-secondary" disabled={clipboardCount === 0} title="Paste (Ctrl+V)" onClick={pasteClipboard}>
            Paste{clipboardCount > 0 ? ` (${clipboardCount})` : ''}
          </Button>
        </span>
      </div>
      {selectedObjectIds.length > 0 && (
        <div className="d-flex align-items-center justify-content-between bg-white border rounded px-2 py-1 my-1">
          <span className="small text-muted">{selectedObjectIds.length} selected</span>
          <span className="d-flex gap-1">
            <Button size="sm" variant="outline-secondary" title="Copy (Ctrl+C)" onClick={() => copySelection(selectedObjectIds)}>⧉ Copy</Button>
            {selectedObjectIds.length > 1 && (
              <>
                <Button size="sm" variant="outline-secondary" title="Duplicate all" onClick={() => duplicateObjects(selectedObjectIds)}>⧉</Button>
                <Button size="sm" variant="outline-danger" title="Delete all" onClick={() => removeObjects(selectedObjectIds)}>✕</Button>
              </>
            )}
          </span>
        </div>
      )}
      <ListGroup variant="flush">
        {objects.length === 0 && <div className="text-muted small px-2">No objects yet.</div>}
        {renderTree(undefined, 0)}
      </ListGroup>
      <div
        data-testid="hierarchy-root-drop-zone"
        className="small text-muted text-center border rounded py-1 mb-3"
        style={{
          borderStyle: 'dashed',
          background: dropTarget?.id === null && dropTarget.placement === 'inside' ? 'rgba(13,110,253,0.15)' : undefined,
        }}
        onDragOver={e => {
          if (!draggedId) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          setDropTarget(prev => (prev && prev.id === null ? prev : { id: null, placement: 'inside' }));
        }}
        onDragLeave={() => setDropTarget(prev => (prev?.id === null ? null : prev))}
        onDrop={e => {
          e.preventDefault();
          if (draggedId) reorderObject(draggedId, null, 'inside');
          clearDrag();
        }}
      >
        Drop here to move to root level
      </div>

      <h6>Lights</h6>
      <ListGroup variant="flush">
        {lights.map(l => (
          <ListGroup.Item
            key={l.id}
            as="div"
            active={l.id === selectedLightId}
            action
            onClick={() => selectLight(l.id)}
            className="d-flex align-items-center justify-content-between py-1"
          >
            <span>{l.name}</span>
            <Button
              size="sm"
              variant="outline-danger"
              title="Delete"
              onClick={e => { e.stopPropagation(); removeLight(l.id); }}
            >
              ✕
            </Button>
          </ListGroup.Item>
        ))}
      </ListGroup>
    </div>
  );
}

import { useState } from 'react';
import { ButtonGroup, Button, Dropdown, Form } from 'react-bootstrap';
import { useScene3DStore } from '../store/scene3DStore';
import type { CameraPreset } from '../types';

const PRESETS: { preset: CameraPreset; label: string }[] = [
  { preset: 'orbit', label: 'Orbit' },
  { preset: 'object', label: 'Object' },
  { preset: 'front', label: 'Front' },
  { preset: 'top', label: 'Top' },
  { preset: 'side', label: 'Side' },
];

export function BookmarksDropdown({ drop }: { drop?: 'up' | 'down' }) {
  const bookmarks = useScene3DStore(s => s.cameraBookmarks);
  const requestCaptureBookmark = useScene3DStore(s => s.requestCaptureBookmark);
  const requestGoToBookmark = useScene3DStore(s => s.requestGoToBookmark);
  const renameCameraBookmark = useScene3DStore(s => s.renameCameraBookmark);
  const removeCameraBookmark = useScene3DStore(s => s.removeCameraBookmark);

  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const saveCurrentView = () => {
    const name = newName.trim() || `View ${bookmarks.length + 1}`;
    requestCaptureBookmark(name);
    setNewName('');
  };

  return (
    <Dropdown autoClose="outside" drop={drop}>
      <Dropdown.Toggle size="sm" variant="outline-secondary">Camera Views</Dropdown.Toggle>
      <Dropdown.Menu style={{ minWidth: 220, padding: '0.5rem' }}>
        <div className="d-flex gap-1 mb-2">
          <Form.Control
            size="sm"
            placeholder="New view name"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && saveCurrentView()}
          />
          <Button size="sm" variant="primary" onClick={saveCurrentView} title="Save the current camera position/angle">
            Save
          </Button>
        </div>

        {bookmarks.length === 0 && <div className="text-muted small px-1">No saved views yet.</div>}

        {bookmarks.map(b => (
          <div key={b.id} className="d-flex align-items-center gap-1 mb-1">
            {editingId === b.id ? (
              <Form.Control
                size="sm"
                autoFocus
                value={editingName}
                onChange={e => setEditingName(e.target.value)}
                onBlur={() => { renameCameraBookmark(b.id, editingName.trim() || b.name); setEditingId(null); }}
                onKeyDown={e => e.key === 'Enter' && e.currentTarget.blur()}
              />
            ) : (
              <Button
                size="sm"
                variant="outline-secondary"
                className="flex-grow-1 text-start"
                onClick={() => requestGoToBookmark(b.id)}
                onDoubleClick={() => { setEditingId(b.id); setEditingName(b.name); }}
                title="Click to go to this view, double-click to rename"
              >
                {b.name}
              </Button>
            )}
            <Button size="sm" variant="outline-danger" onClick={() => removeCameraBookmark(b.id)} title="Delete">✕</Button>
          </div>
        ))}
      </Dropdown.Menu>
    </Dropdown>
  );
}

export default function CameraPanel() {
  const cameraPreset = useScene3DStore(s => s.cameraPreset);
  const setCameraPreset = useScene3DStore(s => s.setCameraPreset);
  const requestFocus = useScene3DStore(s => s.requestFocus);
  const selectedObjectId = useScene3DStore(s => s.selectedObjectId);
  const selectedLightId = useScene3DStore(s => s.selectedLightId);

  return (
    <div className="d-flex align-items-center gap-2 flex-wrap">
      <ButtonGroup size="sm">
        {PRESETS.map(p => (
          <Button
            key={p.preset}
            variant={cameraPreset === p.preset ? 'primary' : 'outline-secondary'}
            onClick={() => setCameraPreset(p.preset)}
            title={p.preset === 'object' ? 'Keeps the selected object(s) tightly framed every frame -- orbit freely, zoom re-adjusts automatically to fit' : undefined}
          >
            {p.label}
          </Button>
        ))}
      </ButtonGroup>
      <Button size="sm" variant="outline-secondary" disabled={!selectedObjectId && !selectedLightId} onClick={requestFocus}>
        Focus Selected
      </Button>
      <Button size="sm" variant="outline-secondary" onClick={requestFocus}>
        Reset View
      </Button>
      <BookmarksDropdown />
    </div>
  );
}

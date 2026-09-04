import { Col } from 'react-bootstrap';
import { Button, ButtonGroup } from 'react-bootstrap';
import 'bootstrap/dist/css/bootstrap.min.css';
import SceneCanvas from './components/P_3DEditor/Scene/SceneCanvas';
import HierarchyPanel from './components/P_3DEditor/Panels/HierarchyPanel';
import InsertMenu from './components/P_3DEditor/Panels/InsertMenu';
import MaterialPanel from './components/P_3DEditor/Panels/MaterialPanel';
import LightingPanel from './components/P_3DEditor/Panels/LightingPanel';
import TransformNumericPanel from './components/P_3DEditor/Panels/TransformNumericPanel';
import CameraPanel from './components/P_3DEditor/Panels/CameraPanel';
import ViewportToolbar from './components/P_3DEditor/Panels/ViewportToolbar';
import BooleanOpsPanel from './components/P_3DEditor/Panels/BooleanOpsPanel';
import useSceneKeyboardShortcuts from './components/P_3DEditor/useSceneKeyboardShortcuts';
import { useScene3DStore } from './components/P_3DEditor/store/scene3DStore';
import { saveSceneToLocalStorage, loadSceneFromLocalStorage, hasSavedScene } from './components/P_3DEditor/persistence';
import { useState } from 'react';

function PersistenceBar() {
  const objects = useScene3DStore(s => s.objects);
  const lights = useScene3DStore(s => s.lights);
  const cameraBookmarks = useScene3DStore(s => s.cameraBookmarks);
  const loadSceneData = useScene3DStore(s => s.loadSceneData);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveSceneToLocalStorage(objects, lights, cameraBookmarks);
      setStatus('Saved');
    } catch {
      setStatus('Save failed');
    } finally {
      setSaving(false);
      setTimeout(() => setStatus(null), 2000);
    }
  };

  const handleLoad = () => {
    const scene = loadSceneFromLocalStorage();
    if (!scene) {
      setStatus('No saved scene');
      setTimeout(() => setStatus(null), 2000);
      return;
    }
    loadSceneData(scene.objects, scene.lights, scene.cameraBookmarks);
    setStatus('Loaded');
    setTimeout(() => setStatus(null), 2000);
  };

  return (
    <div className="d-flex align-items-center gap-2">
      <ButtonGroup size="sm">
        <Button variant="outline-secondary" disabled={saving} onClick={handleSave}>Save</Button>
        <Button variant="outline-secondary" disabled={!hasSavedScene()} onClick={handleLoad}>Load</Button>
      </ButtonGroup>
      {status && <span className="text-muted small">{status}</span>}
    </div>
  );
}

function UndoRedoBar() {
  const undo = useScene3DStore(s => s.undo);
  const redo = useScene3DStore(s => s.redo);
  const canUndo = useScene3DStore(s => s.past.length > 0);
  const canRedo = useScene3DStore(s => s.future.length > 0);
  return (
    <ButtonGroup size="sm">
      <Button variant="outline-secondary" disabled={!canUndo} onClick={undo} title="Undo (Ctrl+Z)">↶ Undo</Button>
      <Button variant="outline-secondary" disabled={!canRedo} onClick={redo} title="Redo (Ctrl+Shift+Z)">↷ Redo</Button>
    </ButtonGroup>
  );
}

function P_3DEditor() {
  useSceneKeyboardShortcuts();

  return (
    <>
      {/* LEFT PANEL: insert + scene graph */}
      <Col md={3} lg={2} className="bg-light border-end p-3 shadow-sm d-flex flex-column" style={{ overflowY: 'auto' }}>
        <h5 className="mb-3">3D Editor</h5>
        <InsertMenu />
        <HierarchyPanel />
      </Col>

      {/* CENTER: viewport */}
      <Col className="position-relative bg-white d-flex flex-column p-0">
        <div className="d-flex align-items-center justify-content-between p-2 border-bottom bg-light">
          <CameraPanel />
          <div className="d-flex align-items-center gap-3">
            <PersistenceBar />
            <UndoRedoBar />
          </div>
        </div>
        <div className="p-2 border-bottom bg-light">
          <ViewportToolbar />
        </div>
        <div className="flex-grow-1" style={{ minHeight: 0 }}>
          <SceneCanvas />
        </div>
      </Col>

      {/* RIGHT PANEL: transform / material / lighting */}
      <Col md={3} lg={3} className="bg-light border-start p-3 shadow-sm" style={{ overflowY: 'auto' }}>
        <BooleanOpsPanel />
        <h6 className="mt-2">Transform</h6>
        <TransformNumericPanel />
        <hr />
        <h6>Material</h6>
        <MaterialPanel />
        <hr />
        <h6>Lighting</h6>
        <LightingPanel />
      </Col>
    </>
  );
}

export default P_3DEditor;

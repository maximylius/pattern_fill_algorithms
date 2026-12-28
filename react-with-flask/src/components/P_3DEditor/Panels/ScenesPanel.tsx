import { useState } from 'react';
import { MdClose, MdAdd, MdDownload } from 'react-icons/md';
import { PanelButton } from '../../P_Shapes/GlassForm/PanelButton';
import { useScene3DStore } from '../store/scene3DStore';
import { parseScenesPayload } from '../persistence';
import { useEditorStore } from '../../../stores/editorStore';

const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, marginBottom: 4 };

/** One scene row: click opens it, double-click renames it, the cross removes it (not for the last one). */
function SceneRow({ id, name, active, canRemove }: { id: string; name: string; active: boolean; canRemove: boolean }) {
  const switchScene = useScene3DStore(s => s.switchScene);
  const renameScene = useScene3DStore(s => s.renameScene);
  const removeScene = useScene3DStore(s => s.removeScene);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(name);
  const commit = () => { renameScene(id, text); setEditing(false); };
  return (
    <div style={row} data-testid={`scene-row-${id}`}>
      {editing ? (
        <input className="chrome3d-select" style={{ flex: 1, minWidth: 0 }} autoFocus value={text} data-testid="scene-rename"
          onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape') setEditing(false); }} />
      ) : (
        <PanelButton pressed={active} style={{ flex: 1, minWidth: 0, justifyContent: 'flex-start', textAlign: 'left' }} data-testid={`scene-open-${id}`}
          title="Click to open, double-click to rename" onClick={() => switchScene(id)} onDoubleClick={() => { setText(name); setEditing(true); }}>{name}</PanelButton>
      )}
      <PanelButton look="icon" disabled={!canRemove} aria-label={`Remove ${name}`} data-testid={`scene-remove-${id}`} onClick={() => removeScene(id)}><MdClose /></PanelButton>
    </div>
  );
}

/** Importing a scene of another project: a copy of it is added to this project (the other project is not changed or linked). */
function ImportFromProject() {
  const addScene = useScene3DStore(s => s.addScene);
  const currentProjectId = useEditorStore(s => s.currentProjectId);
  const [projects, setProjects] = useState<{ id: string; name: string }[] | null>(null);
  const [projectScenes, setProjectScenes] = useState<{ projectName: string; scenes: { id: string; name: string; data: NonNullable<ReturnType<typeof parseScenesPayload>>['scenes'][number]['data'] }[] } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadProjects = async () => {
    setMessage(null); setProjectScenes(null);
    try {
      const res = await fetch('/api/projects');
      const data = await res.json();
      setProjects((data.projects ?? []) as { id: string; name: string }[]);
    } catch { setMessage('The project list could not be loaded.'); }
  };
  const pickProject = async (id: string) => {
    setMessage(null); setProjectScenes(null);
    if (!id) return;
    try {
      const res = await fetch(`/api/projects/${id}`);
      const data = await res.json();
      const parsed = parseScenesPayload(data?.project?.props?.scenes3d);
      if (!parsed) { setMessage('That project has no 3D scenes.'); return; }
      setProjectScenes({ projectName: data.project?.name ?? '', scenes: parsed.scenes });
    } catch { setMessage('That project could not be opened.'); }
  };

  return (
    <div style={{ marginTop: 10, borderTop: '1px solid rgba(0,0,0,0.1)', paddingTop: 8 }} data-testid="scenes-import">
      {projects === null ? (
        <PanelButton onClick={loadProjects} data-testid="scenes-import-open" style={{ width: '100%' }}><MdDownload style={{ marginRight: 4 }} />Import a scene from a project…</PanelButton>
      ) : (
        <>
          <div style={{ fontSize: '0.72rem', fontWeight: 600, marginBottom: 4 }}>Project</div>
          <select className="chrome3d-select" style={{ width: '100%', marginBottom: 6 }} defaultValue="" data-testid="scenes-import-project" onChange={e => void pickProject(e.target.value)}>
            <option value="" disabled>Choose a project…</option>
            {projects.filter(p => p.id !== currentProjectId).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {projectScenes?.scenes.map(sc => (
            <div key={sc.id} style={row}>
              <PanelButton style={{ flex: 1, justifyContent: 'flex-start', textAlign: 'left' }} data-testid={`scenes-import-scene-${sc.id}`}
                title="Adds a copy of this scene to this project" onClick={() => { addScene(sc.name, sc.data); setMessage(`Imported "${sc.name}".`); }}>{sc.name}</PanelButton>
            </div>
          ))}
        </>
      )}
      {message && <div style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.6)', marginTop: 4 }}>{message}</div>}
    </div>
  );
}

/** The project's 3D scenes: open, add, rename, remove, and copy one in from another project. Opening a glTF file (File > Open > File) adds a scene named after it. */
export default function ScenesPanel() {
  const scenes = useScene3DStore(s => s.scenes);
  const activeSceneId = useScene3DStore(s => s.activeSceneId);
  const addScene = useScene3DStore(s => s.addScene);
  return (
    <div style={{ padding: '0.25rem' }} data-testid="scenes-panel">
      {scenes.map(s => <SceneRow key={s.id} id={s.id} name={s.name} active={s.id === activeSceneId} canRemove={scenes.length > 1} />)}
      <PanelButton onClick={() => addScene()} data-testid="scenes-add" style={{ width: '100%', marginTop: 4 }}><MdAdd style={{ marginRight: 4 }} />New scene</PanelButton>
      <ImportFromProject />
      <div style={{ fontSize: '0.66rem', color: 'rgba(0,0,0,0.5)', marginTop: 8 }}>
        Each scene has its own objects, lights, camera views and projectors. Switching starts a fresh undo history.
      </div>
    </div>
  );
}

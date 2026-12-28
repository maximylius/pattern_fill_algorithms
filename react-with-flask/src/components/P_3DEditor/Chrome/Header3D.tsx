import { useState } from 'react';
import { MdUndo, MdRedo, MdGridOn, MdSave, MdFolderOpen, MdFileDownload } from 'react-icons/md';
import { PanelButton } from '../../P_Shapes/GlassForm/PanelButton';
import { Tip, TipText } from '../../ui/Tooltip';
import { DropdownMenu, DropdownMenuItem } from '../../ui/DropdownMenu';
import { useScene3DStore } from '../store/scene3DStore';
import { saveSceneToLocalStorage, loadSceneFromLocalStorage, hasSavedScene } from '../persistence';
import { ChromeSep, ChromeSpacer } from './Chrome3D';

const SNAP_SIZES = [0.1, 0.25, 0.5, 1];

/** The 3D editor's header: undo / redo, snap, and (for now) save / load / export. */
export default function Header3D() {
    const undo = useScene3DStore(s => s.undo);
    const redo = useScene3DStore(s => s.redo);
    const canUndo = useScene3DStore(s => s.past.length > 0);
    const canRedo = useScene3DStore(s => s.future.length > 0);
    const snapEnabled = useScene3DStore(s => s.snapEnabled);
    const snapSize = useScene3DStore(s => s.snapSize);
    const toggleSnap = useScene3DStore(s => s.toggleSnap);
    const setSnapSize = useScene3DStore(s => s.setSnapSize);
    const requestExportGltf = useScene3DStore(s => s.requestExportGltf);
    const requestExportScreenshot = useScene3DStore(s => s.requestExportScreenshot);
    const objects = useScene3DStore(s => s.objects);
    const lights = useScene3DStore(s => s.lights);
    const cameraBookmarks = useScene3DStore(s => s.cameraBookmarks);
    const lightSettings = useScene3DStore(s => s.lightSettings);
    const lightSchedules = useScene3DStore(s => s.lightSchedules);
    const projectors = useScene3DStore(s => s.projectors);
    const loadSceneData = useScene3DStore(s => s.loadSceneData);
    const scenes = useScene3DStore(s => s.scenes);
    const activeSceneId = useScene3DStore(s => s.activeSceneId);
    const switchScene = useScene3DStore(s => s.switchScene);
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState<string | null>(null);

    const flash = (text: string) => { setStatus(text); setTimeout(() => setStatus(null), 2000); };
    const handleSave = async () => {
        setSaving(true);
        try { await saveSceneToLocalStorage(objects, lights, cameraBookmarks, lightSettings, lightSchedules, projectors); flash('Saved'); }
        catch { flash('Save failed'); }
        finally { setSaving(false); }
    };
    const handleLoad = () => {
        const scene = loadSceneFromLocalStorage();
        if (!scene) { flash('No saved scene'); return; }
        loadSceneData(scene.objects, scene.lights, scene.cameraBookmarks, scene.lightSettings, scene.lightSchedules, scene.projectors);
        flash('Loaded');
    };

    return (
        <>
            <Tip side="bottom" content={<TipText title="Undo">Ctrl+Z</TipText>}>
                <PanelButton look="icon" disabled={!canUndo} onClick={undo} aria-label="Undo" data-testid="h3d-undo"><MdUndo /></PanelButton>
            </Tip>
            <Tip side="bottom" content={<TipText title="Redo">Ctrl+Shift+Z</TipText>}>
                <PanelButton look="icon" disabled={!canRedo} onClick={redo} aria-label="Redo" data-testid="h3d-redo"><MdRedo /></PanelButton>
            </Tip>
            <ChromeSep />
            <select className="chrome3d-select" value={activeSceneId} onChange={e => switchScene(e.target.value)} aria-label="Scene" title="The open scene (manage them in the Scenes panel)" data-testid="h3d-scene">
                {scenes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <ChromeSep />
            <Tip side="bottom" content={<TipText title="Snap">Snap to the grid while dragging the move gizmo.</TipText>}>
                <PanelButton look="icon" pressed={snapEnabled} onClick={toggleSnap} aria-label="Snap to grid" data-testid="h3d-snap"><MdGridOn /></PanelButton>
            </Tip>
            {snapEnabled && (
                <select className="chrome3d-select" value={snapSize} onChange={e => setSnapSize(Number(e.target.value))} aria-label="Snap size" data-testid="h3d-snap-size">
                    {SNAP_SIZES.map(v => <option key={v} value={v}>{v}</option>)}
                </select>
            )}
            <ChromeSpacer />
            {status && <span className="chrome3d-status">{status}</span>}
            {/* Save, load and export live here for now; they are likely to move elsewhere later. */}
            <Tip side="bottom" content={<TipText title="Save scene">Keeps the scene in this browser.</TipText>}>
                <PanelButton look="icon" disabled={saving} onClick={handleSave} aria-label="Save scene" data-testid="h3d-save"><MdSave /></PanelButton>
            </Tip>
            <Tip side="bottom" content={<TipText title="Load scene">Loads the scene saved in this browser.</TipText>}>
                <PanelButton look="icon" disabled={!hasSavedScene()} onClick={handleLoad} aria-label="Load scene" data-testid="h3d-load"><MdFolderOpen /></PanelButton>
            </Tip>
            <DropdownMenu trigger={<PanelButton look="icon" aria-label="Export" data-testid="h3d-export"><MdFileDownload /></PanelButton>}>
                <DropdownMenuItem onSelect={() => requestExportGltf()}>Export glTF (.glb)</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => requestExportScreenshot()}>Export screenshot (.png)</DropdownMenuItem>
            </DropdownMenu>
        </>
    );
}

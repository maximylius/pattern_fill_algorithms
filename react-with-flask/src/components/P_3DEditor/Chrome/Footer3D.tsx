import { MdGridView, MdGridOn, MdPanTool, MdCenterFocusStrong, MdRestartAlt } from 'react-icons/md';
import { PanelButton } from '../../P_Shapes/GlassForm/PanelButton';
import { Tip, TipText } from '../../ui/Tooltip';
import { useScene3DStore } from '../store/scene3DStore';
import { BookmarksDropdown } from '../Panels/CameraPanel';
import type { CameraPreset, EnvironmentPreset, ShadowQuality } from '../types';
import { ChromeSep, ChromeSpacer } from './Chrome3D';

const PRESETS: { preset: CameraPreset; label: string; tip?: string }[] = [
    { preset: 'orbit', label: 'Orbit' },
    { preset: 'object', label: 'Object', tip: 'Keeps the selected object(s) framed every frame: orbit freely, zoom re-adjusts to fit.' },
    { preset: 'front', label: 'Front' },
    { preset: 'top', label: 'Top' },
    { preset: 'side', label: 'Side' },
];
const ENVIRONMENTS: { value: EnvironmentPreset; label: string }[] = [
    { value: 'none', label: 'None' }, { value: 'city', label: 'City' }, { value: 'sunset', label: 'Sunset' }, { value: 'dawn', label: 'Dawn' }, { value: 'night', label: 'Night' },
    { value: 'warehouse', label: 'Warehouse' }, { value: 'forest', label: 'Forest' }, { value: 'apartment', label: 'Apartment' }, { value: 'studio', label: 'Studio' },
    { value: 'park', label: 'Park' }, { value: 'lobby', label: 'Lobby' },
];
const SHADOWS: { value: ShadowQuality; label: string }[] = [{ value: 'off', label: 'Off' }, { value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }];

/** The 3D editor's footer: camera views, how the scene is drawn (wireframe, environment, shadows, shadow darkness). */
export default function Footer3D() {
    const cameraPreset = useScene3DStore(s => s.cameraPreset);
    const setCameraPreset = useScene3DStore(s => s.setCameraPreset);
    const requestFocus = useScene3DStore(s => s.requestFocus);
    const selectedObjectId = useScene3DStore(s => s.selectedObjectId);
    const selectedLightId = useScene3DStore(s => s.selectedLightId);
    const wireframe = useScene3DStore(s => s.wireframe);
    const toggleWireframe = useScene3DStore(s => s.toggleWireframe);
    const showGrid = useScene3DStore(s => s.showGrid);
    const toggleGrid = useScene3DStore(s => s.toggleGrid);
    const panMode = useScene3DStore(s => s.panMode);
    const togglePanMode = useScene3DStore(s => s.togglePanMode);
    const shadowQuality = useScene3DStore(s => s.shadowQuality);
    const setShadowQuality = useScene3DStore(s => s.setShadowQuality);
    const shadowIntensity = useScene3DStore(s => s.shadowIntensity);
    const setShadowIntensity = useScene3DStore(s => s.setShadowIntensity);
    const environmentPreset = useScene3DStore(s => s.environmentPreset);
    const setEnvironmentPreset = useScene3DStore(s => s.setEnvironmentPreset);

    return (
        <>
            {PRESETS.map(p => (
                <Tip key={p.preset} side="top" content={p.tip ? <TipText title={p.label}>{p.tip}</TipText> : <TipText title={`${p.label} view`} />}>
                    <PanelButton look="small" pressed={cameraPreset === p.preset} onClick={() => setCameraPreset(p.preset)} data-testid={`f3d-camera-${p.preset}`}>{p.label}</PanelButton>
                </Tip>
            ))}
            <Tip side="top" content={<TipText title="Focus selected" />}>
                <PanelButton look="icon" disabled={!selectedObjectId && !selectedLightId} onClick={requestFocus} aria-label="Focus selected" data-testid="f3d-focus"><MdCenterFocusStrong /></PanelButton>
            </Tip>
            <Tip side="top" content={<TipText title="Reset view" />}>
                <PanelButton look="icon" onClick={requestFocus} aria-label="Reset view" data-testid="f3d-reset-view"><MdRestartAlt /></PanelButton>
            </Tip>
            <BookmarksDropdown drop="up" />
            <ChromeSep />
            <Tip side="top" content={<TipText title="Wireframe" />}>
                <PanelButton look="icon" pressed={wireframe} onClick={toggleWireframe} aria-label="Wireframe" data-testid="f3d-wireframe"><MdGridView /></PanelButton>
            </Tip>
            <Tip side="top" content={<TipText title="Grid">Shows the grid of the zero plane (the floor).</TipText>}>
                <PanelButton look="icon" pressed={showGrid} onClick={toggleGrid} aria-label="Grid of the zero plane" data-testid="f3d-grid"><MdGridOn /></PanelButton>
            </Tip>
            <Tip side="top" content={<TipText title="Pan mode">When on, left-drag pans the camera instead of orbiting (right-drag always pans).</TipText>}>
                <PanelButton look="icon" pressed={panMode} onClick={togglePanMode} aria-label="Pan mode" data-testid="f3d-pan"><MdPanTool /></PanelButton>
            </Tip>
            <ChromeSpacer />
            <span className="chrome3d-label">Environment</span>
            <select className="chrome3d-select" value={environmentPreset} onChange={e => setEnvironmentPreset(e.target.value as EnvironmentPreset)} data-testid="f3d-environment">
                {ENVIRONMENTS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <span className="chrome3d-label" title="Shadow map resolution: higher is crisper">Shadows</span>
            <select className="chrome3d-select" value={shadowQuality} onChange={e => setShadowQuality(e.target.value as ShadowQuality)} data-testid="f3d-shadows">
                {SHADOWS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            {shadowQuality !== 'off' && (
                <>
                    <span className="chrome3d-label" title="Shadow darkness, independent of the resolution">Darkness</span>
                    <input type="range" min={0} max={1} step={0.05} value={shadowIntensity} style={{ width: 80 }} aria-label="Shadow darkness" data-testid="f3d-darkness"
                        onChange={e => setShadowIntensity(Number(e.target.value))} />
                </>
            )}
        </>
    );
}

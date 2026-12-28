import { useEffect } from 'react';
import type { ReactNode } from 'react';
import { TbListTree, TbAdjustments, TbBulb, TbSettings, TbVideo, TbBoxMultiple, TbMapPin, TbMountain, TbCamera, TbStack2 } from 'react-icons/tb';
import { FloatingPanel } from '../../P_Shapes/FloatingPanels/FloatingPanel';
import { useEditorStore } from '../../../stores/editorStore';
import { useScene3DStore } from '../store/scene3DStore';
import HierarchyPanel from '../Panels/HierarchyPanel';
import TransformMaterialPanel from '../Panels/TransformMaterialPanel';
import LightingPanel from '../Panels/LightingPanel';
import LightSettingsPanel from '../Panels/LightSettingsPanel';
import ProjectorPanel from '../Panels/ProjectorPanel';
import BooleanOpsPanel from '../Panels/BooleanOpsPanel';
import MeshPatternWrapPanel from '../Panels/MeshPatternWrapPanel';
import HeightFieldPanel from '../Panels/HeightFieldPanel';
import PhotoPanel from '../Panels/PhotoPanel';
import ScenesPanel from '../Panels/ScenesPanel';

/** The 3D editor's floating panels. They are the 2D editor's `FloatingPanel`s (same window manager in `editorStore`), told apart by a `3d:` kind prefix: the 2D page
 *  does not draw them (P_Shapes.tsx skips that prefix) and this host does not draw the 2D ones. */
export const PANELS_3D: { kind: string; title: string; icon: ReactNode; bounds: { x: number; y: number; width: number; height: number }; content: ReactNode; testId: string }[] = [
    { kind: '3d:scenes', title: 'Scenes', icon: <TbStack2 />, bounds: { x: 0, y: 130, width: 300, height: 340 }, content: <ScenesPanel />, testId: 'scenes' },
    { kind: '3d:scene', title: 'Scene', icon: <TbListTree />, bounds: { x: 90, y: 130, width: 280, height: 420 }, content: <HierarchyPanel />, testId: 'scene' },
    { kind: '3d:transform-material', title: 'Transform & Material', icon: <TbAdjustments />, bounds: { x: 0, y: 130, width: 340, height: 560 }, content: <TransformMaterialPanel />, testId: 'transform-material' },
    { kind: '3d:lighting', title: 'Lighting', icon: <TbBulb />, bounds: { x: 0, y: 170, width: 300, height: 260 }, content: <LightingPanel />, testId: 'lighting' },
    { kind: '3d:light-settings', title: 'Light settings', icon: <TbSettings />, bounds: { x: 0, y: 190, width: 340, height: 460 }, content: <LightSettingsPanel />, testId: 'light-settings' },
    { kind: '3d:projectors', title: 'Projectors', icon: <TbVideo />, bounds: { x: 0, y: 210, width: 340, height: 460 }, content: <ProjectorPanel />, testId: 'projectors' },
    { kind: '3d:boolean', title: 'Boolean operations', icon: <TbBoxMultiple />, bounds: { x: 120, y: 150, width: 320, height: 300 }, content: <BooleanOpsPanel />, testId: 'boolean' },
    { kind: '3d:mesh-wrap', title: 'Mesh pattern wrap', icon: <TbMapPin />, bounds: { x: 0, y: 150, width: 380, height: 600 }, content: <MeshPatternWrapPanel />, testId: 'mesh-wrap' },
    { kind: '3d:photo', title: 'Photo', icon: <TbCamera />, bounds: { x: 0, y: 190, width: 300, height: 340 }, content: <PhotoPanel />, testId: 'photo' },
    { kind: '3d:height-fields', title: 'Height fields', icon: <TbMountain />, bounds: { x: 0, y: 170, width: 340, height: 460 }, content: <HeightFieldPanel />, testId: 'height-fields' },
];

const rightX = (width: number) => Math.max(40, window.innerWidth - width - 24);

export function open3DPanel(kind: string) {
    const def = PANELS_3D.find(p => p.kind === kind);
    if (!def) return;
    // A fresh panel (one never moved: its place is remembered per kind) cascades from the ones already open, so they do not all land on top of each other.
    const stagger = Object.values(useEditorStore.getState().panels).filter(p => p.kind.startsWith('3d:') && p.kind !== kind).length * 26;
    const x = (def.bounds.x === 0 ? rightX(def.bounds.width) : def.bounds.x) - stagger;
    useEditorStore.getState().openOrFocusPanel(kind, { title: def.title, defaultBounds: { ...def.bounds, x: Math.max(60, x), y: def.bounds.y + stagger }, minimizedVariant: 'bubble' });
}

export function toggle3DPanel(kind: string) {
    const st = useEditorStore.getState();
    const existing = Object.values(st.panels).find(p => p.kind === kind);
    if (existing) st.closePanel(existing.id); else open3DPanel(kind);
}

/** Draws every open `3d:` panel; opens the Transform & Material panel when a shape gets selected. */
export default function Panels3DHost() {
    const panels = useEditorStore(s => s.panels);
    const selectedObjectId = useScene3DStore(s => s.selectedObjectId);

    useEffect(() => {
        if (selectedObjectId) open3DPanel('3d:transform-material');
    }, [selectedObjectId]);

    return (
        <>
            {Object.values(panels).filter(p => p.kind.startsWith('3d:')).map(panel => {
                const def = PANELS_3D.find(d => d.kind === panel.kind);
                if (!def) return null;
                return (
                    <FloatingPanel key={panel.id} panelId={panel.id} icon={def.icon} showMinimizeButton>
                        <div data-testid={`panel3d-${def.testId}`} style={{ padding: '0.25rem 0.35rem' }}>{def.content}</div>
                    </FloatingPanel>
                );
            })}
        </>
    );
}

import { PanelButton } from '../../P_Shapes/GlassForm/PanelButton';
import { Tip, TipText } from '../../ui/Tooltip';
import { useEditorStore } from '../../../stores/editorStore';
import InsertMenu from '../Panels/InsertMenu';
import { ChromeSep } from './Chrome3D';
import { PANELS_3D, toggle3DPanel } from './Panels3D';

/** The 3D editor's toolbar: what can be inserted (shapes, meshes, water, images, blankets, height maps, lights), then one button per floating panel. */
export default function Toolbar3D() {
    const panels = useEditorStore(s => s.panels);
    return (
        <>
            <InsertMenu variant="toolbar" />
            <ChromeSep />
            {PANELS_3D.map(def => {
                const open = Object.values(panels).some(p => p.kind === def.kind && !p.minimized);
                return (
                    <Tip key={def.kind} side="right" content={<TipText title={def.title} />}>
                        <PanelButton look="icon" pressed={open} onClick={() => toggle3DPanel(def.kind)} aria-label={def.title} data-testid={`t3d-panel-${def.testId}`}>{def.icon}</PanelButton>
                    </Tip>
                );
            })}
        </>
    );
}

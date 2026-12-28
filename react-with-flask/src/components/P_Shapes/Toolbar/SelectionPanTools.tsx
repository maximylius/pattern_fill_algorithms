import { MdPanTool, MdOutlineTab, MdOutlineTabUnselected } from 'react-icons/md';
import { FaMousePointer } from 'react-icons/fa';
import { GiLasso } from 'react-icons/gi';
import { ToolBtn } from './ToolBtn';
import { GlassKey } from './GlassKey';
import { Tip } from '../../ui/Tooltip';
import { useEditorStore } from '../../../stores/editorStore';
import { useHeightMapAddLayerRequests } from '../../../stores/heightMapAddLayerRequests';

/** Direct ask ("we want the select (click) and select rectangle / freehand and pan tool to be in
 *  the toolbar of the height layer aswell (at the same position where they are in the normal
 *  toolbar). maybe that changes how we best configure it architecturally. because we dont want to
 *  re-create those tools but rather activate them there aswell"): extracted verbatim out of
 *  `ShapeToolbar.tsx`'s own Pan/Click-Select/Selection button group -- these tools' actual
 *  behavior (selection hit-testing, pan/zoom) already lives entirely in shared hooks driven off
 *  `editorStore.ts`'s `shapeType`/`selectionTool`/`selectionMode`/`isPanning`/`globalDragMode`,
 *  never anything local to `ShapeToolbar.tsx` itself -- so this component needs NO props at all,
 *  just renders the same three buttons reading/writing that same store, and both toolbars (the
 *  regular `ShapeToolbar.tsx` and `HeightMapToolbar.tsx`) render this ONE component instead of
 *  each having its own copy. `ShapeToolbar.tsx`'s own double-click-opens-tool-config-panel
 *  shortcut on the Selection button is deliberately NOT reproduced here (it depends on several
 *  `ShapeToolbar.tsx`-local helpers/refs) -- a secondary power-user affordance, not the core
 *  "activate this tool" behavior the ask is actually about.
 *
 *  Direct follow-up ask ("the height map selections tools, heightmap brush and add heightmap
 *  shape are mutually exclusive - they cant be active at the same time"): picking any of these
 *  three buttons also cancels an in-progress "arm a shape, click canvas to place it" gesture
 *  (`heightMapAddLayerRequests.ts`'s `armedPlacement`) -- harmless outside height-map mode, since
 *  it's only ever set there in the first place. `shapeType` itself already makes the OTHER
 *  conflict (selection vs. height-brush) impossible by construction (it's a single value), so
 *  only the armed-placement side needs an explicit clear here. */
export default function SelectionPanTools() {
    const shapeType = useEditorStore(s => s.shapeType);
    const setShapeType = useEditorStore(s => s.setShapeType);
    const isPanning = useEditorStore(s => s.isPanning);
    const globalDragMode = useEditorStore(s => s.globalDragMode);
    const selectionTool = useEditorStore(s => s.selectionTool);
    const selectionMode = useEditorStore(s => s.selectionMode);
    const clearArmedPlacement = useHeightMapAddLayerRequests(s => s.clearArmedPlacement);

    const selActive = shapeType === 'freehand-selection' || shapeType === 'rectangle-selection'
        || shapeType === 'click-freehand-selection' || shapeType === 'click-rectangle-selection';
    const clickOnlyActive = shapeType === 'click-only-selection';

    return (
        <>
            <ToolBtn
                tip={'Pan\nScroll, hold Space, or middle-drag\nCtrl/Cmd+scroll to zoom'}
                testId="tool-pan" active={shapeType === 'pan' || isPanning}
                onClick={() => { clearArmedPlacement(); setShapeType('pan'); }}>
                <MdPanTool />
            </ToolBtn>

            <div style={{ display: 'flex', flexDirection: 'column' }}>
                <ToolBtn tip="Select (Click)" active={clickOnlyActive}
                    onClick={() => { clearArmedPlacement(); setShapeType('click-only-selection'); }}
                    testId="tool-click-select" group="first-v">
                    <FaMousePointer />
                </ToolBtn>

                <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                    <Tip side="right" content={
                        <>{selectionTool === 'freehand-selection' ? 'Select (Freehand)' : 'Select (Rectangle)'} · {selectionMode}</>
                    }>
                        <GlassKey size="100%" onClick={() => { clearArmedPlacement(); setShapeType(globalDragMode ? selectionTool : `click-${selectionTool}`); }}
                            id="tool-select" active={selActive} group="last-v">
                            {selectionTool === 'freehand-selection' ? <GiLasso /> : globalDragMode ? <MdOutlineTab /> : <MdOutlineTabUnselected />}
                        </GlassKey>
                    </Tip>
                </div>
            </div>
        </>
    );
}

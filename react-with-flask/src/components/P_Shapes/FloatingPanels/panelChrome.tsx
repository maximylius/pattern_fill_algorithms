import type { ReactNode } from 'react';
import { FaFolderOpen, FaArrowsAlt, FaSlidersH, FaFileExport, FaMagic } from 'react-icons/fa';
import { MdGridOn as PatternDrawIcon } from 'react-icons/md';
import { TbMountain, TbBrush } from 'react-icons/tb';
import { useEditorStore } from '../../../stores/editorStore';
import {
    LayersIcon, ShapesListIcon, CombinationIcon, ChannelsIcon, PatternIcon,
    SmartShapeIcon, ShapeModuleIcon, TextToolIcon, ShapePropsIcon,
} from './PanelIcons';

/** What the window manager's panels need to hook into the page: the handlers of the panel-tools (shape-edit, Pattern) and the height-map panels, and the
 *  active sub-view of the shape-edit panel. (Moved out of P_Shapes.tsx, where this was ~70 lines of nested conditionals inside the panel map.) */
export interface PanelChromeDeps {
    activeTab: string;
    onShapeEditBeforeClose: () => void;
    onShapeEditBeforeMinimize: () => void;
    onShapeEditRestoreFromBubbleOrFocus: () => void;
    unselectPanelTool: () => void;
    clearArmedPlacementOnPanelClose: () => void;
    setShapeType: (type: 'rectangle-selection' | 'pattern') => void;
}

const isHeightMapPanel = (kind: string) => kind.startsWith('height-map-add-layer:') || kind.startsWith('height-map-layer-editor:');

/** The icon of a panel's title bar / bubble: one per kind; the shape-edit panel's follows its active sub-view. */
export function panelIconFor(kind: string, activeTab: string): ReactNode {
    if (kind === 'layers') return <LayersIcon />;
    if (kind === 'shapes-list') return <ShapesListIcon />;
    if (kind === 'combination') return <CombinationIcon />;
    if (kind === 'channels') return <ChannelsIcon />;
    if (kind === 'pattern-draw') return <PatternDrawIcon />;
    if (kind === 'pattern') return <PatternIcon />;
    if (kind === 'image-insert') return <FaFolderOpen />;
    if (kind === 'image-position') return <FaArrowsAlt />;
    if (kind === 'image-filters') return <FaSlidersH />;
    if (kind === 'image-services') return <FaMagic />;
    if (kind === 'image-export') return <FaFileExport />;
    if (isHeightMapPanel(kind)) return <TbMountain />;
    if (kind === 'height-brush-config') return <TbBrush />;
    if (kind === 'shape-edit') {
        return activeTab === 'smart' ? <SmartShapeIcon />
            : activeTab === 'module' ? <ShapeModuleIcon />
            : activeTab === 'text' ? <TextToolIcon />
            : <ShapePropsIcon />;
    }
    return undefined;
}

/** The FloatingPanel props that depend on a panel's kind: what happens before it closes / minimizes, what restoring or focusing it does to the tool selection,
 *  whether it has a minimize button or a bubble form, and its icon. Only the panel-tools (shape-edit smart / module / text, Lattice, Pattern) get tool-selection
 *  hooks; every other kind just closes. */
export function getPanelChrome(kind: string, d: PanelChromeDeps) {
    const isShapeEdit = kind === 'shape-edit', isPattern = kind === 'pattern';
    return {
        onBeforeClose:
            isShapeEdit ? d.onShapeEditBeforeClose
            : isPattern ? d.unselectPanelTool
            : kind === 'pattern-draw' ? () => useEditorStore.getState().setPatternDraw({ active: false })
            // Height-map panels are bubble-minimizable; `closeDestroysAlways` makes X fully close, and this clears armed placement and resets to 'rectangle-selection'.
            : isHeightMapPanel(kind) ? () => { d.clearArmedPlacementOnPanelClose(); d.setShapeType('rectangle-selection'); }
            : undefined,
        onBeforeMinimize: isShapeEdit ? d.onShapeEditBeforeMinimize : isPattern ? d.unselectPanelTool : undefined,
        onRestoreFromBubble: isShapeEdit ? d.onShapeEditRestoreFromBubbleOrFocus : isPattern ? () => d.setShapeType('pattern') : undefined,
        onFocusSelectsTool: isShapeEdit ? d.onShapeEditRestoreFromBubbleOrFocus : isPattern ? () => d.setShapeType('pattern') : undefined,
        showMinimizeButton: isShapeEdit ? d.activeTab !== 'props' : isPattern || kind === 'layers',
        // The 'props' sub-view isn't tool-tied, so X fully closes it even though the same panel is bubble-minimizable for smart / module / text.
        closeDestroysAlways: (isShapeEdit && d.activeTab === 'props') || isHeightMapPanel(kind),
        // These have no bubble form, so drag-to-edge collapse must not invent one.
        disableBubbleCollapse: kind === 'test-panel' || kind === 'height-map-lab',
        icon: panelIconFor(kind, d.activeTab),
    };
}

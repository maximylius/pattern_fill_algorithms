import { FaFolderOpen, FaArrowsAlt, FaSlidersH, FaFileExport, FaMagic } from 'react-icons/fa';
import { MdGridOn, MdOutlineLayers } from 'react-icons/md';
import { GlassKey } from '../Toolbar/GlassKey';
import { Tip } from '../../ui/Tooltip';
import { GlassFrame } from '../FloatingPanels/GlassFrame';
import { useEditorStore } from '../../../stores/editorStore';

/** ROADMAP (direct ask: "lets divide the image layer in tools aswell: so the image tab shall be
 *  divided into one insert image tool (folder icon on toolbar). then a positon tool: for placement
 *  and edge padding. and move the resize tool from the filter tab also to there. a export tool (at
 *  the very bottom of the toolbar). then there shall be the filters tool. and then a tool for each
 *  of the three services - those can be grouped. and all tools shall receive icons and floating
 *  panels with bubbles"): replaces the old right-side Image/Filters/Services TABBED panel with real
 *  left-toolbar tool buttons + `FloatingPanel` instances, mirroring exactly how the shapes-mode
 *  toolbar's own tools (Lattice/Pattern/Channels/...) already work -- `P_Shapes.tsx` renders this
 *  INSTEAD of the empty `<GlassFrame edge="toolbar">{null}</GlassFrame>` image mode used to fall
 *  back to. Every button here is a plain `openOrFocusPanel` call -- no tool-selection/`shapeType`
 *  side effect (unlike Lattice/Pattern in shapes mode), since these panels aren't mutually
 *  exclusive "active tool" states, just independent editing panels, same as Layers/Channels.
 *
 *  The 3 Services buttons (Detect Pattern/Extract Stencil Layers/Pixel Color Score) all open the
 *  SAME shared `image-services` panel (`ImageServicesPanel.tsx` already covers all 3 as internal
 *  sections) -- "a tool for each of the three services... those can be grouped" reads as 3 real
 *  entry points into that one panel, visually grouped via the existing `grp-first/-middle/-last-v`
 *  button-group convention, not 3 separately-maintained panels. */
export default function ImageToolbar() {
    const openOrFocusPanel = useEditorStore(s => s.openOrFocusPanel);
    const panels = useEditorStore(s => s.panels);
    const isOpen = (kind: string) => Object.values(panels).some(p => p.kind === kind && !p.minimized);

    // BUG FIX (direct ask: "the floating panels for the image layer shall always auto open (even
    // when collapsed the last time)"): `openOrFocusPanel` restores a panel's PERSISTED `minimized`
    // flag (per panel kind, `floatingPanelStorage.ts`) by default -- fine for panels a user
    // deliberately leaves collapsed, but these image-layer tools are one-shot action buttons (per
    // this file's own top doc comment, "no tool-selection side effect... just independent editing
    // panels"), so re-collapsing on open reads as broken rather than intentional. `neverRestoreMinimized`
    // suppresses that lookup, forcing `minimized: false` every time -- same pattern already used for
    // `P_Shapes.tsx`'s shape-edit panel and `ShapeToolbar.tsx`'s own panels.
    const open = (kind: string, title: string, width: number, height: number) =>
        openOrFocusPanel(kind, {
            title,
            defaultBounds: { x: 140, y: 100, width, height },
            minimizedVariant: 'bubble',
            neverRestoreMinimized: true,
        });

    return (
        <GlassFrame edge="toolbar">
            <Tip side="right" content="Insert Image">
                <GlassKey data-testid="tool-image-insert" id="tool-image-insert"
                    active={isOpen('image-insert')}
                    onClick={() => open('image-insert', 'Insert Image', 300, 220)}>
                    <FaFolderOpen />
                </GlassKey>
            </Tip>

            <Tip side="right" content="Position — placement & edge padding">
                <GlassKey data-testid="tool-image-position" id="tool-image-position"
                    active={isOpen('image-position')}
                    onClick={() => open('image-position', 'Position', 300, 480)}>
                    <FaArrowsAlt />
                </GlassKey>
            </Tip>

            <Tip side="right" content="Filters">
                <GlassKey data-testid="tool-image-filters" id="tool-image-filters"
                    active={isOpen('image-filters')}
                    onClick={() => open('image-filters', 'Filters', 300, 540)}>
                    <FaSlidersH />
                </GlassKey>
            </Tip>

            {/* Services group -- 3 entry points into the ONE shared 'image-services' panel, see
                this file's own doc comment on why they aren't 3 separate panels. */}
            <div style={{ display: 'flex', flexDirection: 'column' }}>
                <Tip side="right" content="Services — Detect Pattern">
                    <GlassKey data-testid="tool-image-services-detect" id="tool-image-services-detect"
                        active={isOpen('image-services')}
                        onClick={() => open('image-services', 'Services', 340, 560)}
                        group="first-v">
                        <MdGridOn />
                    </GlassKey>
                </Tip>
                <Tip side="right" content="Services — Extract Stencil Layers">
                    <GlassKey data-testid="tool-image-services-stencil" id="tool-image-services-stencil"
                        active={isOpen('image-services')}
                        onClick={() => open('image-services', 'Services', 340, 560)}
                        group="middle-v">
                        <MdOutlineLayers />
                    </GlassKey>
                </Tip>
                <Tip side="right" content="Services — Pixel Color Score">
                    <GlassKey data-testid="tool-image-services-colorscore" id="tool-image-services-colorscore"
                        active={isOpen('image-services')}
                        onClick={() => open('image-services', 'Services', 340, 560)}
                        group="last-v">
                        <FaMagic />
                    </GlassKey>
                </Tip>
            </div>

            {/* ROADMAP (direct ask: "an export tool (at the very bottom of the toolbar)") --
                `marginTop: 'auto'` pins it to the end of the toolbar's flex-column, same trick
                `ShapeToolbar.tsx` would use for a bottom-anchored button. */}
            <div style={{ marginTop: 'auto' }}>
                <Tip side="right" content="Export">
                    <GlassKey data-testid="tool-image-export" id="tool-image-export"
                        active={isOpen('image-export')}
                        onClick={() => open('image-export', 'Export', 300, 200)}>
                        <FaFileExport />
                    </GlassKey>
                </Tip>
            </div>
        </GlassFrame>
    );
}

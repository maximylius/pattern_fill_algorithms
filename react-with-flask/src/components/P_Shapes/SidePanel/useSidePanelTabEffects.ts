import { useEffect } from 'react';
import type { ShapesDict, SelectedShapeEntry } from '../../../types';

export interface UseSidePanelTabEffectsArgs {
    activeTab: string;
    setActiveTab: (tab: string) => void;
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    /** Phase A (right-click-to-edit): whether the unified edit panel is currently open. When it's
     *  NOT open, plain selection must not silently yank `activeTab` over to 'props' (that would
     *  hide whatever tool-driven tab -- lattice/pattern/etc -- the user was actually looking at,
     *  even though its own content is now gated behind `shapeEditPanelOpen` in P_Shapes.tsx and
     *  wouldn't render). Once already open, selection changes should keep following as before. */
    shapeEditPanelOpen: boolean;
    setGhostPolygons: (v: number[][][][] | null) => void;
    setGhostColors: (v: (string | undefined)[] | null) => void;
    setGhostTextPathD: (v: string | null) => void;
}

/** Three small, previously-scattered `P_Shapes.tsx` effects, all about which tab/tool is showing
 *  -- grouped into one hook rather than three near-empty files, per this repo's own precedent for
 *  bundling several small adjacent effects (e.g. `LayerList/useShapesLayerGroups.ts`). Verbatim
 *  move, no behavior change. */
export function useSidePanelTabEffects({
    activeTab, setActiveTab, selectedShapeIds, shapes,
    setGhostPolygons, setGhostColors, setGhostTextPathD, shapeEditPanelOpen,
}: UseSidePanelTabEffectsArgs) {
    // ROADMAP item 10 (toolbox reorg, "When an InsertTool is active, Pan should auto-select") is
    // SUPERSEDED (ROADMAP: "we always by default must have an active tool... the last focused
    // window should be the selected tool"): Smart Shape/Module/Lattice/Pattern/Text are now real,
    // persistent `shapeType` values in their own right (see P_Shapes.tsx's `PANEL_TOOL_KINDS`),
    // not a transient overlay on top of whichever drawing tool was active -- this old effect
    // force-resetting `shapeType` to 'pan' the instant `activeTab` entered one of these directly
    // fought the new design (confirmed live: restoring a minimized Smart Shape panel visibly
    // flipped `shapeType` smart -> pan -> smart in the same tick, the toolbar highlight never
    // settling on smart). Removed outright rather than reconciled -- the two features assign
    // fundamentally incompatible meanings to the same field.

    // Clear the shared ghost/preview state whenever the active tab changes — the panels that
    // populate it (SmartShapeForm, ChainModulesPanel, LatticeElementForm, CreatePatternPanel,
    // TextToolPanel) don't clear it on unmount themselves, so a preview would otherwise stay
    // visible on the canvas after switching away from the tab that generated it.
    useEffect(() => {
        setGhostPolygons(null);
        setGhostColors(null);
        setGhostTextPathD(null);
    }, [activeTab, setGhostPolygons, setGhostColors, setGhostTextPathD]);

    // When a Module (ShapeModule/chain result), a draw-brush, or a smart shape is selected, open
    // the Shapes Properties panel -- was module-only; roadmap asked for the same on line/smart
    // shapes too, so their respective auto-expanding sections (ShapePropsPanel's editLineExpanded/
    // editSmartExpanded) are actually visible without an extra manual tab click.
    useEffect(() => {
        // Phase A: only follow selection into 'props' once the unified edit panel is ALREADY open
        // (the initial open is now an explicit right-click -> Edit action, handled directly in
        // P_Shapes.tsx's openShapeEditPanel -- this effect only keeps it in sync afterward).
        if (!shapeEditPanelOpen) return;
        if (selectedShapeIds.length !== 1) return;
        const [id] = selectedShapeIds[0];
        const rec = shapes[id];
        if (!rec) return;
        if (rec.shapeClass === 'module-shape' || rec.origin?.type === 'line' || rec.origin?.type === 'smart') {
            setActiveTab('props');
        }
    }, [selectedShapeIds, shapes, setActiveTab, shapeEditPanelOpen]);
}

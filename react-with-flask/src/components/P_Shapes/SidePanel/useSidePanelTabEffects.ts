import { useEffect, useRef } from 'react';
import type { ShapesDict, SelectedShapeEntry } from '../../../types';

export interface UseSidePanelTabEffectsArgs {
    activeTab: string;
    setActiveTab: (tab: string) => void;
    shapeType: string;
    setShapeType: (type: string) => void;
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    setGhostPolygons: (v: number[][][][] | null) => void;
    setGhostColors: (v: (string | undefined)[] | null) => void;
    setGhostTextPathD: (v: string | null) => void;
}

/** Three small, previously-scattered `P_Shapes.tsx` effects, all about which tab/tool is showing
 *  -- grouped into one hook rather than three near-empty files, per this repo's own precedent for
 *  bundling several small adjacent effects (e.g. `LayerList/useShapesLayerGroups.ts`). Verbatim
 *  move, no behavior change. */
export function useSidePanelTabEffects({
    activeTab, setActiveTab, shapeType, setShapeType, selectedShapeIds, shapes,
    setGhostPolygons, setGhostColors, setGhostTextPathD,
}: UseSidePanelTabEffectsArgs) {
    // ROADMAP item 10 (toolbox reorg): "When an InsertTool is active, Pan should auto-select;
    // leaving it reactivates whichever tool was active before." InsertTools here means the
    // activeTab-driven insert panels (Smart Shape/Shape Module/Lattice/Create Pattern/Text --
    // Text is also activeTab-driven despite the toolbar button being a plain onClick rather than
    // an activeTab-comparison `active` prop like the others).
    const preInsertShapeTypeRef = useRef<string | null>(null);
    // Set right before WE force shapeType to 'pan' below, so the shapeType-watching effect can
    // tell "we just did that" apart from "the user manually picked a tool while an insert tab was
    // open" -- the latter should cancel the pending restore instead of later clobbering the
    // user's manual pick when they leave the tab.
    const justAutoPannedRef = useRef(false);
    const isInsertTab = (tab: string) => tab === 'smart' || tab === 'module' || tab === 'lattice' || tab === 'pattern';

    useEffect(() => {
        if (isInsertTab(activeTab)) {
            if (shapeType !== 'pan' && preInsertShapeTypeRef.current === null) {
                preInsertShapeTypeRef.current = shapeType;
                justAutoPannedRef.current = true;
                setShapeType('pan');
            }
        } else if (preInsertShapeTypeRef.current !== null) {
            justAutoPannedRef.current = true;
            setShapeType(preInsertShapeTypeRef.current);
            preInsertShapeTypeRef.current = null;
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-run on activeTab changes;
    // shapeType/setShapeType read via the store, not meant to retrigger this on every tool click.
    }, [activeTab]);

    useEffect(() => {
        if (justAutoPannedRef.current) { justAutoPannedRef.current = false; return; }
        // A manual tool pick while an insert tab is open and a restore is pending abandons that
        // restore -- the user's new manual choice should stick, not get overwritten when they
        // later leave the tab. Deliberately keyed on `shapeType` alone (not `activeTab` too) --
        // this must NOT re-fire just from moving between two insert tabs (e.g. Smart Shape to
        // Create Pattern) with no actual tool change, which would wrongly cancel a still-valid
        // pending restore (reproduced live: switching insert tabs cleared the ref before the
        // user ever left them, so leaving afterward silently failed to restore anything).
        if (isInsertTab(activeTab) && preInsertShapeTypeRef.current !== null) {
            preInsertShapeTypeRef.current = null;
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see comment above: intentionally
    // NOT reacting to activeTab changes here, only real shapeType changes.
    }, [shapeType]);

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
        if (selectedShapeIds.length !== 1) return;
        const [id] = selectedShapeIds[0];
        const rec = shapes[id];
        if (!rec) return;
        if (rec.shapeClass === 'module-shape' || rec.origin?.type === 'line' || rec.origin?.type === 'smart') {
            setActiveTab('props');
        }
    }, [selectedShapeIds, shapes, setActiveTab]);
}

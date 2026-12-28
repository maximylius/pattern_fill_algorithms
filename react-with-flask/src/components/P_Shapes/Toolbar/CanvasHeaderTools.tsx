import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CHECKERBOARD_STYLE } from '../../ColorSwatchPicker';
import { Tip, TipText } from '../../ui/Tooltip';
import { GlassButton } from '../GlassForm/GlassButton';
import { GlassKey } from './GlassKey';
import { GlassInput } from '../GlassForm/GlassInput';
import { FloatingPanel } from '../FloatingPanels/FloatingPanel';
import { getChromeVerticalBounds } from '../FloatingPanels/glassZoom';
import { MdAdd, MdRemove } from 'react-icons/md';
import { FaPaintBrush, FaUndo, FaRedo, FaObjectGroup, FaObjectUngroup } from 'react-icons/fa';
import { SvgNestedGroupShape } from '../VectorShape/svg_shape';
import { RxDrawingPin } from 'react-icons/rx';
import { MdOutlineJoinFull, MdJoinInner } from 'react-icons/md';
import { GroupColorBindingRow } from '../ParamValueEditors/GroupColorRuleSection';
import type { ColorFillConfig } from './useColorFillApply';
import { useCloseOnOutsideClick } from '../../../hooks/useCloseOnOutsideClick';
import { useEditorStore } from '../../../stores/editorStore';
import type { RandomizersData } from '../../../parameterHelpers';
import type { LayerOption } from '../../../reactiveHelpers';
import { computeDefaultSplit, type CombinationOp } from '../VectorShape/CombinationPanel';
import type { ShapesDict, SelectedShapeEntry } from '../../../types';

interface CanvasHeaderToolsProps {
    shapeType: string;
    setShapeType: (t: string) => void;
    substractMode: boolean;
    setSubstractMode: (v: boolean) => void;
    autoMergeOnDraw: boolean;
    setAutoMergeOnDraw: (v: boolean) => void;
    colorFillConfig: ColorFillConfig;
    setColorFillConfig: React.Dispatch<React.SetStateAction<ColorFillConfig>>;
    preloadedRandomizersData?: RandomizersData;
    imageLayerOptions?: LayerOption[];
    shapesLayerOptions?: LayerOption[];
    canUndo: boolean;
    canRedo: boolean;
    onUndo: React.MouseEventHandler;
    onRedo: React.MouseEventHandler;
    undoLabel?: string;
    redoLabel?: string;
    /** Image-mode hides every shape-drawing control; Undo/Redo stay visible. */
    isImageMode?: boolean;
    /** Click-to-pick a canvas point (`hooks/useCanvasPointPick.ts`). */
    onStartAnchorPick: (callback: (x: number, y: number) => void) => void;
    /** Combination quick-access; buttons disabled below 2 selected shapes. Uses `computeDefaultSplit`. */
    selectedShapeIds: SelectedShapeEntry[];
    shapes: ShapesDict;
    onCombination: (op: CombinationOp, leftIds: string[], rightIds: string[]) => void;
    onOpenCombinationPanel: () => void;
    /** Same `useUngroupShape` handler as ShapesList; scoped to exactly one selected shape. */
    onUngroup?: (id: string) => void;
}

// 1-2-5 staircase, precomputed as a flat table (unambiguous at decade boundaries).
const GRID_SPACING_STEPS: number[] = (() => {
    const steps: number[] = [];
    for (let exp = -2; exp <= 6; exp++) {
        for (const mantissa of [1, 2, 5]) steps.push(mantissa * Math.pow(10, exp));
    }
    return steps;
})();

function nextGridSpacing(current: number, dir: 1 | -1): number {
    if (dir > 0) {
        const next = GRID_SPACING_STEPS.find(s => s > current + 1e-9);
        return next ?? GRID_SPACING_STEPS[GRID_SPACING_STEPS.length - 1];
    }
    const prev = [...GRID_SPACING_STEPS].reverse().find(s => s < current - 1e-9);
    return prev ?? GRID_SPACING_STEPS[0];
}

const arrowBtnStyle: React.CSSProperties = {
    width: '0.7rem', height: '1.6rem', fontSize: '0.6rem',
};

const headerDropdownStyle: React.CSSProperties = {
    position: 'absolute', top: '100%', left: 0, marginTop: '2px', zIndex: 1000,
    background: 'white', border: '1px solid #ccc', borderRadius: '4px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.15)', padding: '8px', minWidth: '160px',
};

/** Horizontal tool row for the canvas-area header bar in `P_Shapes.tsx` (not the site navbar). */
export default function CanvasHeaderTools({
    shapeType, setShapeType,
    substractMode, setSubstractMode,
    autoMergeOnDraw, setAutoMergeOnDraw,
    colorFillConfig, setColorFillConfig,
    preloadedRandomizersData, imageLayerOptions, shapesLayerOptions,
    canUndo, canRedo, onUndo, onRedo, undoLabel, redoLabel,
    isImageMode = false, onStartAnchorPick,
    selectedShapeIds, shapes, onCombination, onOpenCombinationPanel, onUngroup,
}: CanvasHeaderToolsProps) {
    const globalDragMode = useEditorStore(s => s.globalDragMode);
    const setGlobalDragMode = useEditorStore(s => s.setGlobalDragMode);
    const [snapOriginMenuOpen, setSnapOriginMenuOpen] = useState(false);
    const snapOriginWrapperRef = useRef<HTMLDivElement>(null);
    const colorFillWrapperRef = useRef<HTMLDivElement>(null);
    useCloseOnOutsideClick(snapOriginMenuOpen, snapOriginWrapperRef, () => setSnapOriginMenuOpen(false));
    const openPanel = useEditorStore(s => s.openPanel);
    const openOrFocusPanel = useEditorStore(s => s.openOrFocusPanel);
    const closePanel = useEditorStore(s => s.closePanel);
    const panels = useEditorStore(s => s.panels);
    const colorFillPanelIdRef = useRef<string | null>(null);

    const snapToGrid = useEditorStore(s => s.snapToGrid);
    const setSnapToGrid = useEditorStore(s => s.setSnapToGrid);
    const snapToGridSpacing = useEditorStore(s => s.snapToGridSpacing);
    const setSnapToGridSpacing = useEditorStore(s => s.setSnapToGridSpacing);
    const snapToGridOrigin = useEditorStore(s => s.snapToGridOrigin);
    const setSnapToGridOrigin = useEditorStore(s => s.setSnapToGridOrigin);

    const outlineActive = shapeType === 'freehand' || shapeType === 'click-poly';
    const brushActive = shapeType === 'draw-brush' || shapeType === 'click-brush';
    const vectorPathActive = shapeType === 'vector-path' || shapeType === 'draw-vector-path';
    const dumbActive = shapeType === 'smart';
    const isDrawToolActive = outlineActive || brushActive || vectorPathActive || dumbActive;
    // The drag-mode toggle also affects the Selection tool (useGlobalDragModeSync.ts), so it must not grey out for it.
    const selectionToolActive = shapeType === 'freehand-selection' || shapeType === 'rectangle-selection'
        || shapeType === 'click-freehand-selection' || shapeType === 'click-rectangle-selection';
    const colorFillActive = shapeType === 'color-fill';
    const colorFillStickyMode = useEditorStore(s => s.colorFillStickyMode);
    const patternDrawActive = useEditorStore(s => s.patternDraw.active);
    const setColorFillStickyMode = useEditorStore(s => s.setColorFillStickyMode);

    // Own panel kind (not the shared 'tool-config') since this component owns `colorFillConfig`.
    useEffect(() => {
        const existing = Object.values(useEditorStore.getState().panels).find(p => p.kind === 'color-fill-config');
        if (colorFillActive && !existing) {
            const { top: chromeTop, left: chromeLeft } = getChromeVerticalBounds();
            const btn = document.querySelector('#tool-color-fill');
            const x = btn ? Math.max(chromeLeft + 8, btn.getBoundingClientRect().left) : chromeLeft + 8;
            colorFillPanelIdRef.current = openPanel('color-fill-config', {
                title: 'Color Fill',
                defaultBounds: { x, y: Math.max(chromeTop + 48, 90), width: 240, height: 220 },
                minimizedVariant: 'bubble',
            });
        } else if (!colorFillActive && existing) {
            // Also a bubble: an inactive tool shows nothing. The panel's last state (open or bubble) is remembered per
            // kind and restored when the tool is turned on again.
            closePanel(existing.id);
            colorFillPanelIdRef.current = null;
        } else if (existing) {
            colorFillPanelIdRef.current = existing.id;
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [colorFillActive]);
    const colorFillPanel = colorFillPanelIdRef.current ? panels[colorFillPanelIdRef.current] : undefined;
    // Bucket tinted with fill color, underline with edge color; grey while inactive, light grey for
    // 'transparent'. Shared by the toolbar key, the panel's header and its bubble.
    const colorFillIcon = (
        <svg viewBox="0 0 24 24" width="1em" height="1em" style={{ display: 'inline-block' }}>
            <path d="M19.23 12.35l-6.6-6.6-1.4 1.4-.9-.9L11.7 4.9 9.87 3.07 8.46 4.48l1.83 1.83-4.6 4.6c-.6.6-.6 1.53 0 2.13l5.66 5.66c.3.3.7.44 1.06.44s.77-.15 1.06-.44l5.66-5.66c.3-.3.44-.68.44-1.06s-.15-.77-.44-1.06zM7.4 12L12 7.4l4.6 4.6H7.4z"
                fill={!(colorFillActive || colorFillStickyMode) ? '#555' : (typeof colorFillConfig.color !== 'string' ? '#0d6efd' : colorFillConfig.color === 'transparent' ? '#ccc' : colorFillConfig.color)} />
            <rect x="2" y="20" width="20" height="2.5" rx="1"
                fill={!(colorFillActive || colorFillStickyMode) ? '#555' : (typeof colorFillConfig.edgecolor !== 'string' ? '#0d6efd' : colorFillConfig.edgecolor === 'transparent' ? '#ccc' : colorFillConfig.edgecolor)} />
        </svg>
    );

    const combinationValidIds = selectedShapeIds.map(([id]) => id).filter(id => id in shapes);
    const combinationEnabled = combinationValidIds.length >= 2;
    const runQuickCombination = (op: CombinationOp) => {
        if (!combinationEnabled) return;
        const { leftIds, rightIds } = computeDefaultSplit(combinationValidIds);
        onCombination(op, leftIds, rightIds);
    };

    // Same eligibility check as ShapesList's per-row ungroup button.
    const ungroupTargetId = combinationValidIds.length === 1 ? combinationValidIds[0] : null;
    const ungroupTargetShape = ungroupTargetId ? shapes[ungroupTargetId] : null;
    const canUngroupTarget = !!ungroupTargetShape && (() => {
        const isNested = ungroupTargetShape.shapeInstance instanceof SvgNestedGroupShape;
        const isMulti = ungroupTargetShape.shapeInstance.rings.length > 1;
        return (isNested || isMulti) && (isNested || ungroupTargetShape.shapeClass !== 'smart-shape');
    })();

    return (
        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
            <div style={{ display: 'flex' }}>
                <Tip side="bottom" content={<>{canUndo && undoLabel ? `Undo: ${undoLabel}` : 'Undo'}</>}>
                    <GlassKey onClick={onUndo} disabled={!canUndo} group="first-h"><FaUndo /></GlassKey>
                </Tip>
                <Tip side="bottom" content={<>{canRedo && redoLabel ? `Redo: ${redoLabel}` : 'Redo'}</>}>
                    <GlassKey onClick={onRedo} disabled={!canRedo} group="last-h"><FaRedo /></GlassKey>
                </Tip>
            </div>

            {!isImageMode && <div className="ui-vr" />}

            {!isImageMode && <>
            {/* Add / Substract toggle. Dimmed via `passive`, never disabled: the setting stays
                changeable even when no draw tool is active. */}
            <div style={{ display: 'flex' }}>
                <Tip side="bottom" content={<>Add</>}>
                    <GlassKey id="tool-mode-add"
                        onClick={() => { setSubstractMode(false); if (shapeType === 'eraser') setShapeType('freehand'); }}
                        active={!substractMode && shapeType !== 'eraser'}
                        // variant="green"
                        glow={false} glowRgb="40, 190, 100"
                        group="first-h"
                        passive={isDrawToolActive ? false : true}>
                        <MdAdd />
                    </GlassKey>
                </Tip>
                {/* "Split" while Vector Path is active (Split Path == Vector Path + Substract). */}
                <Tip side="bottom" content={<>{vectorPathActive ? 'Split' : 'Substract'}</>}>
                    <GlassKey id="tool-mode-substract"
                        onClick={() => { setSubstractMode(true); if (shapeType === 'eraser') setShapeType('freehand'); }}
                        active={substractMode && shapeType !== 'eraser'}
                        variant="red"
                        glow={false} glowRgb="220, 70, 70"
                        group="last-h"
                        passive={isDrawToolActive ? false : true}>
                        <MdRemove />
                    </GlassKey>
                </Tip>
            </div>

            {/* Color Fill: click toggles `colorFillStickyMode` (applied to new shapes in
                useCreateShapes.ts) and activates the tool when turning it on. */}
            <div ref={colorFillWrapperRef} style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <Tip side="bottom" content={<>{colorFillStickyMode ? 'Color Fill (applies to new shapes -- click to turn off)' : 'Color Fill'}</>}>
                    <GlassKey onClick={() => {
                        // Active: switch it off, no panel opens (the effect closes any panel or bubble). Inactive: switch
                        // it on; the effect opens the panel in its last state (open, or a bubble if it was minimized).
                        if (colorFillActive || colorFillStickyMode) {
                            setColorFillStickyMode(false);
                            if (colorFillActive) setShapeType('rectangle-selection');
                        } else {
                            setColorFillStickyMode(true);
                            setShapeType('color-fill');
                        }
                    }}
                        onContextMenu={e => {
                            e.preventDefault();
                            openOrFocusPanel('color-fill-config', { title: 'Color Fill', minimizedVariant: 'bubble' });
                        }}
                        id="tool-color-fill"
                        active={colorFillActive || colorFillStickyMode}
                        // Icon is sized in `em`; font-size scales it without changing the hit target.
                        style={{ fontSize: '1.265rem' }}
                        >
                        {colorFillIcon}
                    </GlassKey>
                </Tip>
                {/* Portaled to the body: the header's shadow wrapper has a `filter` (a containing block for
                    fixed children) and clipping ancestors, which offset and hid this panel. */}
                {colorFillPanel && createPortal(
                    <FloatingPanel panelId={colorFillPanel.id} icon={colorFillIcon}
                        // Minimize (to a bubble) and Close: Close destroys the panel and unselects the tool.
                        showMinimizeButton
                        onBeforeClose={() => { setColorFillStickyMode(false); setShapeType('rectangle-selection'); }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                            {([
                                { key: 'color' as const, label: 'Fill' },
                                { key: 'edgecolor' as const, label: 'Border' },
                            ]).map(({ key, label }) => {
                                const val = colorFillConfig[key];
                                const isTransparent = val === 'transparent';
                                return (
                                    <div key={key} style={{ display: "flex", alignItems: "center", gap: "0.25rem", marginBottom: "0.25rem" }}>
                                        {!isTransparent && (
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <GroupColorBindingRow
                                                    label={label}
                                                    value={val ?? '#000000'}
                                                    onChange={v => setColorFillConfig(p => ({ ...p, [key]: v }))}
                                                    randomizersData={preloadedRandomizersData}
                                                    imageLayers={imageLayerOptions}
                                                    shapeLayers={shapesLayerOptions}
                                                    moduleName={`Color Fill ${label}`}
                                                />
                                            </div>
                                        )}
                                        {isTransparent && (
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flex: 1 }}>
                                                <div style={{ width: '1.1rem', height: '1.1rem', flexShrink: 0, border: '1px solid #ccc', borderRadius: 3, ...CHECKERBOARD_STYLE }} />
                                                <span style={{ fontSize: '0.72rem', color: '#555' }}>{label}: None</span>
                                            </div>
                                        )}
                                        <GlassButton size="sm" variant={isTransparent ? 'primary' : 'outline-secondary'}
                                            style={{ padding: '0 5px', fontSize: '0.6rem', flexShrink: 0 }}
                                            onClick={() => setColorFillConfig(p => ({ ...p, [key]: isTransparent ? '#000000' : 'transparent' }))}>
                                            {isTransparent ? 'Set Color' : 'None'}
                                        </GlassButton>
                                    </div>
                                );
                            })}
                            <div style={{ fontSize: '0.62rem', color: '#888', marginTop: '2px' }}>
                                Click a shape (on canvas or in shapes list) to paint it. None = transparent. Dynamic
                                resolves the channel once per click (grouped shapes' Fill instead stays
                                live via the shape's own color rule).
                            </div>
                        </div>
                    </FloatingPanel>,
                    document.body,
                )}
            </div>

            {/* Split Path = Substract + Vector Path; Join Path = Auto-merge below while Vector Path is
                active (see `joinPathActive` in P_Shapes.tsx, useJoinPathTool.ts). Auto-merge is
                dimmed, not disabled, when inapplicable, and mutually exclusive with Substract
                (see P_Shapes.tsx's mutual-exclusion effect). */}
            <Tip side="bottom" content={<>
                {vectorPathActive ? `Auto-close Vector Paths ${autoMergeOnDraw ? '(on)' : '(off)'}` : `Auto-merge shapes ${autoMergeOnDraw ? '(on)' : '(off)'}`}
                {substractMode ? ' -- disabled while Split is on' : ''}
            </>}>
                <GlassKey id="tool-auto-merge"
                    onClick={() => setAutoMergeOnDraw(!autoMergeOnDraw)}
                    active={autoMergeOnDraw}
                    style={{ opacity: (isDrawToolActive && !substractMode) ? 1 : 0.35 }}>
                    <svg viewBox="0 0 16 16" width="1em" height="1em" style={{ display: 'inline-block' }}>
                        <circle cx="6" cy="8" r="5" fill="none" stroke="currentColor" strokeWidth="1.2" />
                        <circle cx="10" cy="8" r="5" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.2" />
                    </svg>
                </GlassKey>
            </Tip>

            {/* Pattern Draw: while on (with a cell chosen in its panel), what you draw is folded into the cell so it tiles seamlessly. */}
            <Tip side="bottom" content={<TipText title={patternDrawActive ? 'Pattern draw (on)' : 'Pattern draw'}>Draw a seamless repeating pattern: choose a cell, and strokes that leave it re-enter on the opposite side.</TipText>}>
                <GlassKey id="tool-pattern-draw" data-testid="tool-pattern-draw" active={patternDrawActive}
                    onClick={() => {
                        const st = useEditorStore.getState();
                        if (st.patternDraw.active) {
                            st.setPatternDraw({ active: false });
                            const open = Object.values(st.panels).find(p => p.kind === 'pattern-draw');
                            if (open) st.closePanel(open.id);
                        } else {
                            st.setPatternDraw({ active: true });
                            st.openOrFocusPanel('pattern-draw', { title: 'Pattern Draw', defaultBounds: { x: Math.max(20, window.innerWidth - 300), y: 110, width: 270, height: 260 }, neverRestoreMinimized: true });
                        }
                    }}>
                    <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
                        <rect x="3" y="3" width="4" height="4" fill="currentColor" fillOpacity="0.3" stroke="currentColor" strokeWidth="0.7" />
                        <path d="M1 3V1H3M7 1H9V3M9 7V9H7M3 9H1V7" fill="none" stroke="currentColor" strokeWidth="0.6" opacity="0.55" />
                        <path d="M5 3.4V6.6M3.4 5H6.6" stroke="currentColor" strokeWidth="0.6" opacity="0.8" />
                    </svg>
                </GlassKey>
            </Tip>

            <Tip side="bottom" content={<>Drawing mode: {globalDragMode ? 'Drag' : 'Click'} (click to switch)</>}>
                <GlassKey id="tool-drag-click-mode"
                    onClick={() => setGlobalDragMode(!globalDragMode)}
                    active={!globalDragMode}
                    passive={!(isDrawToolActive || selectionToolActive)}>
                    {/* <RxDrawingPin /> */}
                    {/* <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
                        <path d="M1 3.3H9M1 6.6H9M3.3 1V9M6.6 1V9" stroke="currentColor" strokeWidth="0.6" opacity="0.5" />
                        <circle cx="3.3" cy="3.3" r="1" fill="currentColor" />
                    </svg> */}
                    <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
                        <path d="M1.5 8L3.5 2L6.5 6.5L8.5 1.5" fill="none" stroke="currentColor" strokeWidth="0.6" strokeLinecap="round" strokeLinejoin="round" />
                        <circle cx="1.5" cy="8" r="0.8" fill="currentColor" />
                        <circle cx="3.5" cy="2" r="0.8" fill="currentColor" />
                        <circle cx="6.5" cy="6.5" r="0.8" fill="currentColor" />
                        <circle cx="8.5" cy="1.5" r="0.8" fill="currentColor" />
                    </svg>


                </GlassKey>
            </Tip>

            {/* Snap to Grid: spacing is in SVG world units. Snapping lives in snapToGrid.ts; bbox
                corner/edge resize is NOT covered (separate rAF-throttled path in useTransformHandles.ts). */}
            <Tip side="bottom" content={<>Snap to Grid {snapToGrid ? `(${snapToGridSpacing} units)` : '(off)'}</>}>
                <GlassKey id="tool-snap-to-grid"
                    onClick={() => setSnapToGrid(!snapToGrid)}
                    active={snapToGrid}>
                    <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
                        <path d="M1 3.3H9M1 6.6H9M3.3 1V9M6.6 1V9" stroke="currentColor" strokeWidth="0.6" opacity="0.5" />
                        <circle cx="3.3" cy="3.3" r="1" fill="currentColor" />
                    </svg>
                </GlassKey>
            </Tip>
            {/* TODO this button group should be displayed but as non active */}
            {snapToGrid && (
                <div style={{ display: "flex", alignItems: "center", border: "1px solid var(--glass-form-border)", borderRadius: "4px", overflow: "hidden" }}>
                    <button type="button" className="glass-icon-btn" title="Smaller spacing (1-2-5 steps)"
                        data-testid="tool-snap-to-grid-spacing-down"
                        onClick={() => setSnapToGridSpacing(nextGridSpacing(snapToGridSpacing, -1))}
                        style={{ width: '1.2rem', height: '1.6rem', fontSize: '0.85rem' }}>
                        −
                    </button>
                    <GlassInput size="sm" type="number" min={0.01} step="any"
                        value={snapToGridSpacing}
                        onChange={e => setSnapToGridSpacing(Math.max(0.01, Number(e.target.value) || 0.01))}
                        title="Grid spacing (SVG units)"
                        data-testid="tool-snap-to-grid-spacing"
                        style={{ width: '3.6rem', fontSize: '0.78rem', border: 'none', textAlign: 'center' }} />
                    <button type="button" className="glass-icon-btn" title="Larger spacing (1-2-5 steps)"
                        data-testid="tool-snap-to-grid-spacing-up"
                        onClick={() => setSnapToGridSpacing(nextGridSpacing(snapToGridSpacing, 1))}
                        style={{ width: '1.2rem', height: '1.6rem', fontSize: '0.85rem' }}>
                        +
                    </button>
                </div>
            )}
            {/* Snap-to-grid origin flyout. */}
            {snapToGrid && (
                <div ref={snapOriginWrapperRef} style={{ position: 'relative' }}>
                    <button type="button" className="glass-icon-btn" onClick={() => setSnapOriginMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                    {snapOriginMenuOpen && (
                        <div style={{ ...headerDropdownStyle, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <span style={{ fontSize: '0.72rem', fontWeight: 'bold' }}>Snap Grid Origin</span>
                            <div style={{ display: "flex", gap: "0.25rem" }}>
                                <GlassInput size="sm" type="number" step="any" value={snapToGridOrigin.x}
                                    onChange={e => setSnapToGridOrigin({ ...snapToGridOrigin, x: Number(e.target.value) || 0 })}
                                    title="Origin X" style={{ fontSize: '0.72rem' }} />
                                <GlassInput size="sm" type="number" step="any" value={snapToGridOrigin.y}
                                    onChange={e => setSnapToGridOrigin({ ...snapToGridOrigin, y: Number(e.target.value) || 0 })}
                                    title="Origin Y" style={{ fontSize: '0.72rem' }} />
                            </div>
                            <GlassButton size="sm" variant="outline-secondary" style={{ fontSize: '0.7rem' }}
                                onClick={() => {
                                    setSnapOriginMenuOpen(false);
                                    onStartAnchorPick((x, y) => setSnapToGridOrigin({ x, y }));
                                }}>
                                Pick on Canvas
                            </GlassButton>
                            <GlassButton size="sm" variant="link" style={{ fontSize: '0.68rem', padding: 0 }}
                                onClick={() => setSnapToGridOrigin({ x: 0, y: 0 })}>
                                Reset to (0, 0)
                            </GlassButton>
                        </div>
                    )}
                </div>
            )}

            <div className="ui-vr" />

            {/* Combination quick-access; disabled below 2 selected shapes (doesn't force-close an open panel). */}
            <div style={{ display: 'flex' }}>
                <Tip side="bottom" content={<>Open shape combination panel</>}>
                    <GlassKey id="tool-combination-group"
                        disabled={!combinationEnabled}
                        onClick={() => { if (combinationEnabled) onOpenCombinationPanel(); }}
                        // onClick={() => runQuickCombination('group')} disabled={!combinationEnabled}
                        group="first-h">
                        <FaObjectGroup />
                    </GlassKey>
                </Tip>
                {/* <Tip side="bottom" content={<>Union{!combinationEnabled ? ' (select 2+ shapes)' : ''}</>}>
                    <GlassKey id="tool-combination-union"
                        onClick={() => runQuickCombination('union')} disabled={!combinationEnabled}
                        group="middle-h">
                        <MdOutlineJoinFull />
                    </GlassKey>
                </Tip>
                <Tip side="bottom" content={<>Intersection{!combinationEnabled ? ' (select 2+ shapes)' : ''}</>}>
                    <GlassKey id="tool-combination-intersection"
                        onClick={() => runQuickCombination('intersection')} disabled={!combinationEnabled}
                        group="last-h">
                        <MdJoinInner />
                    </GlassKey>
                </Tip>
                <Tip side="bottom" content={<>Combination Tools{!combinationEnabled ? ' (select 2+ shapes)' : ' (open full panel -- includes Difference)'}</>}>
                    <button id="tool-combination-open-panel" data-testid="tool-combination-open-panel"
                        onClick={() => { if (combinationEnabled) onOpenCombinationPanel(); }}
                        style={{ ...arrowBtnStyle, width: '1rem', opacity: combinationEnabled ? 1 : 0.35, pointerEvents: combinationEnabled ? 'auto' : 'none' }}>
                        ▾
                    </button>
                </Tip> */}
                {onUngroup && (
                    <Tip side="bottom" content={<>Ungroup{!canUngroupTarget ? ' (select 1 grouped/multi-part shape)' : ''}</>}>
                        <GlassKey id="tool-combination-ungroup"
                            onClick={() => { if (canUngroupTarget && ungroupTargetId) onUngroup(ungroupTargetId); }}
                            disabled={!canUngroupTarget}
                            group="last-h"
                            >
                            <FaObjectUngroup />
                        </GlassKey>
                    </Tip>
                )}
            </div>
            </>}
        </div>
    );
}

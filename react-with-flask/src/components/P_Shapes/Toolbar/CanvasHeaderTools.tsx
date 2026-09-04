import { useRef, useState } from 'react';
import { OverlayTrigger, Tooltip, Button, Form } from 'react-bootstrap';
import { MdAdd, MdRemove, MdOutlineAutoDelete, MdFormatColorFill, MdCallSplit } from 'react-icons/md';
import { FaPaintBrush, FaUndo, FaRedo } from 'react-icons/fa';
import { RxDrawingPin } from 'react-icons/rx';
import { TbGeometry } from 'react-icons/tb';
import { GroupColorBindingRow } from '../ParamValueEditors/GroupColorRuleSection';
import type { ColorFillConfig } from './useColorFillApply';
import { DUMB_SHAPE_KINDS, type EraserMode, menuItemStyle } from './ShapeToolbar';
import { useCloseOnOutsideClick } from '../../../hooks/useCloseOnOutsideClick';
import { useEditorStore } from '../../../stores/editorStore';
import type { RandomizersData } from '../../../parameterHelpers';
import type { LayerOption } from '../../../reactiveHelpers';

interface CanvasHeaderToolsProps {
    shapeType: string;
    setShapeType: (t: string) => void;
    splitPathMode: boolean;
    setSplitPathMode: (v: boolean) => void;
    splitPathSnapToVertices: boolean;
    setSplitPathSnapToVertices: (v: boolean) => void;
    vectorPathTool: 'draw-vector-path' | 'vector-path';
    substractMode: boolean;
    setSubstractMode: (v: boolean) => void;
    eraserMode: EraserMode;
    setEraserMode: (m: EraserMode) => void;
    vertexRemovalRadius: number;
    setVertexRemovalRadius: (r: number) => void;
    autoMergeOnDraw: boolean;
    setAutoMergeOnDraw: (v: boolean) => void;
    colorFillConfig: ColorFillConfig;
    setColorFillConfig: React.Dispatch<React.SetStateAction<ColorFillConfig>>;
    preloadedRandomizersData?: RandomizersData;
    imageLayerOptions?: LayerOption[];
    shapesLayerOptions?: LayerOption[];
    /** ROADMAP ("also move undo and redo buttons to the header"): moved out of ShapeFooter.tsx
     *  alongside the rest of this component's controls. */
    canUndo: boolean;
    canRedo: boolean;
    onUndo: React.MouseEventHandler;
    onRedo: React.MouseEventHandler;
    undoLabel?: string;
    redoLabel?: string;
    /** Image-mode hides every shape-drawing-specific control below (Snap to Grid, Add/Substract/
     *  Erase, Auto-merge, Drag/Click-mode, Color Fill) -- Undo/Redo stay visible either way. */
    isImageMode?: boolean;
    /** ROADMAP ("the snap to grid shall get an arrow like the other tools and there you can
     *  specify the anchor coordinate"): click-to-pick-a-point-on-canvas, same mechanism the
     *  Transform panel's custom-rotation-center picker already uses (`hooks/useCanvasPointPick.ts`). */
    onStartAnchorPick: (callback: (x: number, y: number) => void) => void;
}

const segBtnStyle = (active: boolean, activeColor: string, disabled: boolean): React.CSSProperties => ({
    width: '1.6rem', height: '1.6rem', border: 'none', padding: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.9rem',
    color: active ? activeColor : '#888',
    background: active ? `${activeColor}20` : 'transparent',
    opacity: disabled ? 0.35 : 1, pointerEvents: disabled ? 'none' : 'auto',
});

// ROADMAP ("the nudge buttons of snap to grid shall change not by 1 unit but ... relative to the
// size of the value ... 0.1-0.2-0.5-1-2-5-10-20-50-100-200-500..."): the classic engineering
// "1-2-5 staircase" (each decade contributes exactly 3 steps -- 1x/2x/5x that decade's power of
// ten), precomputed as a flat sorted table across the whole practical spacing range rather than
// derived per-call -- simpler and unambiguous at the awkward decade-boundary cases (going up from
// 5 to 10, down from 1 to 0.5) than reconstructing the sequence from `value`'s own mantissa/
// exponent every click.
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
    width: '0.7rem', height: '1.6rem', border: 'none', background: 'none', padding: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: '0.6rem', color: '#888', cursor: 'pointer', borderRadius: '4px',
};

const headerDropdownStyle: React.CSSProperties = {
    position: 'absolute', top: '100%', left: 0, marginTop: '2px', zIndex: 1000,
    background: 'white', border: '1px solid #ccc', borderRadius: '4px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.15)', padding: '8px', minWidth: '160px',
};

/** ROADMAP ("move the add/substract/erase/auto-merge and drawing-mode tools and color fill tool
 *  from toolbar to header, in horizontal layout"): the same controls that used to live stacked in
 *  the narrow vertical `ShapeToolbar.tsx` column, rebuilt as a horizontal row for the canvas-area
 *  header bar (the "Drawing Area" strip in `P_Shapes.tsx`, NOT the global site navbar -- confirmed
 *  scope). Behavior is unchanged from the toolbar versions -- same state, same handlers, same
 *  `data-testid`s -- only the layout (row instead of column) and popover anchoring (opens
 *  downward from the header instead of rightward from a toolbar column) differ. */
export default function CanvasHeaderTools({
    shapeType, setShapeType, splitPathMode, setSplitPathMode,
    splitPathSnapToVertices, setSplitPathSnapToVertices, vectorPathTool,
    substractMode, setSubstractMode,
    eraserMode, setEraserMode, vertexRemovalRadius, setVertexRemovalRadius,
    autoMergeOnDraw, setAutoMergeOnDraw,
    colorFillConfig, setColorFillConfig,
    preloadedRandomizersData, imageLayerOptions, shapesLayerOptions,
    canUndo, canRedo, onUndo, onRedo, undoLabel, redoLabel,
    isImageMode = false, onStartAnchorPick,
}: CanvasHeaderToolsProps) {
    // ROADMAP ("continue refactoring P_Shapes... a lot of prop-drilling instead of relying on
    // Zustand"): was prop-drilled from P_Shapes.tsx; now store-backed (see editorStore.ts's
    // ToolSlice) since ShapeToolbar.tsx needs the exact same value and the two are siblings, not
    // a parent-child pair.
    const globalDragMode = useEditorStore(s => s.globalDragMode);
    const setGlobalDragMode = useEditorStore(s => s.setGlobalDragMode);
    const [eraseMenuOpen, setEraseMenuOpen] = useState(false);
    const [colorFillMenuOpen, setColorFillMenuOpen] = useState(false);
    const [snapOriginMenuOpen, setSnapOriginMenuOpen] = useState(false);
    const [splitPathMenuOpen, setSplitPathMenuOpen] = useState(false);
    const snapOriginWrapperRef = useRef<HTMLDivElement>(null);
    const splitPathWrapperRef = useRef<HTMLDivElement>(null);
    const eraseWrapperRef = useRef<HTMLDivElement>(null);
    const colorFillWrapperRef = useRef<HTMLDivElement>(null);
    useCloseOnOutsideClick(eraseMenuOpen, eraseWrapperRef, () => setEraseMenuOpen(false));
    useCloseOnOutsideClick(colorFillMenuOpen, colorFillWrapperRef, () => setColorFillMenuOpen(false));
    useCloseOnOutsideClick(snapOriginMenuOpen, snapOriginWrapperRef, () => setSnapOriginMenuOpen(false));
    useCloseOnOutsideClick(splitPathMenuOpen, splitPathWrapperRef, () => setSplitPathMenuOpen(false));

    // ROADMAP ("add a snap to grid mode ... the button for it should be on the header aswell"):
    // global store state (editorStore.ts's ViewSlice) -- read directly, same pattern ZoomInputUI
    // already uses for zoom itself.
    const snapToGrid = useEditorStore(s => s.snapToGrid);
    const setSnapToGrid = useEditorStore(s => s.setSnapToGrid);
    const snapToGridSpacing = useEditorStore(s => s.snapToGridSpacing);
    const setSnapToGridSpacing = useEditorStore(s => s.setSnapToGridSpacing);
    const snapToGridOrigin = useEditorStore(s => s.snapToGridOrigin);
    const setSnapToGridOrigin = useEditorStore(s => s.setSnapToGridOrigin);

    const outlineActive = shapeType === 'freehand' || shapeType === 'click-poly';
    const brushActive = shapeType === 'draw-brush' || shapeType === 'click-brush';
    const vectorPathActive = (shapeType === 'vector-path' || shapeType === 'draw-vector-path') && !splitPathMode;
    const splitPathActive = (shapeType === 'vector-path' || shapeType === 'draw-vector-path') && splitPathMode;
    const dumbActive = (DUMB_SHAPE_KINDS as readonly string[]).includes(shapeType);
    const isDrawToolActive = outlineActive || brushActive || vectorPathActive || splitPathActive || dumbActive;
    const colorFillActive = shapeType === 'color-fill';
    const colorFillStickyMode = useEditorStore(s => s.colorFillStickyMode);
    const setColorFillStickyMode = useEditorStore(s => s.setColorFillStickyMode);

    return (
        <div className="d-flex align-items-center gap-2">
            <OverlayTrigger placement="bottom" overlay={<Tooltip>{canUndo && undoLabel ? `Undo: ${undoLabel}` : 'Undo'}</Tooltip>}>
                <Button variant="outline-secondary" size="sm" onClick={onUndo} disabled={!canUndo}><FaUndo /></Button>
            </OverlayTrigger>
            <OverlayTrigger placement="bottom" overlay={<Tooltip>{canRedo && redoLabel ? `Redo: ${redoLabel}` : 'Redo'}</Tooltip>}>
                <Button variant="outline-secondary" size="sm" onClick={onRedo} disabled={!canRedo}><FaRedo /></Button>
            </OverlayTrigger>

            {!isImageMode && <div className="vr" />}

            {!isImageMode && <>
            {/* Add / Substract / Erase -- see ShapeToolbar.tsx's original comment for the full
                reasoning (grouped since all three describe what a draw/click gesture does to
                existing geometry; Erase is its own tool switch, not gated by isDrawToolActive). */}
            <div style={{ display: 'flex', border: '1px solid #dee2e6', borderRadius: '4px', overflow: 'hidden' }}>
                <OverlayTrigger placement="bottom" overlay={<Tooltip>Add</Tooltip>}>
                    <button id="tool-mode-add" data-testid="tool-mode-add"
                        onClick={() => { if (!isDrawToolActive) return; setSubstractMode(false); if (shapeType === 'eraser') setShapeType('freehand'); }}
                        style={segBtnStyle(!substractMode && shapeType !== 'eraser', '#28a745', !isDrawToolActive)}>
                        <MdAdd />
                    </button>
                </OverlayTrigger>
                <OverlayTrigger placement="bottom" overlay={<Tooltip>Substract</Tooltip>}>
                    <button id="tool-mode-substract" data-testid="tool-mode-substract"
                        onClick={() => { if (!isDrawToolActive) return; setSubstractMode(true); if (shapeType === 'eraser') setShapeType('freehand'); }}
                        style={{ ...segBtnStyle(substractMode && shapeType !== 'eraser', '#dc3545', !isDrawToolActive), borderLeft: '1px solid #dee2e6' }}>
                        <MdRemove />
                    </button>
                </OverlayTrigger>
                <div ref={eraseWrapperRef} style={{ position: 'relative' }}>
                    <OverlayTrigger placement="bottom" overlay={<Tooltip>Erase ({eraserMode === 'shapes' ? 'Shapes' : 'Vertices'})</Tooltip>}>
                        <button id="tool-eraser" data-testid="tool-eraser"
                            onClick={() => setShapeType('eraser')}
                            onContextMenu={e => { e.preventDefault(); setEraseMenuOpen(v => !v); }}
                            style={{ ...segBtnStyle(shapeType === 'eraser', '#0d6efd', false), borderLeft: '1px solid #dee2e6' }}>
                            <MdOutlineAutoDelete />
                        </button>
                    </OverlayTrigger>
                    {/* Erase sub-controls -- shown on right-click (like the vertical toolbar's
                        split-button flyouts) OR automatically whenever Erase is active, so the
                        radius stays reachable while it matters. */}
                    {(eraseMenuOpen || shapeType === 'eraser') && (
                        <div style={{ ...headerDropdownStyle, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <span style={{ fontSize: '0.72rem', fontWeight: 'bold' }}>Erase</span>
                            <div style={{ display: 'flex', border: '1px solid #dee2e6', borderRadius: '3px', overflow: 'hidden' }}>
                                {([
                                    { mode: 'shapes' as const, label: 'Shapes' },
                                    { mode: 'vertices' as const, label: 'Vertices' },
                                ]).map(({ mode, label }) => (
                                    <button key={mode} data-testid={`tool-eraser-mode-${mode}`}
                                        onClick={() => setEraserMode(mode)}
                                        style={{
                                            flex: 1, border: 'none', padding: '3px 0', fontSize: '0.72rem', cursor: 'pointer',
                                            background: eraserMode === mode ? '#0d6efd' : '#fff',
                                            color: eraserMode === mode ? '#fff' : '#555',
                                        }}>
                                        {label}
                                    </button>
                                ))}
                            </div>
                            {eraserMode === 'vertices' && (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                    <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Radius</label>
                                    <input type="range" min="5" max="100" value={vertexRemovalRadius}
                                        id="tool-eraser-radius" data-testid="tool-eraser-radius"
                                        onChange={e => setVertexRemovalRadius(Number(e.target.value))}
                                        style={{ width: '100%' }} />
                                    <div style={{ fontSize: '0.72rem', textAlign: 'center' }}>{vertexRemovalRadius}px</div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {/* Split Path -- ROADMAP: "the Split Path tool shall be moved to the right of the
                erase tool in the header" (was in the vertical ShapeToolbar, right after Vector
                Path). Originally required Vector Path to already be active before Split Path could
                be clicked (a real gate, not just visual); per a direct follow-up ("Split Path
                shall become selectable also when you don't have the vector path tool active --
                clicking it automatically activates it"), that gate is gone -- one click always
                both switches to Vector Path's own drawing interaction AND turns splitPathMode on,
                regardless of what tool was active before. Selecting any other tool turns it back
                off (see the shapeType-driven reset effect in P_Shapes.tsx). */}
            {/* ROADMAP ("split path precise path vs snap to nearest vertices shall be in an arrow
                group"): the main button always toggles Split Path itself; its snap-mode is now a
                separate arrow-opened flyout (same convention as Snap to Grid's origin picker just
                above) instead of a second, always-visible icon button living right next to it. */}
            <div ref={splitPathWrapperRef} style={{ position: 'relative', display: 'flex' }}>
                <OverlayTrigger placement="bottom" overlay={<Tooltip>{`Split Path${splitPathMode ? ' (on)' : ''}`}</Tooltip>}>
                    <button id="tool-split-path" data-testid="tool-split-path"
                        onClick={() => { setSplitPathMode(true); setShapeType(vectorPathTool); }}
                        style={segBtnStyle(splitPathActive, '#0d6efd', false)}>
                        <MdCallSplit />
                    </button>
                </OverlayTrigger>
                {splitPathMode && (
                    <button type="button" onClick={() => setSplitPathMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                )}
                {splitPathMenuOpen && (
                    <div style={{ ...headerDropdownStyle, display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '180px' }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 'bold' }}>Split Path Mode</span>
                        {/* Precise (default): inserts a new vertex exactly at the cut.
                            Snap-to-vertices: drops the segment between the nearest existing vertex
                            on either side instead, no new vertices added. */}
                        <button type="button" data-testid="tool-split-path-mode-precise"
                            onClick={() => { setSplitPathSnapToVertices(false); setSplitPathMenuOpen(false); }}
                            style={menuItemStyle(!splitPathSnapToVertices)}>
                            <TbGeometry style={{ visibility: 'hidden' }} /> Precise cut (inserts a new vertex)
                        </button>
                        <button type="button" data-testid="tool-split-path-mode-snap"
                            onClick={() => { setSplitPathSnapToVertices(true); setSplitPathMenuOpen(false); }}
                            style={menuItemStyle(splitPathSnapToVertices)}>
                            <TbGeometry /> Snap to nearest vertices (no new vertices)
                        </button>
                    </div>
                )}
            </div>

            {/* Auto-merge toggle -- see ShapeToolbar.tsx's original comment. */}
            <OverlayTrigger placement="bottom" overlay={<Tooltip>Auto-merge shapes {autoMergeOnDraw ? '(on)' : '(off)'}</Tooltip>}>
                <button id="tool-auto-merge" data-testid="tool-auto-merge"
                    onClick={() => { if (isDrawToolActive) setAutoMergeOnDraw(!autoMergeOnDraw); }}
                    style={{
                        width: '1.6rem', height: '1.6rem', border: 'none', borderRadius: '4px', padding: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1rem',
                        color: autoMergeOnDraw ? '#0d6efd' : '#555',
                        background: autoMergeOnDraw ? 'rgba(13,110,253,0.12)' : 'transparent',
                        opacity: isDrawToolActive ? 1 : 0.35, pointerEvents: isDrawToolActive ? 'auto' : 'none',
                    }}>
                    <svg viewBox="0 0 16 16" width="1em" height="1em" style={{ display: 'inline-block' }}>
                        <circle cx="6" cy="8" r="5" fill="none" stroke="currentColor" strokeWidth="1.2" />
                        <circle cx="10" cy="8" r="5" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.2" />
                    </svg>
                </button>
            </OverlayTrigger>

            {/* Global Drag/Click-mode toggle -- see ShapeToolbar.tsx's original comment. */}
            <OverlayTrigger placement="bottom" overlay={<Tooltip>Drawing mode: {globalDragMode ? 'Drag' : 'Click'} (click to switch)</Tooltip>}>
                <button id="tool-drag-click-mode" data-testid="tool-drag-click-mode"
                    onClick={() => { if (isDrawToolActive) setGlobalDragMode(!globalDragMode); }}
                    style={{
                        width: '1.6rem', height: '1.6rem', border: 'none', borderRadius: '4px', padding: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1rem',
                        color: '#0d6efd', background: 'rgba(13,110,253,0.12)',
                        opacity: isDrawToolActive ? 1 : 0.35, pointerEvents: isDrawToolActive ? 'auto' : 'none',
                    }}>
                    {globalDragMode ? <FaPaintBrush /> : <RxDrawingPin />}
                </button>
            </OverlayTrigger>

            {/* Snap to Grid -- ROADMAP ("positioned between click-selection/drag-mode-toggle and
                color fill"): spacing is a free-typed number ("any spacing level"), in the same SVG
                world-unit space shapes are drawn in so it stays meaningful across zoom. Actual
                snapping happens in snapToGrid.ts, consulted from each drawing/editing hook's own
                point-capture (dumb shapes, outline/vector-path, brush, vertex/body drag) -- bbox
                corner/edge resize is NOT covered yet (see useTransformHandles.ts's own comment on
                its separate, rAF-throttled coordinate path). */}
            <OverlayTrigger placement="bottom" overlay={<Tooltip>Snap to Grid {snapToGrid ? `(${snapToGridSpacing} units)` : '(off)'}</Tooltip>}>
                <button id="tool-snap-to-grid" data-testid="tool-snap-to-grid"
                    onClick={() => setSnapToGrid(!snapToGrid)}
                    style={{
                        width: '1.6rem', height: '1.6rem', border: 'none', borderRadius: '4px', padding: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1rem',
                        color: snapToGrid ? '#0d6efd' : '#555',
                        background: snapToGrid ? 'rgba(13,110,253,0.12)' : 'transparent',
                    }}>
                    <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
                        <path d="M1 3.3H9M1 6.6H9M3.3 1V9M6.6 1V9" stroke="currentColor" strokeWidth="0.6" opacity="0.5" />
                        <circle cx="3.3" cy="3.3" r="1" fill="currentColor" />
                    </svg>
                </button>
            </OverlayTrigger>
            {snapToGrid && (
                <div className="d-flex align-items-center" style={{ border: '1px solid #dee2e6', borderRadius: '4px', overflow: 'hidden' }}>
                    <button type="button" title="Smaller spacing (1-2-5 steps)"
                        data-testid="tool-snap-to-grid-spacing-down"
                        onClick={() => setSnapToGridSpacing(nextGridSpacing(snapToGridSpacing, -1))}
                        style={{ width: '1.2rem', height: '1.6rem', border: 'none', background: 'transparent', fontSize: '0.85rem', color: '#555', cursor: 'pointer' }}>
                        −
                    </button>
                    <Form.Control size="sm" type="number" min={0.01} step="any"
                        value={snapToGridSpacing}
                        onChange={e => setSnapToGridSpacing(Math.max(0.01, Number(e.target.value) || 0.01))}
                        title="Grid spacing (SVG units)"
                        data-testid="tool-snap-to-grid-spacing"
                        style={{ width: '3.6rem', fontSize: '0.78rem', border: 'none', textAlign: 'center' }} />
                    <button type="button" title="Larger spacing (1-2-5 steps)"
                        data-testid="tool-snap-to-grid-spacing-up"
                        onClick={() => setSnapToGridSpacing(nextGridSpacing(snapToGridSpacing, 1))}
                        style={{ width: '1.2rem', height: '1.6rem', border: 'none', background: 'transparent', fontSize: '0.85rem', color: '#555', cursor: 'pointer' }}>
                        +
                    </button>
                </div>
            )}
            {/* Snap-to-grid origin -- ROADMAP ("the snap to grid shall get an arrow like the
                other tools and there you can specify the anchor coordinate (origin of the
                snap-to-grid grid)"). Same arrow-opens-a-flyout convention as the toolbar's other
                split buttons; "Pick on Canvas" reuses the exact same click-to-pick mechanism the
                Transform panel's custom-rotation-center picker already uses. */}
            {snapToGrid && (
                <div ref={snapOriginWrapperRef} style={{ position: 'relative' }}>
                    <button type="button" onClick={() => setSnapOriginMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                    {snapOriginMenuOpen && (
                        <div style={{ ...headerDropdownStyle, display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <span style={{ fontSize: '0.72rem', fontWeight: 'bold' }}>Snap Grid Origin</span>
                            <div className="d-flex gap-1">
                                <Form.Control size="sm" type="number" step="any" value={snapToGridOrigin.x}
                                    onChange={e => setSnapToGridOrigin({ ...snapToGridOrigin, x: Number(e.target.value) || 0 })}
                                    title="Origin X" style={{ fontSize: '0.72rem' }} />
                                <Form.Control size="sm" type="number" step="any" value={snapToGridOrigin.y}
                                    onChange={e => setSnapToGridOrigin({ ...snapToGridOrigin, y: Number(e.target.value) || 0 })}
                                    title="Origin Y" style={{ fontSize: '0.72rem' }} />
                            </div>
                            <Button size="sm" variant="outline-secondary" style={{ fontSize: '0.7rem' }}
                                onClick={() => {
                                    setSnapOriginMenuOpen(false);
                                    onStartAnchorPick((x, y) => setSnapToGridOrigin({ x, y }));
                                }}>
                                Pick on Canvas
                            </Button>
                            <Button size="sm" variant="link" style={{ fontSize: '0.68rem', padding: 0 }}
                                onClick={() => setSnapToGridOrigin({ x: 0, y: 0 })}>
                                Reset to (0, 0)
                            </Button>
                        </div>
                    )}
                </div>
            )}

            <div className="vr" />

            {/* Color Fill tool -- see ShapeToolbar.tsx's original comment.
                ROADMAP ("the color fill tool shall be reused... any drawing tool and shape
                insertion shall receive the color fill while that toggle is on"): dual-purpose
                button -- a left click now TOGGLES `colorFillStickyMode` (persists across tool
                switches, applied to every newly created shape in `useCreateShapes.ts`), also
                turning the Color Fill TOOL on when switching sticky mode ON (so click-to-paint an
                existing shape keeps working the same as before). Highlighted whenever EITHER the
                tool is active OR sticky mode is on. */}
            <div ref={colorFillWrapperRef} style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <OverlayTrigger placement="bottom" overlay={<Tooltip>{colorFillStickyMode ? 'Color Fill (applies to new shapes -- click to turn off)' : 'Color Fill'}</Tooltip>}>
                    <Button variant="link" onClick={() => {
                        const next = !colorFillStickyMode;
                        setColorFillStickyMode(next);
                        if (next) setShapeType('color-fill');
                    }}
                        onContextMenu={e => { e.preventDefault(); setColorFillMenuOpen(v => !v); }}
                        id="tool-color-fill" data-testid="tool-color-fill" style={{
                            width: '1.6rem', height: '1.6rem', padding: 0, textDecoration: 'none',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1rem',
                            color: (colorFillActive || colorFillStickyMode) ? '#0d6efd' : '#555',
                            background: (colorFillActive || colorFillStickyMode) ? 'rgba(13,110,253,0.12)' : 'transparent',
                            borderRadius: '4px',
                        }}>
                        <MdFormatColorFill />
                    </Button>
                </OverlayTrigger>
                {colorFillMenuOpen && (
                    <div style={{ ...headerDropdownStyle, width: '15rem' }}>
                        {([
                            { key: 'color' as const, label: 'Fill' },
                            { key: 'edgecolor' as const, label: 'Border' },
                        ]).map(({ key, label }) => {
                            const val = colorFillConfig[key];
                            const isTransparent = val === 'transparent';
                            return (
                                <div key={key} className="d-flex align-items-center gap-1 mb-1">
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
                                        <span style={{ fontSize: '0.72rem', color: '#555', flex: 1 }}>{label}: None</span>
                                    )}
                                    <Button size="sm" variant={isTransparent ? 'secondary' : 'outline-secondary'}
                                        style={{ padding: '0 5px', fontSize: '0.6rem', flexShrink: 0 }}
                                        onClick={() => setColorFillConfig(p => ({ ...p, [key]: isTransparent ? '#000000' : 'transparent' }))}>
                                        {isTransparent ? 'Set Color' : 'None'}
                                    </Button>
                                </div>
                            );
                        })}
                        <div style={{ fontSize: '0.62rem', color: '#888', marginTop: '2px' }}>
                            Click a shape (canvas or list) to paint it. None = transparent. Dynamic
                            resolves the channel once per click (grouped shapes' Fill instead stays
                            live via the shape's own color rule).
                        </div>
                    </div>
                )}
            </div>
            </>}
        </div>
    );
}

import React from 'react';
import { Button, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { MdOutlineRectangle, MdOutlineSquare, MdPanTool, MdOutlineTabUnselected, MdAdd, MdRemove, MdPolyline, MdShowChart, MdCallSplit } from 'react-icons/md';
import { FaPen, FaMousePointer, FaPaintBrush } from 'react-icons/fa';
import { TbGeometry } from 'react-icons/tb';
import { RxDrawingPin, RxDrawingPinFilled } from 'react-icons/rx';
import { GiLasso } from 'react-icons/gi';
import { SiJfrogpipelines } from 'react-icons/si';
import { MdOutlineAutoDelete, MdPattern, MdFormatColorFill } from 'react-icons/md';
import { ToolBtn, ToolSep } from './ToolBtn';
import { useEditorStore } from '../../../stores/editorStore';
import type { DumbShapeKind, SelectionMode, SvgPolygon, SelectedShapeEntry, ShapesDict, ShapeStyleOverride } from '../../../types';
import type { LinePenOptions } from '../utils/line-polygon';
import { normalizeShapePoints } from '../utils/line-polygon';
import { JoystickSlider } from '../utils/JoystickSlider';

/** Compact label+slider+value row (ROADMAP: "make the brush tool settings more compact") --
 *  one line instead of label-above/value-below, reused across the brush menu's plain
 *  `<input type=range>` rows (JoystickSlider has its own `inline` prop for the same layout). */
function CompactSliderRow({ label, value, unit = '', displayValue, ...rangeProps }: {
    label: string;
    value: number;
    unit?: string;
    /** Override what's shown next to the slider (e.g. a % readout) when it differs from `value`. */
    displayValue?: string | number;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value'>) {
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0, minWidth: '4.2rem' }}>{label}</label>
            <input type="range" value={value} style={{ flex: 1, width: 'auto' }} {...rangeProps} />
            <span style={{ fontSize: '0.72rem', flexShrink: 0, minWidth: '2.6rem', textAlign: 'right' }}>{displayValue ?? value}{unit}</span>
        </div>
    );
}

const DUMB_SHAPES: { kind: DumbShapeKind; label: string; icon: React.ReactNode }[] = [
    { kind: 'circle',         label: 'Circle',             icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'ellipse',        label: 'Ellipse',            icon: <svg viewBox="0 0 14 10" width="1.4em" height="1em" style={{ display: 'inline-block' }}><ellipse cx="7" cy="5" rx="6" ry="4" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'rectangle',      label: 'Rectangle',          icon: <MdOutlineRectangle /> },
    { kind: 'square',         label: 'Square',             icon: <MdOutlineSquare /> },
    { kind: 'triangle-eq',    label: 'Equi Triangle',  icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 9,9 1,9" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'triangle-right', label: '90° Triangle',   icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="1,1 9,9 1,9" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    // ROADMAP 35: "browsable simple-shapes tool" -- Lozenge added as a distinct, certain
    // construction (diamond touching each bounding-box edge midpoint, following the box's own
    // aspect ratio rather than being forced square). Regular n-gons (pentagon, hexagon, ...) are
    // already reachable via the existing Circle shape's own "n Segments" slider, so not
    // duplicated here as separate catalog entries.
    { kind: 'lozenge',        label: 'Lozenge',            icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 9,5 5,9 1,5" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
];

type LatticeElementType = 'Square' | 'Hexagon' | 'Triangle' | 'Cairo Pentagon' | 'Octa-Square: Octagon' | 'Octa-Square: Square' | '';

const LATTICE_ELEMENTS: { kind: LatticeElementType; label: string; icon: React.ReactNode }[] = [
    { kind: 'Square', label: 'Quadrilateral', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><rect x="1" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/><rect x="5" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/><rect x="1" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/><rect x="5" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/></svg> },
    { kind: 'Hexagon', label: 'Hexagon', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 8,3 8,7 5,9 2,7 2,3" fill="none" stroke="currentColor" strokeWidth="0.6"/></svg> },
    { kind: 'Triangle', label: 'Triangle', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 9,8 1,8" fill="none" stroke="currentColor" strokeWidth="0.6"/></svg> },
    { kind: 'Cairo Pentagon', label: 'Cairo Pentagon', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 8,4 7,8 3,8 2,4" fill="none" stroke="currentColor" strokeWidth="0.6"/></svg> },
    { kind: 'Octa-Square: Octagon', label: 'Octa-Square (Octagon)', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="3,1 7,1 9,3 9,7 7,9 3,9 1,7 1,3" fill="none" stroke="currentColor" strokeWidth="0.6"/></svg> },
    { kind: 'Octa-Square: Square', label: 'Octa-Square (Square)', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><rect x="1" y="1" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="0.6"/></svg> },
];

/** SVG icons for selection modes — dashed rect = selection boundary, filled rect = shape */
const SELECTION_MODE_ICONS: Record<SelectionMode, React.ReactNode> = {
    touched: (
        // Shape (right) partially overlaps selection boundary (left, dashed)
        <svg viewBox="0 0 16 12" width="1.1em" height="0.85em" style={{ display: 'inline-block' }}>
            <rect x="0.5" y="0.5" width="11" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 1.5"/>
            <rect x="7.5" y="2.5" width="8" height="7" rx="1" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1"/>
        </svg>
    ),
    contained: (
        // Shape (inner) fully inside selection boundary (outer, dashed)
        <svg viewBox="0 0 16 12" width="1.1em" height="0.85em" style={{ display: 'inline-block' }}>
            <rect x="0.5" y="0.5" width="15" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 1.5"/>
            <rect x="3.5" y="2.5" width="9" height="7" rx="1" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1"/>
        </svg>
    ),
    majority: (
        // Shape mostly inside selection boundary, small portion sticking out on the right
        <svg viewBox="0 0 16 12" width="1.1em" height="0.85em" style={{ display: 'inline-block' }}>
            <rect x="0.5" y="0.5" width="12" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="2 1.5"/>
            <rect x="2.5" y="2.5" width="13" height="7" rx="1" fill="currentColor" fillOpacity="0.35" stroke="currentColor" strokeWidth="1"/>
        </svg>
    ),
};

export const DUMB_SHAPE_KINDS = ['circle', 'ellipse', 'rectangle', 'square', 'triangle-eq', 'triangle-right', 'lozenge'] as const;

/** Shared inline styles for dropdown menu items */
function menuItemStyle(active: boolean): React.CSSProperties {
    return {
        display: 'flex', alignItems: 'center', gap: '8px',
        width: '100%', padding: '5px 12px', border: 'none',
        background: active ? 'rgba(13,110,253,0.08)' : 'none',
        cursor: 'pointer', fontSize: '0.82rem', textAlign: 'left' as const,
        color: active ? '#0d6efd' : '#333',
    };
}

const dropdownStyle: React.CSSProperties = {
    position: 'absolute', left: '100%', top: 0, zIndex: 1000,
    background: 'white', border: '1px solid #ccc', borderRadius: '4px',
    boxShadow: '0 2px 8px rgba(0,0,0,0.15)', padding: '4px 0', minWidth: '140px',
};

const arrowBtnStyle: React.CSSProperties = {
    width: '0.6rem', height: '2.25rem', border: 'none', background: 'none', padding: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: '0.55rem', color: '#888', cursor: 'pointer', borderRadius: '0 4px 4px 0',
    flexShrink: 0,
};

type OutlineTool = 'freehand' | 'click-poly';
type BrushTool = 'draw-brush' | 'click-brush';
type EraserMode = 'shapes' | 'vertices';

interface ShapeToolbarProps {
    shapeType: string;
    setShapeType: (t: string) => void;
    currentShape: SvgPolygon | null;
    outlineTool: OutlineTool;
    setOutlineTool: (t: OutlineTool) => void;
    brushTool: BrushTool;
    setBrushTool: (t: BrushTool) => void;
    drawingMenuOpen: boolean;
    setDrawingMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    drawingMenuRef: React.RefObject<HTMLDivElement | null>;
    brushMenuOpen: boolean;
    setBrushMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    brushMenuRef: React.RefObject<HTMLDivElement | null>;
    dumbShapeType: DumbShapeKind;
    setDumbShapeType: (k: DumbShapeKind) => void;
    nSegmentsDump: number;
    setnSegmentsDump: (n: number) => void;
    rotationDumb: number;
    setRotationDumb: (n: number) => void;
    dumbShapeMenuOpen: boolean;
    setDumbShapeMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    dumbShapeMenuRef: React.RefObject<HTMLDivElement | null>;
    selectionTool: 'freehand-selection' | 'rectangle-selection' | 'click-only-selection';
    setSelectionTool: (t: 'freehand-selection' | 'rectangle-selection' | 'click-only-selection') => void;
    selectionMode: SelectionMode;
    setSelectionMode: (m: SelectionMode) => void;
    selectionMenuOpen: boolean;
    setSelectionMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    selectionMenuRef: React.RefObject<HTMLDivElement | null>;
    activeTab: string,
    setActiveTab: React.Dispatch<React.SetStateAction<string>>;
    onOpenTextTool: () => void;
    latticeElementType: LatticeElementType;
    setLatticeElementType: React.Dispatch<React.SetStateAction<LatticeElementType>>;
    latticeMenuOpen: boolean;
    setLatticeMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    latticeMenuRef: React.RefObject<HTMLDivElement | null>;
    setSelectedShapeIds: React.Dispatch<React.SetStateAction<SelectedShapeEntry[]>>;
    onEndClickPolygon: React.MouseEventHandler;
    eraserMode: EraserMode;
    setEraserMode: (m: EraserMode) => void;
    vertexRemovalRadius: number;
    setVertexRemovalRadius: (r: number) => void;
    substractMode: boolean;
    setSubstractMode: (v: boolean) => void;
    /** Split Path -- its own dedicated mode (not a variant of Substract): a finalized Vector
     *  Path always splits every shape it crosses via performPathSplit(), regardless of whether
     *  Substract is also toggled on. */
    splitPathMode: boolean;
    setSplitPathMode: (v: boolean) => void;
    /** ROADMAP "Split Path tool: ... two modes": false (default) inserts a new vertex exactly at
     *  the cut; true snaps to the nearest existing vertex on either side instead, dropping the
     *  segment between them without adding new vertices. */
    splitPathSnapToVertices: boolean;
    setSplitPathSnapToVertices: (v: boolean) => void;
    linePenOptions: LinePenOptions;
    setLinePenOptions: (opts: LinePenOptions) => void;
    shapes: ShapesDict;
    autoMergeOnDraw: boolean;
    setAutoMergeOnDraw: (v: boolean) => void;
    /** Single global drag/click-mode toggle for every tool that supports both interaction
     *  styles — replaces the old per-tool (Outline/Line) right-click submenu toggle. */
    globalDragMode: boolean;
    setGlobalDragMode: (v: boolean) => void;
    vectorPathTool: 'draw-vector-path' | 'vector-path';
    /** Color Fill tool (ROADMAP) — the paint currently configured in this tool's own
     *  popover, applied to whatever shape gets clicked next while shapeType === 'color-fill'.
     *  `color`/`edgecolor` may be `'transparent'` (explicit None, distinct from unset/default). */
    colorFillPatch: Partial<ShapeStyleOverride>;
    setColorFillPatch: React.Dispatch<React.SetStateAction<Partial<ShapeStyleOverride>>>;
    colorFillMenuOpen: boolean;
    setColorFillMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    colorFillMenuRef: React.RefObject<HTMLDivElement | null>;
}

export default function ShapeToolbar({
    shapeType, setShapeType,
    currentShape,
    outlineTool, setOutlineTool, brushTool, setBrushTool,
    drawingMenuOpen, setDrawingMenuOpen, drawingMenuRef,
    brushMenuOpen, setBrushMenuOpen, brushMenuRef,
    dumbShapeType, setDumbShapeType,
    nSegmentsDump, setnSegmentsDump,
    rotationDumb, setRotationDumb,
    dumbShapeMenuOpen, setDumbShapeMenuOpen, dumbShapeMenuRef,
    selectionTool, setSelectionTool, selectionMode, setSelectionMode,
    selectionMenuOpen, setSelectionMenuOpen, selectionMenuRef,
    activeTab, setActiveTab,
    onOpenTextTool,
    latticeElementType, setLatticeElementType,
    latticeMenuOpen, setLatticeMenuOpen, latticeMenuRef,
    setSelectedShapeIds,
    onEndClickPolygon,
    eraserMode, setEraserMode,
    vertexRemovalRadius, setVertexRemovalRadius,
    substractMode, setSubstractMode,
    splitPathMode, setSplitPathMode,
    splitPathSnapToVertices, setSplitPathSnapToVertices,
    linePenOptions, setLinePenOptions,
    shapes,
    autoMergeOnDraw, setAutoMergeOnDraw,
    globalDragMode, setGlobalDragMode,
    vectorPathTool,
    colorFillPatch, setColorFillPatch,
    colorFillMenuOpen, setColorFillMenuOpen, colorFillMenuRef,
}: ShapeToolbarProps) {
    // Roadmap ask: highlight the Pan tool while a middle-mouse-button pan is in progress, even if
    // some other tool is actually selected (usePanZoom.ts's `isPanning` covers exactly that
    // temporary-pan case, alongside the persistent "Pan tool actually selected" case below).
    const isPanning = useEditorStore(s => s.isPanning);
    const colorFillActive = shapeType === 'color-fill';
    const dumbActive = (DUMB_SHAPE_KINDS as readonly string[]).includes(shapeType);
    const selActive = shapeType === 'freehand-selection' || shapeType === 'rectangle-selection'
        || shapeType === 'click-freehand-selection' || shapeType === 'click-rectangle-selection';
    const clickOnlyActive = shapeType === 'click-only-selection';
    const outlineActive = shapeType === 'freehand' || shapeType === 'click-poly';
    const brushActive = shapeType === 'draw-brush' || shapeType === 'click-brush';
    const endingClickOutline = shapeType === 'click-poly' && !!currentShape;
    const endingClickBrush = shapeType === 'click-brush' && !!currentShape;
    // ROADMAP item 10 (toolbox reorg): "ModeTools grouped below SimpleShape, greyed out unless a
    // Draw tool is selected (Split Path greyed out unless VectorPath is selected)." Draw = Outline
    // + Brush + Vector Path + Simple Shape (dumb shapes); ModeTool = Add/Substract/Erase/Split,
    // Auto-merge, Drag-vs-click mode.
    const vectorPathActive = (shapeType === 'vector-path' || shapeType === 'draw-vector-path') && !splitPathMode;
    const splitPathActive = (shapeType === 'vector-path' || shapeType === 'draw-vector-path') && splitPathMode;
    const isDrawToolActive = outlineActive || brushActive || vectorPathActive || splitPathActive || dumbActive;

    return (
        // ROADMAP: "it should be prevented for any click in the toolbar" (right-click default
        // context menu) -- blanket preventDefault at the toolbar root; several buttons below
        // already call preventDefault() themselves for their own right-click alt-menu behavior,
        // this only catches the rest so nothing in the toolbar falls through to the OS menu.
        <div className="d-flex flex-column align-items-center bg-light border-end shadow-sm py-1" onContextMenu={e => e.preventDefault()} style={{ width: '2.75rem', flexShrink: 0 }}>

            <ToolBtn tip="Pan" testId="tool-pan" active={shapeType === 'pan' || isPanning} onClick={() => setShapeType('pan')}>
                <MdPanTool />
            </ToolBtn>

            {/* Click-only selection — ungrouped from the selection split button into its own
                tool, sitting between Pan and Selection (it has no sub-options of its own, so a
                split button was never actually needed for it). */}
            <ToolBtn tip="Select (Click)" active={clickOnlyActive} onClick={() => setShapeType('click-only-selection')} testId="tool-click-select">
                <FaMousePointer />
            </ToolBtn>

            {/* Selection split button — Freehand / Rectangle only now */}
            <div ref={selectionMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={
                    <Tooltip>
                        {selectionTool === 'freehand-selection' ? 'Select (Freehand)' : 'Select (Rectangle)'} · {selectionMode}
                    </Tooltip>
                }>
                    <Button variant="link" onClick={() => setShapeType(globalDragMode ? selectionTool : `click-${selectionTool}`)}
                        onContextMenu={e => { e.preventDefault(); setSelectionMenuOpen(v => !v); }} data-testid="tool-select" style={{
                        flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                        color: selActive ? '#0d6efd' : '#555',
                        background: selActive ? 'rgba(13,110,253,0.12)' : 'transparent',
                    }}>
                        {selectionTool === 'freehand-selection' ? <GiLasso /> : <MdOutlineTabUnselected />}
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setSelectionMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {selectionMenuOpen && (
                    <div style={dropdownStyle}>
                        {([
                            { kind: 'rectangle-selection' as const,  label: 'Rectangle', icon: <MdOutlineTabUnselected /> },
                            { kind: 'freehand-selection' as const,   label: 'Freehand',  icon: <GiLasso /> },
                        ]).map(({ kind, label, icon }) => (
                            <button key={kind}
                                onClick={() => { setSelectionTool(kind); setShapeType(globalDragMode ? kind : `click-${kind}`); setSelectionMenuOpen(false); }}
                                style={menuItemStyle(selectionTool === kind)}>
                                <span style={{ fontSize: '1rem', lineHeight: 1 }}>{icon}</span>
                                {label}
                            </button>
                        ))}
                        <div style={{ borderTop: '1px solid #e5e5e5', margin: '4px 0' }} />
                        <div style={{ padding: '2px 12px 4px', fontSize: '0.68rem', color: '#999', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            Selection Mode
                        </div>
                        {(['touched', 'contained', 'majority'] as SelectionMode[]).map(mode => (
                            <button key={mode} onClick={() => { setSelectionMode(mode); setShapeType(globalDragMode ? selectionTool : `click-${selectionTool}`); setSelectionMenuOpen(false); }}
                                style={menuItemStyle(selectionMode === mode)}>
                                <span style={{ fontSize: '1rem', lineHeight: 1 }}>{SELECTION_MODE_ICONS[mode]}</span>
                                <span style={{ textTransform: 'capitalize' }}>{mode}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Color Fill tool (ROADMAP): click activates paint mode with the color(s)
                configured in this popover; clicking a shape on canvas or in the Shapes List
                then applies that fill/border to it (P_Shapes.tsx's delegated click handler and
                ShapesList's onSelectShape both branch on shapeType === 'color-fill'). Right-click
                (like the other split buttons) opens the popover without changing tools, so the
                color can be configured before switching into paint mode. */}
            <div ref={colorFillMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={<Tooltip>Color Fill</Tooltip>}>
                    <Button variant="link" onClick={() => setShapeType('color-fill')}
                        onContextMenu={e => { e.preventDefault(); setColorFillMenuOpen(v => !v); }} data-testid="tool-color-fill" style={{
                        flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                        color: colorFillActive ? '#0d6efd' : '#555',
                        background: colorFillActive ? 'rgba(13,110,253,0.12)' : 'transparent',
                    }}>
                        <MdFormatColorFill />
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setColorFillMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {colorFillMenuOpen && (
                    <div style={{ ...dropdownStyle, padding: '8px', width: '11rem' }}>
                        {([
                            { key: 'color' as const, label: 'Fill' },
                            { key: 'edgecolor' as const, label: 'Border' },
                        ]).map(({ key, label }) => {
                            const val = colorFillPatch[key];
                            return (
                                <div key={key} className="d-flex align-items-center gap-1 mb-1">
                                    <span style={{ fontSize: '0.72rem', color: '#555', width: '2.6rem', flexShrink: 0 }}>{label}</span>
                                    <input type="color" value={val && val !== 'transparent' ? val : '#000000'}
                                        onChange={e => setColorFillPatch(p => ({ ...p, [key]: e.target.value }))}
                                        style={{ width: '1.6rem', height: '1.4rem', padding: 0, border: 'none', cursor: 'pointer', borderRadius: '2px', flexShrink: 0 }} />
                                    <Button size="sm" variant={val === 'transparent' ? 'secondary' : 'outline-secondary'}
                                        style={{ padding: '0 5px', fontSize: '0.6rem', flexShrink: 0 }}
                                        onClick={() => setColorFillPatch(p => ({ ...p, [key]: 'transparent' }))}>None</Button>
                                </div>
                            );
                        })}
                        <div style={{ fontSize: '0.62rem', color: '#888', marginTop: '2px' }}>
                            Click a shape (canvas or list) to paint it. None = transparent.
                        </div>
                    </div>
                )}
            </div>

            {/* Outline tool (Draw / Click, driven by the global Drag/Click toggle at the bottom
                of the toolbar) */}
            <OverlayTrigger placement="right" overlay={
                <Tooltip>{endingClickOutline ? 'End Polygon' : (outlineTool === 'click-poly' ? 'Click Outline' : 'Draw Outline')}</Tooltip>
            }>
                <Button variant="link"
                    onClick={endingClickOutline ? onEndClickPolygon : () => setShapeType(outlineTool)}
                    data-testid="tool-drawing"
                    style={{
                        width: '2.25rem', height: '2.25rem', borderRadius: '4px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                        color: outlineActive ? '#0d6efd' : '#555',
                        background: outlineActive ? 'rgba(13,110,253,0.12)' : 'transparent',
                    }}>
                    {endingClickOutline ? <RxDrawingPinFilled /> : (outlineTool === 'click-poly' ? <RxDrawingPin /> : <FaPen />)}
                </Button>
            </OverlayTrigger>

            {/* Brush tool split button (Draw / Click driven by the global toggle; the
                arrow still opens a menu for brush width/tip config). Renamed from "Draw Line"/
                "Line" to "Brush" -- this is the freehand/filled-stroke tool (paint-brush icon),
                distinct from the Vector Path tool's open 1D lines. */}
            <div ref={brushMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={
                    <Tooltip>{endingClickBrush ? 'End Brush' : (brushTool === 'click-brush' ? 'Click Brush' : 'Brush')}</Tooltip>
                }>
                    <Button variant="link"
                        onClick={endingClickBrush ? onEndClickPolygon : () => setShapeType(brushTool)}
                        onContextMenu={e => { e.preventDefault(); setBrushMenuOpen(v => !v); }}
                        data-testid="tool-brush"
                        style={{
                            flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                            color: brushActive ? '#0d6efd' : '#555',
                            background: brushActive ? 'rgba(13,110,253,0.12)' : 'transparent',
                        }}>
                        {endingClickBrush ? <RxDrawingPinFilled /> : (brushTool === 'click-brush' ? <MdPolyline /> : <FaPaintBrush />)}
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setBrushMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {brushMenuOpen && (
                    // maxHeight/overflowY: the menu no longer collapses its bulk behind an
                    // "Advanced" toggle (everything's always visible now), so with the Brush
                    // button sitting low in the toolbar it can extend below the viewport --
                    // clamp to the visible height below the button and let it scroll instead.
                    <div style={{ ...dropdownStyle, minWidth: '180px', display: 'flex', flexDirection: 'column', gap: '5px', padding: '6px 8px', maxHeight: '80vh', overflowY: 'auto' }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 'bold' }}>Brush</span>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                <JoystickSlider
                                    inline
                                    label="Size"
                                    unit="px"
                                    value={linePenOptions.penScaleX}
                                    min={0.1}
                                    max={5000}
                                    onChange={v => setLinePenOptions({ ...linePenOptions, penScaleX: v })}
                                />

                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0, minWidth: '4.2rem' }}>Tip Shape</label>
                                    <select
                                        value={linePenOptions.tipShape !== 'custom' ? linePenOptions.tipShape : `shape:${Object.values(shapes).find(s => s.label === linePenOptions.tipShapeLabel)?.id ?? ''}`}
                                        onChange={e => {
                                            const val = e.target.value;
                                            if (val === 'circle' || val === 'square' || val === 'star') {
                                                setLinePenOptions({ ...linePenOptions, tipShape: val, tipShapePoints: undefined, tipShapeLabel: undefined });
                                            } else if (val.startsWith('shape:')) {
                                                const id = val.slice(6);
                                                const s = shapes[id];
                                                if (s) {
                                                    const pts = normalizeShapePoints(s.shapeInstance.rings[0].exterior);
                                                    setLinePenOptions({ ...linePenOptions, tipShape: 'custom', tipShapePoints: pts, tipShapeLabel: s.label });
                                                }
                                            }
                                        }}
                                        style={{ fontSize: '0.75rem', flex: 1, padding: '2px 4px', border: '1px solid #ced4da', borderRadius: '3px', minWidth: 0 }}
                                    >
                                        <option value="circle">● Circle</option>
                                        <option value="square">■ Square</option>
                                        <option value="star">★ Star</option>
                                        {Object.values(shapes)
                                            .filter(s => s.shapeClass === 'dumb-shape' && s.shapeInstance.rings[0]?.exterior.length >= 3)
                                            .map(s => (
                                                <option key={s.id} value={`shape:${s.id}`}>{s.label ?? 'Shape'}</option>
                                            ))
                                        }
                                    </select>
                                </div>

                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0, minWidth: '4.2rem' }}>Angle</label>
                                    <input type="range" min="0" max="360" value={linePenOptions.tipRotation}
                                        onChange={e => setLinePenOptions({ ...linePenOptions, tipRotation: Number(e.target.value) })}
                                        style={{ flex: 1, width: 'auto' }} />
                                    <input type="number" min={0} max={360} value={linePenOptions.tipRotation}
                                        onChange={e => setLinePenOptions({ ...linePenOptions, tipRotation: Math.max(0, Math.min(360, Number(e.target.value) || 0)) })}
                                        style={{ fontSize: '0.72rem', width: '3rem', flexShrink: 0, padding: '1px 3px', border: '1px solid #ced4da', borderRadius: '3px' }} />
                                </div>

                                <div style={{
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '5px',
                                        maxHeight: '400px',
                                        overflowY: 'auto',
                                        overflowX: 'hidden',
                                        paddingRight: '4px'
                                    }}>
                                        <CompactSliderRow label="Height" unit="%" value={Math.round(linePenOptions.penScaleYPercent)}
                                            min={10} max={300} step={1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, penScaleYPercent: Number(e.target.value) })} />

                                        <CompactSliderRow label="Pressure" value={linePenOptions.pressureDynamics}
                                            min={0} max={2} step={0.1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, pressureDynamics: Number(e.target.value) })} />

                                        <CompactSliderRow label="Taper Start" unit="s" value={linePenOptions.taperStart}
                                            min={0} max={2} step={0.1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, taperStart: Number(e.target.value) })} />

                                        <CompactSliderRow label="Taper End" unit="s" value={linePenOptions.taperEnd}
                                            min={0} max={2} step={0.1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, taperEnd: Number(e.target.value) })} />

                                        <label style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.72rem', cursor: 'pointer' }}>
                                            <input type="checkbox" checked={linePenOptions.smoothOnCreate}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, smoothOnCreate: e.target.checked })} />
                                            <span style={{ fontWeight: 'bold' }}>Smooth</span>
                                        </label>

                                        {linePenOptions.smoothOnCreate && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', paddingLeft: '8px', borderLeft: '1px solid #444' }}>
                                                <CompactSliderRow label="Simplify" unit="%" value={linePenOptions.smoothSimplifyTolerance}
                                                    min={0} max={25} step={1}
                                                    onChange={e => setLinePenOptions({ ...linePenOptions, smoothSimplifyTolerance: Number(e.target.value) })} />
                                                <CompactSliderRow label="Buffer" unit="%" value={linePenOptions.smoothBufferDistance}
                                                    min={0} max={100} step={1}
                                                    onChange={e => setLinePenOptions({ ...linePenOptions, smoothBufferDistance: Number(e.target.value) })} />
                                            </div>
                                        )}

                                        <hr style={{ margin: '4px 0', opacity: 0.2 }} />
                                        <label style={{ margin: 0, fontWeight: 'bold', fontSize: '0.72rem' }}>Line Style</label>

                                        <select
                                            value={linePenOptions.lineStyle?.type || 'solid'}
                                            onChange={e => setLinePenOptions({
                                                ...linePenOptions,
                                                lineStyle: { ...linePenOptions.lineStyle, type: e.target.value as any }
                                            })}
                                            style={{ width: '100%', fontSize: '0.75rem' }}
                                        >
                                            <option value="solid">Solid</option>
                                            <option value="dashed">Dashed</option>
                                            <option value="dotted">Dotted</option>
                                            <option value="dashed-dotted">Dashed-Dotted</option>
                                            <option value="custom">Custom</option>
                                        </select>

                                        {linePenOptions.lineStyle?.type !== 'solid' && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                                <CompactSliderRow label="Pattern" value={linePenOptions.lineStyle?.totalPatternLength ?? 10}
                                                    min={1} max={1000} step={1}
                                                    onChange={e => setLinePenOptions({
                                                        ...linePenOptions,
                                                        lineStyle: { ...linePenOptions.lineStyle!, totalPatternLength: Number(e.target.value) }
                                                    })}
                                                />

                                                {linePenOptions.lineStyle?.type === 'custom' && (
                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px', padding: '6px', border: '1px solid #444', borderRadius: '4px' }}>
                                                        <span style={{ fontSize: '0.65rem', fontWeight: 'bold', color: '#aaa' }}>CUSTOM ELEMENTS</span>
                                                        {linePenOptions.lineStyle.customElements?.map((el, idx) => (
                                                            <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', paddingBottom: '6px', borderBottom: '1px solid #333' }}>
                                                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                                    <label style={{ fontSize: '0.6rem' }}>Len</label>
                                                                    <input type="number" style={{fontSize: '0.7rem'}} value={el.length} onChange={e => {
                                                                        const newElems = [...linePenOptions.lineStyle.customElements];
                                                                        newElems[idx] = { ...newElems[idx], length: Number(e.target.value) };
                                                                        setLinePenOptions({ ...linePenOptions, lineStyle: { ...linePenOptions.lineStyle!, customElements: newElems }});
                                                                    }} />
                                                                </div>
                                                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                                    <label style={{ fontSize: '0.6rem' }}>Gap</label>
                                                                    <input type="number" style={{fontSize: '0.7rem'}} value={el.space_after} onChange={e => {
                                                                        const newElems = [...linePenOptions.lineStyle.customElements];
                                                                        newElems[idx] = { ...newElems[idx], space_after: Number(e.target.value) };
                                                                        setLinePenOptions({ ...linePenOptions, lineStyle: { ...linePenOptions.lineStyle!, customElements: newElems }});
                                                                    }} />
                                                                </div>
                                                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                                    <label style={{ fontSize: '0.6rem' }}>R-Start</label>
                                                                    <input type="range" min="0" max="1" step="0.1" value={el.round_start} onChange={e => {
                                                                        const newElems = [...linePenOptions.lineStyle.customElements];
                                                                        newElems[idx] = { ...newElems[idx], round_start: Number(e.target.value) };
                                                                        setLinePenOptions({ ...linePenOptions, lineStyle: { ...linePenOptions.lineStyle!, customElements: newElems }});
                                                                    }} />
                                                                </div>
                                                                <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                                    <label style={{ fontSize: '0.6rem' }}>R-End</label>
                                                                    <input type="range" min="0" max="1" step="0.1" value={el.round_end} onChange={e => {
                                                                        const newElems = [...linePenOptions.lineStyle.customElements];
                                                                        newElems[idx] = { ...newElems[idx], round_end: Number(e.target.value) };
                                                                        setLinePenOptions({ ...linePenOptions, lineStyle: { ...linePenOptions.lineStyle!, customElements: newElems }});
                                                                    }} />
                                                                </div>
                                                            </div>
                                                        ))}
                                                        <button 
                                                            type="button"
                                                            style={{ fontSize: '0.65rem', padding: '2px', cursor: 'pointer' }}
                                                            onClick={() => {
                                                                const newElems = [...(linePenOptions.lineStyle.customElements || []), { length: 100, round_start: 0, round_end: 0, space_after: 50 }];
                                                                setLinePenOptions({ ...linePenOptions, lineStyle: { ...linePenOptions.lineStyle!, customElements: newElems }});
                                                            }}
                                                        >+ Add Element</button>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                            </div>
                    </div>
                )}
            </div>

            <ToolBtn tip="Vector Path (1D line)" active={(shapeType === 'vector-path' || shapeType === 'draw-vector-path') && !splitPathMode}
                onClick={() => { setSplitPathMode(false); setShapeType(vectorPathTool); }} testId="tool-vector-path">
                <MdShowChart />
            </ToolBtn>

            {/* Split Path -- its own dedicated tool (ROADMAP ask), not a modifier you
                had to separately toggle on top of the Vector Path tool. One click both switches
                to Vector Path's drawing interaction (respecting the current drag/click mode, same
                as the plain Vector Path button) AND turns splitPathMode on, so drawing a path
                immediately splits whatever it crosses -- no second step. Selecting the plain
                Vector Path button (or any other tool) turns this back off, see the
                shapeType-driven reset effect in P_Shapes.tsx. */}
            <ToolBtn tip={`Split Path${splitPathMode ? ' (on)' : ''}`} active={splitPathActive}
                disabled={!vectorPathActive && !splitPathActive}
                onClick={() => { setSplitPathMode(true); setShapeType(vectorPathTool); }} testId="tool-split-path">
                <MdCallSplit />
            </ToolBtn>
            {/* Split Path's own sub-mode toggle (ROADMAP: "adjustable into two modes") -- only
                relevant while Split Path itself is active. Precise (default): inserts a new vertex
                exactly at the cut. Snap-to-vertices: drops the segment between the nearest
                existing vertex on either side instead, no new vertices added. */}
            {splitPathMode && (
                <ToolBtn
                    tip={splitPathSnapToVertices ? 'Split Path: snap to nearest vertices (no new vertices)' : 'Split Path: precise cut (inserts a new vertex)'}
                    active={splitPathSnapToVertices}
                    onClick={() => setSplitPathSnapToVertices(!splitPathSnapToVertices)}
                    testId="tool-split-path-snap">
                    <TbGeometry />
                </ToolBtn>
            )}

            {/* Dumb Shape split button */}
            <div ref={dumbShapeMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={<Tooltip>{DUMB_SHAPES.find(s => s.kind === dumbShapeType)?.label ?? 'Shape'}</Tooltip>}>
                    <Button variant="link" onClick={() => setShapeType(dumbShapeType)}
                        onContextMenu={e => { e.preventDefault(); setDumbShapeMenuOpen(v => !v); }}
                        data-testid="tool-dumb-shape" style={{
                        flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                        color: dumbActive ? '#0d6efd' : '#555',
                        background: dumbActive ? 'rgba(13,110,253,0.12)' : 'transparent',
                    }}>
                        {DUMB_SHAPES.find(s => s.kind === dumbShapeType)?.icon}
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setDumbShapeMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {dumbShapeMenuOpen && (
                    <div style={{ ...dropdownStyle, minWidth: '120px' }}>
                        {DUMB_SHAPES.map(({ kind, label, icon }) => (
                            <button key={kind} onClick={() => { setDumbShapeType(kind); setShapeType(kind); setDumbShapeMenuOpen(false); }}
                                data-testid={`dumb-shape-${kind}`}
                                style={menuItemStyle(dumbShapeType === kind)}>
                                <span style={{ fontSize: '1rem', lineHeight: 1 }}>{icon}</span>
                                {label}
                            </button>
                        ))}
                        <label style={{ margin: 0, fontSize: '0.72rem' }}>Rotation: {rotationDumb}°</label>
                        <input type="range" min="0" max="360" step="1" value={rotationDumb}
                            onChange={e => setRotationDumb(Number(e.target.value))}
                            style={{ width: '100%' }} />
                        <label style={{ margin: 0, fontSize: '0.72rem' }}>n Segments: {nSegmentsDump}</label>
                        <input type="range" min="3" max="200" step="1" value={nSegmentsDump}
                            onChange={e => setnSegmentsDump(Number(e.target.value))}
                            style={{ width: '100%' }} />
                    </div>
                )}
            </div>


            {/* Add / Substract / Erase — a single grouped mode control (Erase used to be a fully
                separate toolbar tool with its own split-button dropdown; grouped here since all
                three describe what a draw/click gesture does to existing geometry, per your ask).
                Add/Substract only ever toggle the substractMode flag that the active drawing tool
                already checks; picking Erase actually switches shapeType to 'eraser'. Picking
                Add/Substract while erasing also exits eraser mode back to a plain drawing tool
                (freehand), since neither makes sense while erasing.
                Split Path used to live here as a 4th stacked modifier toggle -- moved out to its
                own dedicated ToolBtn next to Vector Path above (ROADMAP: "Split Path as
                its own dedicated tool ... not a modifier on the Vector Path tool"), since it only
                ever did anything while ALSO on the Vector Path tool, i.e. it was never really
                independent of Add/Substract/Erase's "what tool are you even using" question the
                way those three genuinely are. */}
            <div style={{ position: 'relative', width: '2.25rem' }}>
                {/* Stacked vertically (not side-by-side) so the group stays within the same
                    2.25rem width every other toolbar slot uses — 4 icons in a row would have
                    overflowed the narrow toolbar column and overlapped the main content area. */}
                <div style={{ display: 'flex', flexDirection: 'column', border: '1px solid #dee2e6', borderRadius: '4px', overflow: 'hidden' }}>
                    {/* Add/Substract are pure modifier flags the active DRAW tool's finish handler
                        consults -- greyed out with no draw tool active (ROADMAP item 10). Erase
                        below is its own tool switch (like Brush/Outline), not gated the same way,
                        or the group would grey itself out the instant Erase gets picked, trapping
                        the user with no way to click back to Add/Substract. */}
                    <OverlayTrigger placement="right" overlay={<Tooltip>Add</Tooltip>}>
                        <button data-testid="tool-mode-add"
                            onClick={() => { if (!isDrawToolActive) return; setSubstractMode(false); if (shapeType === 'eraser') setShapeType('freehand'); }}
                            style={{
                                width: '100%', height: '1.1rem', border: 'none', padding: 0,
                                display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.85rem',
                                color: (!substractMode && shapeType !== 'eraser') ? '#28a745' : '#888',
                                background: (!substractMode && shapeType !== 'eraser') ? 'rgba(40,167,69,0.12)' : 'transparent',
                                opacity: isDrawToolActive ? 1 : 0.35, pointerEvents: isDrawToolActive ? 'auto' : 'none',
                            }}>
                            <MdAdd />
                        </button>
                    </OverlayTrigger>
                    <OverlayTrigger placement="right" overlay={<Tooltip>Substract</Tooltip>}>
                        <button data-testid="tool-mode-substract"
                            onClick={() => { if (!isDrawToolActive) return; setSubstractMode(true); if (shapeType === 'eraser') setShapeType('freehand'); }}
                            style={{
                                width: '100%', height: '1.1rem', border: 'none', padding: 0, borderTop: '1px solid #dee2e6',
                                display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.85rem',
                                color: (substractMode && shapeType !== 'eraser') ? '#dc3545' : '#888',
                                background: (substractMode && shapeType !== 'eraser') ? 'rgba(220,53,69,0.12)' : 'transparent',
                                opacity: isDrawToolActive ? 1 : 0.35, pointerEvents: isDrawToolActive ? 'auto' : 'none',
                            }}>
                            <MdRemove />
                        </button>
                    </OverlayTrigger>
                    <OverlayTrigger placement="right" overlay={<Tooltip>Erase ({eraserMode === 'shapes' ? 'Shapes' : 'Vertices'})</Tooltip>}>
                        <button data-testid="tool-eraser"
                            onClick={() => setShapeType('eraser')}
                            style={{
                                width: '100%', height: '1.1rem', border: 'none', padding: 0, borderTop: '1px solid #dee2e6',
                                display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.85rem',
                                color: shapeType === 'eraser' ? '#0d6efd' : '#888',
                                background: shapeType === 'eraser' ? 'rgba(13,110,253,0.12)' : 'transparent',
                            }}>
                            <MdOutlineAutoDelete />
                        </button>
                    </OverlayTrigger>
                </div>
                {/* Erase sub-controls — a flyout to the right (same convention as the other
                    split-button dropdowns), shown whenever Erase is active so the radius is
                    always visible while it matters, not hidden behind a right-click menu. */}
                {shapeType === 'eraser' && (
                    <div style={{ ...dropdownStyle, minWidth: '140px', display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px' }}>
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
                                <input
                                    type="range"
                                    min="5"
                                    max="100"
                                    value={vertexRemovalRadius}
                                    data-testid="tool-eraser-radius"
                                    onChange={(e) => setVertexRemovalRadius(Number(e.target.value))}
                                    style={{ width: '100%' }}
                                />
                                <div style={{ fontSize: '0.72rem', textAlign: 'center' }}>{vertexRemovalRadius}px</div>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Auto-merge toggle — only ever consulted by the "add shapes" drawing-tool finish
                handlers (createShapes' allowAutoMerge param), never substract/erase/paste. Moved
                up next to Add/Substract/Erase/Split (ROADMAP item 10: all ModeTools grouped in
                one place, below SimpleShape, greyed out unless a Draw tool is selected). */}
            <OverlayTrigger placement="right" overlay={<Tooltip>Auto-merge shapes {autoMergeOnDraw ? '(on)' : '(off)'}</Tooltip>}>
                <button data-testid="tool-auto-merge"
                    onClick={() => { if (isDrawToolActive) setAutoMergeOnDraw(!autoMergeOnDraw); }}
                    style={{
                        width: '2.25rem', height: '2.25rem', border: 'none', borderRadius: '4px', padding: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.1rem',
                        color: autoMergeOnDraw ? '#0d6efd' : '#555',
                        background: autoMergeOnDraw ? 'rgba(13,110,253,0.12)' : 'transparent',
                        opacity: isDrawToolActive ? 1 : 0.35, pointerEvents: isDrawToolActive ? 'auto' : 'none',
                    }}>
                    <svg viewBox="0 0 16 16" width="1.1em" height="1.1em" style={{ display: 'inline-block' }}>
                        <circle cx="6" cy="8" r="5" fill="none" stroke="currentColor" strokeWidth="1.2" />
                        <circle cx="10" cy="8" r="5" fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1.2" />
                    </svg>
                </button>
            </OverlayTrigger>

            {/* Global Drag/Click-mode toggle — controls every tool that supports both
                interaction styles (currently Outline + Line/Brush; see globalDragMode in
                P_Shapes.tsx). Replaces the old per-tool right-click submenu toggle. Default is
                Drag mode. A single icon button (not the two-option DragClickToggle row — that
                control is sized for a wide dropdown, too cramped for this narrow vertical
                toolbar) that flips mode on click and shows which mode is active via its icon.
                Moved up next to Add/Substract/Erase/Split/Auto-merge (ROADMAP item 10). */}
            <OverlayTrigger placement="right" overlay={<Tooltip>Drawing mode: {globalDragMode ? 'Drag' : 'Click'} (click to switch)</Tooltip>}>
                <button data-testid="tool-drag-click-mode"
                    onClick={() => { if (isDrawToolActive) setGlobalDragMode(!globalDragMode); }}
                    style={{
                        width: '2.25rem', height: '2.25rem', border: 'none', borderRadius: '4px', padding: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.1rem',
                        color: '#0d6efd', background: 'rgba(13,110,253,0.12)',
                        opacity: isDrawToolActive ? 1 : 0.35, pointerEvents: isDrawToolActive ? 'auto' : 'none',
                    }}>
                    {globalDragMode ? <FaPaintBrush /> : <RxDrawingPin />}
                </button>
            </OverlayTrigger>

            <ToolSep />

            <ToolBtn tip="Smart Shape" testId="tool-smart-shape" active={activeTab=='smart'}
                onClick={() => { setActiveTab('smart'); setSelectedShapeIds([]); }}>
                <TbGeometry />
            </ToolBtn>

            <ToolBtn tip="Shape Module" testId="tool-shape-module" active={activeTab=='module'}
                onClick={() => { setActiveTab('module'); setSelectedShapeIds([]); }}>
                <SiJfrogpipelines />
            </ToolBtn>

            <ToolBtn tip="Text" testId="tool-text" active={false} onClick={onOpenTextTool}>
                <span style={{ fontWeight: 700, fontSize: '1rem', lineHeight: 1, fontFamily: 'serif' }}>T</span>
            </ToolBtn>

            <ToolSep />

            {/* Lattice Element split button (moved to bottom) */}
            <div ref={latticeMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={<Tooltip>{LATTICE_ELEMENTS.find(e => e.kind === latticeElementType)?.label ?? 'Lattice'}</Tooltip>}>
                    <Button variant="link" onClick={() => setActiveTab('lattice')}
                        data-testid="tool-lattice"
                        onContextMenu={e => { e.preventDefault(); setLatticeMenuOpen(v => !v); }} style={{
                        flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                        color: activeTab==='lattice' ? '#0d6efd' : '#555',
                        background: activeTab==='lattice' ? 'rgba(13,110,253,0.12)' : 'transparent',
                    }}>
                        {LATTICE_ELEMENTS.find(e => e.kind === latticeElementType)?.icon ?? (
                            <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
                                <rect x="1" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/>
                                <rect x="5" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/>
                                <rect x="1" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/>
                                <rect x="5" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/>
                            </svg>
                        )}
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setLatticeMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {latticeMenuOpen && (
                    <div style={{ ...dropdownStyle, minWidth: '160px' }}>
                        {LATTICE_ELEMENTS.map(({ kind, label, icon }) => (
                            <button key={kind} onClick={() => { setLatticeElementType(kind); setActiveTab('lattice'); setLatticeMenuOpen(false); }}
                                style={menuItemStyle(latticeElementType === kind && activeTab==='lattice')}>
                                <span style={{ fontSize: '1rem', lineHeight: 1 }}>{icon}</span>
                                {label}
                            </button>
                        ))}
                        <div style={{ borderTop: '1px solid #e5e5e5', margin: '4px 0' }} />
                        <button onClick={() => { setActiveTab('lattice'); setLatticeMenuOpen(false); }}
                            style={{ ...menuItemStyle(false), justifyContent: 'center', fontSize: '0.75rem', fontWeight: 600, textTransform: 'uppercase', color: '#666' }}>
                            ⚙️ Configure
                        </button>
                    </div>
                )}
            </div>

            <ToolSep />

            <ToolBtn tip="Create Pattern" testId="tool-create-pattern" active={activeTab==='pattern'}
                onClick={() => setActiveTab('pattern')}>
                <MdPattern />
            </ToolBtn>

        </div>
    );
}

import React from 'react';
import { Button, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { MdOutlineRectangle, MdOutlineSquare, MdPanTool, MdOutlineTabUnselected, MdAdd, MdRemove, MdPolyline } from 'react-icons/md';
import { FaPen, FaMousePointer, FaPaintBrush } from 'react-icons/fa';
import { TbGeometry } from 'react-icons/tb';
import { RxDrawingPin, RxDrawingPinFilled } from 'react-icons/rx';
import { GiLasso } from 'react-icons/gi';
import { SiJfrogpipelines } from 'react-icons/si';
import { MdOutlineAutoDelete, MdPattern } from 'react-icons/md';
import { ToolBtn, ToolSep } from './ToolBtn';
import type { DumbShapeKind, SelectionMode, SvgPolygon, SelectedShapeEntry, ShapesDict } from './types';
import type { LinePenOptions } from './components/P_Shapes/utils/line-polygon';
import { normalizeShapePoints } from './components/P_Shapes/utils/line-polygon';

const DUMB_SHAPES: { kind: DumbShapeKind; label: string; icon: React.ReactNode }[] = [
    { kind: 'circle',         label: 'Circle',             icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'ellipse',        label: 'Ellipse',            icon: <svg viewBox="0 0 14 10" width="1.4em" height="1em" style={{ display: 'inline-block' }}><ellipse cx="7" cy="5" rx="6" ry="4" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'rectangle',      label: 'Rectangle',          icon: <MdOutlineRectangle /> },
    { kind: 'square',         label: 'Square',             icon: <MdOutlineSquare /> },
    { kind: 'triangle-eq',    label: 'Equi Triangle',  icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 9,9 1,9" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'triangle-right', label: '90° Triangle',   icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="1,1 9,9 1,9" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
];

type LatticeElementType = 'Square' | 'Hexagon' | 'Triangle' | 'Kairo Pentagon' | 'Octa-Square: Octagon' | 'Octa-Square: Square' | '';

const LATTICE_ELEMENTS: { kind: LatticeElementType; label: string; icon: React.ReactNode }[] = [
    { kind: 'Square', label: 'Quadrilateral', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><rect x="1" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/><rect x="5" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/><rect x="1" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/><rect x="5" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/></svg> },
    { kind: 'Hexagon', label: 'Hexagon', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 8,3 8,7 5,9 2,7 2,3" fill="none" stroke="currentColor" strokeWidth="0.6"/></svg> },
    { kind: 'Triangle', label: 'Triangle', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 9,8 1,8" fill="none" stroke="currentColor" strokeWidth="0.6"/></svg> },
    { kind: 'Kairo Pentagon', label: 'Kairo Pentagon', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 8,4 7,8 3,8 2,4" fill="none" stroke="currentColor" strokeWidth="0.6"/></svg> },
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

const DUMB_SHAPE_KINDS = ['circle', 'ellipse', 'rectangle', 'square', 'triangle-eq', 'triangle-right'] as const;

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

type DrawingTool = 'freehand' | 'click-poly' | 'draw-line' | 'click-line';
type EraserMode = 'shapes' | 'vertices' | 'line-split';

interface ShapeToolbarProps {
    shapeType: string;
    setShapeType: (t: string) => void;
    currentShape: SvgPolygon | null;
    drawingTool: DrawingTool;
    setDrawingTool: (t: DrawingTool) => void;
    drawingMenuOpen: boolean;
    setDrawingMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    drawingMenuRef: React.RefObject<HTMLDivElement | null>;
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
    eraserMenuOpen: boolean;
    setEraserMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    eraserMenuRef: React.RefObject<HTMLDivElement | null>;
    vertexRemovalRadius: number;
    setVertexRemovalRadius: (r: number) => void;
    lineSplitScope: 'selected' | 'all';
    setLineSplitScope: (s: 'selected' | 'all') => void;
    lineSplitSnap: boolean;
    setLineSplitSnap: (v: boolean) => void;
    lineSplitSnapRadius: number;
    setLineSplitSnapRadius: (r: number) => void;
    substractMode: boolean;
    setSubstractMode: (v: boolean) => void;
    linePenOptions: LinePenOptions;
    setLinePenOptions: (opts: LinePenOptions) => void;
    shapes: ShapesDict;
}

const DRAWING_TOOLS: { kind: DrawingTool; label: string; icon: React.ReactNode }[] = [
    { kind: 'freehand',   label: 'Draw Outline',  icon: <FaPen /> },
    { kind: 'click-poly', label: 'Click Outline', icon: <RxDrawingPin /> },
    { kind: 'draw-line',  label: 'Draw Line',     icon: <FaPaintBrush /> },
    { kind: 'click-line', label: 'Click Line',    icon: <MdPolyline /> },
];

export default function ShapeToolbar({
    shapeType, setShapeType,
    currentShape,
    drawingTool, setDrawingTool, drawingMenuOpen, setDrawingMenuOpen, drawingMenuRef,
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
    eraserMode, setEraserMode, eraserMenuOpen, setEraserMenuOpen, eraserMenuRef,
    vertexRemovalRadius, setVertexRemovalRadius,
    lineSplitScope, setLineSplitScope, lineSplitSnap, setLineSplitSnap, lineSplitSnapRadius, setLineSplitSnapRadius,
    substractMode, setSubstractMode,
    linePenOptions, setLinePenOptions,
    shapes,
}: ShapeToolbarProps) {
    const [vertexSubmenuOpen, setVertexSubmenuOpen] = React.useState(false);
    const dumbActive = (DUMB_SHAPE_KINDS as readonly string[]).includes(shapeType);
    const selActive = shapeType === 'freehand-selection' || shapeType === 'rectangle-selection' || shapeType === 'click-only-selection';
    const drawingActive = shapeType === 'freehand' || shapeType === 'click-poly' || shapeType === 'draw-line' || shapeType === 'click-line';
    const endingClickPoly = (shapeType === 'click-poly' || shapeType === 'click-line') && !!currentShape;

    return (
        <div className="d-flex flex-column align-items-center bg-light border-end shadow-sm py-1" style={{ width: '2.75rem', flexShrink: 0 }}>

            <ToolBtn tip="Pan" active={shapeType === 'pan'} onClick={() => setShapeType('pan')}>
                <MdPanTool />
            </ToolBtn>

            {/* Selection split button (moved to 2nd position) */}
            <div ref={selectionMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={
                    <Tooltip>
                        {selectionTool === 'freehand-selection' ? 'Select (Freehand)' : selectionTool === 'click-only-selection' ? 'Select (Click)' : 'Select (Rectangle)'} · {selectionMode}
                    </Tooltip>
                }>
                    <Button variant="link" onClick={() => setShapeType(selectionTool)}
                        onContextMenu={e => { e.preventDefault(); setSelectionMenuOpen(v => !v); }} style={{
                        flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                        color: selActive ? '#0d6efd' : '#555',
                        background: selActive ? 'rgba(13,110,253,0.12)' : 'transparent',
                    }}>
                        {selectionTool === 'freehand-selection' ? <GiLasso /> : selectionTool === 'click-only-selection' ? <FaMousePointer /> : <MdOutlineTabUnselected />}
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setSelectionMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {selectionMenuOpen && (
                    <div style={dropdownStyle}>
                        {([
                            { kind: 'rectangle-selection' as const,  label: 'Rectangle', icon: <MdOutlineTabUnselected /> },
                            { kind: 'freehand-selection' as const,   label: 'Freehand',  icon: <GiLasso /> },
                            { kind: 'click-only-selection' as const, label: 'Click Only', icon: <FaMousePointer /> },
                        ]).map(({ kind, label, icon }) => (
                            <button key={kind}
                                onClick={() => { setSelectionTool(kind); setShapeType(kind); setSelectionMenuOpen(false); }}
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
                            <button key={mode} onClick={() => { setSelectionMode(mode); setShapeType(selectionTool); setSelectionMenuOpen(false); }}
                                style={menuItemStyle(selectionMode === mode)}>
                                <span style={{ fontSize: '1rem', lineHeight: 1 }}>{SELECTION_MODE_ICONS[mode]}</span>
                                <span style={{ textTransform: 'capitalize' }}>{mode}</span>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Drawing tool split button (Freehand / Click Polygon / Draw Line / Click Line) */}
            <div ref={drawingMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={
                    <Tooltip>{endingClickPoly ? (shapeType === 'click-line' ? 'End Line' : 'End Polygon') : DRAWING_TOOLS.find(t => t.kind === drawingTool)?.label}</Tooltip>
                }>
                    <Button variant="link"
                        onClick={endingClickPoly ? onEndClickPolygon : () => setShapeType(drawingTool)}
                        onContextMenu={e => { e.preventDefault(); setDrawingMenuOpen(v => !v); }}
                        data-testid="tool-drawing"
                        style={{
                            flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                            color: drawingActive ? '#0d6efd' : '#555',
                            background: drawingActive ? 'rgba(13,110,253,0.12)' : 'transparent',
                        }}>
                        {endingClickPoly ? <RxDrawingPinFilled /> : DRAWING_TOOLS.find(t => t.kind === drawingTool)?.icon}
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setDrawingMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {drawingMenuOpen && (
                    <div style={{ ...dropdownStyle, minWidth: '140px', display: 'flex' }}>
                        <div>
                            {DRAWING_TOOLS.map(({ kind, label, icon }) => {
                                const isLineTool = kind === 'draw-line' || kind === 'click-line';
                                return (
                                    <button key={kind}
                                        onClick={() => { setDrawingTool(kind); setShapeType(kind); if (!isLineTool) setDrawingMenuOpen(false); }}
                                        data-testid={`drawing-tool-${kind}`}
                                        style={menuItemStyle(drawingTool === kind)}>
                                        <span style={{ fontSize: '1rem', lineHeight: 1 }}>{icon}</span>
                                        {label}
                                        {isLineTool && <span style={{ marginLeft: 'auto', fontSize: '0.7rem' }}>▶</span>}
                                    </button>
                                );
                            })}
                        </div>
                        {(drawingTool === 'draw-line' || drawingTool === 'click-line') && (
                            <div style={{ borderLeft: '1px solid #ddd', minWidth: '160px', display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px' }}>
                                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Width (px)</label>
                                <input type="range" min="1" max="200" value={linePenOptions.penScaleX}
                                    onChange={e => setLinePenOptions({ ...linePenOptions, penScaleX: Number(e.target.value) })}
                                    style={{ width: '100%' }} />
                                <div style={{ fontSize: '0.72rem', textAlign: 'center' }}>{linePenOptions.penScaleX}px</div>

                                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Tip Shape</label>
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
                                    style={{ fontSize: '0.75rem', width: '100%', padding: '2px 4px', border: '1px solid #ced4da', borderRadius: '3px' }}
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

                                <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0 }}>Rotation</label>
                                <input type="range" min="0" max="360" value={linePenOptions.tipRotation}
                                    onChange={e => setLinePenOptions({ ...linePenOptions, tipRotation: Number(e.target.value) })}
                                    style={{ width: '100%' }} />
                                <div style={{ fontSize: '0.72rem', textAlign: 'center' }}>{linePenOptions.tipRotation}°</div>

                                <details style={{ fontSize: '0.72rem' }}>
                                    <summary style={{ cursor: 'pointer', fontWeight: 'bold' }}>Advanced</summary>
                                    <div style={{ 
                                        marginTop: '6px', 
                                        display: 'flex', 
                                        flexDirection: 'column', 
                                        gap: '6px',
                                        // --- SCROLL LOGIK HINZUFÜGEN ---
                                        maxHeight: '400px',    // Begrenzt die Höhe (Wert nach Bedarf anpassen)
                                        overflowY: 'auto',     // Zeigt Scrollbalken nur wenn nötig
                                        overflowX: 'hidden',   // Verhindert horizontales Scrollen
                                        paddingRight: '4px'    // Platz für den Scrollbalken, damit nichts abgeschnitten wird
                                    }}>
                                        
                                        {/* --- ALTE OPTIONEN (Wiederhergestellt) --- */}
                                        <label style={{ margin: 0 }}>
                                            Y Scale: {Math.round(linePenOptions.penScaleYPercent)}% of width
                                        </label>
                                        <input type="range" min="10" max="300" step="1"
                                            value={Math.round(linePenOptions.penScaleYPercent)}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, penScaleYPercent: Number(e.target.value) })}
                                            style={{ width: '100%' }} />

                                        <label style={{ margin: 0 }}>Pressure: {linePenOptions.pressureDynamics}</label>
                                        <input type="range" min="0" max="2" step="0.1" value={linePenOptions.pressureDynamics}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, pressureDynamics: Number(e.target.value) })}
                                            style={{ width: '100%' }} />

                                        <label style={{ margin: 0 }}>Taper Start: {linePenOptions.taperStart}s</label>
                                        <input type="range" min="0" max="2" step="0.1" value={linePenOptions.taperStart}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, taperStart: Number(e.target.value) })}
                                            style={{ width: '100%' }} />

                                        <label style={{ margin: 0 }}>Taper End: {linePenOptions.taperEnd}s</label>
                                        <input type="range" min="0" max="2" step="0.1" value={linePenOptions.taperEnd}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, taperEnd: Number(e.target.value) })}
                                            style={{ width: '100%' }} />

                                        <label style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.72rem', cursor: 'pointer' }}>
                                            <input type="checkbox" checked={linePenOptions.smoothOnCreate}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, smoothOnCreate: e.target.checked })} />
                                            <span style={{ fontWeight: 'bold' }}>Smooth</span>
                                        </label>

                                        {linePenOptions.smoothOnCreate && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', paddingTop: '4px', paddingLeft: '8px', borderLeft: '1px solid #444' }}>
                                                <label style={{ margin: 0, fontSize: '0.72rem' }}>Simplify: {linePenOptions.smoothSimplifyTolerance}%</label>
                                                <input type="range" min="0" max="25" step="1" value={linePenOptions.smoothSimplifyTolerance}
                                                    onChange={e => setLinePenOptions({ ...linePenOptions, smoothSimplifyTolerance: Number(e.target.value) })}
                                                    style={{ width: '100%' }} />
                                                <label style={{ margin: 0, fontSize: '0.72rem' }}>Buffer: {linePenOptions.smoothBufferDistance}%</label>
                                                <input type="range" min="0" max="100" step="1" value={linePenOptions.smoothBufferDistance}
                                                    onChange={e => setLinePenOptions({ ...linePenOptions, smoothBufferDistance: Number(e.target.value) })}
                                                    style={{ width: '100%' }} />
                                            </div>
                                        )}

                                        {/* --- NEUE LINE STYLE OPTIONEN --- */}
                                        <hr style={{ margin: '8px 0', opacity: 0.2 }} />
                                        <label style={{ margin: 0, fontWeight: 'bold' }}>Line Style</label>
                                        
                                        <select 
                                            value={linePenOptions.lineStyle?.type || 'solid'}
                                            onChange={e => setLinePenOptions({ 
                                                ...linePenOptions, 
                                                lineStyle: { ...linePenOptions.lineStyle, type: e.target.value as any } 
                                            })}
                                            style={{ width: '100%' }}
                                        >
                                            <option value="solid">Solid</option>
                                            <option value="dashed">Dashed</option>
                                            <option value="dashed-dotted">Dashed-Dotted</option>
                                            <option value="custom">Custom</option>
                                        </select>

                                        {linePenOptions.lineStyle?.type !== 'solid' && (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                                <label style={{ margin: 0 }}>Pattern Scale: {linePenOptions.lineStyle?.totalPatternLength ?? 10}</label>
                                                <input type="range" min="1" max="1000" step="1" 
                                                    value={linePenOptions.lineStyle?.totalPatternLength ?? 10}
                                                    onChange={e => setLinePenOptions({
                                                        ...linePenOptions,
                                                        lineStyle: { ...linePenOptions.lineStyle!, totalPatternLength: Number(e.target.value) }
                                                    })}
                                                    style={{ width: '100%' }} 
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
                                </details>
                            </div>
                        )}
                    </div>
                )}
            </div>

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


            {/* Add/Substract mode toggle button */}
            <OverlayTrigger placement="right" overlay={
                <Tooltip>
                    {substractMode ? 'Mode: Substract' : 'Mode: Add'}
                </Tooltip>
            }>
                <Button variant="link" onClick={() => setSubstractMode(!substractMode)} data-testid="tool-substract-toggle" style={{
                    width: '2.25rem', height: '2.25rem',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                    color: substractMode ? '#dc3545' : '#28a745',
                    background: substractMode ? 'rgba(220,53,69,0.12)' : 'rgba(40,167,69,0.12)',
                    borderRadius: '4px',
                }}>
                    {substractMode ? <MdRemove /> : <MdAdd />}
                </Button>
            </OverlayTrigger>

            {/* Eraser split button */}
            <div ref={eraserMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={
                    <Tooltip>
                        Eraser ({eraserMode === 'shapes' ? 'Shapes' : eraserMode === 'vertices' ? 'Vertices' : 'Split by Line'})
                    </Tooltip>
                }>
                    <Button variant="link" onClick={() => setShapeType('eraser')}
                        onContextMenu={e => { e.preventDefault(); setEraserMenuOpen(v => !v); }} style={{
                        flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                        color: shapeType === 'eraser' ? '#0d6efd' : '#555',
                        background: shapeType === 'eraser' ? 'rgba(13,110,253,0.12)' : 'transparent',
                    }}>
                        <MdOutlineAutoDelete />
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setEraserMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {eraserMenuOpen && (
                    <div style={{ ...dropdownStyle, minWidth: '140px', display: 'flex' }}>
                        <div>
                            {([
                                { mode: 'shapes' as const, label: 'Remove Shapes', icon: '🗑️' },
                                { mode: 'vertices' as const, label: 'Remove Vertices', icon: '✕' },
                                { mode: 'line-split' as const, label: 'Split by Line', icon: '✂️' },
                            ]).map(({ mode, label, icon }) => (
                                <button key={mode}
                                    onClick={() => {
                                        setEraserMode(mode);
                                        setShapeType('eraser');
                                        if (mode === 'vertices' || mode === 'line-split') {
                                            setVertexSubmenuOpen(true);
                                        } else {
                                            setEraserMenuOpen(false);
                                            setVertexSubmenuOpen(false);
                                        }
                                    }}
                                    style={menuItemStyle(eraserMode === mode)}>
                                    <span style={{ fontSize: '0.9rem' }}>{icon}</span>
                                    {label}
                                    {(mode === 'vertices' || mode === 'line-split') && <span style={{ marginLeft: 'auto', fontSize: '0.7rem' }}>▶</span>}
                                </button>
                            ))}
                        </div>
                        {vertexSubmenuOpen && eraserMode === 'vertices' && (
                            <div style={{ borderLeft: '1px solid #ddd', paddingLeft: '12px', paddingRight: '12px', minWidth: '120px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '8px' }}>
                                <label style={{ fontSize: '0.75rem', fontWeight: 'bold', margin: 0 }}>Radius</label>
                                <input
                                    type="range"
                                    min="5"
                                    max="100"
                                    value={vertexRemovalRadius}
                                    onChange={(e) => setVertexRemovalRadius(Number(e.target.value))}
                                    style={{ width: '100%' }}
                                />
                                <div style={{ fontSize: '0.75rem', textAlign: 'center' }}>{vertexRemovalRadius}px</div>
                            </div>
                        )}
                        {vertexSubmenuOpen && eraserMode === 'line-split' && (
                            <div style={{ borderLeft: '1px solid #ddd', paddingLeft: '12px', paddingRight: '12px', minWidth: '150px', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '8px' }}>
                                <label style={{ fontSize: '0.75rem', fontWeight: 'bold', margin: 0 }}>Cuts</label>
                                <select value={lineSplitScope}
                                    onChange={e => setLineSplitScope(e.target.value as 'selected' | 'all')}
                                    style={{ fontSize: '0.72rem', padding: '2px 4px' }}>
                                    <option value="selected">Selected Polygons</option>
                                    <option value="all">All Visible Polygons</option>
                                </select>
                                <label style={{ fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '4px', margin: 0 }}>
                                    <input type="checkbox" checked={lineSplitSnap}
                                        onChange={e => setLineSplitSnap(e.target.checked)} />
                                    Snap to vertices
                                </label>
                                {lineSplitSnap && (
                                    <>
                                        <label style={{ fontSize: '0.75rem', fontWeight: 'bold', margin: 0 }}>Snap radius</label>
                                        <input
                                            type="range"
                                            min="5"
                                            max="100"
                                            value={lineSplitSnapRadius}
                                            onChange={(e) => setLineSplitSnapRadius(Number(e.target.value))}
                                            style={{ width: '100%' }}
                                        />
                                        <div style={{ fontSize: '0.75rem', textAlign: 'center' }}>{lineSplitSnapRadius}px</div>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>

            <ToolSep />

            <ToolBtn tip="Smart Shape" active={activeTab=='smart'}
                onClick={() => { setActiveTab('smart'); setSelectedShapeIds([]); }}>
                <TbGeometry />
            </ToolBtn>

            <ToolBtn tip="Shape Module" active={activeTab=='module'}
                onClick={() => { setActiveTab('module'); setSelectedShapeIds([]); }}>
                <SiJfrogpipelines />
            </ToolBtn>

            <ToolBtn tip="Text" active={false} onClick={onOpenTextTool}>
                <span style={{ fontWeight: 700, fontSize: '1rem', lineHeight: 1, fontFamily: 'serif' }}>T</span>
            </ToolBtn>

            <ToolSep />

            {/* Lattice Element split button (moved to bottom) */}
            <div ref={latticeMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={<Tooltip>{LATTICE_ELEMENTS.find(e => e.kind === latticeElementType)?.label ?? 'Lattice'}</Tooltip>}>
                    <Button variant="link" onClick={() => setActiveTab('lattice')}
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

            <ToolBtn tip="Create Pattern" active={activeTab==='pattern'}
                onClick={() => setActiveTab('pattern')}>
                <MdPattern />
            </ToolBtn>

        </div>
    );
}

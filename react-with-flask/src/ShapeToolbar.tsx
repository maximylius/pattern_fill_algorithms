import React from 'react';
import { Button, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { MdOutlineRectangle, MdOutlineSquare, MdPanTool, MdOutlineTabUnselected, MdAdd, MdRemove } from 'react-icons/md';
import { FaPen, FaMousePointer } from 'react-icons/fa';
import { TbGeometry } from 'react-icons/tb';
import { RxDrawingPin, RxDrawingPinFilled } from 'react-icons/rx';
import { GiLasso } from 'react-icons/gi';
import { SiJfrogpipelines } from 'react-icons/si';
import { MdOutlineAutoDelete } from 'react-icons/md';
import { ToolBtn, ToolSep } from './ToolBtn';
import type { DumbShapeKind, SelectionMode, SvgPolygon, SelectedShapeEntry } from './types';

const DUMB_SHAPES: { kind: DumbShapeKind; label: string; icon: React.ReactNode }[] = [
    { kind: 'circle',    label: 'Circle',    icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'ellipse',   label: 'Ellipse',   icon: <svg viewBox="0 0 14 10" width="1.4em" height="1em" style={{ display: 'inline-block' }}><ellipse cx="7" cy="5" rx="6" ry="4" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'rectangle', label: 'Rectangle', icon: <MdOutlineRectangle /> },
    { kind: 'square',    label: 'Square',    icon: <MdOutlineSquare /> },
];

type LatticeElementType = 'Square' | 'Hexagon' | 'Triangle' | 'Kairo Pentagon' | 'Octa-Square: Octagon' | 'Octa-Square: Square' | '';

const LATTICE_ELEMENTS: { kind: LatticeElementType; label: string; icon: React.ReactNode }[] = [
    { kind: 'Square', label: 'Square', icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><rect x="1" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/><rect x="5" y="1" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/><rect x="1" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/><rect x="5" y="5" width="3" height="3" fill="none" stroke="currentColor" strokeWidth="0.5"/></svg> },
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

const DUMB_SHAPE_KINDS = ['circle', 'ellipse', 'rectangle', 'square'] as const;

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

type DrawingTool = 'freehand' | 'click-poly';
type EraserMode = 'shapes' | 'vertices';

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
    showSmartShapeForm: boolean;
    setShowSmartShapeForm: React.Dispatch<React.SetStateAction<boolean>>;
    showChainModules: boolean;
    setShowChainModules: React.Dispatch<React.SetStateAction<boolean>>;
    showLatticeElement: boolean;
    setShowLatticeElement: React.Dispatch<React.SetStateAction<boolean>>;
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
    substractMode: boolean;
    setSubstractMode: (v: boolean) => void;
}

const DRAWING_TOOLS: { kind: DrawingTool; label: string; icon: React.ReactNode }[] = [
    { kind: 'freehand',   label: 'Freehand',       icon: <FaPen /> },
    { kind: 'click-poly', label: 'Click Polygon',  icon: <RxDrawingPin /> },
];

export default function ShapeToolbar({
    shapeType, setShapeType,
    currentShape,
    drawingTool, setDrawingTool, drawingMenuOpen, setDrawingMenuOpen, drawingMenuRef,
    dumbShapeType, setDumbShapeType, dumbShapeMenuOpen, setDumbShapeMenuOpen, dumbShapeMenuRef,
    selectionTool, setSelectionTool, selectionMode, setSelectionMode,
    selectionMenuOpen, setSelectionMenuOpen, selectionMenuRef,
    showSmartShapeForm, setShowSmartShapeForm,
    showChainModules, setShowChainModules,
    showLatticeElement, setShowLatticeElement,
    latticeElementType, setLatticeElementType,
    latticeMenuOpen, setLatticeMenuOpen, latticeMenuRef,
    setSelectedShapeIds,
    onEndClickPolygon,
    eraserMode, setEraserMode, eraserMenuOpen, setEraserMenuOpen, eraserMenuRef,
    vertexRemovalRadius, setVertexRemovalRadius,
    substractMode, setSubstractMode,
}: ShapeToolbarProps) {
    const [vertexSubmenuOpen, setVertexSubmenuOpen] = React.useState(false);
    const dumbActive = (DUMB_SHAPE_KINDS as readonly string[]).includes(shapeType);
    const selActive = shapeType === 'freehand-selection' || shapeType === 'rectangle-selection' || shapeType === 'click-only-selection';
    const drawingActive = shapeType === 'freehand' || shapeType === 'click-poly';
    const endingClickPoly = shapeType === 'click-poly' && !!currentShape;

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
                    <Button variant="link" onClick={() => setShapeType(selectionTool)} style={{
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

            {/* Drawing tool split button (Freehand / Click Polygon) */}
            <div ref={drawingMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={
                    <Tooltip>{endingClickPoly ? 'End Polygon' : DRAWING_TOOLS.find(t => t.kind === drawingTool)?.label}</Tooltip>
                }>
                    <Button variant="link"
                        onClick={endingClickPoly ? onEndClickPolygon : () => setShapeType(drawingTool)}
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
                    <div style={{ ...dropdownStyle, minWidth: '130px' }}>
                        {DRAWING_TOOLS.map(({ kind, label, icon }) => (
                            <button key={kind}
                                onClick={() => { setDrawingTool(kind); setShapeType(kind); setDrawingMenuOpen(false); }}
                                style={menuItemStyle(drawingTool === kind)}>
                                <span style={{ fontSize: '1rem', lineHeight: 1 }}>{icon}</span>
                                {label}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            {/* Dumb Shape split button */}
            <div ref={dumbShapeMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={<Tooltip>{DUMB_SHAPES.find(s => s.kind === dumbShapeType)?.label ?? 'Shape'}</Tooltip>}>
                    <Button variant="link" onClick={() => setShapeType(dumbShapeType)} style={{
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
                                style={menuItemStyle(dumbShapeType === kind)}>
                                <span style={{ fontSize: '1rem', lineHeight: 1 }}>{icon}</span>
                                {label}
                            </button>
                        ))}
                    </div>
                )}
            </div>

            <ToolBtn tip="Smart Shape" active={showSmartShapeForm}
                onClick={() => { setShowSmartShapeForm(v => !v); setSelectedShapeIds([]); }}>
                <TbGeometry />
            </ToolBtn>

            <ToolBtn tip="Chain Modules" active={showChainModules}
                onClick={() => { setShowChainModules(v => !v); setSelectedShapeIds([]); }}>
                <SiJfrogpipelines />
            </ToolBtn>

            <ToolSep />

            {/* Add/Substract mode toggle button */}
            <OverlayTrigger placement="right" overlay={
                <Tooltip>
                    {substractMode ? 'Mode: Substract' : 'Mode: Add'}
                </Tooltip>
            }>
                <Button variant="link" onClick={() => setSubstractMode(!substractMode)} style={{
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
                        Eraser ({eraserMode === 'shapes' ? 'Shapes' : 'Vertices'})
                    </Tooltip>
                }>
                    <Button variant="link" onClick={() => setShapeType('eraser')} style={{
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
                            ]).map(({ mode, label, icon }) => (
                                <button key={mode}
                                    onClick={() => {
                                        setEraserMode(mode);
                                        setShapeType('eraser');
                                        if (mode === 'vertices') {
                                            setVertexSubmenuOpen(true);
                                        } else {
                                            setEraserMenuOpen(false);
                                            setVertexSubmenuOpen(false);
                                        }
                                    }}
                                    style={menuItemStyle(eraserMode === mode)}>
                                    <span style={{ fontSize: '0.9rem' }}>{icon}</span>
                                    {label}
                                    {mode === 'vertices' && <span style={{ marginLeft: 'auto', fontSize: '0.7rem' }}>▶</span>}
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
                    </div>
                )}
            </div>

            <ToolSep />

            {/* Lattice Element split button (moved to bottom) */}
            <div ref={latticeMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={<Tooltip>{LATTICE_ELEMENTS.find(e => e.kind === latticeElementType)?.label ?? 'Lattice'}</Tooltip>}>
                    <Button variant="link" onClick={() => setShowLatticeElement(v => !v)} style={{
                        flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                        color: showLatticeElement ? '#0d6efd' : '#555',
                        background: showLatticeElement ? 'rgba(13,110,253,0.12)' : 'transparent',
                    }}>
                        {LATTICE_ELEMENTS.find(e => e.kind === latticeElementType)?.icon}
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setLatticeMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {latticeMenuOpen && (
                    <div style={{ ...dropdownStyle, minWidth: '160px' }}>
                        {LATTICE_ELEMENTS.map(({ kind, label, icon }) => (
                            <button key={kind} onClick={() => { setLatticeElementType(kind); setShowLatticeElement(true); setLatticeMenuOpen(false); }}
                                style={menuItemStyle(latticeElementType === kind && showLatticeElement)}>
                                <span style={{ fontSize: '1rem', lineHeight: 1 }}>{icon}</span>
                                {label}
                            </button>
                        ))}
                        <div style={{ borderTop: '1px solid #e5e5e5', margin: '4px 0' }} />
                        <button onClick={() => { setShowLatticeElement(true); setLatticeMenuOpen(false); }}
                            style={{ ...menuItemStyle(false), justifyContent: 'center', fontSize: '0.75rem', fontWeight: 600, textTransform: 'uppercase', color: '#666' }}>
                            ⚙️ Configure
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}

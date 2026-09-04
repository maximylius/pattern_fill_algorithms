import React, { useState, useRef } from 'react';
import { Button, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { MdOutlineRectangle, MdOutlineSquare, MdPanTool, MdOutlineTabUnselected, MdPolyline, MdShowChart, MdLink } from 'react-icons/md';
import { FaPen, FaMousePointer, FaPaintBrush } from 'react-icons/fa';
import { TbGeometry } from 'react-icons/tb';
import { RxDrawingPin, RxDrawingPinFilled } from 'react-icons/rx';
import { GiLasso } from 'react-icons/gi';
import { SiJfrogpipelines } from 'react-icons/si';
import { MdPattern } from 'react-icons/md';
import { ToolBtn, ToolSep } from './ToolBtn';
import { useEditorStore } from '../../../stores/editorStore';
import { useCloseOnOutsideClick } from '../../../hooks/useCloseOnOutsideClick';
import { useGlobalDragModeSync } from './useGlobalDragModeSync';
import { getSimpleShapeFavorites } from './simpleShapeFavorites';
import BrowseSimpleShapesModal from './BrowseSimpleShapesModal';
import type { DumbShapeKind, SelectionMode, SvgPolygon, SelectedShapeEntry, ShapesDict } from '../../../types';
import type { LinePenOptions } from '../utils/line-polygon';
import { normalizeShapePoints, DEFAULT_PEN_OPTIONS } from '../utils/line-polygon';
import { JoystickSlider } from '../utils/JoystickSlider';

// ---------------------------------------------------------------------------
// Brush presets -- 4 starting-point configs (ROADMAP ask) covering distinctly different brush
// personalities, plus a per-preset "Restore Default" back to these factory values. Deliberately
// NOT a fixed, read-only set: switching presets preserves whatever you last tweaked on EACH one
// (see `selectBrushPreset`'s own doc comment) -- only the explicit Restore button snaps the
// CURRENTLY selected preset back to its factory config below; the other three keep whatever state
// they were last left in, exactly as asked ("if i modify one brush, then use another and then go
// back to the first it shall retain my modification unless i pressed the reset").
// ---------------------------------------------------------------------------
const BRUSH_PRESET_NAMES = ['Fountain Pen', 'Marker', 'Calligraphy', 'Pencil'] as const;

const BRUSH_PRESET_FACTORY_DEFAULTS: LinePenOptions[] = [
    // Fountain Pen -- classic tapered ink line, moderate pressure response, smoothed.
    {
        ...DEFAULT_PEN_OPTIONS, penScaleX: 60, penScaleYPercent: 100, tipShape: 'circle', tipAngle: 0,
        pressureDynamics: 0.8, referenceSpeed: 1, taperStart: 0.3, taperEnd: 0.3,
        jitterFilterMs: 40, smoothSimplifyTolerance: 0, smoothBufferDistance: 8,
    },
    // Marker -- bold, constant width, crisp edges, no dynamics/taper at all.
    {
        ...DEFAULT_PEN_OPTIONS, penScaleX: 100, penScaleYPercent: 100, tipShape: 'square', tipAngle: 0,
        pressureDynamics: 0, referenceSpeed: 1, taperStart: 0, taperEnd: 0,
        jitterFilterMs: 10, smoothSimplifyTolerance: 0, smoothBufferDistance: 0,
    },
    // Calligraphy -- flat angled nib (square tip, rotated + squashed), dramatic pressure swing.
    {
        ...DEFAULT_PEN_OPTIONS, penScaleX: 80, penScaleYPercent: 30, tipShape: 'square', tipAngle: 45,
        pressureDynamics: 1.2, referenceSpeed: 1, taperStart: 0.4, taperEnd: 0.4,
        jitterFilterMs: 50, smoothSimplifyTolerance: 0, smoothBufferDistance: 6,
    },
    // Pencil -- thin, light pressure response, jitter left in (unfiltered) for a sketchy texture,
    // no smoothing pass so small natural wobbles stay visible.
    {
        ...DEFAULT_PEN_OPTIONS, penScaleX: 40, penScaleYPercent: 100, tipShape: 'circle', tipAngle: 0,
        pressureDynamics: 0.3, referenceSpeed: 1, taperStart: 0.1, taperEnd: 0.1,
        jitterFilterMs: 0, smoothSimplifyTolerance: 0, smoothBufferDistance: 0,
    },
];

const BRUSH_PRESETS_STORAGE_KEY = 'brushPresets';

function loadBrushPresets(): LinePenOptions[] {
    try {
        const raw = localStorage.getItem(BRUSH_PRESETS_STORAGE_KEY);
        if (!raw) return BRUSH_PRESET_FACTORY_DEFAULTS.map(p => ({ ...p }));
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length !== BRUSH_PRESET_FACTORY_DEFAULTS.length) {
            return BRUSH_PRESET_FACTORY_DEFAULTS.map(p => ({ ...p }));
        }
        // Merge onto the factory defaults so a preset saved before some later LinePenOptions field
        // was added still gets a sane value for it, rather than `undefined`.
        return parsed.map((saved, i) => ({ ...BRUSH_PRESET_FACTORY_DEFAULTS[i], ...saved }));
    } catch {
        return BRUSH_PRESET_FACTORY_DEFAULTS.map(p => ({ ...p }));
    }
}

function saveBrushPresets(presets: LinePenOptions[]): void {
    try {
        localStorage.setItem(BRUSH_PRESETS_STORAGE_KEY, JSON.stringify(presets));
    } catch { /* best-effort -- a full/blocked localStorage just means presets aren't remembered */ }
}

/** Compact label+slider+value row (ROADMAP: "make the brush tool settings more compact") --
 *  one line instead of label-above/value-below, reused across the brush menu's plain
 *  `<input type=range>` rows (JoystickSlider has its own `inline` prop for the same layout).
 *  ROADMAP: "all the inputs shall have an input field additional to their slider" -- the
 *  trailing readout is now a real editable `<input type=number>` (was a plain, read-only `<span>`)
 *  sharing the exact same `onChange` the slider itself uses (both fire a plain `Event` with a
 *  numeric-looking `target.value`, so one handler serves both controls with no branching needed).
 *  `unit` renders as a light-grey suffix INSIDE the input via an absolutely-positioned overlay
 *  span (a real `<input>` can't render trailing text itself) -- `pointerEvents: 'none'` so it
 *  never intercepts clicks meant for the input underneath. */
function CompactSliderRow({ label, value, unit = '', displayValue, ...rangeProps }: {
    label: string;
    value: number;
    unit?: string;
    /** Override what's shown next to the slider (e.g. a % readout) when it differs from `value`. */
    displayValue?: string | number;
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value'>) {
    const shownValue = displayValue ?? value;
    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0, minWidth: '4.2rem' }}>{label}</label>
            <input type="range" value={value} style={{ flex: 1, width: 'auto' }} {...rangeProps} />
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flexShrink: 0, width: '3.6rem' }}>
                <input type="number" value={shownValue} step={rangeProps.step} min={rangeProps.min} max={rangeProps.max}
                    onChange={rangeProps.onChange as React.ChangeEventHandler<HTMLInputElement>}
                    style={{ display: 'block', boxSizing: 'border-box', fontSize: '0.72rem', width: '100%', padding: '1px 2px', paddingRight: unit ? '1.1rem' : '2px', border: '1px solid #ccc', borderRadius: '3px', textAlign: 'right' }} />
                {unit && (
                    <span style={{ position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)', fontSize: '0.65rem', color: '#aaa', pointerEvents: 'none' }}>
                        {unit}
                    </span>
                )}
            </div>
        </div>
    );
}

export const DUMB_SHAPES: { kind: DumbShapeKind; label: string; icon: React.ReactNode; tags: string[] }[] = [
    { kind: 'circle',         label: 'Circle',             tags: ['circular'],      icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><circle cx="5" cy="5" r="4" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'ellipse',        label: 'Ellipse',            tags: ['circular'],      icon: <svg viewBox="0 0 14 10" width="1.4em" height="1em" style={{ display: 'inline-block' }}><ellipse cx="7" cy="5" rx="6" ry="4" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'rectangle',      label: 'Rectangle',          tags: ['quadrilateral'], icon: <MdOutlineRectangle /> },
    { kind: 'square',         label: 'Square',             tags: ['quadrilateral'], icon: <MdOutlineSquare /> },
    { kind: 'triangle-eq',    label: 'Equi Triangle',  tags: ['triangle'],      icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 9,9 1,9" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    { kind: 'triangle-right', label: '90° Triangle',   tags: ['triangle'],      icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="1,1 9,9 1,9" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
    // ROADMAP 35: "browsable simple-shapes tool" -- Lozenge added as a distinct, certain
    // construction (diamond touching each bounding-box edge midpoint, following the box's own
    // aspect ratio rather than being forced square). Regular n-gons (pentagon, hexagon, ...) are
    // already reachable via the existing Circle shape's own "n Segments" slider, so not
    // duplicated here as separate catalog entries.
    { kind: 'lozenge',        label: 'Lozenge',            tags: ['quadrilateral'], icon: <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}><polygon points="5,1 9,5 5,9 1,5" fill="none" stroke="currentColor" strokeWidth="0.8"/></svg> },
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

/** Shared inline styles for dropdown menu items -- exported since CanvasHeaderTools.tsx's own
 *  arrow-flyout menus (e.g. Split Path's mode picker) reuse the exact same look. */
export function menuItemStyle(active: boolean): React.CSSProperties {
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
export type EraserMode = 'shapes' | 'vertices';

interface ShapeToolbarProps {
    shapeType: string;
    setShapeType: (t: string) => void;
    currentShape: SvgPolygon | null;
    outlineTool: OutlineTool;
    brushTool: BrushTool;
    brushMenuOpen: boolean;
    setBrushMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    brushMenuRef: React.RefObject<HTMLDivElement | null>;
    dumbShapeType: DumbShapeKind;
    setDumbShapeType: (k: DumbShapeKind) => void;
    nSegmentsDump: number;
    setnSegmentsDump: (n: number) => void;
    rotationDumb: number;
    setRotationDumb: (n: number) => void;
    selectionMode: SelectionMode;
    setSelectionMode: (m: SelectionMode) => void;
    activeTab: string,
    setActiveTab: React.Dispatch<React.SetStateAction<string>>;
    onOpenTextTool: () => void;
    latticeElementType: LatticeElementType;
    setLatticeElementType: React.Dispatch<React.SetStateAction<LatticeElementType>>;
    setSelectedShapeIds: React.Dispatch<React.SetStateAction<SelectedShapeEntry[]>>;
    onEndClickPolygon: React.MouseEventHandler;
    /** Split Path -- its own dedicated mode (not a variant of Substract): a finalized Vector
     *  Path always splits every shape it crosses via performPathSplit(), regardless of whether
     *  Substract is also toggled on. */
    splitPathMode: boolean;
    setSplitPathMode: (v: boolean) => void;
    linePenOptions: LinePenOptions;
    setLinePenOptions: (opts: LinePenOptions) => void;
    shapes: ShapesDict;
    vectorPathTool: 'draw-vector-path' | 'vector-path';
}

export default function ShapeToolbar({
    shapeType, setShapeType,
    currentShape,
    outlineTool, brushTool,
    brushMenuOpen, setBrushMenuOpen, brushMenuRef,
    dumbShapeType, setDumbShapeType,
    nSegmentsDump, setnSegmentsDump,
    rotationDumb, setRotationDumb,
    selectionMode, setSelectionMode,
    activeTab, setActiveTab,
    onOpenTextTool,
    latticeElementType, setLatticeElementType,
    setSelectedShapeIds,
    onEndClickPolygon,
    splitPathMode, setSplitPathMode,
    linePenOptions, setLinePenOptions,
    shapes,
    vectorPathTool,
}: ShapeToolbarProps) {
    // Roadmap ask: highlight the Pan tool while a middle-mouse-button pan is in progress, even if
    // some other tool is actually selected (usePanZoom.ts's `isPanning` covers exactly that
    // temporary-pan case, alongside the persistent "Pan tool actually selected" case below).
    const isPanning = useEditorStore(s => s.isPanning);
    const enableBrushCornerSegmentation = useEditorStore(s => s.enableBrushCornerSegmentation);
    const setEnableBrushCornerSegmentation = useEditorStore(s => s.setEnableBrushCornerSegmentation);
    // ROADMAP ("continue refactoring P_Shapes... a lot of prop-drilling instead of relying on
    // Zustand"): `globalDragMode` (read-only here) and `selectionTool` used to be prop-drilled
    // from P_Shapes.tsx; both are store-backed now (editorStore.ts's ToolSlice) since
    // CanvasHeaderTools.tsx (a sibling, not a parent/child of this component) needs
    // `globalDragMode` too, and `useGlobalDragModeSync` below needs both.
    const globalDragMode = useEditorStore(s => s.globalDragMode);
    const selectionTool = useEditorStore(s => s.selectionTool);
    const setSelectionTool = useEditorStore(s => s.setSelectionTool);
    useGlobalDragModeSync();

    // ROADMAP ("continue refactoring P_Shapes into smaller components" -- "think about which
    // parts actually cause the component to re-render... moving state into its own hook/store
    // slice is more valuable than moving an equally-sized pure effect"): these 3 dropdowns' own
    // open/closed state used to live in P_Shapes.tsx purely so it could be threaded down as props
    // -- nothing outside THIS component ever read them, so every toggle forced the whole
    // ~3,300-line parent to re-render for zero benefit. Moved down to where they're actually used;
    // `brushMenuOpen` stays lifted (P_Shapes.tsx's own brush-tip-preview overlay also reads it).
    const [dumbShapeMenuOpen, setDumbShapeMenuOpen] = useState(false);
    const dumbShapeMenuRef = useRef<HTMLDivElement>(null);
    // ROADMAP ("browse option in simple shapes... modal... favorites... the favorite (by default
    // what we currently have) are those available in this quick access simple shapes") --
    // `simpleShapeFavorites` gates which DUMB_SHAPES entries show in the quick-access dropdown
    // below; `BrowseSimpleShapesModal.tsx` is the actual browse/search/tag/favorite UI.
    const [simpleShapeFavorites, setSimpleShapeFavorites] = useState<Set<DumbShapeKind>>(() => getSimpleShapeFavorites());
    const [browseSimpleShapesOpen, setBrowseSimpleShapesOpen] = useState(false);
    const [selectionMenuOpen, setSelectionMenuOpen] = useState(false);
    const selectionMenuRef = useRef<HTMLDivElement>(null);
    const [latticeMenuOpen, setLatticeMenuOpen] = useState(false);
    const latticeMenuRef = useRef<HTMLDivElement>(null);
    // ROADMAP ("the draw outline tool and vector path tool shall also inherit the applicable
    // config options from the brush tool... jitter filter... configurable in the little arrow
    // menu"): both reuse Brush's own arrow-flyout convention, reading/writing the SAME shared
    // `linePenOptions` Brush's own menu does -- literally inherited config, not a parallel copy.
    // Only the options that are actually applicable to a thin/un-widened path are exposed (see
    // useOutlineVectorPathDrawing.ts's own comments on why tip-shape/width/taper/pressure/
    // line-style don't transfer without a much larger "render as a filled stroke" rework).
    const [outlineMenuOpen, setOutlineMenuOpen] = useState(false);
    const outlineMenuRef = useRef<HTMLDivElement>(null);
    const [vectorPathMenuOpen, setVectorPathMenuOpen] = useState(false);
    const vectorPathMenuRef = useRef<HTMLDivElement>(null);
    useCloseOnOutsideClick(dumbShapeMenuOpen, dumbShapeMenuRef, () => setDumbShapeMenuOpen(false));
    useCloseOnOutsideClick(selectionMenuOpen, selectionMenuRef, () => setSelectionMenuOpen(false));
    useCloseOnOutsideClick(latticeMenuOpen, latticeMenuRef, () => setLatticeMenuOpen(false));
    useCloseOnOutsideClick(outlineMenuOpen, outlineMenuRef, () => setOutlineMenuOpen(false));
    useCloseOnOutsideClick(vectorPathMenuOpen, vectorPathMenuRef, () => setVectorPathMenuOpen(false));

    // Brush presets (see the module-level doc comment above BRUSH_PRESET_NAMES) -- `brushPresets`
    // holds each slot's CURRENT (possibly user-modified) config, `activeBrushPreset` tracks which
    // slot the live `linePenOptions` currently belongs to (null once you've drifted from all four
    // without explicitly picking one, e.g. right after loading a saved project).
    const [brushPresets, setBrushPresets] = useState<LinePenOptions[]>(() => loadBrushPresets());
    const [activeBrushPreset, setActiveBrushPreset] = useState<number | null>(null);
    /** Switching presets saves your current tweaks into whichever slot you're LEAVING (so they're
     *  not lost), then loads the target slot's own (possibly previously modified) config -- per
     *  the explicit ask, only the Restore button below snaps a slot back to its factory config. */
    const selectBrushPreset = (i: number) => {
        if (activeBrushPreset !== null && activeBrushPreset !== i) {
            setBrushPresets(prev => {
                const next = [...prev];
                next[activeBrushPreset] = linePenOptions;
                saveBrushPresets(next);
                return next;
            });
        }
        setLinePenOptions(brushPresets[i]);
        setActiveBrushPreset(i);
    };
    const restoreBrushPresetDefault = () => {
        if (activeBrushPreset === null) { setLinePenOptions(DEFAULT_PEN_OPTIONS); return; }
        const factory = BRUSH_PRESET_FACTORY_DEFAULTS[activeBrushPreset];
        setBrushPresets(prev => {
            const next = [...prev];
            next[activeBrushPreset] = factory;
            saveBrushPresets(next);
            return next;
        });
        setLinePenOptions(factory);
    };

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
                        onContextMenu={e => { e.preventDefault(); setSelectionMenuOpen(v => !v); }} id="tool-select" data-testid="tool-select" style={{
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
            
            <ToolSep />
            
            {/* Outline tool (Draw / Click, driven by the global Drag/Click toggle at the bottom
                of the toolbar). Split button since Outline's own freehand drag can now inherit
                jitter/simplify/morph-filter config from Brush (see the arrow-menu note above). */}
            <div ref={outlineMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={
                    <Tooltip>{endingClickOutline ? 'End Polygon' : (outlineTool === 'click-poly' ? 'Click Outline' : 'Draw Outline')}</Tooltip>
                }>
                    <Button variant="link"
                        onClick={endingClickOutline ? onEndClickPolygon : () => setShapeType(outlineTool)}
                        id="tool-drawing" data-testid="tool-drawing"
                        style={{
                            flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                            color: outlineActive ? '#0d6efd' : '#555',
                            background: outlineActive ? 'rgba(13,110,253,0.12)' : 'transparent',
                        }}>
                        {endingClickOutline ? <RxDrawingPinFilled /> : (outlineTool === 'click-poly' ? <RxDrawingPin /> : <FaPen />)}
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setOutlineMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {outlineMenuOpen && (
                    <div style={{ ...dropdownStyle, minWidth: '190px', display: 'flex', flexDirection: 'column', gap: '5px', padding: '6px 8px' }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 'bold' }}>Outline (inherited from Brush)</span>
                        {/* Only applies to the DRAW (freehand-drag) sub-mode -- Click Outline has
                            no continuous mouse sampling to filter/reduce, see
                            useOutlineVectorPathDrawing.ts's own comments. */}
                        <CompactSliderRow label="Jitter Filter" unit="ms" value={linePenOptions.jitterFilterMs}
                            min={0} max={150} step={5}
                            onChange={e => setLinePenOptions({ ...linePenOptions, jitterFilterMs: Number(e.target.value) })} />
                        <CompactSliderRow label="Simplify" unit="%" value={linePenOptions.smoothSimplifyTolerance}
                            min={0} max={25} step={1}
                            onChange={e => setLinePenOptions({ ...linePenOptions, smoothSimplifyTolerance: Number(e.target.value) })} />
                        <CompactSliderRow label="Morph Filter" unit="%" value={linePenOptions.smoothBufferDistance}
                            min={0} max={100} step={1}
                            onChange={e => setLinePenOptions({ ...linePenOptions, smoothBufferDistance: Number(e.target.value) })} />
                    </div>
                )}
            </div>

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
                        onContextMenu={e => {
                            e.preventDefault();
                            // Opening the config menu (right-click) means you're about to draw
                            // with it -- it used to only toggle the menu, leaving the tool
                            // inactive until a SEPARATE left-click, so configuring the brush and
                            // then drawing needed two clicks. Activate the tool at the same time.
                            setBrushMenuOpen(v => !v);
                            if (!endingClickBrush) setShapeType(brushTool);
                        }}
                        id="tool-brush" data-testid="tool-brush"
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
                <button onClick={() => { setBrushMenuOpen(v => !v); if (!endingClickBrush) setShapeType(brushTool); }} style={arrowBtnStyle}>▾</button>
                {brushMenuOpen && (
                    // BUG FIX ("the brush config window should start a bit higher up, it extends
                    // below screen"): `maxHeight: 80vh` alone wasn't enough -- it caps the BOX's
                    // own height, but the box still starts at `top: 0` (dropdownStyle's default,
                    // aligned with the button's own top edge), which itself already sits well down
                    // the toolbar (Pan/Click-select/Selection/separator/Outline all above Brush) --
                    // an 80vh-tall box starting that far down still pushes its bottom edge past the
                    // viewport on anything but a tall screen. `top: -140px` shifts the whole box
                    // upward (same fix direction as Color Fill's `bottom: 0` anchor further down
                    // the toolbar, just the opposite offset since Brush sits near the TOP instead)
                    // -- combined with the existing maxHeight+scroll, keeps far more of it on-screen
                    // without needing to measure the button's exact position.
                    <div style={{ ...dropdownStyle, top: '-140px', minWidth: '180px', display: 'flex', flexDirection: 'column', gap: '5px', padding: '6px 8px', maxHeight: '80vh', overflowY: 'auto' }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 'bold' }}>Brush</span>

                        {/* Presets (ROADMAP ask): 4 starting-point configs + a Restore button for
                            whichever one is currently active. Switching presets preserves your own
                            tweaks on each one -- only Restore snaps the active slot back to its
                            factory config (see selectBrushPreset/restoreBrushPresetDefault). */}
                        <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap' }}>
                            {BRUSH_PRESET_NAMES.map((name, i) => (
                                <Button key={name} size="sm"
                                    variant={activeBrushPreset === i ? 'primary' : 'outline-secondary'}
                                    onClick={() => selectBrushPreset(i)}
                                    style={{ fontSize: '0.68rem', padding: '2px 6px', flex: '1 1 auto' }}>
                                    {name}
                                </Button>
                            ))}
                        </div>
                        <hr style={{ margin: '2px 0', opacity: 0.2 }} />

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                                <JoystickSlider
                                    inline
                                    editable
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
                                    <input type="range" min="0" max="360" value={linePenOptions.tipAngle}
                                        onChange={e => setLinePenOptions({ ...linePenOptions, tipAngle: Number(e.target.value) })}
                                        style={{ flex: 1, width: 'auto' }} />
                                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center', flexShrink: 0, width: '3.6rem' }}>
                                        <input type="number" min={0} max={360} value={linePenOptions.tipAngle}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, tipAngle: Math.max(0, Math.min(360, Number(e.target.value) || 0)) })}
                                            style={{ display: 'block', boxSizing: 'border-box', fontSize: '0.72rem', width: '100%', padding: '1px 2px', paddingRight: '1.1rem', border: '1px solid #ced4da', borderRadius: '3px', textAlign: 'right' }} />
                                        <span style={{ position: 'absolute', right: '4px', top: '50%', transform: 'translateY(-50%)', fontSize: '0.65rem', color: '#aaa', pointerEvents: 'none' }}>°</span>
                                    </div>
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
                                            min={1} max={300} step={1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, penScaleYPercent: Number(e.target.value) })} />

                                        <CompactSliderRow label="Pressure" value={linePenOptions.pressureDynamics}
                                            min={0} max={3} step={0.1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, pressureDynamics: Number(e.target.value) })} />

                                        <CompactSliderRow label="Taper Start" unit="s" value={linePenOptions.taperStart}
                                            min={0} max={2} step={0.1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, taperStart: Number(e.target.value) })} />

                                        <CompactSliderRow label="Taper End" unit="s" value={linePenOptions.taperEnd}
                                            min={0} max={2} step={0.1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, taperEnd: Number(e.target.value) })} />

                                        {/* Live time-based low-pass on raw mouse samples, applied as they're captured
                                            (not a post-process) -- reduces mouse/pen jitter before it ever reaches the
                                            captured point stream, separate from "Closing" below which fixes up bigger
                                            real kinks/gaps AFTER the fact via a buffer round-trip. 0 = off. */}
                                        <CompactSliderRow label="Jitter Filter" unit="ms" value={linePenOptions.jitterFilterMs}
                                            min={0} max={150} step={5}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, jitterFilterMs: Number(e.target.value) })} />

                                        {/* Point-count reduction's SHAPE half only (simplifyStrokeForFidelity,
                                            line-polygon.ts) -- a captured point survives if the direction change
                                            across it exceeds this many degrees. Exposed directly so curve
                                            smoothness can be tuned/debugged: too aggressive a value here can
                                            visibly flatten a real curve into facets. */}
                                        <CompactSliderRow label="Simplify Angle" unit="°" value={linePenOptions.shapeAngleToleranceDeg}
                                            min={0} max={15} step={0.5}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, shapeAngleToleranceDeg: Number(e.target.value) })} />

                                        {/* Was labeled "Closing" (a real morphological closing -- positive buffer then
                                            an equal negative one). Per direct request the underlying operation
                                            switched to a morphological OPENING (negative buffer then positive --
                                            `open_geom` in api/py_patterns/geom_helpers/smooth.py), applied per
                                            path-angle-segment (see splitPathByAngle/CHANGELOG): closing bridges nearby-
                                            but-separate parts of a stroke (a "U"'s gap, a "P"'s crossing), which opening
                                            structurally cannot do -- it only ever smooths small outward jaggedness.
                                            ROADMAP: "every shape shall be smooth" -- the opt-in/opt-out `smoothOnCreate`
                                            toggle is removed entirely; smoothing always runs (a Closing Radius of 0
                                            is the equivalent of the old "off" state for anyone who wants raw geometry). */}
                                        <CompactSliderRow label="Simplify" unit="%" value={linePenOptions.smoothSimplifyTolerance}
                                            min={0} max={25} step={1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, smoothSimplifyTolerance: Number(e.target.value) })} />

                                        {/* Recalibrates what the speed->width curve above considers "fast" -- lower
                                            lets a naturally slow/careful drawing pace still reach the full dynamic
                                            width range; higher means you need to draw faster than before to reach
                                            the thin end (for someone who draws fast everywhere and wants THAT to
                                            read as "medium" rather than always maxed-out thin). 1 = unscaled/default.
                                            ROADMAP: renamed from "Normal Speed" (clearer name) and moved to the
                                            bottom of this slider list, per direct request. */}
                                        <CompactSliderRow label="Drawing Speed" value={linePenOptions.referenceSpeed}
                                            min={0.1} max={5} step={0.1}
                                            onChange={e => setLinePenOptions({ ...linePenOptions, referenceSpeed: Number(e.target.value) })} />

                                        <JoystickSlider
                                            inline
                                            editable
                                            label="Morph. Filter"
                                            unit="%"
                                            value={linePenOptions.smoothBufferDistance}
                                            min={0}
                                            max={100}
                                            onChange={v => setLinePenOptions({ ...linePenOptions, smoothBufferDistance: v })}
                                        />
                                        {/* ROADMAP (brush-corner-cut investigation):
                                            confirmed live that per-segment splitting causes
                                            real corner cuts on curved strokes AND isn't even
                                            needed for avoiding unwanted U/P-shape closing
                                            (the closing->opening switch alone already
                                            handles that) -- OFF by default now, kept as an
                                            explicit experimental opt-in for whoever wants
                                            sharp-corner preservation despite the known risk. */}
                                        <label style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.68rem', cursor: 'pointer', color: '#888' }}>
                                            <input type="checkbox" checked={enableBrushCornerSegmentation}
                                                onChange={e => setEnableBrushCornerSegmentation(e.target.checked)} />
                                            <span>Segment for sharp corners (experimental, may cut curves)</span>
                                        </label>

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
                        {/* ROADMAP: "move the brush 'restore default' button to the bottom" --
                            was up near the presets, now the last thing in the menu after every
                            setting it could reset. */}
                        <hr style={{ margin: '2px 0', opacity: 0.2 }} />
                        <Button size="sm" variant="outline-secondary" onClick={restoreBrushPresetDefault}
                            title={activeBrushPreset !== null ? `Restore "${BRUSH_PRESET_NAMES[activeBrushPreset]}" to its default settings` : 'Restore default brush settings'}
                            style={{ fontSize: '0.68rem', padding: '2px 6px' }}>
                            Restore Default
                        </Button>
                    </div>
                )}
            </div>

            {/* Vector Path split button -- arrow opens the same kind of inherited-from-Brush
                config menu as Outline's above (Jitter Filter + Simplify only; no Morph Filter,
                see reduceCollinearPoints' own doc comment on why an OPEN path doesn't get the
                backend morphological-closing pipeline Outline's freehand mode uses). */}
            <div ref={vectorPathMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={<Tooltip>Vector Path (1D line)</Tooltip>}>
                    <Button variant="link"
                        onClick={() => { setSplitPathMode(false); setShapeType(vectorPathTool); }}
                        id="tool-vector-path" data-testid="tool-vector-path"
                        style={{
                            flex: 1, height: '2.25rem', borderRadius: '4px 0 0 4px',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: '1.15rem', padding: 0, textDecoration: 'none',
                            color: (shapeType === 'vector-path' || shapeType === 'draw-vector-path') && !splitPathMode ? '#0d6efd' : '#555',
                            background: (shapeType === 'vector-path' || shapeType === 'draw-vector-path') && !splitPathMode ? 'rgba(13,110,253,0.12)' : 'transparent',
                        }}>
                        <MdShowChart />
                    </Button>
                </OverlayTrigger>
                <button onClick={() => setVectorPathMenuOpen(v => !v)} style={arrowBtnStyle}>▾</button>
                {vectorPathMenuOpen && (
                    <div style={{ ...dropdownStyle, minWidth: '190px', display: 'flex', flexDirection: 'column', gap: '5px', padding: '6px 8px' }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 'bold' }}>Vector Path (inherited from Brush)</span>
                        {/* Only applies to the DRAW (drag) sub-mode -- click-based Vector Path has
                            no continuous mouse sampling to filter/reduce. */}
                        <CompactSliderRow label="Jitter Filter" unit="ms" value={linePenOptions.jitterFilterMs}
                            min={0} max={150} step={5}
                            onChange={e => setLinePenOptions({ ...linePenOptions, jitterFilterMs: Number(e.target.value) })} />
                        <CompactSliderRow label="Simplify" unit="°" value={linePenOptions.shapeAngleToleranceDeg}
                            min={0} max={15} step={0.5}
                            onChange={e => setLinePenOptions({ ...linePenOptions, shapeAngleToleranceDeg: Number(e.target.value) })} />
                    </div>
                )}
            </div>

            {/* Join Path (ROADMAP: "close gaps in vector paths... close the shape to create a
                polygon again") -- click two open-path endpoints (different shapes bridges the gap
                between them; the same shape's own two ends closes it into a filled polygon). */}
            <ToolBtn tip="Join Path (click two open-path endpoints)" active={shapeType === 'join-path'}
                onClick={() => setShapeType('join-path')} testId="tool-join-path">
                <MdLink />
            </ToolBtn>

            {/* Split Path -- moved to the header, right after Erase (ROADMAP: "the Split Path
                tool shall be moved to the right of the erase tool in the header"), see
                CanvasHeaderTools.tsx. */}

            {/* Dumb Shape split button */}
            <div ref={dumbShapeMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={<Tooltip>{DUMB_SHAPES.find(s => s.kind === dumbShapeType)?.label ?? 'Shape'}</Tooltip>}>
                    <Button variant="link" onClick={() => setShapeType(dumbShapeType)}
                        onContextMenu={e => { e.preventDefault(); setDumbShapeMenuOpen(v => !v); }}
                        id="tool-dumb-shape" data-testid="tool-dumb-shape" style={{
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
                        {DUMB_SHAPES.filter(s => simpleShapeFavorites.has(s.kind)).map(({ kind, label, icon }) => (
                            <button key={kind} onClick={() => { setDumbShapeType(kind); setShapeType(kind); setDumbShapeMenuOpen(false); }}
                                data-testid={`dumb-shape-${kind}`}
                                style={menuItemStyle(dumbShapeType === kind)}>
                                <span style={{ fontSize: '1rem', lineHeight: 1 }}>{icon}</span>
                                {label}
                            </button>
                        ))}
                        {/* ROADMAP ("browse option in simple shapes... modal"): opens
                            BrowseSimpleShapesModal.tsx -- search/tags/favorites over every simple
                            shape, not just the quick-access subset above. */}
                        <button onClick={() => { setBrowseSimpleShapesOpen(true); setDumbShapeMenuOpen(false); }}
                            data-testid="dumb-shape-browse"
                            style={{ ...menuItemStyle(false), fontStyle: 'italic', color: '#0d6efd' }}>
                            Browse…
                        </button>
                        {/* ROADMAP: "Rotation and n segments shall have input field alternative to
                            sliders" -- switched to the shared CompactSliderRow (already gives every
                            other numeric slider in the app a real editable number box alongside
                            the slider, see the brush-menu ROADMAP item's CHANGELOG entry). */}
                        <CompactSliderRow label="Rotation" unit="°" value={rotationDumb}
                            min={0} max={360} step={1}
                            onChange={e => setRotationDumb(Number(e.target.value))} />
                        <CompactSliderRow label="n Segments" value={nSegmentsDump}
                            min={3} max={200} step={1}
                            onChange={e => setnSegmentsDump(Number(e.target.value))} />
                    </div>
                )}
            </div>
            <BrowseSimpleShapesModal
                show={browseSimpleShapesOpen}
                onClose={() => setBrowseSimpleShapesOpen(false)}
                shapes={DUMB_SHAPES}
                onSelect={kind => { setDumbShapeType(kind); setShapeType(kind); }}
                onFavoritesChange={setSimpleShapeFavorites}
            />


            {/* Add/Substract/Erase, Auto-merge, and the global Drag/Click-mode toggle moved to
                CanvasHeaderTools.tsx (ROADMAP: "move ... to header, in horizontal layout") -- the
                canvas-area header bar in P_Shapes.tsx, not this vertical toolbar column. Same
                state/handlers, just relocated. */}

            <ToolSep />
            
            <ToolBtn tip="Text" testId="tool-text" active={false} onClick={onOpenTextTool}>
                <span style={{ fontWeight: 700, fontSize: '1rem', lineHeight: 1, fontFamily: 'serif' }}>T</span>
            </ToolBtn>

            <ToolBtn tip="Smart Shape" testId="tool-smart-shape" active={activeTab=='smart'}
                onClick={() => { setActiveTab('smart'); setSelectedShapeIds([]); }}>
                <TbGeometry />
            </ToolBtn>

            <ToolBtn tip="Shape Module" testId="tool-shape-module" active={activeTab=='module'}
                onClick={() => { setActiveTab('module'); setSelectedShapeIds([]); }}>
                <SiJfrogpipelines />
            </ToolBtn>

            {/* Lattice Element split button (moved to bottom) */}
            <div ref={latticeMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <OverlayTrigger placement="right" overlay={<Tooltip>{LATTICE_ELEMENTS.find(e => e.kind === latticeElementType)?.label ?? 'Lattice'}</Tooltip>}>
                    <Button variant="link" onClick={() => setActiveTab('lattice')}
                        id="tool-lattice" data-testid="tool-lattice"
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

            <ToolBtn tip="Create Pattern" testId="tool-create-pattern" active={activeTab==='pattern'}
                onClick={() => setActiveTab('pattern')}>
                <MdPattern />
            </ToolBtn>

            <ToolSep />

            {/* Color Fill tool moved to CanvasHeaderTools.tsx -- see the comment above the
                Add/Substract/Erase group's old location. */}

        </div>
    );
}

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useToolPanelOpeners } from '../FloatingPanels/toolPanelOpeners';
import { FloatingPanel } from '../FloatingPanels/FloatingPanel';
import { GlassFrame } from '../FloatingPanels/GlassFrame';
import { Button } from '../../ui/Button';
import { Tip, TipText } from '../../ui/Tooltip';
import { MdOutlineRectangle, MdOutlineSquare, MdOutlineTab, MdOutlineTabUnselected, MdShowChart } from 'react-icons/md';
import { FaPen, FaPaintBrush, FaEraser, FaCog, FaStamp, FaRegCircle, FaRegSquare } from 'react-icons/fa';
import { LatticeGlyph } from '../LatticePattern/BrowseLatticesModal';
import { PatternGlyph } from '../Library/PatternGlyph';
import type { LibraryItem } from '../../../stores/libraryStore';
import type { LibraryPatternPayload } from '../Library/patternMotif';
import { MdLock, MdLockOpen, MdFlip, MdMoreHoriz } from 'react-icons/md';
import { TbGeometry, TbResize } from 'react-icons/tb';
import { RxDrawingPinFilled } from 'react-icons/rx';
import { GiLasso } from 'react-icons/gi';
import { TbCircleSquare } from 'react-icons/tb';
import { ToolBtn, ToolSep } from './ToolBtn';
import { GlassKey } from './GlassKey';
import { GeneratorIcon } from './GeneratorIcon';
import SelectionPanTools from './SelectionPanTools';
import { useEditorStore, type ShapeInsertMode } from '../../../stores/editorStore';
import { useGlobalDragModeSync } from './useGlobalDragModeSync';
import { getToolConfigMinimized, persistToolConfigMinimized } from '../FloatingPanels/floatingPanelStorage';
import { GlassButton } from '../GlassForm/GlassButton';
import { GlassInput } from '../GlassForm/GlassInput';
import { PanelButton } from '../GlassForm/PanelButton';
import { PanelChoice } from '../GlassForm/PanelChoice';
import { getChromeVerticalBounds } from '../FloatingPanels/glassZoom';
import { getSimpleShapeFavorites, presetFavoriteId, generatorFavoriteId } from './simpleShapeFavorites';
import { loadQuickHistory, recordQuickUse, visibleQuickIds, type QuickUse } from './quickShapeHistory';
import BrowseSimpleShapesModal, { type SimpleShapeCatalogEntry } from './BrowseSimpleShapesModal';
import BrushTipPicker from './BrushTipPicker';
import { AccordionSection } from '../SmartShape/AccordionSection';
import { allShapePresets, PRESET_ALIASES, GENERATOR_BROWSE_INFO } from '../SmartShape/shapePresets';
import { useLibraryStore } from '../../../stores/libraryStore';
import '../Library/userShapes';
import type { SelectionMode, SvgPolygon, SelectedShapeEntry, ShapesDict, Point } from '../../../types';
import type { LinePenOptions } from '../utils/line-polygon';
import { DEFAULT_PEN_OPTIONS } from '../utils/line-polygon';
import { JoystickSlider } from '../utils/JoystickSlider';
import { BRUSH_PRESET_FACTORY_DEFAULTS, BRUSH_PRESET_HINTS, BRUSH_PRESET_NAMES, loadBrushPresets, saveBrushPresets } from './brushPresets';
import { CompactSliderRow } from './CompactSliderRow';
import { DragClickUnderline } from './DragClickUnderline';
import { SMART_GENERATOR_ICON, SMART_SHAPE_LATTICE_NAMES, SMART_SHAPE_PRESET_ICONS } from './smartShapeIcons';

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

/** How a picked smart shape reaches the canvas: Manual = adjust every parameter, then press Insert (most
 *  finetunable); Draw = drag a box; Stamp = the outline follows the mouse and each click inserts it. */
const INSERT_MODES: { mode: ShapeInsertMode; label: string; description: string; icon: React.ReactNode }[] = [
    { mode: 'manual', label: 'Manual', icon: <FaCog />, description: 'Add shape by clicking the insert button below' },
    { mode: 'draw', label: 'Draw', icon: <TbResize />, description: 'Draw the Shapes bounding box' },
    { mode: 'stamp', label: 'Stamp', icon: <FaStamp />, description: 'Insert shape by clicking into canvas' },
];
const INSERT_MODE_TITLES: Record<ShapeInsertMode, string> = { manual: 'Insert Shape', draw: 'Draw Shape', stamp: 'Stamp Shape' };

/** Shared flyout-menu row style (also used by CanvasHeaderTools.tsx); active state uses `--glass-accent-rgb`. */
export function menuItemStyle(active: boolean): React.CSSProperties {
    return {
        display: 'flex', alignItems: 'center', gap: '8px',
        width: '100%', padding: '5px 12px', border: 'none',
        background: active ? 'rgba(var(--glass-accent-rgb), 0.14)' : 'none',
        cursor: 'pointer', fontSize: '0.82rem', textAlign: 'left' as const,
        color: active ? 'rgb(var(--glass-accent-rgb))' : '#333',
    };
}

type OutlineTool = 'freehand' | 'click-poly';
type BrushTool = 'draw-brush' | 'click-brush';
/** 'edges' is an explicit mode (a vertex-vs-edge distance heuristic misfires near corners). See
 *  `useEraserTool.ts`'s `handleRemoveEdges`. */
export type EraserMode = 'shapes' | 'polygons' | 'vertices' | 'edges';

interface ShapeToolbarProps {
    shapeType: string;
    setShapeType: (t: string) => void;
    currentShape: SvgPolygon | null;
    outlineTool: OutlineTool;
    brushTool: BrushTool;
    brushMenuOpen: boolean;
    setBrushMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    brushMenuRef: React.RefObject<HTMLDivElement | null>;
    selectionMode: SelectionMode;
    setSelectionMode: (m: SelectionMode) => void;
    activeTab: string,
    setActiveTab: React.Dispatch<React.SetStateAction<string>>;
    onOpenTextTool: () => void;
    setSelectedShapeIds: React.Dispatch<React.SetStateAction<SelectedShapeEntry[]>>;
    onEndClickPolygon: React.MouseEventHandler;
    linePenOptions: LinePenOptions;
    setLinePenOptions: (opts: LinePenOptions) => void;
    outlineLinePenOptions: LinePenOptions;
    setOutlineLinePenOptions: (opts: LinePenOptions) => void;
    vectorPathLinePenOptions: LinePenOptions;
    setVectorPathLinePenOptions: (opts: LinePenOptions) => void;
    shapes: ShapesDict;
    vectorPathTool: 'draw-vector-path' | 'vector-path';
    eraserMode: EraserMode;
    setEraserMode: (m: EraserMode) => void;
    vertexRemovalRadius: number;
    setVertexRemovalRadius: (v: number) => void;
    /** Picking a preset/generator in the Browse modal opens SmartShapeForm pre-selected (no
     *  `shapeType` is set, unlike dumb shapes). Owned by P_Shapes.tsx. */
    onSelectSmartShapePreset: (presetId: string) => void;
    onSelectSmartShapeGenerator: (generatorName: string) => void;
    /** A saved pattern picked in Browse: its form (inputs, lattice, repetition) opens in this panel and inserts it as a smart shape. */
    onSelectSavedPattern: (patternItemId: string) => void;
}

/** Set once the first tool panel of this page load has been opened (it starts as a bubble, see the open effect below). */
let firstToolPanelHandled = false;

export default function ShapeToolbar({
    shapeType, setShapeType,
    currentShape,
    outlineTool, brushTool,
    brushMenuOpen, setBrushMenuOpen, brushMenuRef,
    selectionMode, setSelectionMode,
    activeTab, setActiveTab,
    onOpenTextTool,
    setSelectedShapeIds,
    onEndClickPolygon,
    linePenOptions, setLinePenOptions,
    outlineLinePenOptions, setOutlineLinePenOptions,
    vectorPathLinePenOptions, setVectorPathLinePenOptions,
    shapes,
    vectorPathTool,
    eraserMode, setEraserMode,
    vertexRemovalRadius, setVertexRemovalRadius,
    onSelectSmartShapePreset, onSelectSmartShapeGenerator, onSelectSavedPattern,
}: ShapeToolbarProps) {
    // Also true during a temporary middle-mouse pan (usePanZoom.ts), not just when Pan is selected.
    const isPanning = useEditorStore(s => s.isPanning);
    const enableBrushCornerSegmentation = useEditorStore(s => s.enableBrushCornerSegmentation);
    const setEnableBrushCornerSegmentation = useEditorStore(s => s.setEnableBrushCornerSegmentation);
    const globalDragMode = useEditorStore(s => s.globalDragMode);
    const substractMode = useEditorStore(s => s.substractMode);
    const selectionTool = useEditorStore(s => s.selectionTool);
    const setSelectionTool = useEditorStore(s => s.setSelectionTool);
    const clickSelectMode = useEditorStore(s => s.clickSelectMode);
    const setClickSelectMode = useEditorStore(s => s.setClickSelectMode);
    useGlobalDragModeSync();

    // Lattice/Create Pattern buttons open FloatingPanels ('lattice'/'pattern'); `panels` also drives
    // their `active` highlight. `brushMenuOpen` stays lifted (P_Shapes.tsx's brush-tip preview reads it).
    const openPanel = useEditorStore(s => s.openPanel);
    const openOrFocusPanel = useEditorStore(s => s.openOrFocusPanel);
    const closePanel = useEditorStore(s => s.closePanel);
    const panels = useEditorStore(s => s.panels);
    const fitPanelToContent = useEditorStore(s => s.fitPanelToContent);
    const setSmartFormHost = useEditorStore(s => s.setSmartFormHost);
    const shapeInsertMode = useEditorStore(s => s.shapeInsertMode);
    // The generator/preset last picked in Browse: shown as a selected icon in the shape group (the form's own
    // dropdown is hidden), re-selectable after switching to a simple shape.
    const [pickedSmart, setPickedSmart] = useState<{ id: string; label: string; icon: React.ReactNode; select: () => void } | null>(null);
    const setShapeInsertMode = useEditorStore(s => s.setShapeInsertMode);
    const eraserShape = useEditorStore(s => s.eraserShape);
    const setEraserShape = useEditorStore(s => s.setEraserShape);
    const shapeDrawLockProportions = useEditorStore(s => s.shapeDrawLockProportions);
    const setShapeDrawLockProportions = useEditorStore(s => s.setShapeDrawLockProportions);
    const shapeDrawMirror = useEditorStore(s => s.shapeDrawMirror);
    const setShapeDrawMirror = useEditorStore(s => s.setShapeDrawMirror);
    // `simpleShapeFavorites` gates which DUMB_SHAPES show in the quick-access dropdown.
    // Stars set in the Browse modal (its own "Favorites" section); the quick access row is driven by what was used last.
    const [, setSimpleShapeFavorites] = useState<Set<string>>(() => getSimpleShapeFavorites());
    // The quick access row: the shapes used last (see quickShapeHistory.ts); as many as fit the row's width show.
    const [quickHistory, setQuickHistory] = useState<QuickUse[]>(() => loadQuickHistory());
    const [quickWidth, setQuickWidth] = useState(0);
    const quickObserverRef = useRef<ResizeObserver | null>(null);
    const QUICK_KEY_MIN_PX = 34;
    const [browseSimpleShapesOpen, setBrowseSimpleShapesOpen] = useState(false);
    // Which sections of the brush panel are open.
    const [brushSections, setBrushSections] = useState<Set<string>>(() => new Set(['base']));
    // Source of truth for the generator list (same data SmartShapeForm.tsx reads).
    const preloadedShapesData = useEditorStore(s => s.preloadedShapesData);
    const preloadedLatticesData = useEditorStore(s => s.preloadedLatticesData);
    // The user's own shapes (global library) are presets too; re-listed whenever the library changes.
    const libraryItems = useLibraryStore(s => s.items);
    const smartShapeCatalogEntries: SimpleShapeCatalogEntry[] = React.useMemo(() => {
        const presetEntries: SimpleShapeCatalogEntry[] = allShapePresets().map(p => ({
            category: 'preset' as const,
            presetId: p.id,
            baseGeneratorName: p.baseGeneratorName,
            label: p.label,
            tags: p.tags,
            aliases: p.aliases ?? PRESET_ALIASES[p.id] ?? [],
            icon: p.userItemId
                ? <GeneratorIcon name={p.baseGeneratorName} args={p.fixedParams as Record<string, unknown>} channels={p.channels} cacheKey={p.id} />
                : (SMART_SHAPE_PRESET_ICONS[p.id] ?? SMART_GENERATOR_ICON),
            userItemId: p.userItemId,
        }));
        const generatorNames = preloadedShapesData
            ? Object.keys(preloadedShapesData).filter(n => !SMART_SHAPE_LATTICE_NAMES.includes(n))
            : [];
        const generatorEntries: SimpleShapeCatalogEntry[] = generatorNames.map(name => ({
            category: 'generator' as const,
            generatorName: name,
            label: name,
            tags: GENERATOR_BROWSE_INFO[name]?.tags ?? [],
            aliases: GENERATOR_BROWSE_INFO[name]?.aliases ?? [],
            icon: <GeneratorIcon name={name} />,
        }));
        // Lattices close the list; they insert like any other shape (the whole tiling as one shape).
        const latticeEntries: SimpleShapeCatalogEntry[] = (preloadedShapesData
            ? Object.keys(preloadedShapesData).filter(n => SMART_SHAPE_LATTICE_NAMES.includes(n))
            : []).map(name => ({
            category: 'generator' as const,
            generatorName: name,
            label: name,
            tags: ['lattice'],
            aliases: ['tiling', 'tessellation', 'grid', 'tile', 'mosaic'],
            icon: <LatticeGlyph name={name} params={preloadedLatticesData?.[name]} />,
        }));
        // Patterns saved to the library: picking one opens Create Pattern with it loaded.
        const patternEntries: SimpleShapeCatalogEntry[] = libraryItems.filter(i => i.kind === 'pattern').map(i => {
            const pl = i.payload as { tags?: string[]; keywords?: string[] };
            return {
                category: 'pattern' as const, patternItemId: i.id, label: i.name,
                tags: pl.tags?.length ? pl.tags : ['pattern'], aliases: pl.keywords ?? [], icon: <PatternGlyph item={i as LibraryItem<LibraryPatternPayload>} />,
            };
        });
        return [...presetEntries, ...generatorEntries, ...latticeEntries, ...patternEntries];
    }, [preloadedShapesData, preloadedLatticesData, libraryItems]);
    const browseCatalogEntries = smartShapeCatalogEntries;
    // Picking a catalog entry (from Browse or the quick-access row) hands over to the smart-shape form inside this
    // panel. The pick is remembered so the row can show it.
    const selectCatalogEntry = (entry: SimpleShapeCatalogEntry) => {
        switch (entry.category) {
            case 'preset': {
                const select = () => onSelectSmartShapePreset(entry.presetId);
                setPickedSmart({ id: presetFavoriteId(entry.presetId), label: entry.label, icon: entry.icon, select });
                setQuickHistory(h => recordQuickUse(h, presetFavoriteId(entry.presetId)));
                select();
                break;
            }
            case 'pattern': {
                const id = `pattern:${entry.patternItemId}`;
                const select = () => onSelectSavedPattern(entry.patternItemId);
                setPickedSmart({ id, label: entry.label, icon: entry.icon, select });
                setQuickHistory(h => recordQuickUse(h, id));
                select();
                break;
            }
            case 'generator': {
                const select = () => onSelectSmartShapeGenerator(entry.generatorName);
                setPickedSmart({ id: generatorFavoriteId(entry.generatorName), label: entry.label, icon: entry.icon, select });
                setQuickHistory(h => recordQuickUse(h, generatorFavoriteId(entry.generatorName)));
                select();
                break;
            }
        }
    };
    // "Generalize to X" in the form: the shape generalized to becomes the picked one in the key group, as if chosen in Browse (no re-select: the form already shows it).
    const generalizedTo = useEditorStore(s => s.smartShapeGeneralizedTo);
    useEffect(() => {
        if (!generalizedTo) return;
        const entry = smartShapeCatalogEntries.find(e => generalizedTo.presetId
            ? e.category === 'preset' && e.presetId === generalizedTo.presetId
            : e.category === 'generator' && e.generatorName === generalizedTo.generatorName);
        if (!entry || entry.category === 'pattern') return;
        const id = entry.category === 'preset' ? presetFavoriteId(entry.presetId) : generatorFavoriteId(entry.generatorName);
        const select = () => (entry.category === 'preset' ? onSelectSmartShapePreset(entry.presetId) : onSelectSmartShapeGenerator(entry.generatorName));
        setPickedSmart({ id, label: entry.label, icon: entry.icon, select });
        setQuickHistory(h => recordQuickUse(h, id));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to a new generalization only
    }, [generalizedTo?.seq]);
    const favoriteIdOfEntry = (e: SimpleShapeCatalogEntry) =>
        e.category === 'preset' ? presetFavoriteId(e.presetId) : e.category === 'pattern' ? `pattern:${e.patternItemId}` : generatorFavoriteId(e.generatorName);
    // Reopening the panel (or the first time after loading) selects the shape used last, never "none".
    const recentEntry = (() => {
        const last = [...quickHistory].sort((x, y) => y.t - x.t).map(h => smartShapeCatalogEntries.find(e => favoriteIdOfEntry(e) === h.id)).find(Boolean);
        return last ?? smartShapeCatalogEntries.find(e => e.category === 'preset' && e.presetId === 'circle');
    })();
    // How many keys fit the row: it never widens the panel (the group is size-contained), the panel's width decides.
    const setQuickGroup = useCallback((el: HTMLDivElement | null) => {
        quickObserverRef.current?.disconnect();
        quickObserverRef.current = null;
        if (!el) return;
        const ro = new ResizeObserver(() => setQuickWidth(el.getBoundingClientRect().width));
        ro.observe(el);
        quickObserverRef.current = ro;
        setQuickWidth(el.getBoundingClientRect().width);
    }, []);
    const quickCapacity = quickWidth > 0 ? Math.max(1, Math.floor(quickWidth / QUICK_KEY_MIN_PX)) : 2;
    const quickEntries = visibleQuickIds(quickHistory, quickCapacity)
        .map(id => browseCatalogEntries.find(e => favoriteIdOfEntry(e) === id))
        .filter((e): e is SimpleShapeCatalogEntry => !!e);
    // Outline and Vector Path use their own `xLinePenOptions` store slots, independent of Brush; only
    // options applicable to a thin path are exposed (see useOutlineVectorPathDrawing.ts).

    // ONE shared 'tool-config' panel for these 6 tools: only one is active at a time, so
    // `configToolActive` (derived from `shapeType`) is the single source of truth for whether the
    // panel is open and what it shows. It auto-opens when a tool activates, but never force
    // un-minimizes (`openPanel` restores the persisted minimized state). Closing minimizes to a
    // bubble (`minimizedVariant: 'bubble'`, see FloatingPanel.tsx), so there is always a way back.
    const configToolActive: 'selection' | 'outline' | 'brush' | 'vector-path' | 'eraser' | 'dumb-shape' | null =
        (shapeType === 'freehand-selection' || shapeType === 'rectangle-selection'
            || shapeType === 'click-freehand-selection' || shapeType === 'click-rectangle-selection'
            // Click-select shares the 'selection' bucket; the panel body tells them apart.
            || shapeType === 'click-only-selection') ? 'selection'
        : (shapeType === 'freehand' || shapeType === 'click-poly') ? 'outline'
        : (shapeType === 'draw-brush' || shapeType === 'click-brush') ? 'brush'
        : (shapeType === 'vector-path' || shapeType === 'draw-vector-path') ? 'vector-path'
        : (shapeType === 'eraser') ? 'eraser'
        // 'smart' = a generator/preset picked via Browse: its form lives inside this same panel.
        : shapeType === 'smart' ? 'dumb-shape'
        : null;
    // The effects below read `useEditorStore.getState().panels`, not the `panels` selector: under
    // StrictMode's double-invoke the selector value is a stale pre-open snapshot, which opened two
    // 'tool-config' panels (see also P_Shapes.tsx's panel map, which filters 'tool-config' out).
    const toolConfigPanelIdRef = useRef<string | null>(null);
    // Set by the Insert Shape panel's Close: the fallback tool (rectangle select) has its own options
    // panel, which the auto-open effect below must not pop up right after the user closed this one.
    const suppressAutoOpenRef = useRef(false);
    const setPanelMinimized = useEditorStore(s => s.setPanelMinimized);
    const setPanelTitle = useEditorStore(s => s.setPanelTitle);
    // Retitled live whenever `configToolActive` changes.
    const TOOL_CONFIG_TITLES: Record<NonNullable<typeof configToolActive>, string> = {
        selection: 'Selection', outline: 'Outline', brush: 'Brush',
        'vector-path': 'Vector Path', eraser: 'Eraser', 'dumb-shape': 'Insert Shape',
    };
    const getToolConfigTitle = (tool: NonNullable<typeof configToolActive>) =>
        tool === 'dumb-shape'
            ? `${INSERT_MODE_TITLES[shapeInsertMode]}${pickedSmart ? ` - ${pickedSmart.label}` : ''}`
            : TOOL_CONFIG_TITLES[tool];
    // Insert mode (a smart shape picked via Browse) always opens its panel, whatever its last minimized state.
    const alwaysOpen = (tool: NonNullable<typeof configToolActive>) => tool === 'dumb-shape';
    // Double-click force-opens the panel: re-clicking the already-active tool is a no-op in the
    // `configToolActive` effect, so a dismissed/minimized panel needs this explicit override.
    // Default bounds apply to the first-ever open only: x at the toolbar's right edge, y at the
    // Select button's top (clamped below the header).
    // Where each tool's panel opens by default: Insert Shape (configToolActive 'dumb-shape') at the top right just below
    // the header, every other tool at the toolbar's right edge, level with the Select button.
    const PANEL_DEFAULT_WIDTH = 260;
    const defaultPositionFor = (tool: typeof configToolActive) => {
        const { top: chromeTop, left: chromeLeft } = getChromeVerticalBounds();
        if (tool === 'dumb-shape') return { x: window.innerWidth - PANEL_DEFAULT_WIDTH, y: chromeTop + 8 };
        const selectBtn = document.querySelector('#tool-select');
        return { x: chromeLeft + 8, y: selectBtn ? Math.max(chromeTop, selectBtn.getBoundingClientRect().top) : 100 };
    };
    // Position the panel was last put at by a default (null once it holds a position the user chose): switching tools
    // moves it to the new tool's default only while it still sits there, so a panel the user placed stays put.
    const appliedDefaultRef = useRef<{ x: number; y: number } | null>(null);
    const insertPanelAtRight = () => configToolActive === 'dumb-shape';
    const getToolConfigDefaultBounds = () => ({ ...defaultPositionFor(configToolActive), width: PANEL_DEFAULT_WIDTH, height: 440 });
    const forceOpenToolConfig = () => {
        openOrFocusPanel('tool-config', {
            title: configToolActive ? getToolConfigTitle(configToolActive) : 'Tool Options',
            defaultBounds: getToolConfigDefaultBounds(),
            minimizedVariant: 'bubble',
            pinDefaultX: !insertPanelAtRight(),
        });
    };
    useToolPanelOpeners({
        'tool-drawing': forceOpenToolConfig, 'tool-brush': forceOpenToolConfig, 'tool-vector-path': forceOpenToolConfig,
        'tool-eraser': forceOpenToolConfig, 'tool-dumb-shape': forceOpenToolConfig, 'tool-select': forceOpenToolConfig,
    });
    // Bumped when switching into a tool remembered as minimized, so the bubble pulses (`pulseKey`).
    const [toolConfigPulse, setToolConfigPulse] = useState(0);
    const lastAppliedConfigToolRef = useRef<string | null>(null);
    useEffect(() => {
        const run = () => {
            const shouldShow = configToolActive !== null;
            const existing = Object.values(useEditorStore.getState().panels).find(p => p.kind === 'tool-config');
            if (shouldShow && !existing && suppressAutoOpenRef.current) {
                suppressAutoOpenRef.current = false;
                return;
            }
            if (shouldShow && !existing) {
                const id = openPanel('tool-config', {
                    title: configToolActive ? getToolConfigTitle(configToolActive) : 'Tool Options',
                    defaultBounds: getToolConfigDefaultBounds(),
                    minimizedVariant: 'bubble',
                    pinDefaultX: !insertPanelAtRight(),
                });
                toolConfigPanelIdRef.current = id;
                const opened = useEditorStore.getState().panels[id];
                const wanted = defaultPositionFor(configToolActive);
                appliedDefaultRef.current = opened && Math.abs(opened.x - wanted.x) <= 2 && Math.abs(opened.y - wanted.y) <= 2 ? wanted : null;
                // `openPanel` only knows the per-KIND minimized default; apply this tool's own remembered state.
                if (configToolActive) {
                    const wantMinimized = alwaysOpen(configToolActive) ? false : getToolConfigMinimized(configToolActive);
                    setPanelMinimized(id, wantMinimized);
                    if (wantMinimized) setToolConfigPulse(n => n + 1);
                    // The very first panel of a page load starts as a bubble, without touching what is remembered for the tool: the next time it is picked it opens as it was left.
                    if (!firstToolPanelHandled) {
                        firstToolPanelHandled = true;
                        if (!wantMinimized && !alwaysOpen(configToolActive)) useEditorStore.getState().foldPanelAsBubbleForNow(id);
                    }
                }
            } else if (!shouldShow && existing) {
                lastAppliedConfigToolRef.current = null;
                closePanel(existing.id);
                toolConfigPanelIdRef.current = null;
            } else if (shouldShow && existing) {
                toolConfigPanelIdRef.current = existing.id;
                // Tool switch with the panel open: apply the new tool's remembered minimized state and retitle.
                const applied = appliedDefaultRef.current;
                if (configToolActive && applied && Math.abs(existing.x - applied.x) <= 2 && Math.abs(existing.y - applied.y) <= 2) {
                    const wanted = defaultPositionFor(configToolActive);
                    useEditorStore.getState().movePanel(existing.id, wanted.x, wanted.y, false);
                    appliedDefaultRef.current = wanted;
                } else {
                    appliedDefaultRef.current = null;
                }
                if (configToolActive) {
                    setPanelTitle(existing.id, getToolConfigTitle(configToolActive));
                    // Not for the same tool again (StrictMode runs this effect twice on load): that would unfold the panel that just started as a bubble.
                    const sameToolAgain = lastAppliedConfigToolRef.current === configToolActive && existing.autoMinimized;
                    const wantMinimized = alwaysOpen(configToolActive) ? false : getToolConfigMinimized(configToolActive);
                    if (!sameToolAgain) setPanelMinimized(existing.id, wantMinimized);
                    if (wantMinimized && !sameToolAgain) setToolConfigPulse(n => n + 1);
                    // Only the position is shared between tools: every tool sizes to its own content.
                    fitPanelToContent(existing.id);
                }
            }
            lastAppliedConfigToolRef.current = configToolActive;
        };
        // On first load the toolbar/Select button may not be laid out yet, which would place the
        // panel at the top-left; wait (bounded) until the frame can be measured.
        const chromeReady = () => {
            const tb = document.querySelector('.glass-chrome-toolbar')?.getBoundingClientRect();
            const sel = document.querySelector('#tool-select')?.getBoundingClientRect();
            return !!tb && tb.width > 0 && !!sel && sel.height > 0;
        };
        const needsOpen = configToolActive !== null
            && !Object.values(useEditorStore.getState().panels).some(p => p.kind === 'tool-config');
        if (!needsOpen || chromeReady()) { run(); return; }
        let raf = 0, tries = 0;
        const poll = () => {
            if (chromeReady() || ++tries > 120) { run(); return; }
            raf = requestAnimationFrame(poll);
        };
        raf = requestAnimationFrame(poll);
        return () => cancelAnimationFrame(raf);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [configToolActive]);
    useEffect(() => {
        const id = toolConfigPanelIdRef.current;
        if (id && configToolActive === 'dumb-shape') setPanelTitle(id, getToolConfigTitle('dumb-shape'));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shapeType, shapeInsertMode, pickedSmart]);
    // Persist minimized state per tool; the guard avoids recording against an inactive tool on close.
    useEffect(() => {
        const p = toolConfigPanelIdRef.current ? panels[toolConfigPanelIdRef.current] : undefined;
        // Not while it is only folded away because another panel was opened (that isn't the tool's own remembered state).
        if (configToolActive && p && !p.autoMinimized) persistToolConfigMinimized(configToolActive, p.minimized);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [configToolActive, toolConfigPanelIdRef.current ? panels[toolConfigPanelIdRef.current]?.minimized : undefined, toolConfigPanelIdRef.current ? panels[toolConfigPanelIdRef.current]?.autoMinimized : undefined]);
    // Reset the ref if the panel was closed directly via its titlebar X, so re-selecting the tool reopens it.
    useEffect(() => {
        const id = toolConfigPanelIdRef.current;
        // Must use getState(): under StrictMode the `panels` closure value is a stale pre-open
        // snapshot, which nulled the ref right after the open effect set it and hid a live panel.
        if (id && !useEditorStore.getState().panels[id]) {
            toolConfigPanelIdRef.current = null;
        }
    }, [panels]);
    const toolConfigPanel = toolConfigPanelIdRef.current ? panels[toolConfigPanelIdRef.current] : undefined;
    // `brushMenuOpen` is lifted for P_Shapes.tsx's brush-tip-preview overlay; mirror "Brush is active".
    useEffect(() => {
        setBrushMenuOpen(configToolActive === 'brush');
    }, [configToolActive, setBrushMenuOpen]);

    // Brush presets (see the module-level doc comment above BRUSH_PRESET_NAMES) -- `brushPresets`
    // holds each slot's CURRENT (possibly user-modified) config, `activeBrushPreset` tracks which
    // slot the live `linePenOptions` currently belongs to (null once you've drifted from all four
    // without explicitly picking one, e.g. right after loading a saved project).
    const [brushPresets, setBrushPresets] = useState<LinePenOptions[]>(() => loadBrushPresets());
    // Starts on 'Default' (slot 0) when the live options still are the plain default.
    const [activeBrushPreset, setActiveBrushPreset] = useState<number | null>(() => JSON.stringify(linePenOptions) === JSON.stringify(DEFAULT_PEN_OPTIONS) ? 0 : null);
    /** Saves current tweaks into the slot being left, then loads the target slot's config. */
    const selectBrushPreset = (i: number) => {
        setActiveCustomTip(null);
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
    // Named brush tips saved with the project (see `customBrushTips` in the store): load one, save the current settings as a new one,
    // update the loaded one, delete one. The five presets above stay as they are.
    const customBrushTips = useEditorStore(s => s.customBrushTips);
    const setCustomBrushTips = useEditorStore(s => s.setCustomBrushTips);
    const [activeCustomTip, setActiveCustomTip] = useState<string | null>(null);
    const [savingTipName, setSavingTipName] = useState<string | null>(null);
    const selectCustomTip = (id: string) => {
        const tip = customBrushTips.find(t => t.id === id);
        if (!tip) return;
        setLinePenOptions({ ...DEFAULT_PEN_OPTIONS, ...tip.options });
        setActiveCustomTip(id);
        setActiveBrushPreset(null);
    };
    const commitNewTip = () => {
        const base = (savingTipName ?? '').trim();
        if (!base) { setSavingTipName(null); return; }
        let name = base, n = 2;
        while (customBrushTips.some(t => t.name === name)) name = `${base} ${n++}`;
        const id = crypto.randomUUID();
        setCustomBrushTips([...customBrushTips, { id, name, options: { ...linePenOptions } }]);
        setActiveCustomTip(id);
        setActiveBrushPreset(null);
        setSavingTipName(null);
    };
    const updateActiveTip = () => { if (activeCustomTip) setCustomBrushTips(customBrushTips.map(t => (t.id === activeCustomTip ? { ...t, options: { ...linePenOptions } } : t))); };
    const deleteTip = (id: string) => {
        setCustomBrushTips(customBrushTips.filter(t => t.id !== id));
        if (activeCustomTip === id) setActiveCustomTip(null);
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

    // The Shape tool IS the smart-shape form (Browse all shapes and the quick-access row hand over to it).
    const dumbActive = shapeType === 'smart';
    const selActive = shapeType === 'freehand-selection' || shapeType === 'rectangle-selection'
        || shapeType === 'click-freehand-selection' || shapeType === 'click-rectangle-selection';
    const clickOnlyActive = shapeType === 'click-only-selection';
    const outlineActive = shapeType === 'freehand' || shapeType === 'click-poly';
    const brushActive = shapeType === 'draw-brush' || shapeType === 'click-brush';
    const endingClickOutline = shapeType === 'click-poly' && !!currentShape;
    const endingClickBrush = shapeType === 'click-brush' && !!currentShape;

    return (
        <>
        {/* Blanket preventDefault so no right-click falls through to the OS context menu. */}
        <GlassFrame edge="toolbar" onContextMenu={e => e.preventDefault()}>

            {/* Shared with `HeightMapToolbar.tsx`. No double-click-opens-config shortcut here (it needs
                local helpers); the config panel still auto-opens when the tool activates. */}
            <SelectionPanTools />

            {/* <ToolSep /> */}

            <div style={{ display: 'flex', flexDirection: 'column' }}>
            {/* Outline tool (draw/click variant follows the global Drag/Click toggle). */}
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <Tip side="right" content={endingClickOutline ? 'End Polygon' : (outlineTool === 'click-poly' ? 'Click Outline' : 'Draw Outline')}>
                    <GlassKey size="100%"
                        onClick={endingClickOutline ? onEndClickPolygon : () => setShapeType(outlineTool)}
                        id="tool-drawing" active={outlineActive} variant={substractMode ? 'red' : undefined} group="first-v">
                        {/* Icon swaps only for the mid-draw "click to end" state, not for click mode. */}
                        <DragClickUnderline dragMode={globalDragMode} />
                        {endingClickOutline ? <RxDrawingPinFilled /> : <FaPen />}
                    </GlassKey>
                </Tip>
            </div>

            {/* Brush: freehand filled-stroke tool, distinct from Vector Path's open 1D lines. */}
            <div ref={brushMenuRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <Tip side="right" content={endingClickBrush ? 'End Brush' : (brushTool === 'click-brush' ? 'Click Brush' : 'Brush')}>
                    <GlassKey size="100%"
                        onClick={endingClickBrush ? onEndClickPolygon : () => setShapeType(brushTool)}
                        id="tool-brush" active={brushActive} variant={substractMode ? 'red' : undefined} group="middle-v">
                        <DragClickUnderline dragMode={globalDragMode} />
                        {endingClickBrush ? <RxDrawingPinFilled /> : <FaPaintBrush />}
                    </GlassKey>
                </Tip>
            </div>

            {/* Vector Path: no Morph Filter (an open path skips the backend morphological closing, see
                reduceCollinearPoints). Vector Path + Substract is the Split operation. */}
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <Tip side="right" content="Vector Path (1D line)">
                    <GlassKey size="100%"
                        onClick={() => setShapeType(vectorPathTool)}
                        id="tool-vector-path" active={shapeType === 'vector-path' || shapeType === 'draw-vector-path'} variant={substractMode ? 'red' : undefined} group="middle-v">
                        <DragClickUnderline dragMode={globalDragMode} />
                        <MdShowChart />
                    </GlassKey>
                </Tip>
            </div>

            {/* No Join Path / Split Path buttons: they are Vector Path + Auto-merge / Substract
                (P_Shapes.tsx `joinPathActive`, CanvasHeaderTools.tsx). */}

            {/* Eraser */}
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <Tip side="right" content={`Erase (${eraserMode === 'shapes' ? 'Shapes' : eraserMode === 'polygons' ? 'Polygons' : eraserMode === 'edges' ? 'Edges' : 'Vertices'})`}>
                    <GlassKey 
                        size="100%" 
                        onClick={() => setShapeType('eraser')}
                        id="tool-eraser" 
                        active={shapeType === 'eraser'} 
                        variant='red'
                        group="last-v">
                        <FaEraser />
                        {/* Mode badge (F/P/E/V) follows `eraserMode`. */}
                        <span style={{
                            position: 'absolute', bottom: '1px', right: '1px', fontSize: '0.55rem',
                            fontWeight: 'bold', lineHeight: 1,
                            borderRadius: '2px', padding: '0 1px', pointerEvents: 'none',
                        }}>
                            {eraserMode === 'shapes' ? 'F' : eraserMode === 'polygons' ? 'P' : eraserMode === 'edges' ? 'E' : 'V'}
                        </span>
                    </GlassKey>
                </Tip>
            </div>
            </div>

            <BrowseSimpleShapesModal
                show={browseSimpleShapesOpen}
                onClose={() => setBrowseSimpleShapesOpen(false)}
                shapes={browseCatalogEntries}
                onSelect={selectCatalogEntry}
                onFavoritesChange={setSimpleShapeFavorites}
            />

            {/* Add/Substract, Auto-merge and Drag/Click-mode live in CanvasHeaderTools.tsx. */}

            {/* <ToolSep /> */}

            <div style={{ display: 'flex', flexDirection: 'column' }}>
            {/* Dumb Shape: favorites, Browse and Rotation/n-Segments live in the shared 'tool-config'
                panel's 'dumb-shape' content below. */}
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '2.25rem', height: '2.25rem' }}>
                <Tip side="right" content="Shape">
                    <GlassKey size="100%" onClick={() => { if (pickedSmart) pickedSmart.select(); else if (recentEntry) selectCatalogEntry(recentEntry); }}
                        id="tool-dumb-shape" active={dumbActive} variant={substractMode ? 'red' : undefined} group="first-v">
                        <DragClickUnderline dragMode={globalDragMode} />
                        {pickedSmart ? pickedSmart.icon : (recentEntry?.icon ?? SMART_SHAPE_PRESET_ICONS['circle'])}
                    </GlassKey>
                </Tip>
            </div>

            <ToolBtn tip="Text" testId="tool-text" active={shapeType === 'text-tool'} onClick={onOpenTextTool} group="last-v">
                <span style={{ fontWeight: 700, fontSize: '1rem', lineHeight: 1, fontFamily: 'serif' }}>T</span>
            </ToolBtn>

            </div>

            <div style={{ display: 'flex', flexDirection: 'column' }}>
            <ToolBtn tip="Shape Module" testId="tool-shape-module"
                active={shapeType === 'module'}
                onClick={() => { setActiveTab('module'); setShapeType('module'); setSelectedShapeIds([]); }}
                group="first-v">
                <TbCircleSquare />
            </ToolBtn>

            <ToolBtn tip="Create Pattern" testId="tool-create-pattern"
                active={shapeType === 'pattern'}
                onClick={() => {
                    setShapeType('pattern');
                    openOrFocusPanel('pattern', {
                        title: 'Create Pattern',
                        defaultBounds: { x: 140, y: 140, width: 400, height: 560 },
                        minimizedVariant: 'bubble',
                        neverRestoreMinimized: true,
                    });
                }}
                group="last-v">
                {/* 3x3 diamonds; the 8 outer ones are cropped by the viewBox (no clip-path). */}
                <svg viewBox="0 0 10 10" width="1em" height="1em" style={{ display: 'inline-block' }}>
                    {[1, 5, 9].flatMap((cy) => [1, 5, 9].map((cx) => (
                        <polygon key={`${cx}-${cy}`}
                            points={`${cx},${cy - 2.8} ${cx + 2.8},${cy} ${cx},${cy + 2.8} ${cx - 2.8},${cy}`}
                            fill="none" stroke="currentColor" strokeWidth="0.6" />
                    )))}
                </svg>
            </ToolBtn>
            </div>

            {/* <ToolSep /> */}

        </GlassFrame>
        {/* Shared 'tool-config' panel; content switches on `configToolActive`. */}
        {toolConfigPanel && (
            <FloatingPanel panelId={toolConfigPanel.id} pulseKey={toolConfigPulse}
                // Close (x) of any tool but selection unselects the tool, falling back to rectangle select. Only Insert Shape also
                // gets Minimize (to a bubble); the selection tool can't be deselected, so it has no Close.
                showMinimizeButton={configToolActive === 'dumb-shape'}
                hideCloseButton={configToolActive === 'selection'}
                onBeforeClose={configToolActive && configToolActive !== 'selection' ? () => {
                    suppressAutoOpenRef.current = true;
                    setShapeType('rectangle-selection');
                } : undefined}
                // Icon matches the active tool's toolbar icon.
                icon={
                    configToolActive === 'selection' ? (selectionTool === 'freehand-selection' ? <GiLasso /> : globalDragMode? <MdOutlineTab /> : <MdOutlineTabUnselected />)
                    : configToolActive === 'outline' ? <FaPen />
                    : configToolActive === 'brush' ? <FaPaintBrush />
                    : configToolActive === 'vector-path' ? <MdShowChart />
                    : configToolActive === 'eraser' ? <FaEraser />
                    : configToolActive === 'dumb-shape' ? (pickedSmart ? pickedSmart.icon : (recentEntry?.icon ?? SMART_SHAPE_PRESET_ICONS['circle']))
                    : undefined
                }
            >
                {configToolActive === 'selection' && shapeType === 'click-only-selection' && (
                    // Click-select has no drag area, so just a Top/All toggle.
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                        <PanelChoice label="Click selects" value={clickSelectMode} onChange={setClickSelectMode}
                            options={[
                                { value: 'top' as const, label: 'Top', title: 'Select Top', hint: 'Selects the topmost shape at the click point (default).' },
                                { value: 'all' as const, label: 'All', title: 'Select All', hint: 'Selects every shape stacked at the click point, as if the click passed through them all.' },
                            ]} />
                    </div>
                )}
                {configToolActive === 'selection' && shapeType !== 'click-only-selection' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                        <PanelChoice label="Selection shape" value={selectionTool}
                            onChange={kind => { setSelectionTool(kind); setShapeType(globalDragMode ? kind : `click-${kind}`); }}
                            options={[
                                { value: 'rectangle-selection' as const, title: 'Rectangle', hint: 'Drag a rectangle.', icon: globalDragMode ? <MdOutlineTab /> : <MdOutlineTabUnselected /> },
                                { value: 'freehand-selection' as const, title: 'Freehand', hint: 'Draw the selection area freehand.', icon: <GiLasso /> },
                            ]} />
                        <PanelChoice label="Selection rule" value={selectionMode}
                            onChange={mode => { setSelectionMode(mode); setShapeType(globalDragMode ? selectionTool : `click-${selectionTool}`); }}
                            options={([
                                { value: 'touched' as const, title: 'Touched', hint: 'Select every shape the selection area touches.' },
                                { value: 'contained' as const, title: 'Contained', hint: 'Select only shapes fully inside the selection area.' },
                                { value: 'majority' as const, title: 'Majority', hint: 'Select shapes that are mostly inside the selection area.' },
                            ]).map(o => ({ ...o, icon: SELECTION_MODE_ICONS[o.value] }))} />
                    </div>
                )}
                {configToolActive === 'outline' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                        {/* Draw sub-mode only; Click Outline has no continuous sampling to filter. */}
                        <CompactSliderRow label="Jitter Filter" unit="ms" value={outlineLinePenOptions.jitterFilterMs}
                            min={0} max={150} step={5}
                            onChange={e => setOutlineLinePenOptions({ ...outlineLinePenOptions, jitterFilterMs: Number(e.target.value) })} />
                        <CompactSliderRow label="Simplify" unit="%" value={outlineLinePenOptions.smoothSimplifyTolerance}
                            min={0} max={25} step={1}
                            onChange={e => setOutlineLinePenOptions({ ...outlineLinePenOptions, smoothSimplifyTolerance: Number(e.target.value) })} />
                        <CompactSliderRow label="Morph Filter" unit="%" value={outlineLinePenOptions.smoothBufferDistance}
                            min={0} max={100} step={1}
                            onChange={e => setOutlineLinePenOptions({ ...outlineLinePenOptions, smoothBufferDistance: Number(e.target.value) })} />
                    </div>
                )}
                {configToolActive === 'vector-path' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                        {/* Draw sub-mode only. */}
                        <CompactSliderRow label="Jitter Filter" unit="ms" value={vectorPathLinePenOptions.jitterFilterMs}
                            min={0} max={150} step={5}
                            onChange={e => setVectorPathLinePenOptions({ ...vectorPathLinePenOptions, jitterFilterMs: Number(e.target.value) })} />
                        <CompactSliderRow label="Simplify" unit="°" value={vectorPathLinePenOptions.shapeAngleToleranceDeg}
                            min={0} max={15} step={0.5}
                            onChange={e => setVectorPathLinePenOptions({ ...vectorPathLinePenOptions, shapeAngleToleranceDeg: Number(e.target.value) })} />
                    </div>
                )}
                {configToolActive === 'eraser' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                        <PanelChoice value={eraserMode} onChange={setEraserMode}
                            options={[
                                { value: 'shapes' as const, label: 'Full Shapes', title: 'Full Shapes', hint: 'Delete the whole shape, including other elements of the same grouped shape.', testId: 'tool-eraser-mode-shapes' },
                                { value: 'polygons' as const, label: 'Polygons', title: 'Polygons', hint: 'Delete just the touched polygon -- for a multi-polygon shape (e.g. converted text), removes only that one ring, leaving the rest of the shape intact. A still-live (not yet converted to dumb) text shape is untouched.', testId: 'tool-eraser-mode-polygons' },
                                { value: 'vertices' as const, label: 'Vertices', title: 'Vertices', hint: 'Delete individual vertices you touch.', testId: 'tool-eraser-mode-vertices' },
                                { value: 'edges' as const, label: 'Edges', title: 'Edges', hint: 'Delete a touched edge — opens a closed vector path, splits an open one in two, or converts a closed polygon to a vector path first.', testId: 'tool-eraser-mode-edges' },
                            ]} />
                        <PanelChoice label="Shape" value={eraserShape} onChange={setEraserShape}
                            options={[
                                { value: 'circle' as const, title: 'Circle', hint: 'A round eraser (default).', icon: <FaRegCircle />, testId: 'tool-eraser-shape-circle' },
                                { value: 'square' as const, title: 'Square', hint: 'A square eraser: the radius is its half-width.', icon: <FaRegSquare />, testId: 'tool-eraser-shape-square' },
                            ]} />
                        <hr style={{ margin: '2px 0', opacity: 0.2 }} />
                        <JoystickSlider
                            inline
                            editable
                            size="sm"
                            label="Radius"
                            unit="px"
                            value={vertexRemovalRadius}
                            min={0}
                            max={100000000}
                            onChange={setVertexRemovalRadius}
                        />
                    </div>
                )}
                {configToolActive === 'dumb-shape' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>
                        {/* Every control here is a panel key: 24px tall, and "on" always reads the same (crystallised cap, new text colour). */}
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            {/* `contain: inline-size`: the keys never make the panel wider, the panel's width decides how many show. */}
                            <div ref={setQuickGroup} className="panel-key-group" style={{ flex: '1 1 0', display: 'flex', minWidth: 0, contain: 'inline-size' }}>
                            {quickEntries.map(entry => {
                                const id = favoriteIdOfEntry(entry);
                                const active = shapeType === 'smart' && (pickedSmart?.id ?? (recentEntry && favoriteIdOfEntry(recentEntry))) === id;
                                const testId = `shape-fav-${entry.category === 'preset' ? entry.presetId : entry.category === 'pattern' ? entry.patternItemId : entry.generatorName}`;
                                return (
                                    <Tip key={id} side="top" content={<TipText title={entry.label}>{entry.category === 'preset' ? `Based on ${entry.baseGeneratorName}` : entry.category === 'pattern' ? 'Pattern' : 'Generator'}</TipText>}>
                                        <PanelButton data-testid={testId} aria-label={entry.label} pressed={active}
                                            onClick={() => selectCatalogEntry(entry)}
                                            style={{ fontSize: '1rem', flex: '1 1 0', minWidth: 0 }}>
                                            {entry.icon}
                                        </PanelButton>
                                    </Tip>
                                );
                            })}
                            </div>
                            {/* Browse is an action, not a choice: its own key beside the group. */}
                            <Tip side="top" content={<TipText title="Browse all shapes">Search every shape and generator. The shapes you use appear in this row.</TipText>}>
                                <PanelButton look="icon" data-testid="dumb-shape-browse" aria-label="Browse all shapes"
                                    onClick={() => setBrowseSimpleShapesOpen(true)}
                                    style={{ flex: '0 0 auto' }}>
                                    <MdMoreHoriz />
                                </PanelButton>
                            </Tip>
                        </div>
                        <hr style={{ margin: '2px 0', opacity: 0.2 }} />
                        <div style={{ padding: '2px 12px 4px', fontSize: '0.68rem', color: '#999', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                            Insert Method
                        </div>
                        {/* The three methods as one joined group of panel keys; the tooltips explain them. */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <div className="panel-key-group" style={{ flexShrink: 0 }}>
                                {INSERT_MODES.map(({ mode, label, description, icon }) => (
                                    <Tip key={mode} side="top" content={<TipText title={label}>{description}</TipText>}>
                                        <PanelButton id={`insert-method-${mode}`} data-testid={`insert-method-${mode}`}
                                            aria-label={label} pressed={shapeInsertMode === mode}
                                            onClick={() => setShapeInsertMode(mode)}
                                            style={{ fontSize: '1rem', minWidth: 38 }}>
                                            {icon}
                                        </PanelButton>
                                    </Tip>
                                ))}
                            </div>
                            {shapeInsertMode === 'draw' && (
                                <div style={{ display: 'flex', gap: 3 }}>
                                    <Tip side="top" content={<TipText title="Lock proportions">{shapeDrawLockProportions ? 'On: the drawn box keeps the aspect ratio.' : 'Off: width and height scale independently.'}</TipText>}>
                                        <PanelButton look="icon" aria-label="Lock proportions" pressed={shapeDrawLockProportions}
                                            data-testid="draw-lock-proportions"
                                            onClick={() => setShapeDrawLockProportions(!shapeDrawLockProportions)}>
                                            {shapeDrawLockProportions ? <MdLock /> : <MdLockOpen />}
                                        </PanelButton>
                                    </Tip>
                                    <Tip side="top" content={<TipText title="Mirror with drag direction">{shapeDrawMirror ? 'On: dragging up or left flips the shape.' : 'Off: the shape is never flipped.'}</TipText>}>
                                        <PanelButton look="icon" aria-label="Mirror with drag direction" pressed={shapeDrawMirror}
                                            data-testid="draw-mirror"
                                            onClick={() => setShapeDrawMirror(!shapeDrawMirror)}>
                                            <MdFlip />
                                        </PanelButton>
                                    </Tip>
                                </div>
                            )}
                        </div>
                        {/* The picked generator/preset's form (portaled in by P_Shapes.tsx) replaces the
                            simple-shape section below. */}
                        <div ref={setSmartFormHost} data-testid="smart-form-host" />
                    </div>
                )}
                {brushMenuOpen && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px' }}>

                        {/* Presets keep per-slot tweaks; only Restore resets to factory. One joined group of panel keys. */}
                        <div className="panel-key-group" style={{ display: 'flex', width: '100%' }}>
                            {BRUSH_PRESET_NAMES.map((name, i) => (
                                <Tip key={name} side="top" content={<TipText title={name}>{BRUSH_PRESET_HINTS[name]}</TipText>}>
                                    <PanelButton pressed={activeBrushPreset === i}
                                        onClick={() => selectBrushPreset(i)}
                                        style={{ fontSize: '0.68rem', padding: '0 4px', flex: '1 1 auto', minWidth: 0 }}>
                                        {name}
                                    </PanelButton>
                                </Tip>
                            ))}
                        </div>
                        {/* The project's own named brush tips: pick one, save the current settings as a new one, update or delete. */}
                        <div className="d-flex flex-wrap align-items-center gap-1" data-testid="custom-brush-tips">
                            {customBrushTips.map(tip => (
                                <span key={tip.id} className="d-inline-flex align-items-center" style={{ gap: 2 }}>
                                    <Tip content={<TipText title={tip.name}>A brush tip you saved in this project.</TipText>}>
                                        <PanelButton pressed={activeCustomTip === tip.id} data-testid={`brush-tip-${tip.name}`}
                                            onClick={() => selectCustomTip(tip.id)} style={{ fontSize: '0.68rem', padding: '0 6px' }}>{tip.name}</PanelButton>
                                    </Tip>
                                    <Tip content={<TipText title="Delete brush tip">Removes "{tip.name}" from this project.</TipText>}>
                                        <PanelButton look="icon" aria-label={`Delete brush tip ${tip.name}`} data-testid={`brush-tip-delete-${tip.name}`}
                                            onClick={() => deleteTip(tip.id)} style={{ fontSize: '0.7rem' }}>×</PanelButton>
                                    </Tip>
                                </span>
                            ))}
                            {savingTipName === null ? (
                                <>
                                    <Tip content={<TipText title="Save brush tip">Saves the current brush settings under a name, as part of this project.</TipText>}>
                                        <PanelButton data-testid="brush-tip-save" onClick={() => setSavingTipName('')} style={{ fontSize: '0.68rem', padding: '0 6px' }}>+ Save brush</PanelButton>
                                    </Tip>
                                    {activeCustomTip && (
                                        <Tip content={<TipText title="Update brush tip">Overwrites the loaded tip with the current settings.</TipText>}>
                                            <PanelButton data-testid="brush-tip-update" onClick={updateActiveTip} style={{ fontSize: '0.68rem', padding: '0 6px' }}>Update</PanelButton>
                                        </Tip>
                                    )}
                                </>
                            ) : (
                                <span className="d-inline-flex align-items-center gap-1">
                                    <GlassInput size="sm" autoFocus placeholder="Name" value={savingTipName} data-testid="brush-tip-name" style={{ width: '7rem' }}
                                        onChange={e => setSavingTipName(e.target.value)}
                                        onKeyDown={e => { if (e.key === 'Enter') commitNewTip(); if (e.key === 'Escape') setSavingTipName(null); e.stopPropagation(); }} />
                                    <PanelButton data-testid="brush-tip-commit" onClick={commitNewTip} style={{ fontSize: '0.68rem', padding: '0 6px' }}>Save</PanelButton>
                                </span>
                            )}
                        </div>
                        <hr style={{ margin: '2px 0', opacity: 0.2 }} />

                        {/* The brush in sections: its base (size, tip, angle, ...), the fade in / out, the line style and the smoothing. */}
                        {(() => {
                            const keysDiffer = (keys: (keyof LinePenOptions)[]) => keys.some(k => JSON.stringify(linePenOptions[k]) !== JSON.stringify(DEFAULT_PEN_OPTIONS[k]));
                            const restoreKeys = (keys: (keyof LinePenOptions)[]) => setLinePenOptions({ ...linePenOptions, ...Object.fromEntries(keys.map(k => [k, DEFAULT_PEN_OPTIONS[k]])) });
                            const toggle = (id: string) => setBrushSections(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
                            const baseKeys: (keyof LinePenOptions)[] = ['penScaleX', 'penScaleYPercent', 'tipShape', 'tipShapePoints', 'tipShapeLabel', 'tipAngle', 'pressureDynamics'];
                            const fadeKeys: (keyof LinePenOptions)[] = ['taperStart', 'taperEnd'];
                            const styleKeys: (keyof LinePenOptions)[] = ['lineStyle'];
                            const smoothKeys: (keyof LinePenOptions)[] = ['jitterFilterMs', 'shapeAngleToleranceDeg', 'smoothSimplifyTolerance', 'referenceSpeed', 'smoothBufferDistance'];
                            return (
                                <>
                                    <AccordionSection title="Base" testId="brush-base" open={brushSections.has('base')} onToggle={() => toggle('base')}
                                        hasNonDefault={keysDiffer(baseKeys)} onRestoreDefault={() => restoreKeys(baseKeys)}
                                        description="Size and shape of the tip, its angle and how pressure shapes the stroke.">
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: 4 }}>
                                            <JoystickSlider inline editable size="sm" label="Size" tip="Width of the brush tip, in canvas pixels." unit="px" value={linePenOptions.penScaleX}
                                                min={0.0001} max={5000} onChange={v => setLinePenOptions({ ...linePenOptions, penScaleX: v })} />
                                            <BrushTipPicker options={linePenOptions} onChange={patch => setLinePenOptions({ ...linePenOptions, ...patch })}
                                                preloadedShapesData={preloadedShapesData}
                                                canvasShapes={Object.values(shapes)
                                                    .filter(sh => sh.shapeClass === 'dumb-shape' && sh.shapeInstance.rings[0]?.exterior.length >= 3)
                                                    .map(sh => ({ id: String(sh.id), label: sh.label ?? 'Shape', points: sh.shapeInstance.rings[0].exterior as Point[] }))} />
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <Tip side="top" content={<TipText title="Angle">Rotates the tip. Matters for tips that are not round or are flattened.</TipText>}>
                                                    <label style={{ fontSize: '0.72rem', fontWeight: 'bold', margin: 0, flexShrink: 0, minWidth: '4.2rem' }}>Angle</label>
                                                </Tip>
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
                                            <CompactSliderRow label="Height" tip="Height of the tip relative to its width: below 100 % flattens it (a calligraphy nib), above stretches it." unit="%" value={Math.round(linePenOptions.penScaleYPercent)}
                                                min={1} max={300} step={1}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, penScaleYPercent: Number(e.target.value) })} />
                                            </div>
                                    </AccordionSection>

                                    <AccordionSection title="Pressure" testId="brush-fade" open={brushSections.has('fade')} onToggle={() => toggle('fade')}
                                        hasNonDefault={keysDiffer(fadeKeys)} onRestoreDefault={() => restoreKeys(fadeKeys)}
                                        description="How long the stroke takes to grow to full size at its start and to shrink at its end.">
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: 4 }}>
                                            <CompactSliderRow label="Pressure" tip="How strongly drawing speed changes the stroke width (like pen pressure). 0 keeps the width constant." value={linePenOptions.pressureDynamics}
                                                min={0} max={3} step={0.1}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, pressureDynamics: Number(e.target.value) })} />
                                            <CompactSliderRow label="Fade in" tip="Seconds over which the stroke grows to full width at its start." unit="s" value={linePenOptions.taperStart}
                                                min={0} max={2} step={0.1}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, taperStart: Number(e.target.value) })} />
                                            <CompactSliderRow label="Fade out" tip="Seconds over which the stroke shrinks to nothing at its end." unit="s" value={linePenOptions.taperEnd}
                                                min={0} max={2} step={0.1}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, taperEnd: Number(e.target.value) })} />
                                        </div>
                                    </AccordionSection>

                                    <AccordionSection title="Smoothing" testId="brush-smoothing" open={brushSections.has('smoothing')} onToggle={() => toggle('smoothing')}
                                        hasNonDefault={keysDiffer(smoothKeys)} onRestoreDefault={() => restoreKeys(smoothKeys)}
                                        description="How the drawn line is filtered and simplified while and after you draw it.">
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: 4 }}>
                                            <CompactSliderRow label="Jitter Filter" tip="Smooths shaky input while you draw (the time constant of a live filter). 0 turns it off." unit="ms" value={linePenOptions.jitterFilterMs}
                                                min={0} max={150} step={5}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, jitterFilterMs: Number(e.target.value) })} />
                                            <CompactSliderRow label="Simplify Angle" tip="Drops points where the line turns by less than this many degrees. 0 keeps every point." unit="°" value={linePenOptions.shapeAngleToleranceDeg}
                                                min={0} max={15} step={0.5}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, shapeAngleToleranceDeg: Number(e.target.value) })} />
                                            <CompactSliderRow label="Simplify" tip="Simplifies the finished line, in % of the stroke width. 0 leaves it as drawn." unit="%" value={linePenOptions.smoothSimplifyTolerance}
                                                min={0} max={25} step={1}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, smoothSimplifyTolerance: Number(e.target.value) })} />
                                            <CompactSliderRow label="Drawing Speed" tip="Calibrates the speed-to-width curve: below 1 reads your strokes as faster, above 1 as slower." value={linePenOptions.referenceSpeed}
                                                min={0.1} max={5} step={0.1}
                                                onChange={e => setLinePenOptions({ ...linePenOptions, referenceSpeed: Number(e.target.value) })} />
                                            <JoystickSlider inline editable size="sm" label="Morph. Filter" tip="Rounds off small kinks and gaps in the finished outline (in % of the width). 0 keeps the raw geometry." unit="%" value={linePenOptions.smoothBufferDistance}
                                                min={0} max={100} onChange={v => setLinePenOptions({ ...linePenOptions, smoothBufferDistance: v })} />
                                            <Tip side="top" content={<TipText title="Sharp corners">Splits the stroke at sharp corners so they stay sharp. Experimental: it can cut curved strokes.</TipText>}>
                                                <label style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.68rem', cursor: 'pointer', color: '#888' }}>
                                                    <input type="checkbox" checked={enableBrushCornerSegmentation}
                                                        onChange={e => setEnableBrushCornerSegmentation(e.target.checked)} />
                                                    <span>Segment for sharp corners (experimental, may cut curves)</span>
                                                </label>
                                            </Tip>
                                        </div>
                                    </AccordionSection>

                                    <AccordionSection title="Line style" testId="brush-line-style" open={brushSections.has('lineStyle')} onToggle={() => toggle('lineStyle')}
                                        hasNonDefault={keysDiffer(styleKeys)} onRestoreDefault={() => restoreKeys(styleKeys)}
                                        description="Solid, dashed or dotted strokes, or a pattern of your own.">
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', paddingTop: 4 }}>
                                            {(() => {
                                                const style = linePenOptions.lineStyle;
                                                const setStyle = (patch: Partial<typeof style>) => setLinePenOptions({ ...linePenOptions, lineStyle: { ...style, ...patch } });
                                                const setElement = (idx: number, patch: Partial<typeof style.customElements[number]>) =>
                                                    setStyle({ customElements: style.customElements.map((el, k) => (k === idx ? { ...el, ...patch } : el)) });
                                                const stroke = (dash: string | undefined, round = false) => (
                                                    <svg viewBox="0 0 24 6" width="1.9em" height="0.5em" style={{ display: 'inline-block' }} aria-hidden="true">
                                                        <line x1="1" y1="3" x2="23" y2="3" stroke="currentColor" strokeWidth="2.2" strokeLinecap={round ? 'round' : 'butt'} strokeDasharray={dash} />
                                                    </svg>
                                                );
                                                const types = [
                                                    { value: 'solid' as const, title: 'Solid', hint: 'An unbroken stroke.', icon: stroke(undefined) },
                                                    { value: 'dashed' as const, title: 'Dashed', hint: 'Short dashes with gaps.', icon: stroke('6 3.5') },
                                                    { value: 'dotted' as const, title: 'Dotted', hint: 'Round dots.', icon: stroke('0.1 4', true) },
                                                    { value: 'dashed-dotted' as const, title: 'Dashed-dotted', hint: 'A dash, a dot, a dash, a dot, ...', icon: stroke('7 3 0.1 3', true) },
                                                    { value: 'custom' as const, title: 'Custom', hint: 'Build the pattern from your own elements.', icon: <MdMoreHoriz /> },
                                                ];
                                                return (
                                                    <>
                                                        <PanelChoice value={style?.type || 'solid'} options={types.map(t => ({ ...t, testId: `brush-line-style-${t.value}` }))}
                                                            onChange={type => setStyle({ type })} />
                                                        {style?.type !== 'solid' && (
                                                            <JoystickSlider inline editable size="sm" label="Repeat" unit="px" value={style?.totalPatternLength ?? 10}
                                                                tip="Length of one repeat of the pattern along the stroke. Drag away from the centre to scale it up or down."
                                                                min={1} max={5000} onChange={v => setStyle({ totalPatternLength: v })} />
                                                        )}
                                                        {style?.type === 'custom' && (
                                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} data-testid="brush-line-elements">
                                                                <div style={{ fontSize: '0.68rem', color: '#999', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Pattern elements</div>
                                                                {(style.customElements ?? []).map((el, idx) => (
                                                                    <div key={idx} className="glass-accordion-header" style={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 5, cursor: 'default', padding: '6px 8px' }}>
                                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                                                            <span style={{ fontSize: '0.72rem', fontWeight: 600 }}>Element {idx + 1}</span>
                                                                            <span style={{ marginLeft: 'auto' }} />
                                                                            <Tip side="top" content={<TipText title="Remove element">Takes this element out of the pattern.</TipText>}>
                                                                                <PanelButton look="icon" aria-label={`Remove element ${idx + 1}`} data-testid={`brush-line-element-remove-${idx}`}
                                                                                    onClick={() => setStyle({ customElements: style.customElements.filter((_, k) => k !== idx) })}>×</PanelButton>
                                                                            </Tip>
                                                                        </div>
                                                                        <JoystickSlider inline editable size="sm" label="Length" unit="px" value={el.length} min={1} max={5000}
                                                                            tip="How long this dash is, as a share of the pattern."
                                                                            onChange={v => setElement(idx, { length: v })} />
                                                                        <JoystickSlider inline editable size="sm" label="Gap" unit="px" value={el.space_after} min={0.1} max={5000}
                                                                            tip="The empty space after this dash."
                                                                            onChange={v => setElement(idx, { space_after: v })} />
                                                                        <CompactSliderRow label="Round start" tip="Rounds the start of the dash: 0 is square, 1 fully round." value={el.round_start} min={0} max={1} step={0.1}
                                                                            onChange={e => setElement(idx, { round_start: Number(e.target.value) })} />
                                                                        <CompactSliderRow label="Round end" tip="Rounds the end of the dash: 0 is square, 1 fully round." value={el.round_end} min={0} max={1} step={0.1}
                                                                            onChange={e => setElement(idx, { round_end: Number(e.target.value) })} />
                                                                    </div>
                                                                ))}
                                                                <PanelButton data-testid="brush-line-element-add" style={{ fontSize: '0.7rem', padding: '0 10px', alignSelf: 'flex-start' }}
                                                                    onClick={() => setStyle({ customElements: [...(style.customElements ?? []), { length: 100, round_start: 0, round_end: 0, space_after: 50 }] })}>
                                                                    + Add element
                                                                </PanelButton>
                                                            </div>
                                                        )}
                                                    </>
                                                );
                                            })()}
                                        </div>
                                    </AccordionSection>
                                </>
                            );
                        })()}
                        <hr style={{ margin: '2px 0', opacity: 0.2 }} />
                        <Tip side="top" content={<TipText title="Restore default">{activeBrushPreset !== null ? `Resets "${BRUSH_PRESET_NAMES[activeBrushPreset]}" to its factory settings.` : 'Resets the brush to its default settings.'}</TipText>}>
                        <Button size="sm" variant="outline-secondary" onClick={restoreBrushPresetDefault}
                            style={{ fontSize: '0.68rem', padding: '2px 6px' }}>
                            Restore Default
                        </Button>
                        </Tip>
                    </div>
                )}
            </FloatingPanel>
        )}
        </>
    );
}

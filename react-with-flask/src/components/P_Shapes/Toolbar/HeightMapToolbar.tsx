import { PanelChoice } from '../GlassForm/PanelChoice';
import { useEffect, useState } from 'react';
import { useToolPanelOpeners } from '../FloatingPanels/toolPanelOpeners';
import { TbMountain, TbBrush, TbPlus } from 'react-icons/tb';
import { GlassKey } from './GlassKey';
import { Tip } from '../../ui/Tooltip';
import { GlassFrame } from '../FloatingPanels/GlassFrame';
import { GlassInput, GlassSelect } from '../GlassForm/GlassInput';
import { GlassButton } from '../GlassForm/GlassButton';
import { useEditorStore } from '../../../stores/editorStore';
import { CurveEditor, type CurvePoint } from '../FloatingPanels/CurveEditor';
import { NumField, DEFAULT_CURVE_POINTS, type StrokeProfileKind } from '../FloatingPanels/HeightMapLabPanel';
import { JoystickSlider } from '../utils/JoystickSlider';
import { CompactSliderRow } from './CompactSliderRow';
import SelectionPanTools from './SelectionPanTools';
import { useHeightMapAddLayerRequests } from '../../../stores/heightMapAddLayerRequests';
import type { LinePenOptions } from '../utils/line-polygon';
import { DEFAULT_PEN_OPTIONS } from '../utils/line-polygon';

// ---------------------------------------------------------------------------
// Height Brush presets (direct ask: "we want the ability to save brush configurations in the
// height layer. and actually we want to have that ability for normal brushes aswell") -- the
// "aswell" implies the ink Brush already has this (it does, see `ShapeToolbar.tsx`'s own
// `BRUSH_PRESET_NAMES`/`BRUSH_PRESET_FACTORY_DEFAULTS`/`loadBrushPresets`/`saveBrushPresets`), so
// this mirrors that EXACT convention for the Height Brush instead of inventing a different one:
// 4 fixed, terrain-themed starting configs, each independently remembering your own tweaks
// (switching presets preserves them; only "Restore Default" snaps the active one back to factory),
// persisted per-browser in localStorage.
// ---------------------------------------------------------------------------
interface HeightBrushPresetConfig {
    pen: LinePenOptions;
    peak: number;
    profile: StrokeProfileKind;
    expr: string;
    curvePoints: CurvePoint[];
}
const HEIGHT_BRUSH_PRESET_NAMES = ['Ridge', 'Dune', 'Plateau', 'Spike'] as const;
const HEIGHT_BRUSH_PRESET_FACTORY_DEFAULTS: HeightBrushPresetConfig[] = [
    // Ridge -- narrow, tall, round profile: a sharp mountain-ridge line.
    {
        pen: { ...DEFAULT_PEN_OPTIONS, penScaleX: 150, penScaleYPercent: 100, tipAngle: 0, jitterFilterMs: 40 },
        peak: 400, profile: 'hemisphere', expr: '1 - t', curvePoints: DEFAULT_CURVE_POINTS,
    },
    // Dune -- wide, gentle, curved falloff: a broad soft mound.
    {
        pen: { ...DEFAULT_PEN_OPTIONS, penScaleX: 500, penScaleYPercent: 100, tipAngle: 0, jitterFilterMs: 60 },
        peak: 200, profile: 'curve', expr: '1 - t', curvePoints: [[0, 1], [0.6, 0.4], [1, 0]],
    },
    // Plateau -- flat-topped, constant height across the tip: a raised flat platform.
    {
        pen: { ...DEFAULT_PEN_OPTIONS, penScaleX: 350, penScaleYPercent: 100, tipAngle: 0, jitterFilterMs: 40 },
        peak: 300, profile: 'flat', expr: '1 - t', curvePoints: DEFAULT_CURVE_POINTS,
    },
    // Spike -- very narrow, very tall: a thin sharp peak.
    {
        pen: { ...DEFAULT_PEN_OPTIONS, penScaleX: 60, penScaleYPercent: 100, tipAngle: 0, jitterFilterMs: 20 },
        peak: 800, profile: 'hemisphere', expr: '1 - t', curvePoints: DEFAULT_CURVE_POINTS,
    },
];
const HEIGHT_BRUSH_PRESETS_STORAGE_KEY = 'heightBrushPresets';

function loadHeightBrushPresets(): HeightBrushPresetConfig[] {
    try {
        const raw = localStorage.getItem(HEIGHT_BRUSH_PRESETS_STORAGE_KEY);
        if (!raw) return HEIGHT_BRUSH_PRESET_FACTORY_DEFAULTS.map(p => ({ ...p, pen: { ...p.pen } }));
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length !== HEIGHT_BRUSH_PRESET_FACTORY_DEFAULTS.length) {
            return HEIGHT_BRUSH_PRESET_FACTORY_DEFAULTS.map(p => ({ ...p, pen: { ...p.pen } }));
        }
        // Merge onto the factory defaults so a preset saved before some later field was added
        // still gets a sane value for it, rather than `undefined` -- same convention
        // `loadBrushPresets` (ShapeToolbar.tsx) uses for the ink Brush's own presets.
        return parsed.map((saved, i) => ({
            ...HEIGHT_BRUSH_PRESET_FACTORY_DEFAULTS[i], ...saved,
            pen: { ...HEIGHT_BRUSH_PRESET_FACTORY_DEFAULTS[i].pen, ...(saved?.pen ?? {}) },
        }));
    } catch {
        return HEIGHT_BRUSH_PRESET_FACTORY_DEFAULTS.map(p => ({ ...p, pen: { ...p.pen } }));
    }
}

function saveHeightBrushPresets(presets: HeightBrushPresetConfig[]): void {
    try {
        localStorage.setItem(HEIGHT_BRUSH_PRESETS_STORAGE_KEY, JSON.stringify(presets));
    } catch { /* best-effort -- a full/blocked localStorage just means presets aren't remembered */ }
}

/** Direct ask ("on the toolbars: just do it like the image tab - replace our tools with the one
 *  that are actually available in height layer"): mirrors `ImageToolbar.tsx` exactly -- while a
 *  Height Map layer is the active layer (`isHeightMapMode`, `useUnifiedLayers.ts`), `P_Shapes.tsx`
 *  renders this INSTEAD of `ShapeToolbar`, same as image mode already swaps in `ImageToolbar`.
 *  Two tools now: opening the layer's own stack editor, and the Height Brush (direct follow-up
 *  ask: "we need the height brush tool") -- more land here as further on-canvas interactions get
 *  built, the same "toolbar grows as real tools exist" story `ImageToolbar.tsx` has. */
export default function HeightMapToolbar({ activeLayerId, activeLayerName }: {
    activeLayerId: string;
    activeLayerName: string;
}) {
    const openOrFocusPanel = useEditorStore(s => s.openOrFocusPanel);
    const panels = useEditorStore(s => s.panels);
    const shapeType = useEditorStore(s => s.shapeType);
    const setShapeType = useEditorStore(s => s.setShapeType);
    const clearArmedPlacement = useHeightMapAddLayerRequests(s => s.clearArmedPlacement);

    const editorKind = `height-map-layer-editor:${activeLayerId}`;
    const addLayerKind = `height-map-add-layer:${activeLayerId}`;
    const isEditorOpen = Object.values(panels).some(p => p.kind === editorKind && !p.minimized);
    const isAddLayerOpen = Object.values(panels).some(p => p.kind === addLayerKind && !p.minimized);
    const isBrushActive = shapeType === 'height-brush';
    const isBrushConfigOpen = Object.values(panels).some(p => p.kind === 'height-brush-config' && !p.minimized);

    // Same "one-shot action button, always opens even if last left collapsed" convention
    // `ImageToolbar.tsx`'s own `open()` helper uses (`neverRestoreMinimized`).
    const openEditor = () => openOrFocusPanel(editorKind, {
        title: `${activeLayerName} -- Settings`,
        defaultBounds: { x: 140, y: 100, width: 480, height: 620 },
        minimizedVariant: 'bubble',
        neverRestoreMinimized: true,
    });

    // Direct ask ("split the Edit Height Layers tool: into one panel for adding a shape and one
    // component for layer general settings including the individual sublayers").
    const openAddLayer = () => openOrFocusPanel(addLayerKind, {
        title: `${activeLayerName} -- Add Shape`,
        defaultBounds: { x: 140, y: 100, width: 260, height: 140 },
        minimizedVariant: 'bubble',
        neverRestoreMinimized: true,
    });

    // BUG FIX (direct catch: "when i click the height brush tool no panel opens - shouldnt a
    // panel with the configs open?"): the config fields used to live in a hand-rolled absolutely-
    // positioned div next to the toolbar button -- not a real `FloatingPanel`, unlike literally
    // every other tool's config in this app (the shared 'tool-config' panel for
    // Selection/Outline/Brush/Vector Path/Eraser/Dumb Shape, 'color-fill-config' for Color Fill).
    // Opens as a real panel now, same "own dedicated panel opened from a button" pattern
    // 'color-fill-config' uses -- content rendered in `P_Shapes.tsx`'s panel-kind switch
    // (`HeightBrushConfigPanel` below), auto-opening the moment the tool is selected (matching
    // Brush/Selection/etc.'s own "config panel auto-opens when you pick the tool" convention).
    const openBrushConfig = () => openOrFocusPanel('height-brush-config', {
        title: 'Height Brush',
        defaultBounds: { x: 140, y: 100, width: 260, height: 220 },
        minimizedVariant: 'bubble',
        neverRestoreMinimized: true,
    });

    useToolPanelOpeners({ 'tool-height-brush': openBrushConfig });

    // Auto-open the config panel the moment the tool becomes active, same convention
    // `ShapeToolbar.tsx`'s own tools use for their shared 'tool-config' panel -- a side effect,
    // not something to trigger during render.
    useEffect(() => {
        if (isBrushActive && !isBrushConfigOpen) openBrushConfig();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isBrushActive]);

    return (
        <GlassFrame edge="toolbar">
            {/* Direct ask ("we want the select (click) and select rectangle / freehand and pan
                tool to be in the toolbar of the height layer aswell (at the same position where
                they are in the normal toolbar). maybe that changes how we best configure it
                architecturally. because we dont want to re-create those tools but rather activate
                them there aswell") -- same shared component `ShapeToolbar.tsx` renders, at the
                same leading position, not a re-implementation (see `SelectionPanTools.tsx`'s own
                doc comment). */}
            <SelectionPanTools />

            <Tip side="right" content="Add a Shape to this Height Map">
                <GlassKey data-testid="tool-height-map-add-layer" id="tool-height-map-add-layer"
                    active={isAddLayerOpen} onClick={openAddLayer}>
                    <TbPlus />
                </GlassKey>
            </Tip>

            <Tip side="right" content="Height Map Layer Settings">
                <GlassKey data-testid="tool-height-map-edit" id="tool-height-map-edit"
                    active={isEditorOpen} onClick={openEditor}>
                    <TbMountain />
                </GlassKey>
            </Tip>

            <Tip side="right" content="Height Brush -- drag on the canvas to paint a height ridge">
                <GlassKey data-testid="tool-height-brush" id="tool-height-brush"
                    active={isBrushActive}
                    onClick={() => {
                        // Direct ask ("the height map selections tools, heightmap brush and add
                        // heightmap shape are mutually exclusive"): activating the brush also
                        // cancels an in-progress armed shape placement, the one conflict
                        // `shapeType` alone can't rule out (armed placement is separate state).
                        clearArmedPlacement();
                        setShapeType(prev => prev === 'height-brush' ? 'pan' : 'height-brush');
                    }}>
                    <TbBrush />
                </GlassKey>
            </Tip>
        </GlassFrame>
    );
}

/** Height Brush's config panel content -- radius/peak/profile(/custom expr), rendered inside the
 *  `height-brush-config` `FloatingPanel` (`P_Shapes.tsx`'s panel-kind switch). Reads/writes
 *  `editorStore.ts` directly (`heightBrushRadius`/`Peak`/`Profile`/`Expr`) since both this panel
 *  and `useHeightBrushDrawing.ts` (reads them at stroke-commit time) need the same values with no
 *  direct parent-child relationship to prop-drill through. */
// BUG FIX follow-up (direct catch: "the height brush still is missing the config option to
// configure jitter filter - and to change the tip size and height and angle. also we want the
// tip size to be shown. and it would be nice if the outline would be shown"): Radius/Peak/Profile
// alone left no way to control the live capture smoothing or the tip's shape -- both now read/
// write `heightBrushLinePenOptions` (reusing the SAME `LinePenOptions` shape/fields the real Brush
// tool's own tip already has: `penScaleX` = tip size, `penScaleYPercent` = tip height %, `tipAngle`
// = tip rotation, `jitterFilterMs` = live smoothing), not a parallel set of ad-hoc fields. The tip
// preview (ellipse cursor) and stroke outline this message also asked for are drawn on-canvas by
// `useHeightBrushDrawing.ts`, not here -- this panel only configures the numbers they read.
export function HeightBrushConfigPanel() {
    const heightBrushLinePenOptions = useEditorStore(s => s.heightBrushLinePenOptions);
    const setHeightBrushLinePenOptions = useEditorStore(s => s.setHeightBrushLinePenOptions);
    const heightBrushPeak = useEditorStore(s => s.heightBrushPeak);
    const heightBrushProfile = useEditorStore(s => s.heightBrushProfile);
    const heightBrushExpr = useEditorStore(s => s.heightBrushExpr);
    const heightBrushCurvePoints = useEditorStore(s => s.heightBrushCurvePoints);
    const setHeightBrushPeak = useEditorStore(s => s.setHeightBrushPeak);
    const setHeightBrushProfile = useEditorStore(s => s.setHeightBrushProfile);
    const setHeightBrushExpr = useEditorStore(s => s.setHeightBrushExpr);
    const setHeightBrushCurvePoints = useEditorStore(s => s.setHeightBrushCurvePoints);

    const setPen = (patch: Partial<typeof heightBrushLinePenOptions>) =>
        setHeightBrushLinePenOptions({ ...heightBrushLinePenOptions, ...patch });

    // See the module-level doc comment above `HEIGHT_BRUSH_PRESET_NAMES` -- mirrors
    // `ShapeToolbar.tsx`'s own `brushPresets`/`activeBrushPreset`/`selectBrushPreset`/
    // `restoreBrushPresetDefault` exactly, just applying/capturing all 5 height-brush fields
    // atomically instead of one `LinePenOptions` object.
    const [heightBrushPresets, setHeightBrushPresets] = useState<HeightBrushPresetConfig[]>(() => loadHeightBrushPresets());
    const [activeHeightBrushPreset, setActiveHeightBrushPreset] = useState<number | null>(null);
    const currentHeightBrushConfig = (): HeightBrushPresetConfig => ({
        pen: heightBrushLinePenOptions, peak: heightBrushPeak, profile: heightBrushProfile,
        expr: heightBrushExpr, curvePoints: heightBrushCurvePoints,
    });
    const applyHeightBrushConfig = (config: HeightBrushPresetConfig) => {
        setHeightBrushLinePenOptions(config.pen);
        setHeightBrushPeak(config.peak);
        setHeightBrushProfile(config.profile);
        setHeightBrushExpr(config.expr);
        setHeightBrushCurvePoints(config.curvePoints);
    };
    const selectHeightBrushPreset = (i: number) => {
        if (activeHeightBrushPreset !== null && activeHeightBrushPreset !== i) {
            setHeightBrushPresets(prev => {
                const next = [...prev];
                next[activeHeightBrushPreset] = currentHeightBrushConfig();
                saveHeightBrushPresets(next);
                return next;
            });
        }
        applyHeightBrushConfig(heightBrushPresets[i]);
        setActiveHeightBrushPreset(i);
    };
    const restoreHeightBrushPresetDefault = () => {
        if (activeHeightBrushPreset === null) return;
        const factory = HEIGHT_BRUSH_PRESET_FACTORY_DEFAULTS[activeHeightBrushPreset];
        setHeightBrushPresets(prev => {
            const next = [...prev];
            next[activeHeightBrushPreset] = factory;
            saveHeightBrushPresets(next);
            return next;
        });
        applyHeightBrushConfig(factory);
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '220px', color: '#000' }}>
            {/* Presets (direct ask: "we want the ability to save brush configurations in the
                height layer") -- 4 starting-point configs + a Restore button for whichever is
                currently active, mirroring the ink Brush's own preset row (ShapeToolbar.tsx)
                exactly. Switching presets preserves your own tweaks on each one -- only Restore
                snaps the active slot back to its factory config. */}
            <PanelChoice value={activeHeightBrushPreset ?? -1} onChange={selectHeightBrushPreset}
                options={HEIGHT_BRUSH_PRESET_NAMES.map((name, i) => ({ value: i, title: name, label: name }))} />
            <hr style={{ margin: '2px 0', opacity: 0.2 }} />
            {/* BUG FIX (direct catch: "it feels like you have designed that input fields from
                scratch why dont u reuse as much logic as possible. (the sliders for example)" --
                follow-up correction: "now you added zoom sliders everywhere. but the original
                brush panel did not use zoom sliders for angle, height and jitter"): checked what
                the REAL ink Brush tool's own tip config (ShapeToolbar.tsx) actually uses for each
                of these exact fields, field by field, instead of applying one widget everywhere --
                `penScaleX` ("Size") genuinely IS a `JoystickSlider` there too (min=0.1, max=5000),
                so that one stays; `penScaleYPercent` ("Height") and `jitterFilterMs` ("Jitter
                Filter") use the SAME `CompactSliderRow` (a plain range+number row, exported from
                ShapeToolbar.tsx, not re-implemented here) with the SAME min/max/step the real
                panel uses; `tipAngle` there is a plain 0-360 range+number pair, mirrored via
                `CompactSliderRow` too (same shape, DRY) rather than the wrap-around joystick this
                had before. */}
            <JoystickSlider inline editable size="sm" label="Tip size" unit="px" value={heightBrushLinePenOptions.penScaleX}
                min={0.1} max={5000} onChange={v => setPen({ penScaleX: v })} />
            <CompactSliderRow label="Tip height" unit="%" value={Math.round(heightBrushLinePenOptions.penScaleYPercent)}
                min={1} max={300} step={1} onChange={e => setPen({ penScaleYPercent: Number(e.target.value) })} />
            <CompactSliderRow label="Tip angle" unit="°" value={heightBrushLinePenOptions.tipAngle}
                min={0} max={360} step={1} onChange={e => setPen({ tipAngle: Number(e.target.value) })} />
            <CompactSliderRow label="Jitter Filter" unit="ms" value={heightBrushLinePenOptions.jitterFilterMs}
                min={0} max={150} step={5} onChange={e => setPen({ jitterFilterMs: Number(e.target.value) })} />
            {/* Direct follow-up ask ("we would then also need the simplification tuning parameter
                in the brush tool that help reduce the number of vertices of our shape"): these
                already existed on `heightBrushLinePenOptions` (it reuses the ink Brush's own
                `LinePenOptions` shape wholesale) but were never surfaced in this panel -- same
                fields/min/max/step as the real Brush's own "Simplify Angle"/"Simplify" rows
                (`ShapeToolbar.tsx`), not a parallel mechanism. Controls how many centerline points
                a captured stroke ends up with -- directly relevant to a future sweep/loft-style 3D
                mesh (one cross-section ring per centerline point), not just the 2D footprint. */}
            <CompactSliderRow label="Simplify Angle" unit="°" value={heightBrushLinePenOptions.shapeAngleToleranceDeg}
                min={0} max={15} step={0.5} onChange={e => setPen({ shapeAngleToleranceDeg: Number(e.target.value) })} />
            <CompactSliderRow label="Simplify" unit="%" value={heightBrushLinePenOptions.smoothSimplifyTolerance}
                min={0} max={25} step={1} onChange={e => setPen({ smoothSimplifyTolerance: Number(e.target.value) })} />
            {/* Direct question ("what does peak mean?"): renamed the visible label to "Max Height"
                -- it's the ridge's own maximum height (world Z units) at the centerline, tapering
                to 0 at the tip's edge; `heightBrushPeak`/`peak` (the underlying field/prop name,
                matching `DomeHeight`/`StrokeHeight`'s own Python constructor kwarg) is unchanged. */}
            <NumField label="Max Height" value={heightBrushPeak} onChange={setHeightBrushPeak} min={-5000} max={5000} />
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ fontSize: '0.72rem', minWidth: '4.5rem', color: 'rgba(0,0,0,0.6)' }}>Profile</span>
                <GlassSelect size="sm" value={heightBrushProfile}
                    onChange={e => setHeightBrushProfile(e.target.value as typeof heightBrushProfile)}
                    style={{ fontSize: '0.78rem' }}>
                    <option value="flat">Flat</option>
                    <option value="hemisphere">Round</option>
                    <option value="curve">Curve</option>
                    <option value="custom">Custom (expression)</option>
                </GlassSelect>
            </div>
            {heightBrushProfile === 'custom' && (
                <GlassInput size="sm" value={heightBrushExpr}
                    onChange={e => setHeightBrushExpr(e.target.value)}
                    placeholder="e.g. 1 - t"
                    style={{ fontSize: '0.78rem', fontFamily: 'monospace' }} />
            )}
            {heightBrushProfile === 'curve' && (
                <CurveEditor value={heightBrushCurvePoints} onChange={setHeightBrushCurvePoints} />
            )}
            <div style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.45)' }}>
                Drag on the canvas to paint a new ridge with these settings.
            </div>
            <hr style={{ margin: '2px 0', opacity: 0.2 }} />
            <GlassButton size="sm" variant="outline-secondary" onClick={restoreHeightBrushPresetDefault}
                disabled={activeHeightBrushPreset === null}
                title={activeHeightBrushPreset !== null ? `Restore "${HEIGHT_BRUSH_PRESET_NAMES[activeHeightBrushPreset]}" to its default settings` : 'Select a preset above first'}
                style={{ fontSize: '0.68rem', padding: '2px 6px' }}>
                Restore Default
            </GlassButton>
        </div>
    );
}

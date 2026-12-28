import { useEffect, useRef, useState } from 'react';
import { GlassInput, GlassSelect } from '../GlassForm/GlassInput';
import { GlassButton } from '../GlassForm/GlassButton';
import type { ChainNodeData, ChainNodeOpData } from '../../../types';
import { CurveEditor, type CurvePoint } from './CurveEditor';
import { JoystickSlider } from '../utils/JoystickSlider';
import { useHeightMapAddLayerRequests, type PresetSizeOverrides } from '../../../stores/heightMapAddLayerRequests';
import { useEditorStore } from '../../../stores/editorStore';
import { useCapturedHeightFieldRegistry } from '../../../stores/capturedHeightFieldRegistry';

// Height Map / Distortion Layer authoring + live preview. Design: react-with-flask/ROADMAP_HEIGHTMAPS.md.
// Backend: api/py_patterns/models/height_layer.py, POST /api/height-layers/preview.
// Layer order matters: a torus's hole reveals the layer stacked beneath it.

export type PresetKind = 'sphere' | 'box' | 'cylinder' | 'cone' | 'torus' | 'plane';
type LayerKind = 'preset' | 'custom' | 'stroke';
type HeightFnKind = 'constant' | 'dome' | 'ramp' | 'noise' | 'calc' | 'grid';
export type StrokeProfileKind = 'flat' | 'hemisphere' | 'custom' | 'curve';
export const DEFAULT_CURVE_POINTS: CurvePoint[] = [[0, 1], [1, 0]];

export interface LayerTransform {
    offsetX: number;
    offsetY: number;
    rotationDeg: number;
    scaleX: number;
    scaleY: number;
}
export const DEFAULT_LAYER_TRANSFORM: LayerTransform = { offsetX: 0, offsetY: 0, rotationDeg: 0, scaleX: 1, scaleY: 1 };

interface MaskableLayerDraft {
    /** Existing 2D shape ids intersected (union) with the layer footprint server-side as an active
     *  region. Bare id references, re-resolved against current geometry on every preview fetch;
     *  deleting a mask shape hides the layer (fail-closed, see `buildMaskChainNode`). */
    maskShapeIds?: string[];
    /** Move/rotate/scale for any layer kind, pivoted at the footprint centroid server-side
     *  (`HeightLayer.set_transform`); `scaleX !== scaleY` plus `rotationDeg` reads as a skew. */
    transform?: LayerTransform;
}

export interface PresetLayerDraft extends MaskableLayerDraft {
    uiId: string;
    kind: 'preset';
    preset: PresetKind;
    label: string;
    centerX: number;
    centerY: number;
    baseZ: number;
    // sphere/cylinder/cone share `radius`; box uses halfWidth/halfDepth; torus uses majorRadius/tubeRadius.
    radius: number;
    halfWidth: number;
    halfDepth: number;
    height: number;
    majorRadius: number;
    tubeRadius: number;
}

interface CustomLayerDraft extends MaskableLayerDraft {
    uiId: string;
    kind: 'custom';
    label: string;
    // Rectangle footprint only (existing-shape footprints: see ROADMAP_HEIGHTMAPS.md "Mask definition").
    minX: number; minY: number; maxX: number; maxY: number;
    baseHeight: number;
    heightFnKind: HeightFnKind;
    // constant
    value: number;
    // ramp
    slopeX: number; slopeY: number; offset: number;
    // noise
    seed: number; frequency: number; amplitude: number; octaves: number;
    // calc
    expr: string;
    // grid -- pre-baked samples, bilinearly interpolated server-side (`GridHeight`); a one-time
    // snapshot of a 3D Editor `HeightFieldCapture`, not a live link.
    gridData?: number[][];
    gridOriginX?: number;
    gridOriginY?: number;
    gridCellSize?: number;
}

/** A Height Brush stroke: `points` is the raw centerline (world coords, from
 *  `useHeightBrushDrawing.ts`); the rest configures the profile across it. The footprint is derived
 *  backend-side from `points`+`radius` (`height_layers_from_spec`'s 'stroke' branch). */
export interface StrokeLayerDraft extends MaskableLayerDraft {
    uiId: string;
    kind: 'stroke';
    label: string;
    points: [number, number][];
    radius: number;
    peak: number;
    baseHeight: number;
    profile: StrokeProfileKind;
    expr: string; // only used when profile === 'custom'
    // Only for profile === 'curve': `[t, heightFraction]` control points in [0,1], evaluated by a
    // matching Catmull-Rom spline (`evalCurve` / `_eval_curve`).
    curvePoints?: CurvePoint[];
    // Tip cross-section is an ellipse: `tipHeightPercent` scales the semi-axis perpendicular to
    // `radius` (100 = circle), `tipAngle` rotates it in world space (see `_ellipse_tip_matrices`).
    tipHeightPercent: number;
    tipAngle: number;
}

export type LayerDraft = PresetLayerDraft | CustomLayerDraft | StrokeLayerDraft;

let uiIdCounter = 0;
function nextUiId(): string {
    return `hm_${Date.now().toString(36)}_${(uiIdCounter++).toString(36)}`;
}

// Defaults are in the same low-thousands world-unit range as other shapes (e.g. radius=650);
// smaller ones rendered as an imperceptible ~10px blob.
export function defaultPresetLayer(preset: PresetKind): PresetLayerDraft {
    return {
        uiId: nextUiId(), kind: 'preset', preset,
        label: preset[0].toUpperCase() + preset.slice(1),
        centerX: 0, centerY: 0, baseZ: 0,
        radius: 500,
        // A plane reuses Box's halfWidth/halfDepth (fixed flat height backend-side, `preset_plane`).
        halfWidth: 500, halfDepth: 500, height: preset === 'cone' ? 1000 : 500,
        majorRadius: 600, tubeRadius: 200,
    };
}

export function defaultCustomLayer(): CustomLayerDraft {
    return {
        uiId: nextUiId(), kind: 'custom', label: 'Ground',
        minX: -2000, minY: -2000, maxX: 2000, maxY: 2000, baseHeight: 0,
        heightFnKind: 'constant', value: 0,
        slopeX: 0, slopeY: 0, offset: 0,
        seed: 0, frequency: 0.002, amplitude: 300, octaves: 3,
        expr: 'sin(x * 0.005) * 100 + sin(y * 0.005) * 100',
    };
}

/** `CustomLayerDraft` from a captured grid ("Import from 3D Editor"): a one-time snapshot;
 *  re-importing creates a NEW layer. */
export function makeGridLayerDraft(
    label: string, data: number[][], bounds: { minX: number; minY: number; maxX: number; maxY: number },
    originX: number, originY: number, cellSize: number,
): CustomLayerDraft {
    return {
        uiId: nextUiId(), kind: 'custom', label,
        minX: bounds.minX, minY: bounds.minY, maxX: bounds.maxX, maxY: bounds.maxY, baseHeight: 0,
        heightFnKind: 'grid', value: 0, slopeX: 0, slopeY: 0, offset: 0,
        seed: 0, frequency: 0.002, amplitude: 300, octaves: 3, expr: '',
        gridData: data, gridOriginX: originX, gridOriginY: originY, gridCellSize: cellSize,
    };
}

/** `StrokeLayerDraft` from a just-drawn centerline (called by `useHeightBrushDrawing.ts`). */
export function makeStrokeLayerDraft(points: [number, number][], opts?: Partial<Pick<StrokeLayerDraft, 'radius' | 'peak' | 'profile' | 'expr' | 'tipHeightPercent' | 'tipAngle' | 'curvePoints'>>): StrokeLayerDraft {
    return {
        uiId: nextUiId(), kind: 'stroke', label: 'Brush Stroke', points,
        radius: opts?.radius ?? 150, peak: opts?.peak ?? 300, baseHeight: 0,
        profile: opts?.profile ?? 'hemisphere', expr: opts?.expr ?? '1 - t',
        curvePoints: opts?.curvePoints ?? DEFAULT_CURVE_POINTS,
        tipHeightPercent: opts?.tipHeightPercent ?? 100, tipAngle: opts?.tipAngle ?? 0,
    };
}

/** `ChainNodeData` unioning every mask shape (same wire format as `/api/chain/execute`). A bare id
 *  list in `shapes` would fold into an unmelded `group(...)`, not a union, so explicit `union` ops
 *  are built for shapes beyond the first. `undefined` for an empty list (field omitted). */
function buildMaskChainNode(maskShapeIds: string[] | undefined): ChainNodeData | undefined {
    if (!maskShapeIds || maskShapeIds.length === 0) return undefined;
    const ops: ChainNodeOpData[] = maskShapeIds.slice(1).map((id, i) => ({
        id: `mask_op_${i}`, operation: 'union', params: {}, paramModes: {}, collapsed: false,
        secondaryInput: { id: `mask_secondary_${i}`, shapes: [id], ops: [] },
    }));
    return { id: 'mask_root', shapes: [maskShapeIds[0]], ops };
}

/** Draft -> the exact wire-format spec `height_layers_from_spec` (height_layer.py) expects. */
export function draftToSpec(d: LayerDraft): Record<string, unknown> {
    const mask = buildMaskChainNode(d.maskShapeIds);
    const maskField = mask ? { mask } : {};
    const transformField = d.transform ? { transform: d.transform } : {};
    if (d.kind === 'preset') {
        const base = { kind: 'preset', preset: d.preset, id: d.uiId, label: d.label, centerX: d.centerX, centerY: d.centerY, baseZ: d.baseZ, ...maskField, ...transformField };
        if (d.preset === 'box') return { ...base, halfWidth: d.halfWidth, halfDepth: d.halfDepth, height: d.height };
        if (d.preset === 'plane') return { ...base, halfWidth: d.halfWidth, halfDepth: d.halfDepth };
        if (d.preset === 'cylinder' || d.preset === 'cone') return { ...base, radius: d.radius, height: d.height };
        if (d.preset === 'torus') return { ...base, majorRadius: d.majorRadius, tubeRadius: d.tubeRadius };
        return { ...base, radius: d.radius }; // sphere
    }
    if (d.kind === 'stroke') {
        return {
            kind: 'stroke', id: d.uiId, label: d.label, points: d.points,
            radius: d.radius, peak: d.peak, baseHeight: d.baseHeight, profile: d.profile,
            tipHeightPercent: d.tipHeightPercent, tipAngle: d.tipAngle, ...maskField, ...transformField,
            ...(d.profile === 'custom' ? { expr: d.expr } : {}),
            ...(d.profile === 'curve' ? { curvePoints: d.curvePoints ?? DEFAULT_CURVE_POINTS } : {}),
        };
    }
    const heightFn: Record<string, unknown> = { kind: d.heightFnKind };
    if (d.heightFnKind === 'constant') heightFn.value = d.value;
    else if (d.heightFnKind === 'ramp') { heightFn.slopeX = d.slopeX; heightFn.slopeY = d.slopeY; heightFn.offset = d.offset; }
    else if (d.heightFnKind === 'noise') { heightFn.seed = d.seed; heightFn.frequency = d.frequency; heightFn.amplitude = d.amplitude; heightFn.octaves = d.octaves; }
    else if (d.heightFnKind === 'calc') heightFn.expr = d.expr;
    else if (d.heightFnKind === 'grid') {
        heightFn.data = d.gridData ?? [[0]];
        heightFn.originX = d.gridOriginX ?? d.minX;
        heightFn.originY = d.gridOriginY ?? d.minY;
        heightFn.cellSize = d.gridCellSize ?? 1;
    }
    return {
        kind: 'custom', id: d.uiId, label: d.label, baseHeight: d.baseHeight,
        footprint: { exterior: [[d.minX, d.minY], [d.maxX, d.minY], [d.maxX, d.maxY], [d.minX, d.maxY]] },
        heightFn, ...maskField, ...transformField,
    };
}

const PRESET_OPTIONS: { value: PresetKind; label: string }[] = [
    { value: 'sphere', label: 'Sphere' },
    { value: 'box', label: 'Box' },
    { value: 'cylinder', label: 'Cylinder' },
    { value: 'cone', label: 'Cone' },
    { value: 'torus', label: 'Torus' },
    { value: 'plane', label: 'Plane' },
];

const CMAP_OPTIONS = ['plasma', 'terrain', 'viridis', 'gray', 'coolwarm'];

/** The "add a shape" panel: owns no `layers` state; requests go through
 *  `heightMapAddLayerRequests.ts` (a separate FloatingPanel can't call the Settings panel's
 *  `addLayer`). Buttons only ARM a kind/preset; `useHeightMapPlacementClick.ts` (in `P_Shapes.tsx`,
 *  which has canvas coordinates) resolves the world position on the next canvas click. */
export function AddHeightLayerPanel({ compositeId }: { compositeId: string }) {
    const armPlacement = useHeightMapAddLayerRequests(s => s.armPlacement);
    const armedPlacement = useHeightMapAddLayerRequests(s => s.armedPlacement);
    const isArmed = armedPlacement?.compositeId === compositeId;
    // Arming deactivates the Height Brush and every Selection-family tool (mirroring
    // `SelectionPanTools.tsx`'s `clearArmedPlacement`; `armedPlacement` is separate from
    // `shapeType`). Resets to 'pan', not 'rectangle-selection', which would relight Selection.
    const shapeType = useEditorStore(s => s.shapeType);
    const setShapeType = useEditorStore(s => s.setShapeType);
    const EXCLUSIVE_TOOL_TYPES = new Set([
        'height-brush', 'rectangle-selection', 'freehand-selection', 'click-only-selection',
        'click-rectangle-selection', 'click-freehand-selection',
    ]);
    // Pre-placement size/rotation/scale travel with the armed placement; reset when a NEW preset is
    // picked so a Box override doesn't apply to a Sphere.
    const [pendingOverrides, setPendingOverrides] = useState<PresetSizeOverrides>({});
    const [pendingTransform, setPendingTransform] = useState<LayerTransform>(DEFAULT_LAYER_TRANSFORM);
    const arm = (kind: 'preset' | 'custom', preset?: PresetKind) => {
        if (EXCLUSIVE_TOOL_TYPES.has(shapeType)) setShapeType('pan');
        setPendingOverrides({});
        setPendingTransform(DEFAULT_LAYER_TRANSFORM);
        armPlacement(compositeId, kind, preset);
    };
    // Compute `next` from the closure, not inside a `setPendingOverrides` functional updater:
    // `armPlacement` writes to another zustand store and would run during render ("Cannot update a
    // component while rendering a different component").
    const setSizeOverride = <K extends keyof PresetLayerDraft>(key: K, value: PresetLayerDraft[K]) => {
        const next = { ...pendingOverrides, [key]: value } as PresetSizeOverrides;
        setPendingOverrides(next);
        armPlacement(compositeId, 'preset', armedPlacement?.preset, next, pendingTransform);
    };
    const setTransform = (t: LayerTransform) => {
        setPendingTransform(t);
        armPlacement(compositeId, 'preset', armedPlacement?.preset, pendingOverrides, t);
    };
    // Throwaway draft to feed `PresetSizeFields`; never inserted.
    const previewDraft: PresetLayerDraft | null = (isArmed && armedPlacement?.kind === 'preset')
        ? { ...defaultPresetLayer(armedPlacement.preset ?? 'sphere'), ...pendingOverrides }
        : null;
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', minWidth: '220px' }}>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                {PRESET_OPTIONS.map(p => (
                    <GlassButton key={p.value} size="sm"
                        variant={isArmed && armedPlacement?.preset === p.value ? 'primary' : 'outline-secondary'}
                        style={{ fontSize: '0.68rem', padding: '2px 6px' }}
                        onClick={() => arm('preset', p.value)}>
                        + {p.label}
                    </GlassButton>
                ))}
                <GlassButton size="sm"
                    variant={isArmed && armedPlacement?.kind === 'custom' ? 'primary' : 'outline-secondary'}
                    style={{ fontSize: '0.68rem', padding: '2px 6px' }}
                    onClick={() => arm('custom')}>
                    + Custom
                </GlassButton>
            </div>
            {previewDraft && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', border: '1px dashed #ccc', borderRadius: '4px', padding: '4px' }}>
                    <div style={{ fontSize: '0.65rem', fontWeight: 600, color: 'rgba(0,0,0,0.55)' }}>Configure before placing</div>
                    <PresetSizeFields draft={previewDraft} set={setSizeOverride} />
                    <NumField label="Base height" value={previewDraft.baseZ} onChange={v => setSizeOverride('baseZ', v)} />
                    <RotateScaleFields value={pendingTransform} onChange={setTransform} />
                </div>
            )}
            {isArmed && (
                <div style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.5)' }}>
                    Click on the canvas to place it.
                </div>
            )}
            <ImportCapturedHeightFieldControl compositeId={compositeId} />
        </div>
    );
}

/** "Import from 3D Editor": turns a `capturedHeightFieldRegistry` entry into an editable layer on
 *  click (one-time snapshot, see `makeGridLayerDraft`). */
function ImportCapturedHeightFieldControl({ compositeId }: { compositeId: string }) {
    const entries = useCapturedHeightFieldRegistry(s => s.entries);
    const requestAddPrebuiltLayer = useHeightMapAddLayerRequests(s => s.requestAddPrebuiltLayer);
    const [selectedId, setSelectedId] = useState('');

    if (entries.length === 0) return null;

    return (
        <div style={{ display: 'flex', gap: '4px', alignItems: 'center', borderTop: '1px solid #eee', paddingTop: '6px', marginTop: '2px' }}>
            <GlassSelect size="sm" value={selectedId} onChange={e => setSelectedId(e.target.value)}
                style={{ fontSize: '0.68rem', flex: 1 }}>
                <option value="">3D capture...</option>
                {entries.map(entry => (
                    <option key={entry.id} value={entry.id}>{entry.name}</option>
                ))}
            </GlassSelect>
            <GlassButton size="sm" variant="outline-secondary" disabled={!selectedId}
                style={{ fontSize: '0.68rem', padding: '2px 6px' }}
                onClick={() => {
                    const entry = entries.find(e => e.id === selectedId);
                    if (!entry) return;
                    const draft = makeGridLayerDraft(entry.name, entry.data, entry.bounds, entry.originX, entry.originY, entry.cellSize);
                    requestAddPrebuiltLayer(compositeId, draft);
                    setSelectedId('');
                }}>
                Import
            </GlassButton>
        </div>
    );
}

// Thin wrapper over `JoystickSlider`. `additiveRatePerSec` (not multiplicative scaling) because
// most fields (coordinates, offsets, slopes) can be zero or negative, which multiplicative
// scaling never reaches. Exported for `HeightMapToolbar.tsx`'s quick-config panel.
export function NumField({ label, value, onChange, step = 1, min = -1e6, max = 1e6 }: {
    label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number;
}) {
    return (
        <div style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 0 }}>
            <JoystickSlider inline editable size="sm" label={label} value={value} min={min} max={max}
                additiveRatePerSec={Math.max(step * 50, 0.5)} onChange={onChange} />
        </div>
    );
}

export interface ShapeRefOption { id: string; label: string }

/** Active-region mask: a plain list of shapes (picked on canvas or by name), unioned via
 *  `buildMaskChainNode`. `onStartPicking` is `useChainShapePicker.ts`'s `onStartChainPicking`
 *  (one-shot canvas click callback), shared with `ChainModulesPanel`. */
function MaskEditor({ maskShapeIds, onChange, shapeEntries, onStartPicking }: {
    maskShapeIds: string[] | undefined;
    onChange: (ids: string[]) => void;
    shapeEntries?: ShapeRefOption[];
    onStartPicking?: (onPicked: (id: string | null) => void) => void;
}) {
    const ids = maskShapeIds ?? [];
    const labelFor = (id: string) => shapeEntries?.find(s => s.id === id)?.label ?? id;
    const addId = (id: string | null) => {
        if (id && !ids.includes(id)) onChange([...ids, id]);
    };
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', border: '1px dashed #ccc', borderRadius: '4px', padding: '4px' }}>
            <div style={{ fontSize: '0.65rem', fontWeight: 600, color: 'rgba(0,0,0,0.55)' }}>
                Active region mask {ids.length > 0 && `(union of ${ids.length})`}
            </div>
            {ids.map(id => (
                <div key={id} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <span style={{ fontSize: '0.68rem', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{labelFor(id)}</span>
                    <GlassButton size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem', padding: '0 5px' }}
                        onClick={() => onChange(ids.filter(x => x !== id))}>×</GlassButton>
                </div>
            ))}
            <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                {onStartPicking && (
                    <GlassButton size="sm" variant="outline-secondary" style={{ fontSize: '0.65rem', padding: '2px 6px' }}
                        onClick={() => onStartPicking(addId)}>
                        + Pick on canvas
                    </GlassButton>
                )}
                {shapeEntries && shapeEntries.length > 0 && (
                    <GlassSelect size="sm" value="" onChange={e => { addId(e.target.value || null); e.target.value = ''; }}
                        style={{ fontSize: '0.68rem' }}>
                        <option value="">+ Add by name…</option>
                        {shapeEntries.filter(s => !ids.includes(s.id)).map(s => (
                            <option key={s.id} value={s.id}>{s.label}</option>
                        ))}
                    </GlassSelect>
                )}
            </div>
        </div>
    );
}

/** Direct ask ("the Strokes and inserted element shall get an outline and shall be clickable and
 *  editable like our shapes (rotation, skew, resize) and the profile should be editable"): plain
 *  numeric fields for now (offset/rotate/scale), not yet drag-based on-canvas handles the way a
 *  regular 2D shape's `BoundingBoxOverlay` works -- a real, working move/rotate/skew/resize
 *  (verified server-side, see `TestLayerTransform` in test_height_layer.py), scoped down from a
 *  full drag-gizmo for this pass; flagged, not silently delivered short. `scaleX`/`scaleY` set
 *  independently is the "skew" ask -- an anisotropic scale sheared in by rotation reads as a
 *  shear on screen once `rotationDeg` is non-zero. */
function TransformEditor({ value, onChange }: { value: LayerTransform | undefined; onChange: (t: LayerTransform) => void }) {
    const t = value ?? DEFAULT_LAYER_TRANSFORM;
    const set = (patch: Partial<LayerTransform>) => onChange({ ...t, ...patch });
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', border: '1px dashed #ccc', borderRadius: '4px', padding: '4px' }}>
            <div style={{ fontSize: '0.65rem', fontWeight: 600, color: 'rgba(0,0,0,0.55)' }}>Transform</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <NumField label="Offset X" value={t.offsetX} onChange={v => set({ offsetX: v })} />
                <NumField label="Offset Y" value={t.offsetY} onChange={v => set({ offsetY: v })} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                {/* `wrap` (full-circle 358->359->0->1) since this is a true rotation, matching
                    JoystickSlider's own established angle-field convention elsewhere. */}
                <JoystickSlider inline editable size="sm" wrap label="Rotation°" value={t.rotationDeg}
                    min={0} max={360} additiveRatePerSec={60} onChange={v => set({ rotationDeg: v })} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <NumField label="Scale X" value={t.scaleX} onChange={v => set({ scaleX: v })} step={0.1} min={0.01} max={20} />
                <NumField label="Scale Y" value={t.scaleY} onChange={v => set({ scaleY: v })} step={0.1} min={0.01} max={20} />
            </div>
        </div>
    );
}

/** Size-specific preset fields (no center/base-height/transform/mask); shared with
 *  `AddShapeConfigEditor` for pre-placement configuration. */
export function PresetSizeFields({ draft, set }: {
    draft: PresetLayerDraft; set: <K extends keyof PresetLayerDraft>(key: K, value: PresetLayerDraft[K]) => void;
}) {
    return (
        <>
            {draft.preset === 'box' || draft.preset === 'plane' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <NumField label="Half width" value={draft.halfWidth} onChange={v => set('halfWidth', v)} />
                    <NumField label="Half depth" value={draft.halfDepth} onChange={v => set('halfDepth', v)} />
                </div>
            ) : draft.preset === 'torus' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <NumField label="Major radius" value={draft.majorRadius} onChange={v => set('majorRadius', v)} />
                    <NumField label="Tube radius" value={draft.tubeRadius} onChange={v => set('tubeRadius', v)} />
                </div>
            ) : (
                <NumField label="Radius" value={draft.radius} onChange={v => set('radius', v)} />
            )}
            {(draft.preset === 'box' || draft.preset === 'cylinder' || draft.preset === 'cone') && (
                <NumField label="Height" value={draft.height} onChange={v => set('height', v)} />
            )}
        </>
    );
}

/** Rotation + Scale without Offset (position is decided by the canvas click). In-plane rotation
 *  only: a height field is a flat h(x,y), so true 3D tilt needs ray-casting (see
 *  `ROADMAP_HEIGHTMAPS.md` "Why not full 3D tilt (yet)"). */
export function RotateScaleFields({ value, onChange }: { value: LayerTransform | undefined; onChange: (t: LayerTransform) => void }) {
    const t = value ?? DEFAULT_LAYER_TRANSFORM;
    const set = (patch: Partial<LayerTransform>) => onChange({ ...t, ...patch });
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <JoystickSlider inline editable size="sm" wrap label="Rotation°" value={t.rotationDeg}
                min={0} max={360} additiveRatePerSec={60} onChange={v => set({ rotationDeg: v })} />
            <NumField label="Scale X" value={t.scaleX} onChange={v => set({ scaleX: v })} step={0.1} min={0.01} max={20} />
            <NumField label="Scale Y" value={t.scaleY} onChange={v => set({ scaleY: v })} step={0.1} min={0.01} max={20} />
        </div>
    );
}

function PresetLayerEditor({ draft, onChange, shapeEntries, onStartPicking }: {
    draft: PresetLayerDraft; onChange: (d: PresetLayerDraft) => void;
    shapeEntries?: ShapeRefOption[]; onStartPicking?: (onPicked: (id: string | null) => void) => void;
}) {
    const set = <K extends keyof PresetLayerDraft>(key: K, value: PresetLayerDraft[K]) => onChange({ ...draft, [key]: value });
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <NumField label="Center X" value={draft.centerX} onChange={v => set('centerX', v)} />
                <NumField label="Center Y" value={draft.centerY} onChange={v => set('centerY', v)} />
            </div>
            <PresetSizeFields draft={draft} set={set} />
            <NumField label="Base height" value={draft.baseZ} onChange={v => set('baseZ', v)} />
            <TransformEditor value={draft.transform} onChange={t => set('transform', t)} />
            <MaskEditor maskShapeIds={draft.maskShapeIds} onChange={ids => set('maskShapeIds', ids)}
                shapeEntries={shapeEntries} onStartPicking={onStartPicking} />
        </div>
    );
}

function CustomLayerEditor({ draft, onChange, shapeEntries, onStartPicking }: {
    draft: CustomLayerDraft; onChange: (d: CustomLayerDraft) => void;
    shapeEntries?: ShapeRefOption[]; onStartPicking?: (onPicked: (id: string | null) => void) => void;
}) {
    const set = <K extends keyof CustomLayerDraft>(key: K, value: CustomLayerDraft[K]) => onChange({ ...draft, [key]: value });
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.45)' }}>
                Rectangle footprint (reusing an existing shape as the footprint is the real
                long-term plan -- not wired up yet, see ROADMAP_HEIGHTMAPS.md).
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <NumField label="Min X" value={draft.minX} onChange={v => set('minX', v)} />
                <NumField label="Min Y" value={draft.minY} onChange={v => set('minY', v)} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <NumField label="Max X" value={draft.maxX} onChange={v => set('maxX', v)} />
                <NumField label="Max Y" value={draft.maxY} onChange={v => set('maxY', v)} />
            </div>
            <NumField label="Base height" value={draft.baseHeight} onChange={v => set('baseHeight', v)} />
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ fontSize: '0.68rem', minWidth: '5.5rem', color: 'rgba(0,0,0,0.6)' }}>Height fn</span>
                <GlassSelect size="sm" value={draft.heightFnKind}
                    onChange={e => set('heightFnKind', e.target.value as HeightFnKind)}
                    style={{ fontSize: '0.72rem' }}>
                    <option value="constant">Constant</option>
                    <option value="ramp">Ramp</option>
                    <option value="noise">Noise</option>
                    <option value="calc">Calc (x, y)</option>
                    {draft.heightFnKind === 'grid' && <option value="grid">Grid (from 3D capture)</option>}
                </GlassSelect>
            </div>
            {draft.heightFnKind === 'grid' && (
                <div style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.45)' }}>
                    A one-time snapshot imported from a 3D Editor Height Field capture -- not
                    hand-editable here. Switching "Height fn" away from Grid discards the captured
                    data (re-import from the 3D Editor to get it back).
                </div>
            )}
            {draft.heightFnKind === 'constant' && (
                <NumField label="Value" value={draft.value} onChange={v => set('value', v)} />
            )}
            {draft.heightFnKind === 'ramp' && (
                <>
                    <NumField label="Slope X" value={draft.slopeX} onChange={v => set('slopeX', v)} step={0.01} />
                    <NumField label="Slope Y" value={draft.slopeY} onChange={v => set('slopeY', v)} step={0.01} />
                    <NumField label="Offset" value={draft.offset} onChange={v => set('offset', v)} />
                </>
            )}
            {draft.heightFnKind === 'noise' && (
                <>
                    <NumField label="Seed" value={draft.seed} onChange={v => set('seed', v)} />
                    <NumField label="Frequency" value={draft.frequency} onChange={v => set('frequency', v)} step={0.001} />
                    <NumField label="Amplitude" value={draft.amplitude} onChange={v => set('amplitude', v)} />
                    <NumField label="Octaves" value={draft.octaves} onChange={v => set('octaves', Math.max(1, Math.round(v)))} />
                </>
            )}
            {draft.heightFnKind === 'calc' && (
                <GlassInput size="sm" value={draft.expr} onChange={e => set('expr', e.target.value)}
                    placeholder="e.g. sin(x*0.05)*10 + sin(y*0.05)*10" style={{ fontSize: '0.72rem', fontFamily: 'monospace' }} />
            )}
            <TransformEditor value={draft.transform} onChange={t => set('transform', t)} />
            <MaskEditor maskShapeIds={draft.maskShapeIds} onChange={ids => set('maskShapeIds', ids)}
                shapeEntries={shapeEntries} onStartPicking={onStartPicking} />
        </div>
    );
}

/** Edits a drawn stroke's profile (radius/peak/cross-section); the centerline `points` come from
 *  `useHeightBrushDrawing.ts`. */
function StrokeLayerEditor({ draft, onChange, shapeEntries, onStartPicking }: {
    draft: StrokeLayerDraft; onChange: (d: StrokeLayerDraft) => void;
    shapeEntries?: ShapeRefOption[]; onStartPicking?: (onPicked: (id: string | null) => void) => void;
}) {
    const set = <K extends keyof StrokeLayerDraft>(key: K, value: StrokeLayerDraft[K]) => onChange({ ...draft, [key]: value });
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <div style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.45)' }}>
                {draft.points.length} captured point{draft.points.length === 1 ? '' : 's'} -- drawn
                with the Height Brush tool, not editable as raw coordinates here.
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <NumField label="Radius" value={draft.radius} onChange={v => set('radius', v)} />
                <NumField label="Max Height" value={draft.peak} onChange={v => set('peak', v)} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <NumField label="Tip height %" value={draft.tipHeightPercent} onChange={v => set('tipHeightPercent', v)} />
                <NumField label="Tip angle" value={draft.tipAngle} onChange={v => set('tipAngle', v)} />
            </div>
            <NumField label="Base height" value={draft.baseHeight} onChange={v => set('baseHeight', v)} />
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ fontSize: '0.68rem', minWidth: '5.5rem', color: 'rgba(0,0,0,0.6)' }}>Profile</span>
                <GlassSelect size="sm" value={draft.profile}
                    onChange={e => set('profile', e.target.value as StrokeProfileKind)}
                    style={{ fontSize: '0.72rem' }}>
                    <option value="flat">Flat</option>
                    <option value="hemisphere">Round (hemisphere)</option>
                    <option value="curve">Curve</option>
                    <option value="custom">Custom (expression)</option>
                </GlassSelect>
            </div>
            {draft.profile === 'custom' && (
                <GlassInput size="sm" value={draft.expr} onChange={e => set('expr', e.target.value)}
                    placeholder="e.g. 1 - t  (t: 0=centerline, 1=edge)"
                    style={{ fontSize: '0.72rem', fontFamily: 'monospace' }} />
            )}
            {draft.profile === 'curve' && (
                <CurveEditor value={draft.curvePoints ?? DEFAULT_CURVE_POINTS} onChange={pts => set('curvePoints', pts)} />
            )}
            <TransformEditor value={draft.transform} onChange={t => set('transform', t)} />
            <MaskEditor maskShapeIds={draft.maskShapeIds} onChange={ids => set('maskShapeIds', ids)}
                shapeEntries={shapeEntries} onStartPicking={onStartPicking} />
        </div>
    );
}

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
export type BlendMode = 'override' | 'max' | 'min' | 'add';

export interface HeightMapLabPanelProps {
    /** Composite id; omitted for the standalone nav-bar "lab", which keeps its own local add-layer
     *  buttons (the `!compositeId` branch below). */
    compositeId?: string;
    /** Initial layer/bounds state, read once on mount; every change calls `onChange` so a caller
     *  can persist it. Omitted for the standalone "lab" (local state, demo torus+ground stack). */
    initialLayers?: LayerDraft[];
    initialBounds?: Bounds;
    /** How overlapping layers combine (see `HeightMapLayerMeta` in `useUnifiedLayers.ts` and
     *  `sample_height_field`). Defaults to 'override'. */
    initialBlendMode?: BlendMode;
    /** Fires on every layers/bounds/blendMode edit AND every time a new preview image successfully
     *  arrives (`previewImage` stays whatever the LAST call passed -- pass `undefined` there to
     *  leave it unchanged rather than clobbering it back to `null` on a plain edit). */
    onChange?: (layers: LayerDraft[], bounds: Bounds, previewImage?: string | null, blendMode?: BlendMode) => void;
    /** 2D shapes available as mask references; omitted for the standalone "lab" (hides masking UI). */
    shapeEntries?: ShapeRefOption[];
    /** Wire-format geometry for `shapeEntries` (`shapesDataForPattern`), sent with every preview
     *  fetch so the backend can resolve mask references. */
    shapesFullData?: Record<string, unknown>;
    /** `useChainShapePicker.ts`'s `onStartChainPicking`; see `MaskEditor`. */
    onStartPicking?: (onPicked: (id: string | null) => void) => void;
    /** True when embedded as a layer editor: the canvas already renders the field live
     *  (`SvgHeightMapLayers.tsx`), so skip the redundant PNG preview and its Resolution/Colormap
     *  fields. False for the standalone "lab", which has no canvas. */
    hidePreviewImage?: boolean;
}

const BLEND_MODE_OPTIONS: { value: BlendMode; label: string }[] = [
    { value: 'override', label: 'Override (topmost wins)' },
    { value: 'max', label: 'Max (tallest wins)' },
    { value: 'min', label: 'Min (shortest wins)' },
    { value: 'add', label: 'Add (heights sum)' },
];

export default function HeightMapLabPanel({ compositeId, initialLayers, initialBounds, initialBlendMode, onChange, shapeEntries, shapesFullData, onStartPicking, hidePreviewImage }: HeightMapLabPanelProps = {}) {
    const [layers, setLayers] = useState<LayerDraft[]>(() => initialLayers ?? [
        defaultPresetLayer('torus'),
        defaultCustomLayer(),
    ]);
    const [bounds, setBounds] = useState<Bounds>(initialBounds ?? { minX: -2000, minY: -2000, maxX: 2000, maxY: 2000 });
    const [blendMode, setBlendMode] = useState<BlendMode>(initialBlendMode ?? 'override');
    const [resolution, setResolution] = useState(150);
    const [cmap, setCmap] = useState('plasma');
    const [image, setImage] = useState<string | null>(null);
    const [heightRange, setHeightRange] = useState<{ min: number; max: number } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const requestGenRef = useRef(0);

    useEffect(() => {
        onChange?.(layers, bounds, undefined, blendMode);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [layers, bounds, blendMode]);

    // Resync on EXTERNAL store writes (placed shape, brush stroke): the `useState` initializer runs
    // once. Own edits write the same array reference back via `onChange`, so they skip this.
    useEffect(() => {
        if (initialLayers && initialLayers !== layers) setLayers(initialLayers);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialLayers]);

    useEffect(() => {
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(() => {
            const myGen = ++requestGenRef.current;
            setLoading(true);
            fetch('/api/height-layers/preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    layers: layers.map(draftToSpec), bounds, resolution, cmap, blendMode,
                    shapes: shapesFullData ?? {}, includeImage: !hidePreviewImage,
                }),
            })
                .then(r => r.json())
                .then(data => {
                    if (myGen !== requestGenRef.current) return; // superseded by a newer request
                    if (data.error) { setError(data.error); setImage(null); onChange?.(layers, bounds, null, blendMode); return; }
                    setError(null);
                    setImage(data.image);
                    setHeightRange({ min: data.minHeight, max: data.maxHeight });
                    onChange?.(layers, bounds, data.image, blendMode);
                })
                .catch(e => { if (myGen === requestGenRef.current) setError(String(e)); })
                .finally(() => { if (myGen === requestGenRef.current) setLoading(false); });
        }, 300);
        return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
    // `shapesFullData` in deps: a masked layer must re-fetch when the mask shape's geometry changes.
    }, [layers, bounds, resolution, cmap, blendMode, shapesFullData]);

    // `position`: world-space click point to center the new layer on; omitted in the standalone
    // "lab" (inserts at the origin).
    const addLayer = (kind: LayerKind, preset?: PresetKind, position?: { x: number; y: number }) => {
        setLayers(prev => {
            if (kind === 'preset') {
                const layer = defaultPresetLayer(preset ?? 'sphere');
                if (position) { layer.centerX = position.x; layer.centerY = position.y; }
                return [layer, ...prev];
            }
            const layer = defaultCustomLayer();
            if (position) {
                const halfW = (layer.maxX - layer.minX) / 2, halfH = (layer.maxY - layer.minY) / 2;
                layer.minX = position.x - halfW; layer.maxX = position.x + halfW;
                layer.minY = position.y - halfH; layer.maxY = position.y + halfH;
            }
            return [layer, ...prev];
        });
    };
    const removeLayer = (uiId: string) => setLayers(prev => prev.filter(l => l.uiId !== uiId));
    const moveLayer = (index: number, dir: -1 | 1) => {
        setLayers(prev => {
            const next = [...prev];
            const target = index + dir;
            if (target < 0 || target >= next.length) return prev;
            [next[index], next[target]] = [next[target], next[index]];
            return next;
        });
    };
    const updateLayer = (uiId: string, updated: LayerDraft) => {
        setLayers(prev => prev.map(l => l.uiId === uiId ? updated : l));
    };

    // Add-layer requests from `AddHeightLayerPanel` are consumed by `useHeightMapAddLayerConsumer.ts`
    // (always mounted in `P_Shapes.tsx`), not here: this panel only mounts while Settings is open.
    // `addLayer` above serves only the standalone "lab".

    return (
        <div style={{ fontSize: '0.8rem', minWidth: '420px', maxWidth: '480px', color: '#000' }}>
            {!compositeId && (
                <div style={{ display: 'flex', gap: '6px', marginBottom: '8px', flexWrap: 'wrap' }}>
                    {PRESET_OPTIONS.map(p => (
                        <GlassButton key={p.value} size="sm" variant="outline-secondary"
                            style={{ fontSize: '0.68rem', padding: '2px 6px' }}
                            onClick={() => addLayer('preset', p.value)}>
                            + {p.label}
                        </GlassButton>
                    ))}
                    <GlassButton size="sm" variant="outline-secondary" style={{ fontSize: '0.68rem', padding: '2px 6px' }}
                        onClick={() => addLayer('custom')}>
                        + Custom
                    </GlassButton>
                </div>
            )}

            <div style={{ fontSize: '0.68rem', fontWeight: 600, color: 'rgba(0,0,0,0.5)', marginBottom: '4px' }}>
                Layers (top to bottom -- topmost covering layer wins per point; a footprint with a
                hole, like Torus, reveals whatever's stacked below it)
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '260px', overflowY: 'auto', marginBottom: '10px' }}>
                {layers.map((layer, i) => (
                    <div key={layer.uiId} style={{ border: '1px solid #ddd', borderRadius: '4px', padding: '6px', background: '#fafafa' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '4px' }}>
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                                <button type="button" disabled={i === 0} onClick={() => moveLayer(i, -1)}
                                    style={{ fontSize: '0.6rem', padding: '0 4px', lineHeight: 1.3 }}>&#9650;</button>
                                <button type="button" disabled={i === layers.length - 1} onClick={() => moveLayer(i, 1)}
                                    style={{ fontSize: '0.6rem', padding: '0 4px', lineHeight: 1.3 }}>&#9660;</button>
                            </div>
                            <GlassInput size="sm" value={layer.label}
                                onChange={e => updateLayer(layer.uiId, { ...layer, label: e.target.value } as LayerDraft)}
                                style={{ fontSize: '0.72rem', flex: 1 }} />
                            <span style={{ fontSize: '0.65rem', color: 'rgba(0,0,0,0.4)' }}>
                                {layer.kind === 'preset' ? layer.preset : layer.kind}
                            </span>
                            <button type="button" onClick={() => removeLayer(layer.uiId)}
                                title="Remove layer"
                                style={{ background: 'none', border: 'none', color: '#c00', cursor: 'pointer', fontSize: '0.8rem', lineHeight: 1 }}>
                                &times;
                            </button>
                        </div>
                        {layer.kind === 'preset'
                            ? <PresetLayerEditor draft={layer} onChange={d => updateLayer(layer.uiId, d)} shapeEntries={shapeEntries} onStartPicking={onStartPicking} />
                            : layer.kind === 'stroke'
                            ? <StrokeLayerEditor draft={layer} onChange={d => updateLayer(layer.uiId, d)} shapeEntries={shapeEntries} onStartPicking={onStartPicking} />
                            : <CustomLayerEditor draft={layer} onChange={d => updateLayer(layer.uiId, d)} shapeEntries={shapeEntries} onStartPicking={onStartPicking} />}
                    </div>
                ))}
                {layers.length === 0 && (
                    <div style={{ fontSize: '0.7rem', color: '#888', textAlign: 'center', padding: '10px' }}>
                        No layers yet -- add one above.
                    </div>
                )}
            </div>

            <div style={{ display: 'flex', gap: '4px', marginBottom: '6px', flexWrap: 'wrap' }}>
                <NumField label="Bounds min X" value={bounds.minX} onChange={v => setBounds(b => ({ ...b, minX: v }))} />
                <NumField label="Bounds min Y" value={bounds.minY} onChange={v => setBounds(b => ({ ...b, minY: v }))} />
            </div>
            <div style={{ display: 'flex', gap: '4px', marginBottom: '6px', flexWrap: 'wrap' }}>
                <NumField label="Bounds max X" value={bounds.maxX} onChange={v => setBounds(b => ({ ...b, maxX: v }))} />
                <NumField label="Bounds max Y" value={bounds.maxY} onChange={v => setBounds(b => ({ ...b, maxY: v }))} />
            </div>
            {!hidePreviewImage && (
                <div style={{ display: 'flex', gap: '4px', marginBottom: '10px', alignItems: 'center' }}>
                    <NumField label="Resolution" value={resolution} onChange={v => setResolution(Math.max(10, Math.min(500, Math.round(v))))} />
                    <span style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.6)' }}>Colormap</span>
                    <GlassSelect size="sm" value={cmap} onChange={e => setCmap(e.target.value)} style={{ fontSize: '0.72rem' }}>
                        {CMAP_OPTIONS.map(c => <option key={c} value={c}>{c}</option>)}
                    </GlassSelect>
                </div>
            )}
            <div style={{ display: 'flex', gap: '4px', marginBottom: '10px', alignItems: 'center' }}>
                <span style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.6)' }}>Overlap mode</span>
                <GlassSelect size="sm" value={blendMode} onChange={e => setBlendMode(e.target.value as BlendMode)} style={{ fontSize: '0.72rem' }}>
                    {BLEND_MODE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </GlassSelect>
            </div>

            {!hidePreviewImage && (
                <div style={{ border: '1px solid #ccc', borderRadius: '4px', minHeight: '220px', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', background: '#f4f4f4' }}>
                    {image && <img src={image} alt="Height field preview" style={{ maxWidth: '100%', maxHeight: '300px', imageRendering: 'pixelated' }} />}
                    {!image && !error && <span style={{ fontSize: '0.72rem', color: '#888' }}>{loading ? 'Rendering…' : 'No preview yet'}</span>}
                    {error && <span style={{ fontSize: '0.72rem', color: '#c00', padding: '8px' }}>{error}</span>}
                    {loading && image && (
                        <div style={{ position: 'absolute', top: 4, right: 6, fontSize: '0.65rem', color: '#888' }}>updating…</div>
                    )}
                </div>
            )}
            {error && hidePreviewImage && (
                <div style={{ fontSize: '0.72rem', color: '#c00', padding: '4px' }}>{error}</div>
            )}
            {heightRange && !hidePreviewImage && (
                <div style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.5)', marginTop: '4px', textAlign: 'center' }}>
                    Height range: {heightRange.min.toFixed(2)} – {heightRange.max.toFixed(2)}
                </div>
            )}
        </div>
    );
}

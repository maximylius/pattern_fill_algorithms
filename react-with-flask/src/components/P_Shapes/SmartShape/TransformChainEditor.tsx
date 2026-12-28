import { useState } from 'react';
import { Tip } from '../../ui/Tooltip';
import { GlassSelect, GlassCheck } from '../GlassForm/GlassInput';
import { GlassButton } from '../GlassForm/GlassButton';
import { NumericInput } from './ParameterRenderer';
import { useEditorStore } from '../../../stores/editorStore';
import { JoystickSlider } from '../utils/JoystickSlider';

// ---------------------------------------------------------------------------
// TransformChainEditor — reorderable Scale/BBoxFit/Rotate/Skew step list wired to the backend's
// `transform_steps` (smart_shape_helpers.py::apply_transform_steps). Up/down buttons, no DnD library.
// ---------------------------------------------------------------------------
export type TransformPivot = 'center' | 'centroid' | [number, number];
export type TransformStep =
    | { type: 'scale'; scale_x: number; scale_y: number; lock_proportions: boolean; pivot: TransformPivot }
    | { type: 'bbox_fit'; width: number; height: number; lock_proportions: boolean; pivot: TransformPivot }
    | { type: 'rotate'; angle: number; pivot: TransformPivot }
    | { type: 'skew'; skew_x: number; skew_y: number; pivot: TransformPivot }
    /** Reflection across an axis through the pivot; `angle` (0-180) is the axis angle from the x axis: 90 = vertical axis (left-right flip), 0 = horizontal axis. */
    | { type: 'mirror'; angle: number; pivot: TransformPivot };

export const TRANSFORM_STEP_LABELS: Record<TransformStep['type'], string> = {
    scale: 'Scale', bbox_fit: 'BBox Fit', rotate: 'Rotate', skew: 'Skew', mirror: 'Mirror',
};

export function makeDefaultStep(type: TransformStep['type']): TransformStep {
    switch (type) {
        case 'scale': return { type, scale_x: 1, scale_y: 1, lock_proportions: true, pivot: 'center' };
        case 'bbox_fit': return { type, width: 1000, height: 1000, lock_proportions: true, pivot: 'center' };
        case 'rotate': return { type, angle: 0, pivot: 'center' };
        case 'skew': return { type, skew_x: 0, skew_y: 0, pivot: 'center' };
        case 'mirror': return { type, angle: 90, pivot: 'center' };
    }
}

/** The multiplier "Size follows camera" drives: first step's scale_x if it's a Scale step, else 1. */
export function extractScaleMultiplier(a: Record<string, unknown>): number {
    const steps = Array.isArray(a['transform_steps']) ? a['transform_steps'] as TransformStep[] : [];
    const first = steps[0];
    return first?.type === 'scale' && typeof first.scale_x === 'number' ? first.scale_x : 1;
}

/** Pivot picker for one step (same convention as renderOriginSelect, which can't be reused: a
 *  step's pivot lives inside the transform_steps array, not a top-level `args` key). */
function StepPivotPicker({ pivot, onChange }: { pivot: TransformPivot; onChange: (p: TransformPivot) => void }) {
    const isCustom = Array.isArray(pivot);
    const custom: [number, number] = isCustom ? pivot as [number, number] : [0, 0];
    return (
        <span className="d-flex align-items-center gap-1">
            <select
                value={isCustom ? 'custom' : pivot as string}
                onChange={e => onChange(e.target.value === 'custom' ? [0, 0] : e.target.value as TransformPivot)}
                style={{ fontSize: '0.68rem', padding: '1px 3px', border: '1px solid #ced4da', borderRadius: '3px', flexShrink: 0 }}
                title="Pivot point">
                <option value="center">center</option>
                <option value="centroid">centroid</option>
                <option value="custom">custom</option>
            </select>
            {isCustom && (
                <>
                    <NumericInput value={custom[0]} onChange={v => onChange([v ?? 0, custom[1]])} isFloat allowNull={false} />
                    <NumericInput value={custom[1]} onChange={v => onChange([custom[0], v ?? 0])} isFloat allowNull={false} />
                </>
            )}
        </span>
    );
}

/** Isolates "Size follows camera"'s live display into a tiny store subscriber so only this input
 *  re-renders per zoom tick. `null` (not tracking) falls back to `realValue`; edits always call
 *  the real `onChange`. */
function LiveScaleField({ realValue, onChange }: { realValue: number; onChange: (v: number) => void }) {
    const live = useEditorStore(s => s.liveSizeMultiplier);
    return <NumericInput value={live ?? realValue} onChange={v => onChange(v ?? 0)} isFloat allowNull={false} />;
}

/** A scale as one number with a slider (log scale: 0.05 to 20 times), for a scale whose proportions are locked: x and y are then the same factor, so one field
 *  "XY" is enough. `isLive`: "Size follows camera" is tracking, the field shows the live multiplier (see LiveScaleField). */
const SCALE_SLIDER_MIN = Math.log(0.05), SCALE_SLIDER_MAX = Math.log(20);
function LockedScaleControl({ realValue, isLive, onChange }: { realValue: number; isLive: boolean; onChange: (v: number) => void }) {
    const live = useEditorStore(s => s.liveSizeMultiplier);
    const value = isLive && live !== null ? live : realValue;
    const pos = Math.min(SCALE_SLIDER_MAX, Math.max(SCALE_SLIDER_MIN, Math.log(Math.max(value, 1e-9))));
    return (
        <div className="d-flex align-items-center gap-1 flex-grow-1" style={{ minWidth: 0 }}>
            <span style={{ fontSize: '0.68rem', width: '1.1rem', color: 'rgba(0,0,0,0.5)', flexShrink: 0 }}>XY</span>
            <input type="range" min={SCALE_SLIDER_MIN} max={SCALE_SLIDER_MAX} step={0.01} value={pos} aria-label="Scale (x and y)" data-testid="transform-scale-slider"
                style={{ flex: '1 1 4rem', minWidth: 0, width: 'auto' }} onChange={e => onChange(Math.exp(Number(e.target.value)))} />
            <div style={{ width: '3.8rem', flexShrink: 0 }}><NumericInput value={value} onChange={v => onChange(v ?? 0)} isFloat allowNull={false} /></div>
        </div>
    );
}

function TransformStepRow({ step, onChange, onRemove, onMoveUp, onMoveDown, canMoveUp, canMoveDown, isLiveCameraLocked }: {
    step: TransformStep;
    onChange: (s: TransformStep) => void;
    onRemove: () => void;
    onMoveUp: () => void;
    onMoveDown: () => void;
    canMoveUp: boolean;
    canMoveDown: boolean;
    /** First step only, when type 'scale' and "Size follows camera" is tracking (LiveScaleField). */
    isLiveCameraLocked?: boolean;
}) {
    const moveBtnStyle: React.CSSProperties = { fontSize: '0.65rem', padding: '0 4px', lineHeight: 1.4 };

    const renderLockableXY = (
        xKey: 'scale_x' | 'width', yKey: 'scale_y' | 'height',
        xVal: number, yVal: number, lock: boolean,
    ) => {
        const setAxis = (which: 'x' | 'y', v: number) => {
            if (!lock) {
                onChange({ ...step, [which === 'x' ? xKey : yKey]: v } as TransformStep);
                return;
            }
            // Locked: toggling Lock never snaps values; a later edit keeps the current ratio.
            const ratio = yVal !== 0 ? xVal / yVal : 1;
            if (which === 'x') {
                const newY = ratio !== 0 ? v / ratio : yVal;
                onChange({ ...step, [xKey]: v, [yKey]: newY } as TransformStep);
            } else {
                const newX = v * ratio;
                onChange({ ...step, [xKey]: newX, [yKey]: v } as TransformStep);
            }
        };
        // Locked proportions: x and y are one factor, so a single XY field with a slider (the y field is not needed).
        const lockedAxes = lock && step.type === 'scale';
        return (
            <div className="d-flex align-items-center gap-1 flex-grow-1" style={{ minWidth: 0 }}>
                {/* One axis per row (side by side was too wide for the panel); the lock switch sits beside them. */}
                <div className="d-flex flex-column gap-1 flex-grow-1" style={{ minWidth: 0 }}>
                    {lockedAxes && <LockedScaleControl realValue={xVal} isLive={!!isLiveCameraLocked} onChange={v => setAxis('x', v)} />}
                    {!lockedAxes && (['x', 'y'] as const).map(axis => {
                        const val = axis === 'x' ? xVal : yVal;
                        return (
                            <div key={axis} className="d-flex align-items-center gap-1">
                                <span style={{ fontSize: '0.68rem', width: '0.8rem', color: 'rgba(0,0,0,0.5)', flexShrink: 0 }}>{axis.toUpperCase()}</span>
                                {isLiveCameraLocked
                                    ? <LiveScaleField realValue={val} onChange={v => setAxis(axis, v)} />
                                    : <NumericInput value={val} onChange={v => setAxis(axis, v ?? 0)} isFloat allowNull={false} />}
                            </div>
                        );
                    })}
                </div>
                <Tip content={<span style={{ fontSize: '0.68rem' }}>Lock Proportions — freezes the current ratio; editing one axis scales the other to match</span>}>
                    <span>
                        <GlassCheck type="switch" id={`lock-${xKey}`} checked={lock}
                            onChange={e => onChange({ ...step, lock_proportions: e.target.checked } as TransformStep)}
                            label={<span style={{ fontSize: '0.65rem' }}>Lock</span>} />
                    </span>
                </Tip>
            </div>
        );
    };

    let fields: React.ReactNode;
    if (step.type === 'scale') {
        fields = renderLockableXY('scale_x', 'scale_y', step.scale_x, step.scale_y, step.lock_proportions);
    } else if (step.type === 'bbox_fit') {
        fields = renderLockableXY('width', 'height', step.width, step.height, step.lock_proportions);
    } else if (step.type === 'rotate') {
        fields = (
            <div className="flex-grow-1">
                {/* additiveRatePerSec: constant deg/sec; the default multiplicative rate crawls near 0. */}
                <JoystickSlider inline editable size="sm" wrap additiveRatePerSec={120} min={0} max={360}
                    value={step.angle} onChange={v => onChange({ ...step, angle: v })} />
            </div>
        );
    } else if (step.type === 'mirror') {
        fields = (
            <div className="flex-grow-1">
                <Tip content={<span style={{ fontSize: '0.68rem' }}>Angle of the mirror axis from the x axis (0-180): 90 is vertical (left-right flip), 0 horizontal (up-down flip). The axis goes through the pivot.</span>}>
                    <div>
                        <JoystickSlider inline editable size="sm" wrap additiveRatePerSec={60} min={0} max={180}
                            value={step.angle} onChange={v => onChange({ ...step, angle: v })} />
                    </div>
                </Tip>
            </div>
        );
    } else {
        fields = (
            <div className="d-flex align-items-center gap-1 flex-grow-1">
                <NumericInput value={step.skew_x} onChange={v => onChange({ ...step, skew_x: v ?? 0 })} isFloat allowNull={false} />
                <NumericInput value={step.skew_y} onChange={v => onChange({ ...step, skew_y: v ?? 0 })} isFloat allowNull={false} />
            </div>
        );
    }

    // Two lines: the header (order buttons, name, pivot, remove) and below it the step's own fields at full width.
    return (
        <div className="mb-1 p-1" style={{ background: 'transparent', border: '1px solid rgba(0,0,0,0.08)', borderRadius: '3px' }}>
            <div className="d-flex align-items-center gap-1 mb-1">
                <div className="d-flex flex-column" style={{ lineHeight: 1 }}>
                    <button type="button" disabled={!canMoveUp} onClick={onMoveUp} style={moveBtnStyle} title="Move up">▲</button>
                    <button type="button" disabled={!canMoveDown} onClick={onMoveDown} style={moveBtnStyle} title="Move down">▼</button>
                </div>
                <span className="flex-grow-1" style={{ fontSize: '0.72rem', fontWeight: 600 }}>{TRANSFORM_STEP_LABELS[step.type]}</span>
                <StepPivotPicker pivot={step.pivot} onChange={p => onChange({ ...step, pivot: p } as TransformStep)} />
                <button type="button" className="btn-close" style={{ fontSize: '0.55rem' }} onClick={onRemove} title="Remove step" />
            </div>
            <div className="d-flex">{fields}</div>
        </div>
    );
}

export function TransformChainEditor({ value, onChange, cameraLockActive }: {
    value: unknown;
    onChange: (v: TransformStep[]) => void;
    /** "Size follows camera" is tracking. Only the first step (if 'scale') is live, since
     *  applyCameraLockedSize/the liveZoom effect always target it. */
    cameraLockActive?: boolean;
}) {
    const steps: TransformStep[] = Array.isArray(value) ? value as TransformStep[] : [];
    const [addType, setAddType] = useState<TransformStep['type']>('scale');

    const updateAt = (i: number, s: TransformStep) => onChange(steps.map((old, idx) => idx === i ? s : old));
    const removeAt = (i: number) => onChange(steps.filter((_, idx) => idx !== i));
    const moveAt = (i: number, dir: -1 | 1) => {
        const j = i + dir;
        if (j < 0 || j >= steps.length) return;
        const next = [...steps];
        [next[i], next[j]] = [next[j], next[i]];
        onChange(next);
    };

    return (
        <div className="mb-1">
            {steps.map((s, i) => (
                <TransformStepRow key={i} step={s}
                    onChange={ns => updateAt(i, ns)}
                    onRemove={() => removeAt(i)}
                    onMoveUp={() => moveAt(i, -1)} onMoveDown={() => moveAt(i, 1)}
                    canMoveUp={i > 0} canMoveDown={i < steps.length - 1}
                    isLiveCameraLocked={i === 0 && s.type === 'scale' && cameraLockActive} />
            ))}
            <div className="d-flex align-items-center gap-1">
                <GlassSelect size="sm" value={addType} onChange={e => setAddType(e.target.value as TransformStep['type'])}
                    style={{ fontSize: '0.72rem', maxWidth: '8rem' }}>
                    {(Object.keys(TRANSFORM_STEP_LABELS) as TransformStep['type'][]).map(t =>
                        <option key={t} value={t}>{TRANSFORM_STEP_LABELS[t]}</option>)}
                </GlassSelect>
                <GlassButton size="sm" variant="outline-secondary" style={{ fontSize: '0.72rem', padding: '1px 8px' }}
                    title="Add step" hint="Adds the chosen transform after the steps above." onClick={() => onChange([...steps, makeDefaultStep(addType)])}>+ Add Step</GlassButton>
            </div>
        </div>
    );
}

/** Flat rotation/scale/skew args (no transform_steps) as a step list in the old pipeline order (skew -> scale -> rotate, see
 *  smart_shape_helpers.py), identity steps skipped. Buffer stays a separate field. */
export function migrateLegacyTransformToSteps(a: Record<string, unknown>): TransformStep[] {
    const num = (v: unknown, fallback: number) => typeof v === 'number' ? v : fallback;
    const pivot = (v: unknown): TransformPivot =>
        Array.isArray(v) && v.length === 2 ? [num(v[0], 0), num(v[1], 0)] : (v === 'centroid' ? 'centroid' : 'center');
    const steps: TransformStep[] = [];
    const skx = num(a['skew_x'], 0), sky = num(a['skew_y'], 0);
    if (skx !== 0 || sky !== 0) steps.push({ type: 'skew', skew_x: skx, skew_y: sky, pivot: pivot(a['skew_origin']) });
    const scx = num(a['scale_x'], 1), scy = num(a['scale_y'], 1);
    if (scx !== 1 || scy !== 1) steps.push({ type: 'scale', scale_x: scx, scale_y: scy, lock_proportions: false, pivot: pivot(a['scale_origin']) });
    const rot = num(a['rotation'], 0);
    if (rot !== 0) steps.push({ type: 'rotate', angle: rot, pivot: pivot(a['rotation_origin']) });
    return steps;
}

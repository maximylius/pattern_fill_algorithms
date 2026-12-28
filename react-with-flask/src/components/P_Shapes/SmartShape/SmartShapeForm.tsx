import { setLastGeneratedAnchor } from './lastGeneratedAnchor';
import { Fragment, useState, useEffect, useRef, useCallback, useContext, useMemo } from 'react';
import { cachedFetch } from '../../../apiCache';
import { getLastInsertArgs, persistLastInsertArgs } from './lastInsertArgs';
import { Tip, TipText } from '../../ui/Tooltip';
import { PanelButton } from '../GlassForm/PanelButton';
import { FollowCameraToggle } from './FollowCameraToggle';
import { GlassInput, GlassSelect, GlassCheck, GlassTextarea } from '../GlassForm/GlassInput';
import { GlassButton } from '../GlassForm/GlassButton';
import { GlassBadge } from '../GlassForm/GlassBadge';
import { GlassSpinner } from '../GlassForm/GlassSpinner';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { TbGeometry } from 'react-icons/tb';
import { MdCheck, MdContentCopy, MdBookmarkAdd, MdLock, MdLockOpen, MdLink, MdLinkOff, MdRestartAlt, MdChevronRight, MdAdjust, MdContentCut, MdOutlineTransform, MdFormatColorFill, MdTune, MdSettings, MdOpenInFull, MdOpenWith } from 'react-icons/md';
import { FaStar, FaRegStar } from 'react-icons/fa';
import { getSmartShapeFavorites, toggleSmartShapeFavorite } from './smartShapeFavorites';
import { GiRollingDices } from 'react-icons/gi';
import PairSettingsEditor from './PairSettingsEditor';
import SideConnectionsEditor from './SideConnectionsEditor';
import { ParameterRenderer, ListEditor, BoolListEditor, ChipListEditor, TupleEditor, ModeSelect, NumericInput, TooltipLabel, SimpleInput } from './ParameterRenderer';
import { stripConfigIds, appliesWhenHolds, prepareArgsForApi, isRandomizerValue, isChannelBoundValue, pickBestRandomizer, constraintsToInputProps, flattenListItems, explodeAndSetListValue, type ParamInfo, type ParamMode, type RandomizerValue, type RandomizersData } from '../../../parameterHelpers';
import { ReactivePicker } from '../ParamValueEditors/ReactivePicker';
import { ReactiveLayersContext, type LayerOption } from '../../../reactiveHelpers';
import ChannelParamEditorModal from '../ParamValueEditors/ChannelParamEditorModal';
import { CalcPicker } from '../ParamValueEditors/CalcPicker';
import { useEditorStore } from '../../../stores/editorStore';
import { buildReferenceShapesPayload } from '../Channels/channelDependents';
import { type CalculationValue } from '../../../calcHelpers';
import { ConfigStoreContext, type ConfigStore, type ConfigValue } from '../../../configStoreHelpers';
import { nextShapeLabel } from '../../../utils/shapeLabels';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { useDebouncedFetch } from '../ParamValueEditors/useDebouncedFetch';
import type { ShapeGrouping, GroupColorRule, HierarchicalGroupColorRule } from '../../../types';
import { IMPLICIT_SINGLE_GROUP, getEffectiveGrouping } from '../../../types';
import { GroupColorRuleSection } from '../ParamValueEditors/GroupColorRuleSection';
import { flattenHierarchicalRule } from '../ParamValueEditors/groupColorRuleHelpers';
import { useLibraryStore } from '../../../stores/libraryStore';
import SaveToLibraryModal from '../Library/SaveToLibraryModal';
import { channelsUsedBy, collectChannelIds, importChannels, localizeChannels, channelBoundParamNames, type LibraryShapePayload } from '../Library/libraryHelpers';
import SaveParamsSection, { manualChannelIdsOf } from '../Library/SaveParamsSection';
import '../Library/userShapes';
import { SMART_SHAPE_PRESET_ICONS, SMART_GENERATOR_ICON, SMART_SHAPE_LATTICE_NAMES } from '../Toolbar/smartShapeIcons';
import { allShapePresets, getShapePreset, generalizationOptions, GENERATOR_BROWSE_INFO, PRESET_ALIASES, type ShapePreset, type PresetDerivedParam, type GeneralizationOption } from './shapePresets';
import { JoystickSlider } from '../utils/JoystickSlider';
import { type ShapeParams, type SmartShapesData, FOOTPRINT_FRACTION, EMPTY_PARAMS, OFFSET_TRIPLES, AXIS_PAIRS, shapeLabel, instanceLabelBase, storeRealizations, clearRealizations, computeRingColors, isFuncRepr, computeDefaultSize, toDumbLabel, computeInvalidParams, VERTEX_INFO_THRESHOLD, VERTEX_WARN_THRESHOLD, VERTEX_DANGER_THRESHOLD } from './smartShapeFormHelpers';
import type { OffsetMarker, CutMarker, RingMarker, AddMarker } from './smartShapeMarkers';
import type { SmartInsertApi } from './useShapeInsertGestures';
import { AccordionChevron, AccordionSection } from './AccordionSection';
import { TransformChainEditor, extractScaleMultiplier, makeDefaultStep, migrateLegacyTransformToSteps, type TransformStep, type TransformPivot } from './TransformChainEditor';
import { renderInput, DynamicNumberInput, InputWithRandom } from './SmartShapeInputs';
import { ParamRow } from './ParamRow';
import { useSmartShapeMarkers } from './useSmartShapeMarkers';
import { useShapePlacement } from './useShapePlacement';
import { buildInputLayersPayload } from '../LatticePattern/patternImageLayers';
import type { ImageLayerOption } from '../LatticePattern/CreatePatternPanel';
import type { CellBox } from '../LatticePattern/LatticeElementForm';

export type { ShapeParams, SmartShapesData } from './smartShapeFormHelpers';
export type { RandomizersData };
export { RandomizerPicker } from './RandomizerPicker';
export type { OffsetMarker, CutMarker, RingMarker, AddMarker } from './smartShapeMarkers';
export { withMarkerPositionOffset } from './smartShapeMarkers';


type SmartShapeFormProps = {
    /** `colors`, when present, is index-aligned with `polygons`/`grouping.groupKeys` (the pending
     *  GroupColorRule resolved for the ghost); absent when no rule or grouping. */
    onPreviewUpdate: (polygons: number[][][][], colors?: (string | undefined)[]) => void;
    // `keepPartsSeparate`: true groups multi-part results into selectable sub-paths; false inserts
    // one combined path (as `updateSmartShape` always does).
    // `grouping`: from the generate response for group-capable generators, independent of `meld`.
    // `groupColorRule`/`resolvedColors`: the Color section's pending rule + last-resolved snapshot.
    // `presetId`: set when a restricted `shapePresets.ts` preset is active (stored on the origin).
    onInsert: (polygons: number[][][][], label: string, dumb?: boolean, shapeName?: string, args?: Record<string, unknown>, keepPartsSeparate?: boolean, grouping?: ShapeGrouping, groupColorRule?: GroupColorRule, resolvedColors?: Record<string, string>, presetId?: string, asCopy?: boolean) => void;
    existingLabels?: string[];
    /** Pre-select this shape on mount */
    initialShapeName?: string;
    /** Pre-fill args on mount (used together with initialShapeName) */
    initialArgs?: Record<string, unknown>;
    /** Pre-select a `shapePresets.ts` preset on mount, restricting the form to its `exposedParams`.
     *  In practice exclusive with `initialShapeName`/`initialArgs`. */
    initialPresetId?: string;
    /** Which insert method is active (Insert Shape panel): decides which follow-camera toggles apply.
     *  Manual: size + position; Stamp: size only (position is the click); Draw: neither (the dragged box). */
    insertMethod?: 'manual' | 'draw' | 'stamp';
    /** Filled with a function that inserts the current shape exactly as the Insert button does; Draw passes the
     *  dragged box as scale factors, applied as a one-off Scale step before the shape is regenerated. */
    insertApiRef?: { current: SmartInsertApi | null };
    /** Hides the shape/preset dropdown: the Insert Shape panel picks the shape through the Browse modal. */
    hideShapeSelector?: boolean;
    /** 'update' swaps Insert/Insert Dumb buttons to Update/Update Dumb and hides the instance name field */
    mode?: 'insert' | 'update';
    /** Pre-fetched data — skips network requests when provided */
    preloadedShapesData?: SmartShapesData;
    preloadedRandomizersData?: RandomizersData;
    preloadedWiggleDefaults?: ShapeParams;
    /** When provided, enables the SVG anchor pick button */
    onStartAnchorPick?: (callback: (x: number, y: number) => void) => void;
    /** A second click on "Pick"/"picking…" cancels pick mode. */
    onCancelAnchorPick?: () => void;
    /** Committed `ShapeRecord.positionOffset` (update mode only). Lets anchor-pick clicks convert
     *  canvas coords back to the raw frame `anchor_x`/`anchor_y` use (see withMarkerPositionOffset). */
    positionOffset?: { x: number; y: number };
    imageLayers?: ImageLayerOption[];
    shapeLayers?: LayerOption[];
    /** Called whenever the set of draggable anchor/vanishing_point/concentric_offset markers (or
     *  their positions) changes, so the canvas-owning parent can render them. null when none of
     *  the offset triples are present for the current shape. */
    onOffsetMarkersChange?: (markers: OffsetMarker[] | null) => void;
    /** The preview's bounding box with the actions of its on-canvas handles (resize, rotate), for a shape that is sized by `scale` and `aspect_ratio` (the
     *  patterns): the same box handles as the selected shapes, shown while the pointer is near the preview in Manual insert. null when there is none. */
    onShapeBoxChange?: (box: CellBox | null) => void;
    /** Draggable cut-line handles, one per `cuts` boundary (axis-shift body + angle endpoint).
     *  null when no `cuts`/`cut_angles` or fewer than 2 boundaries (apply_linear_cuts only cuts
     *  with len>1). */
    onCutMarkersChange?: (markers: CutMarker[] | null) => void;
    /** Draggable ring-radius handles, one per `rings` fraction; null without `rings`. */
    onRingMarkersChange?: (markers: RingMarker[] | null) => void;
    /** "+" add-cut/add-ring buttons (at most one per kind, at the largest gap); null when no gap
     *  is meaningful. */
    onAddMarkersChange?: (markers: AddMarker[] | null) => void;
    /** "Anchor follows current view", controlled by P_Shapes.tsx because insert-time centering
     *  (useSmartShapeInsertion.ts) and the ghost's live centering (useGhostPreviewOverlay.ts) live
     *  outside this form, and it must freeze the target point when toggled off. Default ON. */
    positionFollowsCamera?: boolean;
    onPositionFollowsCameraChange?: (follows: boolean) => void;
    /** Double click on the position toggle: back to the middle of the view (and following). */
    onPositionFollowsCameraReset?: () => void;
    /** "Size follows camera", controlled alongside positionFollowsCamera. Live updating happens in
     *  this form (liveZoom effect, computeCameraLockedScaleSteps): local arithmetic on the Scale
     *  step, no backend call; the ghost rescales client-side (liveGhostRescale). Default true. */
    sizeFollowsCamera?: boolean;
    onSizeFollowsCameraChange?: (follows: boolean) => void;
    /** The ghost is always re-centered on the viewport (`ghostRecenter`) from its own bbox
     *  center, which cancels an anchor-marker drag. A manual anchor drag must disable that
     *  (as manual size edits disable size follow). Insert mode only; no-op in 'update'. */
    onAnchorManuallyDragged?: () => void;
    /** Receives the anchor offset (raw frame) while a Manual-mode preview is shown; see CanvasViewSync's `ghostAnchorOffsetRef`. */
    ghostAnchorOffsetRef?: { current: { x: number; y: number } };
    /** The canvas point the insert preview is centred on (the middle of the view, or where it was frozen), before the anchor offset: where a shape that follows an
     *  image layer reads it. */
    getInsertCenter?: () => { x: number; y: number };
};


export default function SmartShapeForm({ onPreviewUpdate, onInsert, existingLabels = [], initialShapeName, initialArgs, initialPresetId, hideShapeSelector = false, insertMethod = 'manual', insertApiRef, mode = 'insert', preloadedShapesData, preloadedRandomizersData, preloadedWiggleDefaults, onStartAnchorPick, onCancelAnchorPick, positionOffset, imageLayers = [], shapeLayers = [], onOffsetMarkersChange, onShapeBoxChange, onCutMarkersChange, onRingMarkersChange, onAddMarkersChange, positionFollowsCamera = true, onPositionFollowsCameraChange, onPositionFollowsCameraReset, sizeFollowsCamera = true, onSizeFollowsCameraChange, onAnchorManuallyDragged, ghostAnchorOffsetRef, getInsertCenter }: SmartShapeFormProps) {
    const [shapesData, setShapesData] = useState<SmartShapesData>({});
    // Active preset restricting the param list (shapePresets.ts); undefined = full param set.
    const [activePresetId, setActivePresetId] = useState<string | undefined>(initialPresetId);
    const [randomizersData, setRandomizersData] = useState<RandomizersData>({});
    const [wiggleDefaults, setWiggleDefaults] = useState<ShapeParams>([]);
    const [search, setSearch] = useState('');
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const [selectedShape, setSelectedShape] = useState('');
    const [args, setArgs] = useState<Record<string, unknown>>({});
    const [modes, setModes] = useState<Record<string, ParamMode>>({});
    const [currentPolygons, setCurrentPolygons] = useState<number[][][][]>([]);
    // Anchor in effect when `currentPolygons` was fetched (set in `fetchPreview`'s applyResult).
    // `rTrue` must pair geometry with its own anchor: mid-drag the live anchor moves while the
    // polygons lag the debounce, which made cut/ring helpers appear to grow.
    const polygonsAnchorRef = useRef({ x: 0, y: 0 });
    // Scale-step multiplier in effect at the last real backend fetch; the liveGhostRescale effect
    // re-emits the cached polygons/colors scaled by current/last with no backend call.
    const lastFetchedScaleRef = useRef(1);
    // Set on selecting a shape (insert mode, size follows camera): its first preview is measured and the Scale step corrected so the
    // shape's real bounding box takes FOOTPRINT_FRACTION of the screen, whatever its native size parameters are.
    const fitToScreenRef = useRef(false);
    const lastGhostColorsRef = useRef<(string | undefined)[] | undefined>(undefined);
    // Reference {zoom, multiplier} captured when size tracking starts (shape selection or
    // false->true toggle); the liveZoom effect rescales relative to it
    // (`ref.multiplier * ref.zoom / zoom`), so re-enabling continues from the current value
    // instead of snapping to the absolute footprint formula.
    const sizeLockRefPointRef = useRef<{ zoom: number; multiplier: number } | null>(null);
    // True while the Draw insert regenerates the shape at its final size: that result is for the insert, not for the preview on the canvas.
    const suppressGhostUpdateRef = useRef(false);
    const prevSizeFollowsCameraRef = useRef(sizeFollowsCamera);
    // Grouping metadata from the backend for the current preview; passed to onInsert.
    const [currentGrouping, setCurrentGrouping] = useState<ShapeGrouping | undefined>(undefined);
    // Pre-cut polygon bbox + pivot, only for create_ngon with `cuts` (api.py generate route); lets
    // cutMarkers replicate ngon.py's asymmetric cut formula.
    const [cutBbox, setCutBbox] = useState<{ minX: number; minY: number; maxX: number; maxY: number } | undefined>(undefined);
    const [cutCenter, setCutCenter] = useState<{ x: number; y: number } | undefined>(undefined);
    // Affine matrix [a, b, d, e, xoff, yoff] the backend applied after cutting (scale / rotate / skew steps): the cuts are placed in the pre-transform frame.
    const [cutTransform, setCutTransform] = useState<number[] | undefined>(undefined);
    // Per cut line (sorted like the handles): where it crosses the shape, [start, end] along the line, or null where it misses; so a handle is as long as its chord.
    const [cutChords, setCutChords] = useState<([number, number] | null)[] | undefined>(undefined);
    // Color section's pending rule + resolved snapshot, passed via onInsert. Reset on shape change
    // (applySelection): a rule keyed to the previous shape's groups is meaningless for a new one.
    const [pendingGroupColorRule, setPendingGroupColorRule] = useState<HierarchicalGroupColorRule | undefined>(undefined);
    const [pendingResolvedColors, setPendingResolvedColors] = useState<Record<string, string> | undefined>(undefined);
    const [colorExpanded, setColorExpanded] = useState(false);
    const [generalizeExpanded, setGeneralizeExpanded] = useState(false);
    // Insert as a plain polygon (no smart connection) instead of a smart shape; applies to every insert method.
    const [insertAsDumb, setInsertAsDumb] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const [offsetPickPending, setOffsetPickPending] = useState<string | null>(null);

    const containerRef = useRef<HTMLDivElement>(null);
    const onPreviewUpdateRef = useRef(onPreviewUpdate);
    const argsRef = useRef(args);
    // The parent's marker callbacks change identity on every render (withMarkerPositionOffset builds new ones each time and
    // maps the markers into new arrays): effects must not depend on them, or each parent render re-fires them, which sets
    // parent state again ("Maximum update depth exceeded"). Read the latest through refs instead.
    const markerCallbacksRef = useRef({ onOffsetMarkersChange, onCutMarkersChange, onRingMarkersChange, onAddMarkersChange });
    markerCallbacksRef.current = { onOffsetMarkersChange, onCutMarkersChange, onRingMarkersChange, onAddMarkersChange };
    // Draw and Stamp insert from clicks on the canvas, which the on-canvas marker handles would swallow: they only exist in
    // Manual mode (and when editing a placed shape).
    const showMarkers = !(mode === 'insert' && insertMethod !== 'manual');
    // Seed used for the shapes' own randomness whenever the user set none, so the preview, a Draw regeneration and
    // the inserted shape are all the same shape. Replaced after every insert: the next shape differs from the last.
    const previewSeedRef = useRef(Math.floor(Math.random() * 1_000_000));
    const advancePreviewSeed = () => {
        let next = previewSeedRef.current;
        while (next === previewSeedRef.current) next = Math.floor(Math.random() * 1_000_000);
        previewSeedRef.current = next;
    };
    // Ref mirrors so fetchPreview (empty-dep useCallback) doesn't read stale values.
    const activePresetIdRef = useRef(activePresetId);
    useEffect(() => { activePresetIdRef.current = activePresetId; }, [activePresetId]);
    // fetchPreview needs the current generator's defaults to fix up emptied list params
    // (prepareArgsForApi's `getParamDefault`).
    const shapesDataRef = useRef(shapesData);
    useEffect(() => { shapesDataRef.current = shapesData; }, [shapesData]);
    const selectedShapeRef = useRef(selectedShape);
    // Ref mirrors so fetchPreview can auto-commit into the canvas shape in 'update' mode (no manual
    // Update step; Ctrl+Z undoes).
    const modeRef = useRef(mode);
    const onInsertRef = useRef(onInsert);
    useEffect(() => { modeRef.current = mode; }, [mode]);
    useEffect(() => { onInsertRef.current = onInsert; }, [onInsert]);
    const debouncedFetch = useDebouncedFetch<{ polygons: number[][][][]; realizations: Record<string, unknown> }>();

    // Subscribe to linked config updates — propagate new value to all args that share the same __config_id__
    const configStore = useContext(ConfigStoreContext);
    const configStoreRef = useRef(configStore);
    useEffect(() => { configStoreRef.current = configStore; }, [configStore]);
    const pendingGroupColorRuleRef = useRef(pendingGroupColorRule);
    useEffect(() => { pendingGroupColorRuleRef.current = pendingGroupColorRule; }, [pendingGroupColorRule]);
    const pendingResolvedColorsRef = useRef(pendingResolvedColors);
    useEffect(() => { pendingResolvedColorsRef.current = pendingResolvedColors; }, [pendingResolvedColors]);
    const currentGroupingRef = useRef(currentGrouping);
    useEffect(() => { currentGroupingRef.current = currentGrouping; }, [currentGrouping]);
    /** Collapses the pending hierarchical rule to a flat `GroupColorRule` against the passed
     *  grouping, else the last-known grouping ref (while building the NEXT request; self-corrects
     *  next debounce cycle if axes just changed), else the implicit single group. */
    const flattenPendingRule = useCallback((grouping?: ShapeGrouping): GroupColorRule | undefined => {
        const rule = pendingGroupColorRuleRef.current;
        if (!rule) return undefined;
        const g = grouping ?? currentGroupingRef.current ?? IMPLICIT_SINGLE_GROUP;
        return flattenHierarchicalRule(rule, g.groupBy, g.groupKeys);
    }, []);
    useEffect(() => {
        return configStore.subscribeToUpdate((id, newValue) => {
            setArgs(prev => {
                let globalChanged = false;
                const next = { ...prev };
                for (const key of Object.keys(next)) {
                    const v = next[key];
                    if (Array.isArray(v)) {
                        // Scan list items (SeqItem, RandomizerValue, ReactiveValue) for linked configs
                        let listChanged = false;
                        const updated = v.map(item => {
                            if (item && typeof item === 'object' &&
                                (item as Record<string, unknown>).__config_id__ === id) {
                                listChanged = true;
                                return { ...newValue, __config_id__: id };
                            }
                            return item;
                        });
                        if (listChanged) { next[key] = updated; globalChanged = true; }
                    } else if (v && typeof v === 'object' && !Array.isArray(v) &&
                        (v as Record<string, unknown>).__config_id__ === id) {
                        next[key] = { ...newValue, __config_id__: id };
                        globalChanged = true;
                    }
                }
                return globalChanged ? next : prev;
            });
        });
    }, [configStore.subscribeToUpdate]);
    // Clear the ghost on unmount so a stale preview doesn't linger after the panel closes.
    useEffect(() => () => {
        onPreviewUpdateRef.current([]);
    }, []);
    useEffect(() => { onPreviewUpdateRef.current = onPreviewUpdate; }, [onPreviewUpdate]);
    useEffect(() => { argsRef.current = args; }, [args]);
    useEffect(() => { selectedShapeRef.current = selectedShape; }, [selectedShape]);

    // Size follows camera: while ON in insert mode, the Scale step is recomputed locally as zoom
    // changes (no backend call; the ghost rescales via liveGhostRescale). Subscribing to zoom is
    // fine here because this form is a leaf, unlike P_Shapes.
    const liveZoom = useEditorStore(s => s.zoom);
    // Two clocks: the ghost/live field update every tick via store writes (no React state), while
    // the real `args` commit (`setArgs` re-renders this large form) is debounced until zooming
    // pauses. `resolveAndInsert` recomputes the value fresh, so a pending debounce can't commit
    // stale data.
    const sizeCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
        if (mode !== 'insert' || !selectedShape) {
            prevSizeFollowsCameraRef.current = sizeFollowsCamera;
            useEditorStore.getState().setLiveSizeMultiplier(null);
            return;
        }
        const justEnabled = sizeFollowsCamera && !prevSizeFollowsCameraRef.current;
        prevSizeFollowsCameraRef.current = sizeFollowsCamera;
        if (!sizeFollowsCamera) {
            // Not actively tracking -- LiveScaleField falls back to the real args value.
            useEditorStore.getState().setLiveSizeMultiplier(null);
            return;
        }
        if (justEnabled || !sizeLockRefPointRef.current) {
            // Capture the reference from the current value so nothing jumps.
            const seed = extractScaleMultiplier(argsRef.current);
            sizeLockRefPointRef.current = { zoom: liveZoom, multiplier: seed };
            useEditorStore.getState().setLiveSizeMultiplier(seed);
            return;
        }
        const ref = sizeLockRefPointRef.current;
        const newMultiplier = ref.multiplier * (ref.zoom / liveZoom);

        // Cheap clock (see editorStore `liveSizeMultiplier`).
        const base = lastFetchedScaleRef.current || 1;
        useEditorStore.getState().setGhostExtraScale(newMultiplier / base);
        useEditorStore.getState().setLiveSizeMultiplier(newMultiplier);

        // Slow clock: the real form/args commit, debounced.
        if (sizeCommitTimerRef.current) clearTimeout(sizeCommitTimerRef.current);
        sizeCommitTimerRef.current = setTimeout(() => {
            setArgs(prev => {
                const existingSteps = Array.isArray(prev.transform_steps) ? prev.transform_steps as TransformStep[] : [];
                const first = existingSteps[0];
                const newFirst: TransformStep = first?.type === 'scale'
                    ? { ...first, scale_x: newMultiplier, scale_y: newMultiplier }
                    : { type: 'scale', scale_x: newMultiplier, scale_y: newMultiplier, lock_proportions: true, pivot: 'center' };
                return { ...prev, transform_steps: [newFirst, ...existingSteps.slice(first?.type === 'scale' ? 1 : 0)] };
            });
        }, 150);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately keyed on zoom only; a
    // manual size edit is left alone until the next zoom change, then rescaled from the reference.
    }, [liveZoom, mode, sizeFollowsCamera, selectedShape]);
    useEffect(() => () => { if (sizeCommitTimerRef.current) clearTimeout(sizeCommitTimerRef.current); }, []);

    // Re-sync `args` when the shape's data changes under an open edit panel (update mode), e.g. a
    // canvas bbox/rotate/skew/buffer handle drag. Skipped on first render (mount seeds via
    // applySelection) and outside update mode.
    const initialArgsMountedRef = useRef(false);
    /** The args the Edit Shape form opened with (what the shape is now): a preview is only shown once they differ. */
    const initialArgsSnapshotRef = useRef<Record<string, unknown> | undefined>(initialArgs);
    useEffect(() => {
        if (mode !== 'update') return;
        if (!initialArgsMountedRef.current) { initialArgsMountedRef.current = true; return; }
        if (!initialArgs) return;
        // Hazard: `initialArgs` is a NEW object after every `autoCommitIfUpdate`; without this value
        // check its echo re-applies via `setArgs` and loops ("Maximum update depth exceeded").
        if (JSON.stringify(initialArgs) === JSON.stringify(argsRef.current)) return;
        setArgs(initialArgs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialArgs, mode]);

    // What new instances are called: the picked shape's own name (a regular polygon keeps its side count), else the generator's.
    const nameBase = () => instanceLabelBase(selectedShape, args, activePresetId && activePresetId !== 'regular-polygon' ? getShapePreset(activePresetId)?.label : undefined);
    // Re-suggest the instance name on shape change, and for create_ngon on side count `n`.
    useEffect(() => {
        if (selectedShape) setInstanceName(nextShapeLabel(nameBase(), existingLabels));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedShape, args['n'], activePresetId]);

    // Load shapes + randomizers — use preloaded data if available, otherwise fetch
    useEffect(() => {
        const pickAndApply = (data: SmartShapesData) => {
            // Edit mode: keep the committed args exactly; initialPresetId only restricts which
            // params render and must never recompute args from the preset's fixedParams.
            if (initialShapeName && data[initialShapeName]) {
                applySelection(initialShapeName, data, initialArgs);
                if (initialPresetId && getShapePreset(initialPresetId)) setActivePresetId(initialPresetId);
                return;
            }
            // Fresh insert from a preset: resolve its base-generator defaults + fixedParams.
            if (initialPresetId && getShapePreset(initialPresetId)) {
                applyShapePreset(initialPresetId, data);
                return;
            }
            // This endpoint keys by DISPLAY name only ('Circle Sectors'), not the function name.
            const fallback = data['Circle Sectors'] ? 'Circle Sectors' : Object.keys(data)[0];
            if (fallback) applySelection(fallback, data);
        };

        if (preloadedShapesData) {
            setShapesData(preloadedShapesData);
            pickAndApply(preloadedShapesData);
        } else {
            cachedFetch<SmartShapesData & { error?: string; traceback?: string }>('/api/load-interface/smart-shapes')
                .then((data) => {
                    if (data.error) { setError(`Failed to load shapes: ${data.error}\n${data.traceback ?? ''}`); return; }
                    setShapesData(data);
                    pickAndApply(data);
                })
                .catch(e => setError(`Network error: ${e}`));
        }

        if (preloadedRandomizersData) {
            setRandomizersData(preloadedRandomizersData);
        } else {
            cachedFetch('/api/load-interface/randomizers').then(setRandomizersData).catch(console.error);
        }

        if (preloadedWiggleDefaults) {
            setWiggleDefaults(preloadedWiggleDefaults);
        } else {
            cachedFetch('/api/load-interface/wiggle-params').then(setWiggleDefaults).catch(console.error);
        }
    }, []);

    // Close shape dropdown on outside click
    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node))
                setDropdownOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    // A shape that follows an image layer (it has `place_*` params and an `image_layer`) tells its generator where it lies on the canvas.
    const placementEnabledRef = useRef(false);
    const placementRetriesRef = useRef(0);
    const placementApiRef = useRef<ReturnType<typeof useShapePlacement>>({ forRequest: () => ({ place_x: 0, place_y: 0, place_scale: 1, place_cx: 0, place_cy: 0 }), noteResult: () => false, lastSent: { current: null } });
    const fetchPreview = useCallback((shapeName: string, currentArgs: Record<string, unknown>, onDone?: (polygons: number[][][][]) => void) => {
        if (!shapeName) return;
        // Update mode only: commit a resolved preview straight onto the canvas shape.
        // The Edit Shape form no longer writes every change into the shape: the preview shows what it would become and the check button
        // finalizes it (see `finalizeEdit`).
        const autoCommitIfUpdate = (_polygons: number[][][][], _grouping?: ShapeGrouping, _resolvedColors?: Record<string, string>) => { /* finalize button */ };
        const applyResult = (result: { polygons: number[][][][]; realizations: Record<string, unknown>; grouping?: ShapeGrouping; resolvedColors?: Record<string, string>; cutBbox?: { minX: number; minY: number; maxX: number; maxY: number }; cutCenter?: { x: number; y: number }; cutTransform?: number[]; cutChords?: ([number, number] | null)[]; anchorPoint?: { x: number; y: number } }) => {
            // First result of a freshly selected shape (size follows camera): measure it and, if its bounding box isn't FOOTPRINT_FRACTION
            // of the screen yet, don't show it at all: correct the Scale step and fetch again, so the preview starts at the right size.
            if (fitToScreenRef.current && modeRef.current === 'insert') {
                fitToScreenRef.current = false;
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                for (const poly of result.polygons) for (const ring of poly) for (const [x, y] of ring) {
                    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
                }
                const zoom = useEditorStore.getState().zoom;
                if (isFinite(minX) && zoom > 0) {
                    // visible canvas extent per screen axis (the view is a square of 10000/zoom fitted to the smaller screen side)
                    const vb = 10000 / zoom, sw = window.innerWidth, sh = window.innerHeight, m = Math.min(sw, sh);
                    const share = Math.max((maxX - minX) / (vb * sw / m), (maxY - minY) / (vb * sh / m));
                    if (share > 0 && Math.abs(share / FOOTPRINT_FRACTION - 1) > 0.02) {
                        const multiplier = extractScaleMultiplier(currentArgs) * FOOTPRINT_FRACTION / share;
                        const steps = Array.isArray(currentArgs.transform_steps) ? currentArgs.transform_steps as TransformStep[] : [];
                        const first = steps[0];
                        const newFirst: TransformStep = first?.type === 'scale'
                            ? { ...first, scale_x: multiplier, scale_y: multiplier }
                            : { type: 'scale', scale_x: multiplier, scale_y: multiplier, lock_proportions: true, pivot: 'center' };
                        const correctedArgs = { ...currentArgs, transform_steps: [newFirst, ...steps.slice(first?.type === 'scale' ? 1 : 0)] };
                        sizeLockRefPointRef.current = { zoom, multiplier };
                        useEditorStore.getState().setLiveSizeMultiplier(multiplier);
                        setArgs(correctedArgs);
                        fetchPreview(shapeName, correctedArgs, onDone);
                        return;
                    }
                }
            }
            // The preview's box centre moved since the placement was sent (the first result, a new anchor): read the image again where it now lies.
            if (placementApiRef.current.noteResult(result.polygons)) {
                if (placementRetriesRef.current < 2) { placementRetriesRef.current += 1; fetchPreview(shapeName, currentArgs, onDone); return; }
            } else placementRetriesRef.current = 0;
            setLastGeneratedAnchor(result.anchorPoint);
            setCurrentPolygons(result.polygons);
            setCutBbox(result.cutBbox);
            setCutTransform(result.cutTransform);
            setCutChords(result.cutChords);
            setCutCenter(result.cutCenter);
            polygonsAnchorRef.current = {
                x: typeof currentArgs['anchor_x'] === 'number' ? currentArgs['anchor_x'] : 0,
                y: typeof currentArgs['anchor_y'] === 'number' ? currentArgs['anchor_y'] : 0,
            };
            setCurrentGrouping(result.grouping);
            setPendingResolvedColors(result.resolvedColors);
            // Ghost only in INSERT mode (raw, untranslated coords). In update mode the committed
            // shape is positionOffset-translated, so a raw ghost would sit stale on top of it.
            const flatRuleForGhost = flattenPendingRule(result.grouping);
            const ghostColors = modeRef.current === 'insert' && (flatRuleForGhost && result.resolvedColors)
                // Ungrouped: the backend resolved against the implicit single group (api.py), so
                // give every ring that one key.
                ? computeRingColors(
                    result.grouping ? result.grouping.groupKeys : result.polygons.map(() => [0]),
                    result.grouping ? result.grouping.groupBy : IMPLICIT_SINGLE_GROUP.groupBy,
                    flatRuleForGhost, result.resolvedColors,
                )
                : undefined;
            // Cache for liveGhostRescale, which re-emits these with an extra client-side scale.
            lastFetchedScaleRef.current = extractScaleMultiplier(currentArgs);
            lastGhostColorsRef.current = ghostColors;
            // Fresh polygons already match the multiplier; reset the extra factor now.
            useEditorStore.getState().setGhostExtraScale(1);
            // Insert: the ghost. Edit: the ghost of what the shape would become, once something differs from what it is now.
            const editUnchanged = modeRef.current === 'update' && JSON.stringify(currentArgs) === JSON.stringify(initialArgsSnapshotRef.current);
            if (!suppressGhostUpdateRef.current) onPreviewUpdateRef.current(editUnchanged ? [] : result.polygons, ghostColors);
            if (result.realizations && Object.keys(result.realizations).length > 0)
                setArgs(prev => storeRealizations(prev, result.realizations, configStoreRef.current));
            autoCommitIfUpdate(result.polygons, result.grouping, result.resolvedColors);
            // Insert passes onDone when the live multiplier drifted from the ghost's client-side
            // rescale, so it inserts this fresh result instead of stale `currentPolygons`.
            onDone?.(result.polygons);
        };

        debouncedFetch.trigger(
            () => {
                // No separate `scale` field: apply_geom_transforms' scale_x/scale_y is the only scale.
                // Args may be ChannelBoundValues; the backend resolves them against the whole
                // `channels` registry sent alongside (api.py set_current_channels_registry).
                // The pending color rule rides the same request (response carries resolvedColors);
                // `previous_resolved_colors` lets dangling per-key refs degrade to last-known color.
                const pendingRule = flattenPendingRule();
                const currentChannels = useEditorStore.getState().channels;
                const bodyObj = {
                    shape_name: shapeName,
                    args: (() => {
                        const prepared: Record<string, unknown> = {
                            ...prepareArgsForApi(currentArgs, paramName => shapesDataRef.current[shapeName]?.find(p => p.name === paramName)?.default),
                            // A shape that follows an image layer reads it where the preview lies (see useShapePlacement)
                            ...(placementEnabledRef.current ? placementApiRef.current.forRequest() : {}),
                        };
                        const unseeded = prepared.seed === null || prepared.seed === undefined || prepared.seed === '';
                        return modeRef.current === 'insert' && unseeded && shapesDataRef.current[shapeName]?.some(p => p.name === 'seed')
                            ? { ...prepared, seed: previewSeedRef.current } : prepared;
                    })(),
                    channels: currentChannels,
                    // The image layer a generator follows (a lattice shape's `image_layer`), with its pixels.
                    input_layers: buildInputLayersPayload(imageLayers, [currentArgs]),
                    // Non-empty only for Optimizing channels with referenceShapeIds.
                    reference_shapes: buildReferenceShapesPayload(currentChannels, useEditorStore.getState().shapesPerLayer),
                    ...(pendingRule ? { group_color_rule: pendingRule, previous_resolved_colors: pendingResolvedColorsRef.current ?? {} } : {}),
                };
                let key: string;
                try { key = JSON.stringify(bodyObj); } catch { key = ''; }
                return {
                    key,
                    fetch: (signal: AbortSignal) => fetch('/api/load-interface/smart-shapes/generate', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        signal,
                        body: key || JSON.stringify(bodyObj),
                    }).then(async resp => {
                        if (!resp.ok) throw new Error(await extractApiErrorMessage(resp));
                        const data = await resp.json();
                        if (data.error) throw new Error(data.error);
                        if (!data.polygons) return null;
                        return { polygons: data.polygons as number[][][][], realizations: (data.realizations ?? {}) as Record<string, unknown>, grouping: data.grouping as ShapeGrouping | undefined, resolvedColors: data.resolvedColors as Record<string, string> | undefined, cutBbox: data.cutBbox as { minX: number; minY: number; maxX: number; maxY: number } | undefined, cutCenter: data.cutCenter as { x: number; y: number } | undefined, cutTransform: data.cutTransform as number[] | undefined, cutChords: data.cutChords as ([number, number] | null)[] | undefined, anchorPoint: data.anchorPoint as { x: number; y: number } | undefined };
                    }),
                };
            },
            {
                delayMs: 300,
                onStart: () => { setIsLoading(true); setError(null); },
                onResult: (result) => { if (result) applyResult(result); },
                onError: (e) => setError(String(e)),
                onSettle: () => setIsLoading(false),
            },
        );
    }, []);

    /** Computes the uniform multiplier for the Transform chain's first `Scale` step so the shape's
     *  NATIVE footprint (size params are hidden and fixed at default, see `isHiddenSizeParam`)
     *  fills `FOOTPRINT_FRACTION * vbSize` of the view (`SvgViewboxSync.tsx`: `vbSize = 10000 /
     *  zoom`, square). Writes onto the first step if already `scale` (keeping pivot/lock), else
     *  prepends one. Returns null without a native size param or zoom.
     *  Native size per shape:
     *    - `radius` (Circle Sectors/Rays, Star, Gear): bbox is a diameter, nativeSize = 2 * radius.
     *    - `scale` (Ngon): the equiangular-fit default already makes bbox's long axis == scale
     *      directly (see ngon.py's unit-square fit), so nativeSize = scale.
     *    - `width` + `height` (Arrow, Chevron): each IS its own axis span, nativeSize = width. */
    const computeCameraLockedScaleSteps = (a: Record<string, unknown>): TransformStep[] | null => {
        const zoom = useEditorStore.getState().zoom;
        if (!zoom || zoom <= 0) return null;
        const footprint = FOOTPRINT_FRACTION * (10000 / zoom);
        let nativeSize: number | null = null;
        if (typeof a.radius === 'number') nativeSize = a.radius * 2;
        else if (typeof a.scale === 'number') nativeSize = a.scale;
        else if (typeof a.width === 'number' && typeof a.height === 'number') nativeSize = a.width;
        if (!nativeSize || nativeSize <= 0) return null;
        const multiplier = footprint / nativeSize;
        const existingSteps = Array.isArray(a.transform_steps) ? a.transform_steps as TransformStep[] : [];
        const first = existingSteps[0];
        const newFirst: TransformStep = first?.type === 'scale'
            ? { ...first, scale_x: multiplier, scale_y: multiplier }
            : { type: 'scale', scale_x: multiplier, scale_y: multiplier, lock_proportions: true, pivot: 'center' };
        return [newFirst, ...existingSteps.slice(first?.type === 'scale' ? 1 : 0)];
    };

    /** Section "Restore default": resets the named params and their mode to 'static'. Hidden size
     *  params (isHiddenSizeParam) never appear in `names`. */
    const restoreParamsToDefault = (names: string[]) => {
        const patch: Record<string, unknown> = {};
        const derivedDefs = activePresetIdRef.current ? getShapePreset(activePresetIdRef.current)?.derivedParams : undefined;
        for (const name of names) {
            const derivedDef = derivedDefs?.find(d => d.name === name);
            if (derivedDef) { Object.assign(patch, derivedDef.toArgs(derivedDef.default, { ...args, ...patch })); continue; }
            const p = visibleParams.find(pp => pp.name === name);
            const fixed = activePresetIdRef.current ? getShapePreset(activePresetIdRef.current)?.fixedParams : undefined;
            if (p) patch[name] = fixed && name in fixed ? fixed[name] : (p.default ?? '');
        }
        const newArgs = { ...args, ...patch };
        setArgs(newArgs);
        setModes(prev => {
            const next = { ...prev };
            for (const name of names) next[name] = 'static';
            return next;
        });
        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
        if (newInvalid.size === 0) fetchPreview(selectedShape, newArgs);
    };

    /** Transform restore: one default Scale step (as applySelection seeds), plus `buffer` and the
     *  anchor triple via the helper above. */
    const restoreTransformDefaults = () => {
        const anchorNames = ['anchor_x', 'anchor_y', 'anchor_mode'].filter(n => visibleParams.some(p => p.name === n));
        const bufferNames = visibleParams.some(p => p.name === 'buffer') ? ['buffer'] : [];
        restoreParamsToDefault([...anchorNames, ...bufferNames]);
        const freshSteps = [makeDefaultStep('scale')];
        const cameraLocked = mode === 'insert' && sizeFollowsCamera
            ? computeCameraLockedScaleSteps({ ...args, transform_steps: freshSteps })
            : null;
        if (mode === 'insert' && sizeFollowsCamera) fitToScreenRef.current = true;
        if (cameraLocked) {
            // Deliberate reset: re-seed the reference from the new absolute-formula value.
            sizeLockRefPointRef.current = { zoom: useEditorStore.getState().zoom, multiplier: extractScaleMultiplier({ transform_steps: cameraLocked }) };
        }
        handleArgChange('transform_steps', cameraLocked ?? freshSteps);
    };

    const applySelection = (name: string, data: SmartShapesData = shapesData, presetArgs?: Record<string, unknown>, presetModes?: Record<string, ParamMode>) => {
        setSelectedShape(name);
        setSearch('');
        setDropdownOpen(false);
        setOffsetPickPending(null);
        // Color rule and size reference point are keyed to the previous shape; reset them.
        sizeLockRefPointRef.current = null;
        const defaults: Record<string, unknown> = {};
        for (const p of data[name] ?? [])
            defaults[p.name] = p.default ?? '';
        // Inserted as a shape, a lattice starts with a progress of 0.95 (gaps between the cells); the lattice of a pattern keeps 1.
        if (!presetArgs && mode === 'insert' && SMART_SHAPE_LATTICE_NAMES.includes(name) && 'progress' in defaults) defaults['progress'] = [0.95];
        // Fresh bare-defaults insert: overlay the args this generator was last inserted with
        // (`lastInsertArgs.ts`) per param, so new params keep their declared default.
        // `transform_steps` is excluded so an old rotation/position doesn't carry over.
        if (!presetArgs && mode === 'insert') {
            const lastUsed = getLastInsertArgs(name);
            if (lastUsed) {
                for (const key of Object.keys(defaults)) {
                    if (key !== 'transform_steps' && Object.prototype.hasOwnProperty.call(lastUsed, key)) {
                        defaults[key] = lastUsed[key];
                    }
                }
            }
        }
        // Camera-locked default sizing: only for fresh bare-defaults insert selections (never
        // override a preset's or edited shape's size). `defaults` still holds the hidden native
        // radius/scale/width+height that computeCameraLockedScaleSteps measures against.
        if (mode === 'insert' && sizeFollowsCamera) fitToScreenRef.current = true;
        if (!presetArgs && mode === 'insert' && sizeFollowsCamera) {
            const steps = computeCameraLockedScaleSteps(defaults);
            if (steps) {
                defaults.transform_steps = steps;
                sizeLockRefPointRef.current = { zoom: useEditorStore.getState().zoom, multiplier: extractScaleMultiplier(defaults) };
            }
        }
        let newArgs = presetArgs ?? defaults;
        // Existing shapes predating transform_steps: migrate legacy rotation/scale/skew args.
        if (presetArgs && !(Array.isArray(newArgs['transform_steps']) && (newArgs['transform_steps'] as unknown[]).length > 0)) {
            const migrated = migrateLegacyTransformToSteps(newArgs);
            if (migrated.length > 0) newArgs = { ...newArgs, transform_steps: migrated };
        }
        // Insert mode: an empty chain gets one default Scale step. Never in update mode, where an
        // empty chain is real information.
        if (mode === 'insert' && !(Array.isArray(newArgs['transform_steps']) && (newArgs['transform_steps'] as unknown[]).length > 0)) {
            newArgs = { ...newArgs, transform_steps: [makeDefaultStep('scale')] };
        }
        const newModes: Record<string, ParamMode> = {};
        for (const p of data[name] ?? []) {
            if (presetModes?.[p.name]) {
                newModes[p.name] = presetModes[p.name];
            } else if (isChannelBoundValue(newArgs[p.name])) {
                // Must be checked: InputWithRandom's "Chnl" pill is driven by `mode`, so a
                // channel-bound value left 'static' renders as an empty input.
                newModes[p.name] = 'channel';
            } else if (isRandomizerValue(newArgs[p.name])) {
                newModes[p.name] = 'random';
            } else if (p.type === 'Randomizer') {
                newModes[p.name] = 'random';
            } else {
                newModes[p.name] = 'static';
            }
        }
        setArgs(newArgs);
        setModes(newModes);
        const newShapeParams = (data[name] ?? []).filter(p => !isFuncRepr(p.default) && p.name !== 'plot' && p.name !== 'plot_range' && p.name !== 'return_groups');
        const newInvalid = computeInvalidParams(newShapeParams, newArgs, newModes);
        if (newInvalid.size === 0) fetchPreview(name, newArgs);
    };

    /** Select a `shapePresets.ts` preset: base generator defaults + `fixedParams`, applied via
     *  `applySelection`; differs from a raw selection only in which params render
     *  (`renderableParams` preset filter). */
    const applyShapePreset = (presetId: string, data: SmartShapesData = shapesData) => {
        const preset = getShapePreset(presetId);
        if (!preset) return;
        setActivePresetId(presetId);
        importChannels(preset.channels as Parameters<typeof importChannels>[0]); // a library shape brings the channels it uses
        const defaults: Record<string, unknown> = {};
        for (const p of data[preset.baseGeneratorName] ?? []) defaults[p.name] = p.default ?? '';
        applySelection(preset.baseGeneratorName, data, { ...defaults, ...preset.fixedParams });
    };

    /** "Generalize to X": switch to a more general preset (or finally the raw generator). The args are rewritten by
     *  the edge's converter so the shape itself does not change, even across generators. */
    const generalizeTo = (option: GeneralizationOption) => {
        const converted = option.convert(args);
        setActivePresetId(option.presetId);
        useEditorStore.getState().setSmartShapeGeneralizedTo({ presetId: option.presetId, generatorName: option.generatorName });
        if (option.generatorName === selectedShape) {
            setArgs(converted);
            const newInvalid = computeInvalidParams(visibleParams, converted, modes);
            if (newInvalid.size === 0) fetchPreview(selectedShape, converted);
            return;
        }
        const target = option.presetId ? getShapePreset(option.presetId) : undefined;
        const defaults: Record<string, unknown> = {};
        for (const p of shapesData[option.generatorName] ?? []) defaults[p.name] = p.default ?? '';
        applySelection(option.generatorName, shapesData, { ...defaults, ...(target?.fixedParams ?? {}), ...converted });
    };

    // Re-fetch when the pending color rule changes: it doesn't touch `args`, so no other
    // fetchPreview call site would pick it up.
    // A channel one of the parameters is bound to changed (a slider moved, a distribution edited): the preview shows its new value.
    const prevChannelsRef = useRef(useEditorStore.getState().channels);
    const channelRegistryForPreview = useEditorStore(s => s.channels);
    useEffect(() => {
        const before = prevChannelsRef.current;
        prevChannelsRef.current = channelRegistryForPreview;
        if (before === channelRegistryForPreview || !selectedShape) return;
        const usedChannelIds = collectChannelIds(argsRef.current);
        const changed = [...usedChannelIds].some(id => before[id] !== channelRegistryForPreview[id] && JSON.stringify(before[id]) !== JSON.stringify(channelRegistryForPreview[id]));
        if (!changed) return;
        const currentInvalid = computeInvalidParams(visibleParams, argsRef.current, modes);
        if (currentInvalid.size === 0) fetchPreview(selectedShape, argsRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to the channel registry only
    }, [channelRegistryForPreview]);

    const colorRuleFetchMountedRef = useRef(false);
    useEffect(() => {
        if (!colorRuleFetchMountedRef.current) { colorRuleFetchMountedRef.current = true; return; }
        if (!selectedShape || !currentGrouping) return;
        fetchPreview(selectedShape, args);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deliberately keyed on the rule only;
    // args/selectedShape changes already call fetchPreview from their own handlers.
    }, [pendingGroupColorRule]);

    /** Several args changed at once (a preset's derived control): one state update and one preview fetch. */
    const handleArgsPatch = (patch: Record<string, unknown>) => {
        const newArgs = { ...args, ...patch };
        setArgs(newArgs);
        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
        if (newInvalid.size === 0) fetchPreview(selectedShape, newArgs);
    };

    const handleArgChange = (key: string, val: unknown) => {
        const newArgs = { ...args, [key]: val };
        setArgs(newArgs);
        const newInvalid = computeInvalidParams(visibleParams, newArgs, modes);
        if (newInvalid.size === 0) fetchPreview(selectedShape, newArgs);
    };

    const handleModeChange = (paramName: string, newMode: ParamMode) => {
        const newModes = { ...modes, [paramName]: newMode };
        setModes(prev => ({ ...prev, [paramName]: newMode }));
        if (newMode === 'random') {
            if (!isRandomizerValue(args[paramName])) {
                const allTypes = Object.keys(randomizersData);
                if (allTypes.length > 0) {
                    const paramDef = shapeParams.find(p => p.name === paramName);
                    const typeName = pickBestRandomizer(paramDef, allTypes);
                    const init: RandomizerValue = { __type__: typeName };
                    const defSize = computeDefaultSize(paramName, paramDef);
                    for (const p of randomizersData[typeName] ?? []) {
                        if (p.name === 'size') {
                            init[p.name] = defSize;
                        } else if (p.name === 'choices' && (paramDef?.element_options?.length ?? 0) > 0) {
                            init[p.name] = paramDef!.element_options;
                        } else if ((p.name === 'n' || p.name === 'n_steps') && paramDef?.type === 'list' && Array.isArray(paramDef.default)) {
                            init[p.name] = (paramDef.default as unknown[]).length;
                        } else {
                            init[p.name] = p.default ?? null;
                        }
                    }
                    handleArgChange(paramName, init);
                }
            }
        } else if (newMode === 'static') {
            const paramDef = shapeParams.find(p => p.name === paramName);
            handleArgChange(paramName, paramDef?.default ?? '');
        } else if (newMode === 'reactive' || newMode === 'calc') {
            // No arg change — check validity with updated modes and fetch if valid
            const newInvalid = computeInvalidParams(visibleParams, args, newModes);
            if (newInvalid.size === 0) fetchPreview(selectedShape, args);
        }
    };

    const allShapeNames = Object.keys(shapesData);
    const filteredShapeNames = search
        ? allShapeNames.filter(n => shapeLabel(n).toLowerCase().includes(search.toLowerCase()))
        : allShapeNames;

    const [favorites, setFavorites] = useState<Set<string>>(() => getSmartShapeFavorites());
    const toggleFavorite = (name: string, e: { stopPropagation: () => void }) => {
        e.stopPropagation();
        setFavorites(new Set(toggleSmartShapeFavorite(name)));
    };

    const [collapsed, setCollapsed] = useState(false);
    const [transformExpanded, setTransformExpanded] = useState(false);
    // Open accordion section names; only "Base Properties" starts open.
    const [openSections, setOpenSections] = useState<Set<string>>(() => new Set(['Base Properties']));
    const toggleSection = (name: string) => setOpenSections(prev => {
        const next = new Set(prev);
        if (next.has(name)) next.delete(name); else next.add(name);
        return next;
    });
    const [instanceName, setInstanceName] = useState('');
    // Off by default (single combined path).
    const [keepPartsSeparate, setKeepPartsSeparate] = useState(false);
    // Save to library (global): the current settings and the channels they use, as a named shape of this generator.
    useLibraryStore(s => s.items); // re-render when the user's shapes change (the shape list above reads them)
    const [libraryDialogOpen, setLibraryDialogOpen] = useState(false);
    // Save to library: which parameters are exposed as inputs of the saved shape, and which of its manual channels are local to it.
    const [saveExposed, setSaveExposed] = useState<Set<string>>(new Set());
    const [saveLocal, setSaveLocal] = useState<Set<string>>(new Set());
    useEffect(() => {
        if (!libraryDialogOpen) return;
        const channelsNow = useEditorStore.getState().channels;
        // Starting point: what the shape exposes now (the parameters of its preset) plus every parameter bound to a channel; manual channels start local.
        setSaveExposed(new Set([...channelBoundParamNames(args), ...(activePreset ? activePreset.exposedParams : [])]));
        setSaveLocal(new Set(Object.values(args).flatMap(v => manualChannelIdsOf(v, channelsNow))));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seeded when the dialog opens
    }, [libraryDialogOpen]);
    // Edit Shape: keep the shape linked to its parameters (off: it becomes a plain polygon), and whether the result is inserted as a copy
    // instead of changing the original.
    const [editKeepLink, setEditKeepLink] = useState(true);
    const [editAsCopy, setEditAsCopy] = useState(false);
    const shapeParams = selectedShape ? (shapesData[selectedShape] ?? EMPTY_PARAMS) : EMPTY_PARAMS;
    // Must stay memoized: a fresh array each render feeds presentOffsetTriples -> offsetMarkers ->
    // onOffsetMarkersChange -> parent setState, a "Maximum update depth exceeded" loop.
    // Parameters tagged `AppliesWhen` (a family/mode switch's per-choice parameters) only show for their choice. The
    // key keeps the memo stable: it changes only when the set of shown parameters does.
    const appliesKey = shapeParams.map(p => appliesWhenHolds(p, shapeParams, args) ? '1' : '0').join('');
    const visibleParams = useMemo(
        () => shapeParams.filter(p => {
            if (isFuncRepr(p.default) || p.name === 'plot' || p.name === 'plot_range' || p.name === 'return_groups' || p.name.startsWith('place_')) return false;
            return appliesWhenHolds(p, shapeParams, args);
        }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [shapeParams, appliesKey]
    );
    const presentOffsetTriples = useMemo(
        () => OFFSET_TRIPLES.filter(t => visibleParams.some(p => p.name === `${t.key}_x`) && visibleParams.some(p => p.name === `${t.key}_y`)),
        [visibleParams]
    );
    const offsetTripleParamNames = new Set(presentOffsetTriples.flatMap(t => [`${t.key}_x`, `${t.key}_y`]));
    const presentAxisPairs = useMemo(
        () => AXIS_PAIRS.filter(a => visibleParams.some(p => p.name === `${a.key}_x`) && visibleParams.some(p => p.name === `${a.key}_y`)),
        [visibleParams]
    );
    const axisPairParamNames = new Set(presentAxisPairs.flatMap(a => [`${a.key}_x`, `${a.key}_y`, `${a.key}_origin`]));
    const hasRotationOrigin = visibleParams.some(p => p.name === 'rotation_origin');
    // apply_geom_transforms-injected affine params live in the Transform section, not the main list.
    const TRANSFORM_SOLO_NAMES = new Set(['rotation', 'buffer', 'rotation_origin', 'transform_steps']);
    const hasAnchorPair = presentOffsetTriples.some(t => t.key === 'anchor');
    const hasTransformSection = visibleParams.some(p => TRANSFORM_SOLO_NAMES.has(p.name)) || presentAxisPairs.length > 0 || hasAnchorPair;
    // Rings/Cuts sit behind bool toggles: auto-ON when the value differs from the schema default
    // (so editing a configured shape doesn't hide it). Off resets to `[]` (truly no effect); on
    // seeds a Seq chip. `clip` is excluded from Base Properties here but rendered as an
    // always-visible row in the Rings section.
    const RING_GATED_NAMES = new Set(['rings', 'clip', 'ring_keep_first']);
    const CUT_GATED_NAMES = new Set(['cuts', 'cut_angles', 'cut_axis', 'keep_first']);
    // Advanced = rarely-tweaked n_segments/keep_nth/center_sector; Randomness = seed, wiggles,
    // avoid_touch.
    const ADVANCED_NAMES = new Set(['n_segments', 'keep_nth', 'center_sector', 'flat_ends']);
    const RANDOMNESS_NAMES = new Set(['seed', 'edge_wiggle', 'ring_wiggle', 'cut_wiggle', 'avoid_touch']);
    const hasRingsParam = visibleParams.some(p => p.name === 'rings');
    const hasCutsParam = visibleParams.some(p => p.name === 'cuts');
    const ringsDefault = visibleParams.find(p => p.name === 'rings')?.default;
    const cutsDefault = visibleParams.find(p => p.name === 'cuts')?.default;
    const [ringsEnabled, setRingsEnabled] = useState(false);
    const [cutsEnabled, setCutsEnabled] = useState(false);
    useEffect(() => {
        if (!hasRingsParam) return;
        setRingsEnabled(JSON.stringify(args['rings']) !== JSON.stringify(ringsDefault));
        // eslint-disable-next-line react-hooks/exhaustive-deps -- re-init only on shape change,
        // not on every edit to rings.
    }, [selectedShape]);
    useEffect(() => {
        if (!hasCutsParam) return;
        setCutsEnabled(JSON.stringify(args['cuts']) !== JSON.stringify(cutsDefault));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedShape]);
    const SEQ_0_1_5: import('../../../parameterHelpers').SeqItem = { __seq__: true, start: 0, stop: 1, num: 5 };
    const SEQ_0_1_6: import('../../../parameterHelpers').SeqItem = { __seq__: true, start: 0, stop: 1, num: 6 };
    // A Seq chip must be a list ELEMENT (expanded by prepareArgsForApi); a bare SeqItem value
    // reaches the backend as an unexpanded dict and 500s in circle_sectors.py.
    const toggleRings = (on: boolean) => {
        setRingsEnabled(on);
        handleArgChange('rings', on ? [SEQ_0_1_5] : []);
    };
    const toggleCuts = (on: boolean) => {
        setCutsEnabled(on);
        handleArgChange('cuts', on ? [SEQ_0_1_6] : []);
    };

    // Rings/Cuts gated params and `meld` render in their own sections, not the flat list.
    const meldParam = visibleParams.find(p => p.name === 'meld');
    // Color section is always available: getEffectiveGrouping falls back to the implicit single
    // group for ungrouped shapes (see types.ts).
    const hasColorSection = true;
    const effectiveGrouping = getEffectiveGrouping(currentGrouping);
    // Native size params are hidden: sizing is only the Transform chain's Scale step. `width` is
    // hidden only when paired with `height` (Arrow/Chevron); Circle Rays' `width` (per-ray
    // thickness) must stay visible.
    const hasHeightParam = visibleParams.some(p => p.name === 'height');
    const isHiddenSizeParam = (name: string) =>
        name === 'radius' || name === 'scale' || ((name === 'width' || name === 'height') && hasHeightParam);
    const baseRenderableParams = visibleParams.filter(p =>
        !offsetTripleParamNames.has(p.name) && !axisPairParamNames.has(p.name) && !TRANSFORM_SOLO_NAMES.has(p.name)
        && !RING_GATED_NAMES.has(p.name)
        && !CUT_GATED_NAMES.has(p.name)
        && !RANDOMNESS_NAMES.has(p.name)
        && p.name !== 'meld'
        && !isHiddenSizeParam(p.name)
        // Rendered inline inside the anchor offset-triple's input group instead.
        && p.name !== 'anchor_mode'
    );
    // An active preset restricts the generic list to its `exposedParams`; `fixedParams` stay in
    // `args` with no input row. Params pulled into their own sections are unaffected.
    const activePreset = activePresetId ? getShapePreset(activePresetId) : undefined;
    const categoryFilter = (list: ParamInfo[]) =>
        activePreset ? list.filter(p => activePreset.exposedParams.includes(p.name)) : list;
    const advancedParams = categoryFilter(baseRenderableParams.filter(p => ADVANCED_NAMES.has(p.name)));
    const renderableParams = categoryFilter(baseRenderableParams.filter(p => !ADVANCED_NAMES.has(p.name)));
    const RANDOMNESS_ORDER = ['seed', 'edge_wiggle', 'ring_wiggle', 'cut_wiggle', 'avoid_touch'];
    const randomnessParams = categoryFilter(
        RANDOMNESS_ORDER.map(name => visibleParams.find(p => p.name === name)).filter((p): p is ParamInfo => p !== undefined)
    );
    // Randomness is greyed out (opacity only; inputs stay interactive) unless rings or cuts is
    // configured in the live args.
    const ringsConfigured = hasRingsParam && JSON.stringify(args['rings']) !== JSON.stringify(ringsDefault);
    const cutsConfigured = hasCutsParam && JSON.stringify(args['cuts']) !== JSON.stringify(cutsDefault);
    // Only ring_wiggle/cut_wiggle need rings/cuts, so greying is per wiggle row (`isWiggle` below).
    const ringWiggleTooltip = ringsConfigured ? undefined : 'Add Rings first';
    const cutWiggleTooltip = cutsConfigured ? undefined : 'Add Cuts first';
    // One param row, shared by the main list and the Rings/Cuts sections.
    // Striped shapes: the connected side pairs (a < b, in the order the backend uses them) and whether stripes are synced.
    const stripeNum = (name: string, fallback: number) => { const v = Number(args[name] ?? shapeParams.find(q => q.name === name)?.default ?? fallback); return Number.isFinite(v) ? v : fallback; };
    const stripeListArg = (name: string): unknown[] => { const v = args[name] ?? shapeParams.find(q => q.name === name)?.default; return Array.isArray(v) ? v : []; };
    const stripeSyncOff = (args['sync_stripes'] ?? shapeParams.find(q => q.name === 'sync_stripes')?.default) === false;
    const stripePairs = (): [number, number][] => {
        const pairs: [number, number][] = [];
        const add = (x: number, y: number) => { const k: [number, number] = [Math.min(x, y), Math.max(x, y)]; if (x !== y && !pairs.some(q => q[0] === k[0] && q[1] === k[1])) pairs.push(k); };
        const n = Math.max(3, Math.floor(stripeNum('n', 5)));
        stripeListArg('connections').forEach(c => { const m = String(c).match(/^\s*(\d+)\s*[-,]\s*(\d+)\s*$/); if (m) add(Number(m[1]) % n, Number(m[2]) % n); });
        return pairs;
    };
    const renderParamRow = (p0: ParamInfo, derived?: PresetDerivedParam) => {
        // A derived control is a stand-in for the generator's own args: shown as a plain float, read from and
        // written back to those args (see PresetDerivedParam).
        const p: ParamInfo = derived ? {
            name: derived.name, type: 'float', default: derived.default, has_default: true, description: derived.description,
            constraints: [derived.exclusiveMin ? { gt: derived.min } : { ge: derived.min }, ...(derived.max !== undefined ? [{ le: derived.max }] : [])],
            open_upper: derived.max === undefined,
        } : p0;
        const argValue = derived ? (derived.fromArgs(args) ?? derived.default) : args[p.name];
        const setArg = (v: unknown) => (derived ? handleArgsPatch(derived.toArgs(v as number, args)) : handleArgChange(p.name, v));
        const mode = modes[p.name] ?? 'static';
        const isWiggle = p.name === 'edge_wiggle' || p.name === 'ring_wiggle' || p.name === 'cut_wiggle';
        if (isWiggle) {
            const wiggleGreyedTooltip = p.name === 'ring_wiggle' ? ringWiggleTooltip
                : p.name === 'cut_wiggle' ? cutWiggleTooltip
                : undefined;
            return (
                <GlassParamRow key={p.name} bare>
                    {renderInput(p.name, p, argValue, setArg, mode, m => handleModeChange(p.name, m), randomizersData, wiggleDefaults, shapeLabel(selectedShape), imageLayers, shapeLayers, wiggleGreyedTooltip)}
                </GlassParamRow>
            );
        }
        // Striped polygons without sync: the main positions/widths belong to the first connection, the others get a block each.
        if (p.name === 'pair_settings') {
            const pairs = stripePairs();
            return <PairSettingsEditor key={p.name} pairs={pairs.slice(1)} value={argValue} onChange={setArg} randomizersData={randomizersData} moduleName={shapeLabel(selectedShape)}
                shared={{ positions: stripeListArg('positions'), widths: stripeListArg('widths'), positionsB: stripeListArg('positions_b'), widthsB: stripeListArg('widths_b') }} />;
        }
        if ((p.name === 'positions' || p.name === 'widths') && stripeSyncOff && stripePairs().length > 0) {
            const [a, b] = stripePairs()[0];
            const row = (
                <ParamRow key={p.name} param={p} value={argValue} onChange={setArg} mode={mode} onModeChange={m => handleModeChange(p.name, m)}
                    randomizersData={randomizersData} wiggleDefaults={wiggleDefaults} moduleName={shapeLabel(selectedShape)} imageLayers={imageLayers} shapeLayers={shapeLayers} invalid={invalidParams.has(p.name)} />
            );
            return p.name === 'positions'
                ? <Fragment key={p.name}><div style={{ fontSize: '0.74rem', fontWeight: 600, padding: '4px 6px 0' }}>First connection (sides {a} ↔ {b})</div>{row}</Fragment>
                : row;
        }
        // Striped polygons: pick the side pairs instead of typing them.
        if (p.name === 'connections' && mode === 'static') {
            const nParam = visibleParams.find(q => q.name === 'n');
            const nRaw = Number(args['n'] ?? nParam?.default ?? 4);
            return (
                <SideConnectionsEditor key={p.name} param={p} kind={activePreset?.restrictsUi ? 'opposite' : 'pairs'}
                    n={Number.isFinite(nRaw) ? Math.max(3, Math.floor(nRaw)) : 4} value={argValue} onChange={setArg} />
            );
        }
        // A static bool's switch carries its own label, so skip the label column. Not when
        // channel-bound: the "Chnl" pill has no text and the name would vanish.
        if (p.type === 'bool' && mode === 'static') {
            return (
                <GlassParamRow key={p.name} bare>
                    {renderInput(p.name, p, argValue, setArg, mode, m => handleModeChange(p.name, m), randomizersData, wiggleDefaults, shapeLabel(selectedShape), imageLayers, shapeLayers)}
                </GlassParamRow>
            );
        }
        return (
            <ParamRow key={p.name} param={p} value={argValue} onChange={setArg} mode={mode} onModeChange={m => handleModeChange(p.name, m)}
                randomizersData={randomizersData} wiggleDefaults={wiggleDefaults} moduleName={shapeLabel(selectedShape)} imageLayers={imageLayers} shapeLayers={shapeLayers}
                invalid={invalidParams.has(p.name)}
                trailing={p.name === 'rotation' && hasRotationOrigin ? renderOriginSelect('rotation_origin') : undefined} />
        );
    };
    const ringGatedParams = ['rings', 'ring_keep_first']
        .map(name => visibleParams.find(p => p.name === name)).filter((p): p is ParamInfo => p !== undefined);
    const cutGatedParams = ['cuts', 'cut_angles', 'cut_axis', 'keep_first']
        .map(name => visibleParams.find(p => p.name === name)).filter((p): p is ParamInfo => p !== undefined);
    const clipParam = visibleParams.find(p => p.name === 'clip');
    const ORIGIN_OPTIONS = ['center', 'centroid', 'custom'] as const;
    const renderOriginSelect = (key: string) => {
        const raw = args[key];
        const isCustom = Array.isArray(raw) && raw.length === 2;
        const custom: [unknown, unknown] = isCustom ? raw as [unknown, unknown] : [0, 0];
        return (
            <span className="d-flex align-items-center gap-1">
                <select
                    value={isCustom ? 'custom' : (raw as string) ?? 'center'}
                    onChange={e => handleArgChange(key, e.target.value === 'custom' ? [0, 0] : e.target.value)}
                    style={{ fontSize: '0.68rem', padding: '1px 3px', border: '1px solid #ced4da', borderRadius: '3px', flexShrink: 0 }}
                    title="Pivot point"
                >
                    {ORIGIN_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                </select>
                {isCustom && (
                    <>
                        <DynamicNumberInput value={custom[0]} onChange={v => handleArgChange(key, [v, custom[1]])} title="Pivot x" paramName={`${key}_x`} />
                        <DynamicNumberInput value={custom[1]} onChange={v => handleArgChange(key, [custom[0], v])} title="Pivot y" paramName={`${key}_y`} />
                        {onStartAnchorPick && (
                            <button
                                onClick={() => {
                                    if (offsetPickPending === key) {
                                        onCancelAnchorPick?.();
                                        setOffsetPickPending(null);
                                        return;
                                    }
                                    setOffsetPickPending(key);
                                    onStartAnchorPick((clickX, clickY) => {
                                        setOffsetPickPending(null);
                                        // Origin tuples are anchor-relative in generation space, like the
                                        // offset triples below. The click is in translated canvas space
                                        // while anchorAbsX/Y are raw, so subtract positionOffset first.
                                        const x = clickX - (positionOffset?.x ?? 0), y = clickY - (positionOffset?.y ?? 0);
                                        const anchorAbsX = (typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0) * rOuter;
                                        const anchorAbsY = (typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0) * rOuter;
                                        handleArgChange(key, [x - anchorAbsX, y - anchorAbsY]);
                                    });
                                }}
                                style={{
                                    fontSize: '0.68rem', padding: '1px 4px', border: '1px solid #dee2e6',
                                    borderRadius: '3px', cursor: 'pointer', background: 'white', lineHeight: '1.2',
                                    color: offsetPickPending === key ? '#0d6efd' : '#888',
                                }}
                                title={offsetPickPending === key ? 'Click on the canvas, or click again to cancel' : 'Click a point on the canvas'}>
                                ⊕
                            </button>
                        )}
                    </>
                )}
            </span>
        );
    };
    // Shared row for anchor / vanishing_point / concentric_offset, which render in different sections.
    const renderOffsetTriple = (triple: typeof OFFSET_TRIPLES[number]) => {
        const xKey = `${triple.key}_x`, yKey = `${triple.key}_y`;
        // A dynamic (channel-bound) axis counts as 0 for the plain-number logic below (reset, picking, markers).
        const rawX = args[xKey], rawY = args[yKey];
        const ox = typeof rawX === 'number' ? rawX : 0;
        const oy = typeof rawY === 'number' ? rawY : 0;
        const isDefault = ox === 0 && oy === 0 && !isChannelBoundValue(rawX) && !isChannelBoundValue(rawY);
        // Vanishing point and concentric offset take Dynamic values per axis (the anchor stays a plain offset).
        const dynamicAxis = triple.key !== 'anchor';
        const axisInput = (axis: 'x' | 'y') => {
            const key = axis === 'x' ? xKey : yKey;
            const raw = axis === 'x' ? rawX : rawY;
            const num = axis === 'x' ? ox : oy;
            const input = (
                <GlassInput size="sm" type="number" step="any" value={num}
                    onChange={e => { const v = parseFloat(e.target.value) || 0; if (axis === 'x') handleOffsetChange(v, oy); else handleOffsetChange(ox, v); }}
                    style={{ fontFamily: 'monospace', fontSize: '0.75rem', width: '5.5rem', flex: '0 0 5.5rem' }} placeholder={axis} />
            );
            if (!dynamicAxis) return input;
            return (
                <div style={{ flex: '0 0 5.5rem', width: '5.5rem' }}>
                    <InputWithRandom paramKey={key} param={{ name: key, type: 'float', default: 0 }} value={raw ?? 0}
                        onChange={v => handleArgChange(key, v)} mode={isChannelBoundValue(raw) ? 'channel' : 'static'}
                        onModeChange={() => handleArgChange(key, 0)} randomizersData={randomizersData} moduleName={shapeLabel(selectedShape)}>
                        {input}
                    </InputWithRandom>
                </div>
            );
        };
        const handleOffsetChange = (x: number, y: number) => updateOffsetFactor(triple.key, x, y);
        const smallBtn = {
            fontSize: '0.7rem', padding: '1px 7px', border: '1px solid #dee2e6' as string,
            borderRadius: '3px', cursor: 'pointer' as const, background: 'white',
            lineHeight: '1.4', whiteSpace: 'nowrap' as const,
        };
        const picking = offsetPickPending === triple.key;
        return (
            <GlassParamRow key={triple.key} align="start">
                <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                    <TooltipLabel text={triple.label.toLowerCase()} description={triple.hint} />
                    <GlassBadge style={{ fontSize: '0.6rem', marginTop: '3px', display: 'inline-block' }}>x, y</GlassBadge>
                    {triple.key === 'anchor' && (() => {
                        const anchorModeParam = visibleParams.find(p => p.name === 'anchor_mode');
                        const anchorModeOptions = anchorModeParam?.element_options as string[] | undefined;
                        if (!anchorModeOptions?.length) return null;
                        return (
                            <select
                                value={(args['anchor_mode'] as string) ?? anchorModeOptions[0]}
                                onChange={e => handleArgChange('anchor_mode', e.target.value)}
                                title="Reference point anchor_x/anchor_y offset from"
                                style={{ display: 'block', marginTop: '3px', fontSize: '0.62rem', padding: '1px 2px', border: '1px solid #ced4da', borderRadius: '3px', maxWidth: '100%' }}
                            >
                                {anchorModeOptions.map(o => <option key={o} value={o}>{o.replace(/_/g, ' ')}</option>)}
                            </select>
                        );
                    })()}
                </div>
                <div className="flex-grow-1">
                    <div className="d-flex gap-1 align-items-center flex-wrap">
                        {axisInput('x')}
                        {axisInput('y')}
                        {!isDefault && (
                            <button onClick={() => handleOffsetChange(0, 0)} style={{ ...smallBtn, color: 'rgba(0,0,0,0.47)' }} title="Reset">
                                ↺
                            </button>
                        )}
                        {onStartAnchorPick && (
                            <button
                                onClick={() => {
                                    if (picking) {
                                        onCancelAnchorPick?.();
                                        setOffsetPickPending(null);
                                        return;
                                    }
                                    setOffsetPickPending(triple.key);
                                    onStartAnchorPick((clickX, clickY) => {
                                        setOffsetPickPending(null);
                                        // vanishing_point/concentric_offset are anchor-relative (backend:
                                        // vp*radius + anchor_x*radius) but the click is absolute, so
                                        // subtract the anchor's position (not for the anchor triple,
                                        // which defines the origin). Also subtract positionOffset: the
                                        // click is in translated canvas space, anchorAbsX/Y are raw.
                                        const x = clickX - (positionOffset?.x ?? 0), y = clickY - (positionOffset?.y ?? 0);
                                        const anchorAbsX = (typeof args['anchor_x'] === 'number' ? args['anchor_x'] as number : 0) * rOuter;
                                        const anchorAbsY = (typeof args['anchor_y'] === 'number' ? args['anchor_y'] as number : 0) * rOuter;
                                        const [relX, relY] = triple.key === 'anchor'
                                            ? [x, y]
                                            : [x - anchorAbsX, y - anchorAbsY];
                                        handleOffsetChange(relX / rOuter, relY / rOuter);
                                    });
                                }}
                                style={{
                                    ...smallBtn,
                                    background: picking ? '#dbeafe' : 'white',
                                    borderColor: picking ? '#3b82f6' : '#dee2e6',
                                    color: picking ? '#1d4ed8' : '#555',
                                }}
                                title={picking ? 'Click on the canvas, or click again to cancel' : 'Click on the canvas to set this offset'}>
                                {picking ? '⊕ picking…' : '⊕ Pick'}
                            </button>
                        )}
                    </div>
                </div>
            </GlassParamRow>
        );
    };
    const hasRandomParams = Object.values(modes).some(m => m === 'random');
    const invalidParams = computeInvalidParams(visibleParams, args, modes);
    const isFormValid = invalidParams.size === 0;

    // Section "non-default" badge: deep-equal against the declared default (not isDictNonEmpty --
    // wiggle defaults are non-empty dicts). Both sides go through `?? ''` because
    // applySelection/restoreParamsToDefault write `p.default ?? ''` into args, so a nullable
    // param's `''` would otherwise never equal its `null` default.
    const isParamNonDefault = (p: ParamInfo): boolean => {
        const cur = args[p.name];
        if (cur === undefined) return false;
        // A preset's baked-in value is that preset's "default" (e.g. Plus's flat_ends = true).
        const def = activePreset && p.name in activePreset.fixedParams ? activePreset.fixedParams[p.name] : p.default;
        return JSON.stringify(cur ?? '') !== JSON.stringify(def ?? '');
    };
    const anyParamNonDefault = (params: ParamInfo[]) => params.some(isParamNonDefault);
    const tripleNonDefault = (key: string): boolean => {
        const x = args[`${key}_x`], y = args[`${key}_y`];
        return (typeof x === 'number' && x !== 0) || (typeof y === 'number' && y !== 0);
    };
    const axisPairNonDefault = (key: string): boolean => {
        const xInfo = visibleParams.find(p => p.name === `${key}_x`);
        const yInfo = visibleParams.find(p => p.name === `${key}_y`);
        return (xInfo ? isParamNonDefault(xInfo) : false) || (yInfo ? isParamNonDefault(yInfo) : false);
    };

    // A section renders only if it has an applicable param for this shape.
    const derivedParams = activePreset?.derivedParams ?? [];
    const hasBaseSection = renderableParams.length > 0 || derivedParams.length > 0;
    // A preset only shows what it exposes: sections whose parameters it doesn't expose are left out entirely
    // (Square/Circle expose next to nothing, so only Transform and Color remain).
    const hasAdvancedSection = activePreset
        ? advancedParams.length > 0
        : (advancedParams.length > 0 || !!meldParam || presentOffsetTriples.some(t => t.key === 'vanishing_point'));
    // Presets whose rings or cuts are always on (Rings, Circle Segments) show the list inputs without the enable switch.
    const ringsForced = !!activePreset?.forcedOn?.includes('rings');
    const cutsForced = !!activePreset?.forcedOn?.includes('cuts');
    useEffect(() => {
        if (ringsForced) setRingsEnabled(true);
        if (cutsForced) setCutsEnabled(true);
    }, [ringsForced, cutsForced, selectedShape, activePresetId]);
    const hasRingsSection = hasRingsParam && (!activePreset || activePreset.exposedParams.includes('rings'));
    const hasCutsSection = hasCutsParam && (!activePreset || activePreset.exposedParams.includes('cuts'));
    const hasRandomnessSection = randomnessParams.length > 0;

    const baseSectionNonDefault = anyParamNonDefault(renderableParams)
        || derivedParams.some(d => { const v = d.fromArgs(args); return v !== undefined && Math.abs(v - d.default) > 1e-9; });
    const advancedSectionNonDefault = anyParamNonDefault(advancedParams)
        || (!!meldParam && isParamNonDefault(meldParam))
        || tripleNonDefault('vanishing_point');
    const transformSectionNonDefault = (visibleParams.find(p => p.name === 'rotation') ? isParamNonDefault(visibleParams.find(p => p.name === 'rotation')!) : false)
        || (visibleParams.find(p => p.name === 'buffer') ? isParamNonDefault(visibleParams.find(p => p.name === 'buffer')!) : false)
        || presentAxisPairs.some(pair => axisPairNonDefault(pair.key))
        || tripleNonDefault('anchor');
    const ringsSectionNonDefault = ringsConfigured || tripleNonDefault('concentric_offset') || (!!clipParam && isParamNonDefault(clipParam));
    const cutsSectionNonDefault = cutsConfigured || anyParamNonDefault(cutGatedParams.filter(p => p.name !== 'cuts'));
    const randomnessSectionNonDefault = anyParamNonDefault(randomnessParams);

    const placementEnabled = mode === 'insert' && shapeParams.some(p => p.name === 'place_x') && typeof args['image_layer'] === 'string' && args['image_layer'] !== '';
    placementEnabledRef.current = placementEnabled;
    placementApiRef.current = useShapePlacement({
        enabled: placementEnabled, getInsertCenter, ghostAnchorOffsetRef,
        refetch: () => fetchPreview(selectedShapeRef.current, argsRef.current),
    });

    // The on-canvas handles (offset points, ring / cut handles, add buttons, the preview's box): see useSmartShapeMarkers.ts
    const { cutMarkers, offsetMarkers, rOuter, rTrue, totalVertexCount, updateOffsetFactor } = useSmartShapeMarkers({
        args, argsRef, currentPolygons, cutBbox, cutCenter, cutChords, cutTransform, cutsEnabled, fetchPreview, ghostAnchorOffsetRef, hasCutsParam, insertMethod, markerCallbacksRef, mode, modes, onAddMarkersChange, onAnchorManuallyDragged, onCutMarkersChange, onOffsetMarkersChange, onRingMarkersChange, onShapeBoxChange, polygonsAnchorRef, positionOffset, presentOffsetTriples, ringsEnabled, selectedShapeRef, setArgs, shapeParams, showMarkers, visibleParams,
    });


    const finalizeEdit = (polygons: number[][][][], usedArgs: Record<string, unknown>) => {
        if (editKeepLink) onInsert(polygons, '', false, selectedShape, usedArgs, keepPartsSeparate, currentGrouping, flattenPendingRule(currentGrouping), pendingResolvedColors, activePresetId, editAsCopy);
        else onInsert(polygons, '', true, undefined, undefined, keepPartsSeparate, undefined, undefined, undefined, undefined, editAsCopy);
    };

    /** Hands the polygons over as a smart shape, or as a plain polygon while `insertAsDumb` is on. */
    const emitInsert = (polygons: number[][][][], label: string, usedArgsIn: Record<string, unknown>) => {
        // Every inserted shape gets its own copy of the local channels it uses (set in its own form).
        const localized = localizeChannels(usedArgsIn);
        // The shape keeps the seed its preview was drawn with (when the user set none), so regenerating it later (a channel changed, Edit) gives the same shape.
        const unseeded = localized['seed'] === null || localized['seed'] === undefined || localized['seed'] === '';
        const seeded = mode === 'insert' && unseeded && shapesData[selectedShape]?.some(p => p.name === 'seed') ? { ...localized, seed: previewSeedRef.current } : localized;
        // ...and where its preview lay, so it reads the image there and notices when it is moved (useImageFollowRefresh)
        const usedArgs = placementEnabledRef.current && placementApiRef.current.lastSent.current ? { ...seeded, ...placementApiRef.current.lastSent.current } : seeded;
        if (insertAsDumb) onInsert(polygons, toDumbLabel(label), true, undefined, undefined, keepPartsSeparate);
        else onInsert(polygons, label, false, selectedShape, usedArgs, keepPartsSeparate, currentGrouping, flattenPendingRule(currentGrouping), pendingResolvedColors, activePresetId);
    };

    /** Insert funnels through here. Size-follow tracking is local and its `args` commit
     *  debounced, so `args.transform_steps` and `currentPolygons` can lag. This flushes the true
     *  multiplier (from `sizeLockRefPointRef` + live zoom) into `args`, cancelling the pending
     *  timer, then fetches once only if it differs from the last backend result; otherwise
     *  inserts `currentPolygons` immediately. */
    const resolveAndInsert = (insertPolygons: (polygons: number[][][][]) => void) => {
        const doInsert = (polygons: number[][][][]) => {
            insertPolygons(polygons);
            if (mode === 'insert' && selectedShape) {
                advancePreviewSeed();
                fetchPreview(selectedShape, argsRef.current);
            }
        };
        if (sizeCommitTimerRef.current) { clearTimeout(sizeCommitTimerRef.current); sizeCommitTimerRef.current = null; }
        const ref = sizeLockRefPointRef.current;
        const trueMultiplier = (mode === 'insert' && sizeFollowsCamera && ref)
            ? ref.multiplier * (ref.zoom / liveZoom)
            : extractScaleMultiplier(args);
        let effectiveArgs = args;
        if (trueMultiplier !== extractScaleMultiplier(args)) {
            const existingSteps = Array.isArray(args.transform_steps) ? args.transform_steps as TransformStep[] : [];
            const first = existingSteps[0];
            const newFirst: TransformStep = first?.type === 'scale'
                ? { ...first, scale_x: trueMultiplier, scale_y: trueMultiplier }
                : { type: 'scale', scale_x: trueMultiplier, scale_y: trueMultiplier, lock_proportions: true, pivot: 'center' };
            effectiveArgs = { ...args, transform_steps: [newFirst, ...existingSteps.slice(first?.type === 'scale' ? 1 : 0)] };
            setArgs(effectiveArgs);
        }
        const drifted = trueMultiplier !== (lastFetchedScaleRef.current || 1);
        if (drifted && selectedShape) {
            fetchPreview(selectedShape, effectiveArgs, doInsert);
        } else {
            doInsert(currentPolygons);
        }
    };

    // Same insert as the Insert button, callable from the canvas (Stamp click / Draw release). Reassigned every
    // render so it never closes over stale args.
    useEffect(() => {
        if (!insertApiRef) return;
        insertApiRef.current = (box) => {
            if (mode !== 'insert' || !selectedShape || currentPolygons.length === 0 || !isFormValid) return;
            const label = instanceName || selectedShape;
            persistLastInsertArgs(selectedShape, args);
            const finish = () => setInstanceName(nextShapeLabel(nameBase(), [...existingLabels, label]));
            if (!box) {
                resolveAndInsert(polygons => emitInsert(polygons, label, args));
                finish();
                return;
            }
            // Draw: regenerate once at the final box size and position, with a one-off Scale step composed onto
            // the existing first one (the preview shown while dragging was only rescaled, not recalculated), so
            // reactive inputs resolve against the final place. The ghost is restored to the unscaled preview after.
            const steps = Array.isArray(args.transform_steps) ? [...(args.transform_steps as TransformStep[])] : [];
            const first = steps[0]?.type === 'scale' ? steps[0] : null;
            const drawStep: TransformStep = {
                ...(first ?? { type: 'scale', pivot: 'center' }),
                type: 'scale',
                scale_x: ((first?.scale_x as number | undefined) ?? 1) * box.fx,
                scale_y: ((first?.scale_y as number | undefined) ?? 1) * box.fy,
                lock_proportions: Math.abs(box.fx - box.fy) < 1e-9,  // equal and same sign; a mirrored axis is unlocked
            } as TransformStep;
            const drawArgs = { ...args, transform_steps: [drawStep, ...steps.slice(first ? 1 : 0)] };
            // The preview on the canvas stays as it is while that request runs (its result must not replace it), and the promise tells the gesture when the
            // real shape is in, so there is no gap with neither of them (see useShapeInsertGestures).
            suppressGhostUpdateRef.current = true;
            window.setTimeout(() => { suppressGhostUpdateRef.current = false; }, 7000); // a failed or superseded request must not freeze the preview
            const inserted = new Promise<void>(resolve => {
                fetchPreview(selectedShape, drawArgs, polygons => {
                    emitInsert(polygons, label, drawArgs);
                    suppressGhostUpdateRef.current = false;
                    advancePreviewSeed();
                    fetchPreview(selectedShape, args);
                    resolve();
                });
            });
            finish();
            return inserted;
        };
        return () => { if (insertApiRef) insertApiRef.current = null; };
    });

    return (
        <ReactiveLayersContext.Provider value={{ imageLayers, shapeLayers }}>
        <div className="border-bottom" style={{ fontSize: '0.8rem' }}>
            {/* Header */}
            {isLoading && (
                <div className="d-flex align-items-center gap-1 mb-2">
                    <GlassSpinner style={{ width: '0.75rem', height: '0.75rem' }} />
                </div>
            )}

            {/* Shape / preset selector */}
            {!collapsed && !hideShapeSelector && <div ref={containerRef} className="position-relative mb-2">
                <GlassInput size="sm" placeholder="Search shapes or presets…"
                    value={dropdownOpen ? search : (activePreset ? activePreset.label : shapeLabel(selectedShape))}
                    onFocus={() => { setSearch(''); setDropdownOpen(true); }}
                    onChange={e => setSearch(e.target.value)} />
                {dropdownOpen && (
                    // Opaque background so rows stay legible over the canvas behind the panel.
                    <div className="border rounded shadow"
                        style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200, maxHeight: '200px', overflowY: 'auto', background: '#fff' }}>
                        {(() => {
                            const latticeNames = SMART_SHAPE_LATTICE_NAMES;
                            const functionNames = filteredShapeNames.filter(n => !latticeNames.includes(n));
                            const filteredLattices = filteredShapeNames.filter(n => latticeNames.includes(n));
                            const filteredFavorites = filteredShapeNames.filter(n => favorites.has(n));
                            const shapeRow = (name: string, label: string) => (
                                <div key={name} className={`d-flex align-items-center px-2 py-1 gap-1 ${name === selectedShape ? 'bg-primary text-white' : ''}`}
                                    style={{ cursor: 'pointer', fontSize: '0.8rem' }}
                                    onMouseDown={() => { setActivePresetId(undefined); applySelection(name); }}>
                                    <span className="flex-grow-1">{label}</span>
                                    <span onMouseDown={e => toggleFavorite(name, e)} style={{ cursor: 'pointer', lineHeight: 1, color: favorites.has(name) ? '#f5b301' : undefined }}
                                        title={favorites.has(name) ? 'Remove from favorites' : 'Add to favorites'}>
                                        {favorites.has(name) ? <FaStar size={11} /> : <FaRegStar size={11} />}
                                    </span>
                                </div>
                            );
                            return (
                                <>
                                    {filteredFavorites.length > 0 && (
                                        <>
                                            <div className="px-2 pt-1" style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.47)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Favorites</div>
                                            {filteredFavorites.map(name => shapeRow(name, latticeNames.includes(name) ? name : shapeLabel(name)))}
                                        </>
                                    )}
                                    <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.47)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Functions</div>
                                    {functionNames.length === 0 && filteredLattices.length === 0 && <div className="px-2 py-1 text-muted" style={{ fontSize: '0.8rem' }}>No matches</div>}
                                    {functionNames.map(name => shapeRow(name, shapeLabel(name)))}
                                    {filteredLattices.length > 0 && (
                                        <>
                                            <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.47)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Lattice</div>
                                            {filteredLattices.map(name => shapeRow(name, name))}
                                        </>
                                    )}
                                </>
                            );
                        })()}
                        {/* Built-in restricted-param presets (shapePresets.ts) and the user's own shapes from the library. */}
                        <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.47)', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Shapes</div>
                        {allShapePresets().filter(p => p.label.toLowerCase().includes(search.toLowerCase())).map(preset => (
                            <div key={preset.id} data-testid={`smart-shape-preset-${preset.id}`}
                                className={`d-flex align-items-center px-2 py-1 gap-1 ${preset.id === activePresetId ? 'bg-primary text-white' : ''}`}
                                style={{ cursor: 'pointer', fontSize: '0.8rem' }}
                                onMouseDown={() => applyShapePreset(preset.id)}>
                                <span className="flex-grow-1">{preset.label}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>}

            {!collapsed && error && <div className="text-danger mb-1" style={{ fontSize: '0.75rem' }}>{error}</div>}
            {!collapsed && selectedShape && (
                <div>
                    {/* Multi-open accordion sections (`openSections`); a section renders only if it has
                        applicable params. Color is separate, with its own colorExpanded toggle. */}
                    {hasBaseSection && (
                        <AccordionSection title="Base Properties" testId="base" icon={<MdTune size={13} />}
                            open={openSections.has('Base Properties')} onToggle={() => toggleSection('Base Properties')}
                            hasNonDefault={baseSectionNonDefault}
                            onRestoreDefault={() => restoreParamsToDefault([...derivedParams.map(d => d.name), ...renderableParams.map(p => p.name)])}>
                            {derivedParams.map(d => renderParamRow({ name: d.name, type: 'float', default: d.default }, d))}
                            {renderableParams.map(p => renderParamRow(p))}
                        </AccordionSection>
                    )}

                    {hasAdvancedSection && (
                        <AccordionSection title="Advanced" testId="advanced" icon={<MdSettings size={13} />}
                            open={openSections.has('Advanced')} onToggle={() => toggleSection('Advanced')}
                            hasNonDefault={advancedSectionNonDefault}
                            onRestoreDefault={() => restoreParamsToDefault([
                                ...advancedParams.map(p => p.name),
                                ...(meldParam ? [meldParam.name] : []),
                                ...(presentOffsetTriples.some(t => t.key === 'vanishing_point') ? ['vanishing_point_x', 'vanishing_point_y'] : []),
                            ])}>
                            {advancedParams.map(p => renderParamRow(p))}
                            {meldParam && renderParamRow(meldParam)}
                            {presentOffsetTriples.filter(t => t.key === 'vanishing_point').map(triple =>
                                renderOffsetTriple(triple))}
                        </AccordionSection>
                    )}

                    {/* Rings: enable-off resets `rings` to `[]`, on seeds a Seq chip; concentric_offset
                        shows only when enabled; `clip` is always visible. */}
                    {hasRingsSection && (
                        <AccordionSection title="Rings" testId="rings" icon={<MdAdjust size={13} />}
                            open={openSections.has('Rings')} onToggle={() => toggleSection('Rings')}
                            hasNonDefault={ringsSectionNonDefault}
                            onRestoreDefault={() => restoreParamsToDefault([
                                ...ringGatedParams.map(p => p.name),
                                ...(presentOffsetTriples.some(t => t.key === 'concentric_offset') ? ['concentric_offset_x', 'concentric_offset_y'] : []),
                                ...(clipParam ? [clipParam.name] : []),
                            ])}>
                            <div className="mb-1 px-1 py-1" style={{ borderRadius: '3px', border: '1px solid #eee' }}>
                                {!ringsForced && (
                                    <GlassCheck type="switch" id="rings-enable" checked={ringsEnabled}
                                        onChange={e => toggleRings(e.target.checked)}
                                        label={<span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Enable rings</span>} />
                                )}
                                {ringsEnabled && (
                                    <div className="mt-1" style={{ paddingLeft: '0.5rem', borderLeft: '2px solid #dee2e6' }}>
                                        {ringGatedParams.map(p => renderParamRow(p))}
                                    </div>
                                )}
                            </div>
                            {ringsEnabled && presentOffsetTriples.filter(t => t.key === 'concentric_offset').map(triple =>
                                renderOffsetTriple(triple))}
                            {clipParam && renderParamRow(clipParam)}
                        </AccordionSection>
                    )}

                    {/* Cuts — same nested enable-switch mechanism as Rings. */}
                    {hasCutsSection && (
                        <AccordionSection title="Cuts" testId="cuts" icon={<MdContentCut size={13} />}
                            open={openSections.has('Cuts')} onToggle={() => toggleSection('Cuts')}
                            hasNonDefault={cutsSectionNonDefault}
                            onRestoreDefault={() => restoreParamsToDefault(cutGatedParams.map(p => p.name))}>
                            <div className="mb-1 px-1 py-1" style={{borderRadius: '3px', border: '1px solid #eee' }}>
                                {!cutsForced && (
                                    <GlassCheck type="switch" id="cuts-enable" checked={cutsEnabled}
                                        onChange={e => toggleCuts(e.target.checked)}
                                        label={<span style={{ fontSize: '0.75rem', fontWeight: 600 }}>Enable cuts</span>} />
                                )}
                                {cutsEnabled && (
                                    <div className="mt-1" style={{ paddingLeft: '0.5rem', borderLeft: '2px solid #dee2e6' }}>
                                        {cutGatedParams.map(p => renderParamRow(p))}
                                    </div>
                                )}
                            </div>
                        </AccordionSection>
                    )}

                    {/* Randomness: only ring_wiggle/cut_wiggle rows grey out (opacity only, still
                        interactive, via `wiggleGreyedTooltip`); seed/edge_wiggle always apply. */}
                    {hasRandomnessSection && (
                        <AccordionSection title="Randomness" testId="randomness" icon={<GiRollingDices size={13} />}
                            open={openSections.has('Randomness')} onToggle={() => toggleSection('Randomness')}
                            hasNonDefault={randomnessSectionNonDefault}
                            onRestoreDefault={() => restoreParamsToDefault(randomnessParams.map(p => p.name))}
                            headerActions={
                                <Tip content={<span style={{ fontSize: '0.72rem' }}>Reroll random values</span>}>
                                    <span>
                                        <button type="button"
                                            className="glass-icon-btn"
                                            data-testid="smart-shape-section-randomness-reroll"
                                            disabled={!hasRandomParams || !isFormValid}
                                            onClick={() => {
                                                // Clear stored realizations so the backend re-randomizes.
                                                // For linked randomizers, clearRealizations propagates via ConfigStore.
                                                const clearedArgs = clearRealizations(args, configStore);
                                                setArgs(clearedArgs);
                                                fetchPreview(selectedShape, clearedArgs);
                                            }}
                                            style={{ padding: '2px', color: hasRandomParams ? undefined : '#ccc' }}>
                                            <GiRollingDices size={13} />
                                        </button>
                                    </span>
                                </Tip>
                            }>
                            {randomnessParams.map(p => renderParamRow(p))}
                        </AccordionSection>
                    )}

                    {hasTransformSection && (
                        <AccordionSection title="Transform" testId="transform" icon={<MdOutlineTransform size={13} />}
                            open={openSections.has('Transform')} onToggle={() => toggleSection('Transform')}
                            hasNonDefault={transformSectionNonDefault}
                            onRestoreDefault={restoreTransformDefaults}
                            headerActions={mode === 'insert' && insertMethod !== 'draw' ? (
                                <span className="d-inline-flex align-items-center gap-1 me-1">
                                    {/* Insert mode only; toggling off or hand-editing leaves the size as is. */}
                                    <FollowCameraToggle id="size-follows-camera" title="Size follows camera" icon={<MdOpenInFull />}
                                        onText="The size follows the zoom, so the shape is inserted at the size you see."
                                        offText="The size stays as set; zooming does not change it."
                                        checked={sizeFollowsCamera} onChange={v => onSizeFollowsCameraChange?.(v)} />
                                    {/* State is lifted to P_Shapes.tsx (see positionFollowsCamera prop doc). */}
                                    {insertMethod === 'manual' && (
                                        <FollowCameraToggle id="position-follows-camera" title="Position follows camera" icon={<MdOpenWith />}
                                            onText="The shape is placed in the middle of the view and follows it as you pan."
                                            offText="The shape stays where it is; panning does not move it."
                                            onReset={onPositionFollowsCameraReset} resetText="Double click: back to the middle of the view."
                                            checked={positionFollowsCamera} onChange={v => onPositionFollowsCameraChange?.(v)} />
                                    )}
                                </span>
                            ) : undefined}>
                            {/* Drives backend `transform_steps` (apply_transform_steps). Legacy
                                rotation/scale/skew args stay at defaults, unused once steps are
                                non-empty, so old saved shapes survive migration. */}
                            <TransformChainEditor value={args['transform_steps']}
                                onChange={v => handleArgChange('transform_steps', v)}
                                cameraLockActive={mode === 'insert' && sizeFollowsCamera && !!selectedShape} />
                            {visibleParams.some(p => p.name === 'buffer') && (() => {
                                const p = visibleParams.find(p => p.name === 'buffer')!;
                                const mode = modes['buffer'] ?? 'static';
                                return (
                                    <GlassParamRow align="start">
                                        <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                                            <span className="text-truncate d-block" style={{ fontSize: '0.75rem' }}>buffer</span>
                                        </div>
                                        <div className="flex-grow-1" style={invalidParams.has('buffer') ? { outline: '1.5px solid #dc3545', borderRadius: '4px' } : {}}>
                                            {renderInput('buffer', p, args['buffer'], v => handleArgChange('buffer', v), mode, m => handleModeChange('buffer', m), randomizersData, wiggleDefaults, shapeLabel(selectedShape), imageLayers, shapeLayers, undefined, rTrue)}
                                        </div>
                                    </GlassParamRow>
                                );
                            })()}
                            {hasAnchorPair && presentOffsetTriples.filter(t => t.key === 'anchor').map(triple =>
                                renderOffsetTriple(triple))}
                        </AccordionSection>
                    )}

                    {/* Color: shown only when the preview has a non-empty `grouping`. Hand-rolled
                        header mirrors AccordionSection's markup. */}
                    {hasColorSection && (
                        <div className="mt-1">
                            <div className="glass-accordion-header" onClick={() => setColorExpanded(x => !x)}>
                                <AccordionChevron open={colorExpanded} />
                                <span style={{ display: 'inline-flex', color: 'var(--glass-icon-grey)', flexShrink: 0 }}>
                                    <MdFormatColorFill size={13} />
                                </span>
                                <Tip side="top" content={<TipText title="Color">How the parts of the shape are coloured.</TipText>}>
                                    <span style={{ fontSize: '0.72rem', color: 'var(--glass-form-text)', fontWeight: 600 }}>Color</span>
                                </Tip>
                            </div>
                            {colorExpanded && (
                                <div className="glass-accordion-body mt-1">
                                    <GroupColorRuleSection
                                        grouping={effectiveGrouping}
                                        rule={pendingGroupColorRule}
                                        onApply={setPendingGroupColorRule}
                                        allowImageFit={false}
                                        randomizersData={randomizersData}
                                        imageLayers={imageLayers}
                                        shapeLayers={shapeLayers}
                                    />
                                </div>
                            )}
                        </div>
                    )}

                    {/* "Generalize to...": only when the preset has something to widen to (see generalizeTo). */}
                    {activePreset && generalizationOptions(activePreset.id).length > 0 && (
                        <div className="mt-1">
                            <div className="glass-accordion-header" data-testid="smart-shape-generalize-header" onClick={() => setGeneralizeExpanded(x => !x)}>
                                <AccordionChevron open={generalizeExpanded} />
                                <span style={{ display: 'inline-flex', color: 'var(--glass-icon-grey)', flexShrink: 0 }}>
                                    <MdOpenInFull size={13} />
                                </span>
                                <Tip side="top" content={<TipText title="Generalize to...">Switch to a more general shape: same outline and size, with more parameters to change.</TipText>}>
                                    <span style={{ fontSize: '0.72rem', color: 'var(--glass-form-text)', fontWeight: 600 }}>Generalize to...</span>
                                </Tip>
                            </div>
                            {generalizeExpanded && (
                                <div className="glass-accordion-body mt-1 d-flex flex-column gap-1">
                                    {generalizationOptions(activePreset.id).map(option => (
                                        <Tip key={option.presetId ?? option.generatorName} side="left"
                                            content={<TipText title={`Generalize to ${option.label}`}>Same shape and size, with the parameters of {option.label}.</TipText>}>
                                            <GlassButton data-testid={`smart-shape-generalize-${option.presetId ?? 'generator'}`}
                                                variant="outline-secondary" size="sm"
                                                style={{ fontSize: '0.72rem', padding: '1px 6px', textAlign: 'left', justifyContent: 'flex-start' }}
                                                onClick={() => generalizeTo(option)}>
                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                                    {(option.presetId && SMART_SHAPE_PRESET_ICONS[option.presetId]) || SMART_GENERATOR_ICON}
                                                    {option.label}
                                                </span>
                                            </GlassButton>
                                        </Tip>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* Action buttons */}
            {!collapsed && (
                <>
                    {mode === 'insert' && (
                        <GlassInput
                            size="sm"
                            className="mt-2"
                            value={instanceName}
                            placeholder="Shape name…"
                            onChange={e => setInstanceName(e.target.value)}
                            style={{ fontSize: '0.78rem' }}
                        />
                    )}
                    {/* Informational vertex count (nothing blocked), colored by WARN/DANGER thresholds. */}
                    {totalVertexCount > VERTEX_INFO_THRESHOLD && (
                        <div className="mt-1" style={{
                            fontSize: '0.68rem',
                            color: totalVertexCount > VERTEX_DANGER_THRESHOLD ? '#dc3545'
                                : totalVertexCount > VERTEX_WARN_THRESHOLD ? '#e08600' : 'rgba(0,0,0,0.47)',
                        }}>
                            {totalVertexCount.toLocaleString()} vertices
                            {totalVertexCount > VERTEX_WARN_THRESHOLD && ' -- may be slow to edit/insert'}
                        </div>
                    )}
                    {mode === 'update' && (
                        <div className="d-flex gap-1 mt-1" data-testid="smart-shape-edit-actions">
                            <Tip content={<TipText title="Keep the link">
                                {editKeepLink
                                    ? 'On: the shape stays linked to its parameters and can be edited again.'
                                    : 'Off: the result becomes a plain polygon, without the link to the parameters.'}
                            </TipText>}>
                                <PanelButton look="icon" className="flex-shrink-0" aria-label="Keep the link" pressed={editKeepLink}
                                    data-testid="smart-shape-edit-keep-link" onClick={() => setEditKeepLink(v => !v)}>
                                    {editKeepLink ? <MdLink /> : <MdLinkOff />}
                                </PanelButton>
                            </Tip>
                            <Tip content={<TipText title="Insert as a copy">
                                {editAsCopy
                                    ? 'On: the original stays as it is; the edited shape is inserted as a copy.'
                                    : 'Off: the edit changes the original shape.'}
                            </TipText>}>
                                <PanelButton look="icon" className="flex-shrink-0" aria-label="Insert as a copy" pressed={editAsCopy}
                                    data-testid="smart-shape-edit-copy" onClick={() => setEditAsCopy(v => !v)}>
                                    <MdContentCopy />
                                </PanelButton>
                            </Tip>
                            <Tip content={<TipText title={editAsCopy ? 'Insert the edited shape as a copy' : 'Apply the changes to the shape'}>
                                {editAsCopy ? 'Adds the edited shape next to the original, which stays unchanged.' : 'Replaces the shape with the edited one (undoable).'}
                            </TipText>}>
                                <PanelButton look="primary" className="flex-grow-1" style={{ minWidth: 0 }} data-testid="smart-shape-edit-finalize" aria-label="Finalize the edit"
                                    disabled={!selectedShape || currentPolygons.length === 0 || !isFormValid}
                                    onClick={() => resolveAndInsert(polygons => finalizeEdit(polygons, args))}>
                                    <MdCheck size={18} />{editKeepLink ? <MdLink size={16} /> : <MdLinkOff size={16} />}
                                </PanelButton>
                            </Tip>
                        </div>
                    )}
                    {mode === 'insert' && (
                    <div className="d-flex gap-1 mt-1">
                        <Tip content={<TipText title="Save to library">Keeps this configuration (and the channels it uses) as a shape of your own, available in every project under "My shapes". Its channel inputs are what you tweak first; Generalize unlocks the rest.</TipText>}>
                            <PanelButton look="icon" className="flex-shrink-0" aria-label="Save to library" data-testid="library-shape-open"
                                disabled={!selectedShape} onClick={() => setLibraryDialogOpen(true)}>
                                <MdBookmarkAdd />
                            </PanelButton>
                        </Tip>
                        {mode === 'insert' && (
                            <>
                                <Tip content={<TipText title="Keep parts together">
                                    {keepPartsSeparate
                                        ? 'Off: multi-part results insert as separate, individually selectable shapes.'
                                        : 'On: multi-part results insert as one combined path.'}
                                </TipText>}>
                                    <PanelButton look="icon" className="flex-shrink-0" aria-label="Keep parts together" pressed={!keepPartsSeparate}
                                        data-testid="smart-shape-keep-parts"
                                        onClick={() => setKeepPartsSeparate(v => !v)}>
                                        {keepPartsSeparate ? <MdLockOpen /> : <MdLock />}
                                    </PanelButton>
                                </Tip>
                                <Tip content={<TipText title="Smart shape">
                                    {insertAsDumb
                                        ? 'Off: shapes are inserted as plain polygons, with no link to their parameters.'
                                        : 'On: shapes stay linked to their parameters and can be edited afterwards.'}
                                </TipText>}>
                                    <PanelButton look="icon" className="flex-shrink-0" aria-label="Smart shape" pressed={!insertAsDumb}
                                        data-testid="smart-shape-linked"
                                        onClick={() => setInsertAsDumb(v => !v)}>
                                        {insertAsDumb ? <MdLinkOff /> : <MdLink />}
                                    </PanelButton>
                                </Tip>
                            </>
                        )}
                        {/* Manual only: Draw and Stamp insert from the canvas. Update mode auto-commits (see autoCommitIfUpdate). */}
                        {mode === 'insert' && insertMethod === 'manual' && (
                            <Tip content={<TipText title={insertAsDumb ? 'Insert as a plain polygon' : 'Insert as a smart shape'}>
                                {insertAsDumb
                                    ? 'Place the shape on the canvas as a plain polygon: no link to its parameters (broken link).'
                                    : 'Place the shape on the canvas linked to its parameters, so it can be edited afterwards (link).'}
                            </TipText>}>
                                <PanelButton look="primary" className="flex-grow-1" style={{ minWidth: 0 }} data-testid="smart-shape-insert" aria-label={insertAsDumb ? "Insert as a plain polygon" : "Insert as a smart shape"}
                                    disabled={!selectedShape || currentPolygons.length === 0 || !isFormValid}
                                    onClick={() => {
                                        const label = instanceName || selectedShape;
                                        if (selectedShape) persistLastInsertArgs(selectedShape, args);
                                        resolveAndInsert(polygons => emitInsert(polygons, label, args));
                                        // Refresh the suggestion right away so a second Insert in a row (same
                                        // shape/args, nothing else changed) gets "...N 2", not a stale "...N 1"
                                        // that would otherwise collide and get double-numbered on the next click.
                                        setInstanceName(nextShapeLabel(nameBase(), [...existingLabels, label]));
                                    }}>
                                    <MdCheck size={18} />{insertAsDumb ? <MdLinkOff size={16} /> : <MdLink size={16} />}
                                </PanelButton>
                            </Tip>
                        )}
                    </div>
                    )}
                </>
            )}
        </div>
        <SaveToLibraryModal open={libraryDialogOpen} title="Save shape to library" onClose={() => setLibraryDialogOpen(false)}
            initial={{
                name: instanceName || (activePreset ? activePreset.label : shapeLabel(selectedShape)),
                tags: activePreset?.tags ?? GENERATOR_BROWSE_INFO[selectedShape]?.tags ?? [],
                keywords: (activePresetId ? PRESET_ALIASES[activePresetId] : undefined) ?? GENERATOR_BROWSE_INFO[selectedShape]?.aliases ?? [],
                description: '',
            }}
            onSave={async fields => {
                const usedChannels = channelsUsedBy([args]);
                for (const id of saveLocal) if (usedChannels[id]?.kind === 'manual') usedChannels[id] = { ...usedChannels[id], local: true };
                const payload: LibraryShapePayload = {
                    generator: selectedShape,
                    args: stripConfigIds(args) as Record<string, unknown>,
                    basePresetId: activePresetId,
                    exposedParams: [...saveExposed],
                    channels: usedChannels,
                    tags: fields.tags, keywords: fields.keywords, description: fields.description,
                };
                const id = await useLibraryStore.getState().save({ kind: 'shape', name: fields.name, payload });
                if (id) setLibraryDialogOpen(false);
            }}>
            <SaveParamsSection params={visibleParams} args={args as Record<string, unknown>} channels={useEditorStore.getState().channels}
                exposed={saveExposed} onExposedChange={setSaveExposed} local={saveLocal} onLocalChange={setSaveLocal} />
        </SaveToLibraryModal>
        </ReactiveLayersContext.Provider>
    );
}

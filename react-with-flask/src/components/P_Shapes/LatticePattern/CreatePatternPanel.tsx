import type { OffsetMarker } from '../SmartShape/smartShapeMarkers';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { GlassButton } from '../GlassForm/GlassButton';
import { PanelButton } from '../GlassForm/PanelButton';
import { GlassInput, GlassSelect, GlassCheck } from '../GlassForm/GlassInput';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { AccordionSection } from '../SmartShape/AccordionSection';
import { MdViewModule, MdRepeat, MdLayers, MdRule, MdGridOn, MdBookmarkAdd, MdTune, MdLock, MdLockOpen, MdWallpaper } from 'react-icons/md';
// Use `Tip` (z-index 12100), not react-bootstrap Tooltip, which renders behind floating panels.
import { Tip, TipText } from '../../ui/Tooltip';
import { MdClose, MdAdd, MdDragHandle } from 'react-icons/md';
import { FaDice, FaCog, FaStamp } from 'react-icons/fa';
import { TbResize, TbArrowsMaximize } from 'react-icons/tb';
import { MdContentCut } from 'react-icons/md';
import { usePatternInsertGestures, type WorldBox } from './usePatternInsertGestures';
import type { ShapeOriginData, ShapeModuleData } from '../../../types';
import { isReactiveValue, type ReactiveValue } from '../../../reactiveHelpers';
import { perfFetch } from '../../../utils/perf';
import { extractApiErrorMessage } from '../../../utils/apiError';
import { useDebouncedFetch } from '../ParamValueEditors/useDebouncedFetch';
import ColorPicker from '../InputFields/ColorPicker';
import { useHeightLayerRegistry } from '../../../stores/heightLayerRegistry';
import { useEditorStore } from '../../../stores/editorStore';
import { prepareArgsForApi, stripConfigIds } from '../../../parameterHelpers';
import { useLibraryStore, type LibraryItem } from '../../../stores/libraryStore';
import { collectChannelIds, channelsUsedBy, importChannels } from '../Library/libraryHelpers';
import type { LibraryPatternPayload, MotifShape } from '../Library/patternMotif';
import SaveToLibraryModal from '../Library/SaveToLibraryModal';
import PatternInputs from './PatternInputs';
import { buildInputLayersPayload, inputLayersSignature } from './patternImageLayers';
import LatticeElementForm, { type LatticesData, type CurvatureHandle, type CellBox } from './LatticeElementForm';
import { apiLatticeNameToSymmetryType } from './useLatticeInsertion';
import { CP_KEY, faceElementGeomBounds, findCoordsReactiveValuesInOrigin, findIndexReactiveValuesInOrigin, hexToRgbString, latticeDims, lsGetCP, rgbStringToHex } from './patternPanelHelpers';
import { PatternSection, sectionStyle } from './PatternSection';

/** One entry in the shapes dict sent to /api/create-pattern */
export type PatternShapeEntry =
    | { id: string; label: string; shapeClass: string; geom: number[][][] }
    | { id: string; label: string; shapeClass: string; origin: ShapeOriginData; center?: [number, number] };

/** One output layer entry: which shapes layer + an override color */
export interface OutputLayerEntry {
    /** Existing shapes layer ID, or null = create new layer */
    layerId: string | null;
    /** "r g b" (0-255) or null = use layer's own color */
    color: string | null;
}

export interface OutputLayerAssignment {
    layers: OutputLayerEntry[];
    split_multipolygons: boolean;
    rule: AssigningRule;
    fit_colors?: FitColorsConfig;
}

/** 'auto' is omitted from the dropdown: identical to 'homography' today. Old saved values migrate on load. */
const PROJ_METH_HINTS: Record<'auto' | 'homography' | 'radial' | 'mvc' | 'bounds', string> = {
    auto: 'Alias for Homography (kept for backward compatibility with old saves).',
    homography: 'Best for 4-sided (quadrilateral) cells — a true perspective-correct mapping. Falls back automatically to Radial for cells with a different vertex count.',
    radial: 'Maps by angle and distance from the cell centroid. Works for any cell shape; best for roughly star-convex/regular cells (triangles, hexagons, ...).',
    mvc: 'Mean value coordinates — a smooth generalized-barycentric mapping. Works for any (even irregular or concave) cell shape; the most robust general-purpose choice.',
    bounds: 'Simple bounding-box stretch, ignoring the cell\'s actual shape. Fastest and most predictable, but distorts non-rectangular cells the most.',
};

/** A lattice as the generator route takes it. `args` carries the placement: `anchor_x`/`anchor_y` (offset of the whole lattice) and `scale`. */
export interface LatticeRecipe {
    name: string;
    args: Record<string, unknown>;
    row_index: number;
    col_index: number;
    el_index: number;
}

export interface CreatePatternParams {
    /** The lattice recipe (same body as /api/load-interface/lattice-elements/generate): the pattern owns its lattice, it is never an inserted shape. */
    lattice: LatticeRecipe;
    /** Ordered list of shape IDs (with repetitions) */
    face_element_repetition: string[];
    proj_meth: 'auto' | 'homography' | 'radial' | 'mvc' | 'bounds';
    output_layer_assignment: OutputLayerAssignment;
    /** Global RNG seed. null = unique realizations per run/cell. */
    seed: number | null;
    /** Wallpaper-group repetition mode (see WALLPAPER_GROUPS); implemented server-side in
     *  PatternModule._group_transform_for_cell. */
    repetition_group: WallpaperGroupId;
    /** For repetition_group='custom': per-cell overrides keyed by cell index or "row,col".
     *  `reflect_angle` is the mirror-axis angle in degrees (null = none). Both pivot on the cell
     *  center (UV (0.5, 0.5)), not the shape centroid (PatternModule._apply_group_transform). */
    custom_transforms: Record<string, { rotation: number; reflect_angle: number | null }>;
    /** Default ON: inserted shapes get `isBackground: true` (non-interactable on the canvas). */
    insert_as_background: boolean;
    /** What the inserted pattern shape is called (empty: 'Pattern 1', 'Pattern 2', ...). */
    name?: string;
    /** Fill insert method: [minX, minY, maxX, maxY], the parts are cut at this box. */
    clip_box?: [number, number, number, number];
    /** The face elements moved (and scaled) along with a lattice that was moved or scaled after they were made (Stamp / Fill / Fit): every point p becomes
     *  `to + (sx, sy) * (p - from)`, `from` / `to` being the reference cell's centre before / after. */
    face_element_affine?: { from: [number, number]; to: [number, number]; sx: number; sy: number };
}

/** Underlying symmetry-lattice class a wallpaper group requires — coarse-grained (5 of the
 *  standard 2D crystal systems), used to filter which groups apply to the picked lattice.
 *  'any' groups (p1, p2, custom) work regardless of the lattice's underlying shape. */
export type LatticeSymmetryType = 'rectangular' | 'square' | 'hexagonal' | 'rhombic' | 'other';

export type WallpaperGroupId =
    | 'p1' | 'p2' | 'pm' | 'pg' | 'cm' | 'pmm' | 'pmg' | 'pgg' | 'cmm'
    | 'p4' | 'p4m' | 'p4g' | 'p3' | 'p3m1' | 'p31m' | 'p6' | 'p6m' | 'custom';

interface WallpaperGroupMeta {
    id: WallpaperGroupId;
    label: string;
    /** Every lattice type this group is valid on (e.g. pm: rectangular AND square). 'any' = all. */
    underlying: (LatticeSymmetryType | 'any')[];
    hint: string;
}

/** The 17 wallpaper groups plus 'custom'. Server-side they are per-cell approximations, not true
 *  crystallographic constructions (see `PatternModule._group_transform_for_cell`). */
export const WALLPAPER_GROUPS: WallpaperGroupMeta[] = [
    { id: 'p1',   label: 'p1 — translations only',                         underlying: ['any'],                                    hint: 'No rotation/reflection — the plain default repetition (translations only).' },
    { id: 'p2',   label: 'p2 — 180° rotations',                            underlying: ['any'],                                    hint: 'Every other cell (checkerboard parity of row+col) is rotated 180°.' },
    { id: 'pm',   label: 'pm — parallel reflections',                      underlying: ['rectangular', 'square'],                  hint: 'Mirror reflection alternating by column parity.' },
    { id: 'pg',   label: 'pg — glide reflections',                         underlying: ['rectangular', 'square'],                  hint: 'Like pm, but the mirror slides half a cell along its own axis (a glide, not a plain reflection).' },
    { id: 'cm',   label: 'cm — reflections + glide (centered)',            underlying: ['rhombic', 'square', 'hexagonal'],         hint: 'Like pm, plus a half-cell horizontal offset on alternating rows (approximates a centered lattice).' },
    { id: 'pmm',  label: 'pmm — perpendicular reflections',                underlying: ['rectangular', 'square'],                  hint: 'Two independent perpendicular mirrors (row parity × column parity); both-on composes into a 180° rotation.' },
    { id: 'pmg',  label: 'pmg — reflections + perpendicular glide + 180°', underlying: ['rectangular', 'square'],                  hint: 'One 180° rotation axis (row parity) plus one independent glide-mirror (column parity).' },
    { id: 'pgg',  label: 'pgg — perpendicular glide reflections + 180°',   underlying: ['rectangular', 'square'],                  hint: '180° rotation (row+col parity) plus a glide — no plain mirror lines, only glides.' },
    { id: 'cmm',  label: 'cmm — perpendicular reflections + 180° (centered)', underlying: ['rhombic', 'square', 'hexagonal'],      hint: "pmm's perpendicular-mirror combination plus cm's centering offset." },
    { id: 'p4',   label: 'p4 — 90° rotations',                             underlying: ['square'],                                 hint: 'Four rotation states (0/90/180/270°) from (row%2, col%2) — no mirrors.' },
    { id: 'p4m',  label: 'p4m — 90° rotations + reflections at 45°',       underlying: ['square'],                                 hint: "p4's four rotation states plus a plain mirror (column parity)." },
    { id: 'p4g',  label: 'p4g — 90° rotations + reflections + glide',      underlying: ['square'],                                 hint: "p4's four rotation states plus a glide mirror (column parity) instead of a plain one." },
    { id: 'p3',   label: 'p3 — 120° rotations',                            underlying: ['hexagonal'],                              hint: 'Three rotation states (0/120/240°) from (row + 2×col) mod 3.' },
    { id: 'p3m1', label: 'p3m1 — 120° rotations + reflections (all centers)', underlying: ['hexagonal'],                           hint: "p3's rotation plus a mirror on column parity." },
    { id: 'p31m', label: 'p31m — 120° rotations + reflections (not all centers)', underlying: ['hexagonal'],                       hint: "p3's rotation plus a mirror on row parity (distinguishes it from p3m1)." },
    { id: 'p6',   label: 'p6 — 60° rotations',                             underlying: ['hexagonal'],                              hint: 'Six rotation states (0/60/.../300°) from (row+col) mod 6.' },
    { id: 'p6m',  label: 'p6m — 60° rotations + reflections at 30°',       underlying: ['hexagonal'],                              hint: "p6's rotation plus a mirror on column parity." },
    { id: 'custom', label: 'Custom — per-cell rotation/reflection override', underlying: ['any'], hint: 'Pick a reference cell (e.g. "#1") and add a per-cell rotation (deg) + reflection axis angle override.' },
];

export interface ShapeLayerOption {
    id: string;
    name: string;
    color: string | null;
}

export interface ImageLayerOption {
    id: string;
    name: string;
    svgX: number;
    svgY: number;
    svgW: number;
    svgH: number;
    imgW: number;
    imgH: number;
    dataUrl: string | null;
}

export type AssigningRule = 'none' | 'fit_colors';

export interface FitColorsConfig {
    backgroundColorRgb: string;   // "r g b" 0-255
    imageLayerId: string | null;
    tileSize: number;
    aggregation: 'mean' | 'median';
    penaltyExponent: number;
}

interface CreatePatternPanelProps {
    /** All canvas shapes as {id, label} for dropdown display */
    shapeEntries: { id: string; label: string }[];
    /** Full reduced shape data keyed by ID, used for the preview API call */
    shapesData: Record<string, PatternShapeEntry>;
    /** The lattice accordion is the lattice form (`LatticeElementForm`): everything below is handed to it. */
    preloadedLatticesData?: LatticesData;
    onCurvatureHandleChange?: (handle: CurvatureHandle | null) => void;
    /** The lattice preview's draggable anchor (an x on the centre cell). */
    onAnchorMarkerChange?: (marker: OffsetMarker | null) => void;
    onCellBoxChange?: (box: CellBox | null) => void;
    /** Stamp and Fill insert from the canvas: its element and the pointer-to-canvas conversion. */
    getDrawingArea?: () => HTMLElement | null;
    clientToWorld?: (clientX: number, clientY: number) => { x: number; y: number } | null;
    onStartAnchorPick?: (callback: (x: number, y: number) => void) => void;
    onCancelAnchorPick?: () => void;
    externalSelection?: { name: string; args?: Record<string, unknown> } | null;
    onExternalSelectionApplied?: () => void;
    /** The lattice preview (shown while the pointer is over the lattice accordion). */
    /** `placed`: the polygons are at their real canvas position (a pinned lattice), so the preview must not be moved to the camera centre. */
    onGhostUpdate?: (polygons: number[][][][] | null, centerIndex: number | null, placed?: boolean) => void;
    /** False while the panel is minimized (it stays mounted): then it must not draw its lattice / pattern previews, which would replace the preview of whatever
     *  else is being made (a smart shape in its own panel). */
    panelActive?: boolean;
    /** False while another tool is selected: Stamp / Fill / Fit only act on the canvas while this panel's own tool is. */
    toolActive?: boolean;
    /** Stamp: where the pointer is over the canvas (null: not over it), for the preview to follow. */
    onStampHover?: (at: { x: number; y: number } | null) => void;
    positionFollowsCamera?: boolean;
    onPositionFollowsCameraChange?: (v: boolean) => void;
    onPositionFollowsCameraReset?: () => void;
    sizeFollowsCamera?: boolean;
    onSizeFollowsCameraChange?: (v: boolean) => void;
    getInsertCenter?: () => { x: number; y: number };
    ghostAnchorOffsetRef?: { current: { x: number; y: number } };
    /** Inserts the lattice's centre element into the drawing (a plain polygon to build the face elements from). */
    onInsertCenterElement?: (polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][], args?: Record<string, unknown>) => void;
    /** The shapes (geometry + recipe) the given face elements are made of, with everything they are built from: saved with a pattern. */
    getMotifShapes?: (faceElementIds: string[]) => MotifShape[];
    /** Inserts a saved pattern's motif shapes into the drawing; returns {saved id: new id}. */
    onInsertMotifShapes?: (shapes: MotifShape[]) => Record<string, string>;
    /** Default selected face-element shape ID */
    defaultModuleLabel?: string | null;
    /** Existing shapes layers for output_layers dropdown */
    shapeLayers?: ShapeLayerOption[];
    /** Currently active shapes layer ID — used to seed the default output layer */
    activeLayerId?: string;
    /** Image layers available for Fit Colors assignment */
    imageLayers?: ImageLayerOption[];
    /** Create a new shapes layer and return its ID */
    onAddShapesLayer?: () => string;
    /** cachedPolygons is provided when the preview already has an up-to-date result */
    onRun: (params: CreatePatternParams, cachedPolygons?: number[][][][]) => void;
    onPreviewUpdate?: (polygons: number[][][][] | null) => void;
    isRunning?: boolean;
    error?: string | null;
}

export default function CreatePatternPanel({
    shapeEntries,
    shapesData,
    preloadedLatticesData,
    onCurvatureHandleChange,
    onAnchorMarkerChange,
    onCellBoxChange,
    getDrawingArea,
    clientToWorld,
    onStartAnchorPick,
    onCancelAnchorPick,
    externalSelection,
    onExternalSelectionApplied,
    onGhostUpdate,
    positionFollowsCamera,
    panelActive = true,
    toolActive = true,
    onStampHover,
    onPositionFollowsCameraChange,
    onPositionFollowsCameraReset,
    sizeFollowsCamera,
    onSizeFollowsCameraChange,
    getInsertCenter,
    ghostAnchorOffsetRef,
    onInsertCenterElement,
    getMotifShapes,
    onInsertMotifShapes,
    defaultModuleLabel,
    shapeLayers = [],
    activeLayerId,
    imageLayers,
    onAddShapesLayer,
    onRun,
    onPreviewUpdate,
    isRunning = false,
    error = null,
}: CreatePatternPanelProps) {
    const ids = shapeEntries.map(e => e.id);
    const layerIds = shapeLayers.map(l => l.id);

    // The lattice is the form's current result (`latticeData`); inserting the centre element pins where it sits (`pinned`), so the pattern's
    // cells line up with the inserted element and the shapes built from it. The pinned size is kept as a ratio to the form's own scale.
    const [latticeData, setLatticeData] = useState<{ name: string; args: Record<string, unknown>; row_index: number; col_index: number; el_index: number; cell_positions?: [number, number, number][] } | null>(null);
    const [pinned, setPinned] = useState<{ anchor_x: number; anchor_y: number; scaleRatio: number } | null>(null);
    const lattice: LatticeRecipe | null = useMemo(() => {
        if (!latticeData) return null;
        const formScale = latticeData.args['scale'];
        const args: Record<string, unknown> = { ...latticeData.args, anchor_x: pinned?.anchor_x ?? 0, anchor_y: pinned?.anchor_y ?? 0 };
        if (pinned && typeof formScale === 'number') args['scale'] = formScale * pinned.scaleRatio;
        return { name: latticeData.name, args: prepareArgsForApi(args), row_index: latticeData.row_index, col_index: latticeData.col_index, el_index: latticeData.el_index };
    }, [latticeData, pinned]);
    const latticeCellPositions = latticeData?.cell_positions;
    const latticeSymType = latticeData ? apiLatticeNameToSymmetryType(latticeData.name) : undefined;
    // The lattice preview shows while the pointer is over the lattice accordion; the pattern preview comes back when it leaves.
    // The lattice preview shows whenever this panel is open, except while the pointer is over the Face elements / Repetition sections and face elements
    // are chosen: then the pattern's result preview takes its place (what those sections change).
    const [overFaceOrRepetition, setOverFaceOrRepetition] = useState(false);
    // (declared up here: Stamp also takes the lattice preview away, see `latticeHover`)
    const [insertMode, setInsertMode] = useState<'manual' | 'stamp' | 'fill' | 'fit'>('manual');
    const latticeHoverRef = useRef(true);
    const faceHoverProps = { onMouseEnter: () => setOverFaceOrRepetition(true), onMouseLeave: () => setOverFaceOrRepetition(false) };
    const [repetition, setRepetition] = useState<string[]>(() => {
        const sv = lsGetCP().repetition as string[] | undefined;
        if (Array.isArray(sv) && sv.length > 0) {
            const valid = sv.filter(id => ids.includes(id) || id === '__empty__');
            if (valid.length > 0) return valid;
        }
        const initial = defaultModuleLabel && ids.includes(defaultModuleLabel)
            ? defaultModuleLabel
            : ids[0] ?? '__empty__';
        return [initial];
    });
    const faceElementsChosen = repetition.some(id => id !== '__empty__');
    // Stamp shows the pattern itself (following the pointer) instead of the lattice.
    const latticeHover = !(faceElementsChosen && (overFaceOrRepetition || insertMode === 'stamp'));
    latticeHoverRef.current = latticeHover;
    const panelActiveRef = useRef(panelActive);
    panelActiveRef.current = panelActive;
    const [proj_meth, setReproj_meth] = useState<'auto' | 'homography' | 'radial' | 'mvc' | 'bounds'>(() => {
        // Migrate legacy 'auto' (identical to 'homography').
        const saved = lsGetCP().proj_meth as 'auto' | 'homography' | 'radial' | 'mvc' | 'bounds' | undefined;
        return saved === 'auto' ? 'homography' : saved ?? 'homography';
    });
    const [outputLayers, setOutputLayers] = useState<OutputLayerEntry[]>(() => {
        const sv = lsGetCP().outputLayers as OutputLayerEntry[] | undefined;
        if (Array.isArray(sv) && sv.length > 0) {
            const valid = sv.map(e => ({
                layerId: e.layerId && layerIds.includes(e.layerId) ? e.layerId : (activeLayerId ?? layerIds[0] ?? null),
                color: e.color ?? null,
            }));
            return valid;
        }
        const defaultId = activeLayerId ?? shapeLayers[0]?.id ?? null;
        const defaultColor = shapeLayers.find(l => l.id === defaultId)?.color ?? null;
        return [{ layerId: defaultId, color: defaultColor }];
    });
    const [splitMultipolygons, setSplitMultipolygons] = useState<boolean>(() =>
        (lsGetCP().splitMultipolygons as boolean) ?? true
    );
    const [patternName, setPatternName] = useState('');
    const [insertAsBackground, setInsertAsBackground] = useState<boolean>(() =>
        (lsGetCP().insertAsBackground as boolean) ?? true
    );
    const [assigningRule, setAssigningRule] = useState<AssigningRule>(() =>
        (lsGetCP().assigningRule as AssigningRule) ?? 'none'
    );
    const [fitBgColor, setFitBgColor] = useState<string>(() =>
        (lsGetCP().fitBgColor as string) ?? '255 255 255'
    );
    const [fitImageLayerId, setFitImageLayerId] = useState<string | null>(() => {
        const sv = lsGetCP().fitImageLayerId as string | null | undefined;
        return sv ?? null;
    });
    const [tileSize, setTileSize] = useState<number>(() =>
        (lsGetCP().tileSize as number) ?? 10
    );
    const [colorAggregation, setColorAggregation] = useState<'mean' | 'median'>(() =>
        (lsGetCP().colorAggregation as 'mean' | 'median') ?? 'mean'
    );
    const [penaltyExponent, setPenaltyExponent] = useState<number>(() =>
        (lsGetCP().penaltyExponent as number) ?? 2
    );
    const [seed, setSeed] = useState<number | null>(() => {
        const sv = lsGetCP().seed;
        return (typeof sv === 'number') ? sv : null;
    });
    const [repetitionGroup, setRepetitionGroup] = useState<WallpaperGroupId>(() =>
        (lsGetCP().repetitionGroup as WallpaperGroupId) ?? 'p1'
    );
    // The dropdown is filtered by lattice type; fall back to 'p1' if the selected group drops out.
    useEffect(() => {
        const symType = latticeSymType;
        const meta = WALLPAPER_GROUPS.find(g => g.id === repetitionGroup);
        const stillApplies = meta && (meta.underlying.includes('any') || !symType || meta.underlying.includes(symType));
        if (!stillApplies) setRepetitionGroup('p1');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-check when the lattice
    // selection itself changes, not on every repetitionGroup change (which would fight the
    // user's own selection: this effect exists purely to react to symType changing out from
    // under an already-made choice, not to re-validate on every render).
    }, [latticeSymType]);
    /** Custom per-cell overrides keyed by typed cell ref ("#<index>" or "row,col"). */
    const [customTransforms, setCustomTransforms] = useState<Array<{ cellRef: string; rotation: number; reflectAngle: number | null }>>(() => {
        const sv = lsGetCP().customTransforms;
        if (!Array.isArray(sv)) return [];
        // Migrate legacy {reflect: boolean} to reflectAngle (true -> 90°).
        return (sv as Array<{ cellRef: string; rotation: number; reflect?: boolean; reflectAngle?: number | null }>).map(t => ({
            cellRef: t.cellRef,
            rotation: t.rotation,
            reflectAngle: t.reflectAngle !== undefined ? t.reflectAngle : (t.reflect ? 90 : null),
        }));
    });
    const [previewing, setPreviewing] = useState(false);
    /** Surfaces a failed auto-preview request the same way a failed "Create Pattern" run does —
     *  previously the preview fetch discarded any error response entirely (just returned null),
     *  so a backend failure showed as "nothing happened" with no indication why. */
    const [previewError, setPreviewError] = useState<string | null>(null);
    /** Broken inputs the backend fell back from (a channel that does not exist, an image layer that is not in this project): shown under the preview. */
    const [patternWarnings, setPatternWarnings] = useState<{ code: string; message: string }[]>([]);
    const [rerollNonce, setRerollNonce] = useState(0);
    // Without a seed of its own the pattern draws ONE shadow seed (new per run: on re-roll, and after an insert): the backend's per-cell
    // seeds (seed_plan.py) derive from it, so the preview and the shapes inserted from it agree, while every run realizes differently.
    // (Sending no seed at all made the backend fall back to a fixed plan: the same realization every time, re-roll or not.)
    const drawShadowSeed = () => Math.floor(Math.random() * 2 ** 31);
    const [shadowSeed, setShadowSeed] = useState<number>(drawShadowSeed);
    const effectiveSeed = seed ?? shadowSeed;
    const suppressPreviewRef = useRef(false);
    const debouncedFetch = useDebouncedFetch<number[][][][]>();
    const channelRegistry = useEditorStore(s => s.channels);

    // Persist form state to localStorage
    useEffect(() => {
        localStorage.setItem(CP_KEY, JSON.stringify({
            repetition, proj_meth, outputLayers,
            splitMultipolygons, assigningRule, fitBgColor, fitImageLayerId,
            tileSize, colorAggregation, penaltyExponent, seed,
            repetitionGroup, customTransforms, insertAsBackground,
        }));
    }, [repetition, proj_meth, outputLayers, splitMultipolygons, assigningRule, fitBgColor, fitImageLayerId, tileSize, colorAggregation, penaltyExponent, seed, repetitionGroup, customTransforms, insertAsBackground]);

    /** {cellRef: {rotation, reflect_angle}} sent to the backend for repetition_group='custom'. */
    const buildCustomTransformsPayload = useCallback((): Record<string, { rotation: number; reflect_angle: number | null }> => {
        const out: Record<string, { rotation: number; reflect_angle: number | null }> = {};
        for (const t of customTransforms) {
            const ref = t.cellRef.trim().replace(/^#/, '');
            if (!ref) continue;
            out[ref] = { rotation: Number(t.rotation) || 0, reflect_angle: t.reflectAngle };
        }
        return out;
    }, [customTransforms]);

    // Debounced live preview whenever params change
    useEffect(() => {
        if (!onPreviewUpdate) return;
        debouncedFetch.trigger(
            () => {
                // If preview was frozen after a run (and nothing meaningful changed), show cached result
                if (suppressPreviewRef.current) {
                    suppressPreviewRef.current = false;
                    if (debouncedFetch.lastResultRef.current !== null && !latticeHoverRef.current && panelActiveRef.current) onPreviewUpdate(debouncedFetch.lastResultRef.current);
                    return null;
                }

                if (!lattice || repetition.length === 0) {
                    onPreviewUpdate(null);
                    debouncedFetch.reset();
                    setPreviewError(null);
                    return null;
                }

                const inputLayersPayload = buildInputLayersPayload(imageLayers, [shapesData, useEditorStore.getState().channels, lattice?.args]);
                // Build the API body (no nonce — backend ignores it anyway, but keep clean)
                const body = {
                    lattice, face_element_repetition: repetition, proj_meth, seed: effectiveSeed, shapes: shapesData,
                    // A live preview: the server skips recording it and abandons it once a newer preview arrives.
                    preview: true,
                    repetition_group: repetitionGroup,
                    custom_transforms: repetitionGroup === 'custom' ? buildCustomTransformsPayload() : undefined,
                    // The image layers the face elements' reactive inputs sample (by id), with their pixels.
                    input_layers: inputLayersPayload,
                    // The channels the face elements are bound to (without them every bound input fell back to its default in the preview).
                    channels: useEditorStore.getState().channels,
                    // Same wire shape as the commit fetch (useCreatePatternHandler.ts); "Sample at warp" inputs need it.
                    height_map_layers: Object.fromEntries(
                        useHeightLayerRegistry.getState().layers.map(l => [l.id, l.specs])
                    ),
                };
                // Cache key includes nonce so Re-roll always busts it
                let key: string;
                try {
                    key = JSON.stringify({ ...body, input_layers: inputLayersSignature(inputLayersPayload), rerollNonce });
                } catch {
                    key = '';
                }

                return {
                    key,
                    fetch: (signal: AbortSignal) => perfFetch('create-pattern', '/api/create-pattern', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        signal,
                        body: JSON.stringify(body),
                    }).then(async res => {
                        if (res.status === 409) return null; // superseded by a newer preview: nothing to show or report
                        if (!res.ok) {
                            setPreviewError(await extractApiErrorMessage(res));
                            return null;
                        }
                        const data = await res.json();
                        setPreviewError(null);
                        setPatternWarnings(Array.isArray(data.warnings) ? data.warnings : []);
                        if (data.geoms_by_layer) {
                            const all: number[][][][] = [];
                            for (const layerData of Object.values(data.geoms_by_layer)) {
                                if (Array.isArray(layerData)) {
                                    all.push(...(layerData as number[][][][]));
                                } else if (layerData && typeof layerData === 'object' && 'cells' in (layerData as object)) {
                                    for (const cell of (layerData as {cells: {polygons: number[][][][]}[]}).cells) {
                                        all.push(...cell.polygons);
                                    }
                                }
                            }
                            return all.length ? all : null;
                        }
                        return (Array.isArray(data.polygons) && data.polygons.length)
                            ? data.polygons as number[][][][]
                            : null;
                    }).catch((e: unknown) => {
                        if ((e as { name?: string })?.name !== 'AbortError') {
                            setPreviewError(e instanceof Error ? e.message : String(e));
                        }
                        return null;
                    }),
                };
            },
            {
                delayMs: 400,
                onStart: () => setPreviewing(true),
                onResult: (result) => { if (!latticeHoverRef.current && panelActiveRef.current) onPreviewUpdate(result); },
                onSettle: () => setPreviewing(false),
            },
        );
    }, [lattice, repetition, proj_meth, effectiveSeed, rerollNonce, shapesData, imageLayers, channelRegistry, onPreviewUpdate, repetitionGroup, customTransforms, buildCustomTransformsPayload, debouncedFetch]);

    useEffect(() => {
        if (latticeHover || !panelActive) return;
        onPreviewUpdate?.(debouncedFetch.lastResultRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [latticeHover, panelActive]);

    // Clear preview on unmount
    useEffect(() => {
        return () => {
            debouncedFetch.abortRef.current?.abort();
            onPreviewUpdate?.(null);
        };
    }, []);  // eslint-disable-line react-hooks/exhaustive-deps

    // Initialize fitImageLayerId to first available image layer
    useEffect(() => {
        if (imageLayers && imageLayers.length > 0 && !fitImageLayerId) {
            setFitImageLayerId(imageLayers[0].id);
        }
    }, [imageLayers]);  // eslint-disable-line react-hooks/exhaustive-deps

    function addRepetitionItem() {
        setRepetition(prev => [...prev, ids[0] ?? '__empty__']);
    }

    function removeRepetitionItem(idx: number) {
        setRepetition(prev => prev.filter((_, i) => i !== idx));
    }

    function updateRepetitionItem(idx: number, value: string) {
        setRepetition(prev => prev.map((v, i) => (i === idx ? value : v)));
    }

    function addOutputLayerItem() {
        const firstLayer = shapeLayers[0];
        setOutputLayers(prev => [...prev, { layerId: firstLayer?.id ?? null, color: firstLayer?.color ?? null }]);
    }

    function removeOutputLayerItem(idx: number) {
        setOutputLayers(prev => prev.length <= 1 ? prev : prev.filter((_, i) => i !== idx));
    }

    function updateOutputLayerItem(idx: number, patch: Partial<OutputLayerEntry>) {
        setOutputLayers(prev => prev.map((v, i) => i === idx ? { ...v, ...patch } : v));
    }

    function handleAddNewShapesLayer(idx: number) {
        if (!onAddShapesLayer) return;
        const newId = onAddShapesLayer();
        updateOutputLayerItem(idx, { layerId: newId });
    }

    function handleRun(override?: { lattice: LatticeRecipe; clip_box?: [number, number, number, number]; face_element_affine?: CreatePatternParams['face_element_affine'] }) {
        const runLattice = override?.lattice ?? lattice;
        if (!runLattice) return;
        const rule: AssigningRule = outputLayers.length >= 2 ? assigningRule : 'none';
        const params: CreatePatternParams = {
            lattice: runLattice,
            ...(override?.clip_box ? { clip_box: override.clip_box } : {}),
            ...(override?.face_element_affine ? { face_element_affine: override.face_element_affine } : {}),
            face_element_repetition: repetition,
            proj_meth,
            seed: effectiveSeed,
            repetition_group: repetitionGroup,
            custom_transforms: repetitionGroup === 'custom' ? buildCustomTransformsPayload() : {},
            insert_as_background: insertAsBackground,
            ...(patternName.trim() ? { name: patternName.trim() } : {}),
            output_layer_assignment: {
                layers: outputLayers,
                split_multipolygons: splitMultipolygons,
                rule,
                ...(rule === 'fit_colors' ? {
                    fit_colors: {
                        backgroundColorRgb: fitBgColor,
                        imageLayerId: fitImageLayerId,
                        tileSize,
                        aggregation: colorAggregation,
                        penaltyExponent,
                    }
                } : {}),
            },
        };
        // If the preview cache is current, pass the result so the parent can skip the API call
        let cached: number[][][][] | undefined;
        try {
            const key = JSON.stringify({
                lattice, face_element_repetition: repetition, proj_meth, seed: effectiveSeed, shapes: shapesData, rerollNonce,
                repetition_group: repetitionGroup,
                custom_transforms: repetitionGroup === 'custom' ? buildCustomTransformsPayload() : undefined,
            });
            if (!override && key && key === debouncedFetch.lastKeyRef.current && debouncedFetch.lastResultRef.current) {
                cached = debouncedFetch.lastResultRef.current;
            }
        } catch { /* ignore */ }
        suppressPreviewRef.current = true;
        onRun(params, cached);
        if (seed === null) setShadowSeed(drawShadowSeed()); // the next run realizes differently
    }

    // ---- Insert methods (like the shapes'): Manual is the Create pattern button; Stamp places the pattern, at its current rows and columns, where the
    // canvas is clicked; Fill keeps the pattern's scale (lattice cells and face elements) and covers a dragged box with as many rows and columns as it takes,
    // from the box's top-left corner (cut at the box); Fit squeezes the pattern, with its current rows and columns, into the dragged box (scaling lattice and
    // face elements with it).
    const [fillClip, setFillClip] = useState(true);
    const [placing, setPlacing] = useState(false);
    const [placeError, setPlaceError] = useState<string | null>(null);

    /** Bounding box and centre of generated lattice polygons. */
    const boundsOf = (polys: number[][][][]) => {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const poly of polys) for (const ring of poly) for (const [x, y] of ring) {
            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        return { minX, maxX, minY, maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
    };
    /** The generated lattice: its bounds and the centre of its reference cell (the one at `indices`, by default the middle one of the asked rows / columns). */
    const generateLattice = async (base: LatticeRecipe, args: Record<string, unknown>, indices?: { row: number; col: number }) => {
        const r = Number(args['nrows']), c = Number(args['ncols']);
        const res = await fetch('/api/load-interface/lattice-elements/generate', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: base.name, args, row_index: indices?.row ?? (Number.isFinite(r) ? Math.floor(r / 2) : base.row_index),
                col_index: indices?.col ?? (Number.isFinite(c) ? Math.floor(c / 2) : base.col_index), el_index: base.el_index, input_layers: buildInputLayersPayload(imageLayers, [args]),
            }),
        });
        const data = await res.json();
        if (!res.ok || data.error || !Array.isArray(data.polygons) || data.polygons.length === 0) throw new Error(data.error ?? 'The lattice could not be built');
        const polys = data.polygons as number[][][][];
        const ring = (typeof data.centered_index === 'number' ? polys[data.centered_index]?.[0] : undefined) ?? [];
        const pts = ring.length > 1 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring.slice(0, -1) : ring;
        const ref = pts.length > 0 ? { x: pts.reduce((a, q) => a + q[0], 0) / pts.length, y: pts.reduce((a, q) => a + q[1], 0) / pts.length } : null;
        return { ...boundsOf(polys), ref };
    };
    /** Stamp (centred on `at`, current rows / columns), Fill (rows / columns from the box, scale untouched, from the box's top-left corner) or Fit (current rows /
     *  columns squeezed into the box). The lattice is moved by its `anchor`; the face elements were made against the lattice as it was, so they are moved (and, for
     *  Fit, scaled) by the same amount (`face_element_affine`), or the content of every cell would land far from its cell. */
    const placePattern = async (how: 'stamp' | 'fill' | 'fit', at: { x: number; y: number }, box?: WorldBox) => {
        if (!lattice || placing) return;
        setPlacing(true); setPlaceError(null);
        try {
            const base = lattice;
            const nrows = base.args['nrows'], ncols = base.args['ncols'];
            if (typeof nrows !== 'number' || typeof ncols !== 'number') throw new Error('This lattice has no rows and columns to fill with');
            const origin = { ...base.args, anchor_x: 0, anchor_y: 0 };
            // where the reference cell is now: the lattice as the face elements were made against it
            const before = await generateLattice(base, base.args, { row: base.row_index, col: base.col_index });
            let rows = nrows, cols = ncols;
            let scaleArgs: Record<string, unknown> = {};
            let sx = 1, sy = 1;
            if (box && how === 'fill') {
                // The average cell of the lattice as it is now sets how many rows and columns the box needs; they start at the box's corner, so no extra row / column.
                const b0 = await generateLattice(base, origin);
                const cellW = b0.w / Math.max(1, ncols), cellH = b0.h / Math.max(1, nrows);
                cols = Math.max(1, Math.ceil((box.maxX - box.minX) / Math.max(cellW, 1e-9)));
                rows = Math.max(1, Math.ceil((box.maxY - box.minY) / Math.max(cellH, 1e-9)));
                if (rows > 400 || cols > 400) throw new Error(`That box needs ${rows} x ${cols} cells; draw a smaller one or a lattice with bigger cells`);
            } else if (box && how === 'fit') {
                const b0 = await generateLattice(base, origin);
                sx = (box.maxX - box.minX) / Math.max(b0.w, 1e-9);
                sy = (box.maxY - box.minY) / Math.max(b0.h, 1e-9);
                scaleArgs = { scale_x: (Number(base.args['scale_x']) || 1) * sx, scale_y: (Number(base.args['scale_y']) || 1) * sy };
            }
            // Where the lattice lands for anchor 0, and how far one unit of anchor moves it: then the anchor that puts it where it is wanted.
            const sized = { ...origin, ...scaleArgs, nrows: rows, ncols: cols };
            const p0 = await generateLattice(base, sized);
            const p1 = await generateLattice(base, { ...sized, anchor_x: 1, anchor_y: 1 });
            const ux = p1.cx - p0.cx, uy = p1.cy - p0.cy;
            const wantX = box ? box.minX : at.x, wantY = box ? box.minY : at.y; // a box: top-left corner on the box's; a click: the centre on the pointer
            const haveX = box ? p0.minX : p0.cx, haveY = box ? p0.minY : p0.cy;
            const anchor_x = Math.abs(ux) > 1e-9 ? (wantX - haveX) / ux : 0;
            const anchor_y = Math.abs(uy) > 1e-9 ? (wantY - haveY) / uy : 0;
            // The face elements are built from the lattice's centre cell: its index follows the new size.
            const row_index = how === 'fill' ? Math.floor(rows / 2) : base.row_index, col_index = how === 'fill' ? Math.floor(cols / 2) : base.col_index;
            const recipe: LatticeRecipe = { ...base, row_index, col_index, args: { ...base.args, ...scaleArgs, nrows: rows, ncols: cols, anchor_x, anchor_y } };
            const after = await generateLattice(base, recipe.args, { row: row_index, col: col_index });
            handleRun({
                lattice: recipe,
                ...(box && how === 'fill' && fillClip ? { clip_box: [box.minX, box.minY, box.maxX, box.maxY] as [number, number, number, number] } : {}),
                ...(before.ref && after.ref ? { face_element_affine: { from: [before.ref.x, before.ref.y] as [number, number], to: [after.ref.x, after.ref.y] as [number, number], sx, sy } } : {}),
            });
        } catch (e) {
            setPlaceError(e instanceof Error ? e.message : String(e));
        } finally {
            setPlacing(false);
        }
    };
    usePatternInsertGestures({
        active: toolActive && panelActive && insertMode !== 'manual' && !!getDrawingArea && !!clientToWorld && !!lattice && repetition.some(id => id !== '__empty__'),
        mode: insertMode === 'stamp' ? 'stamp' : 'fill',
        getArea: getDrawingArea ?? (() => null),
        clientToWorld: clientToWorld ?? (() => null),
        onStamp: at => { void placePattern('stamp', at); },
        onHover: onStampHover,
        onFill: box => { void placePattern(insertMode === 'fit' ? 'fit' : 'fill', { x: 0, y: 0 }, box); },
    });

    // ---- Library: save this pattern / load a saved one. A loaded pattern starts at level 1 (its inputs); Generalize unlocks tiling rules (2),
    // the lattice (3), the face elements (4), up to what the author allowed.
    const LEVEL_LABELS = ['Inputs', 'Tiling rules', 'Lattice', 'Face elements'];
    const [level, setLevel] = useState(4);
    const [maxLevel, setMaxLevel] = useState(4);
    const [loadedName, setLoadedName] = useState<string | null>(null);
    const [saveOpen, setSaveOpen] = useState(false);
    const [saveMaxLevel, setSaveMaxLevel] = useState(4);
    // Save to library: the manual channels the motif uses (the pattern's slider inputs) and which of them are local to the saved pattern.
    const [saveLocal, setSaveLocal] = useState<Set<string>>(new Set());
    const [saveManual, setSaveManual] = useState<{ id: string; name: string }[]>([]);
    useEffect(() => {
        if (!saveOpen) return;
        const motifShapes = getMotifShapes?.(repetition.filter(id => id !== '__empty__')) ?? [];
        const used = channelsUsedBy([motifShapes.map(m => m.origin)]);
        const manual = Object.values(used).filter(c => c.kind === 'manual').map(c => ({ id: c.id, name: c.name }));
        setSaveManual(manual);
        setSaveLocal(new Set(manual.map(m => m.id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- seeded when the dialog opens
    }, [saveOpen]);
    const [localSelection, setLocalSelection] = useState<{ name: string; args?: Record<string, unknown> } | null>(null);
    const show = (n: number) => level >= n;
    const updateChannel = useEditorStore(s => s.updateChannel);
    // The pattern's inputs are read out of its face elements: every channel any of them uses.
    const usedChannelIds = useMemo(() => [...collectChannelIds(repetition.map(id => shapesData[id]))], [repetition, shapesData]);

    const loadPattern = (item: LibraryItem<LibraryPatternPayload>) => {
        const pl = item.payload;
        importChannels(pl.channels);
        const idMap = onInsertMotifShapes?.(pl.motif.shapes) ?? {};
        setRepetition(pl.motif.repetition.map(id => idMap[id] ?? id));
        setRepetitionGroup(pl.tiling.repetition_group as WallpaperGroupId);
        setReproj_meth(pl.tiling.proj_meth as typeof proj_meth);
        setSeed(pl.tiling.seed);
        setCustomTransforms(pl.tiling.custom_transforms ?? []);
        setSplitMultipolygons(!!pl.tiling.split_multipolygons);
        if (pl.lattice) {
            setLocalSelection({ name: pl.lattice.name, args: pl.lattice.args });
            setPinned(pl.lattice.pinned);
            // The lattice sits where the motif is: no camera following.
            onPositionFollowsCameraChange?.(false);
            onSizeFollowsCameraChange?.(false);
        } else setPinned(null);
        // The motif lands where it was saved, which can be off-screen or tiny from here: fit the view to it (with room for the neighbours).
        const pts = pl.motif.shapes.flatMap(m => m.rings.flatMap(r => r.exterior));
        if (pts.length > 0) {
            const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
            const dim = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 1);
            const st = useEditorStore.getState();
            st.setZoom(Math.min(10000 / (dim * 3), 1e6));
            st.setViewBoxCenter({ x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 });
        }
        setLoadedName(item.name);
        setMaxLevel(Math.max(1, Math.min(4, pl.maxLevel ?? 4)));
        setLevel(1);
    };

    // A saved pattern picked in Insert Shape > Browse > Patterns: loaded as soon as this panel has it (also right after the panel opened).
    const pendingPatternLoad = useEditorStore(s => s.pendingPatternLoad);
    const libraryItemsNow = useLibraryStore(s => s.items);
    useEffect(() => {
        if (!pendingPatternLoad) return;
        const item = libraryItemsNow.find(i => i.id === pendingPatternLoad && i.kind === 'pattern') as LibraryItem<LibraryPatternPayload> | undefined;
        useEditorStore.getState().setPendingPatternLoad(null);
        if (item) loadPattern(item);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reacts to a new pick
    }, [pendingPatternLoad]);

    // While the centre cell is pinned the lattice preview is the PINNED lattice, at its real position and scale: the form's own preview follows the camera
    // settings (position / size follows camera), which are shared with the smart shape form and may have been switched on again since the pinning, so it showed a
    // different lattice than the one the pattern is built on.
    useEffect(() => {
        if (!pinned || !lattice || !latticeHover || !panelActive) return;
        let cancelled = false;
        const timer = window.setTimeout(async () => {
            try {
                const res = await fetch('/api/load-interface/lattice-elements/generate', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name: lattice.name, args: lattice.args, row_index: lattice.row_index, col_index: lattice.col_index, el_index: lattice.el_index, input_layers: buildInputLayersPayload(imageLayers, [lattice.args]) }),
                });
                const data = await res.json();
                if (cancelled || !res.ok || data.error || !Array.isArray(data.polygons) || data.polygons.length === 0) return;
                onGhostUpdate?.(data.polygons as number[][][][], typeof data.centered_index === 'number' ? data.centered_index : null, true);
            } catch { /* the preview is best effort */ }
        }, 150);
        return () => { cancelled = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- redraws when the pinned lattice itself changes
    }, [pinned, lattice, latticeHover, panelActive]);
    // Leaving the pinned preview (unpinned, hidden, minimized) takes it away; the handler only removes a preview that is still its own.
    useEffect(() => {
        if (!pinned || !latticeHover || !panelActive) return;
        return () => { onGhostUpdate?.(null, null); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pinned, latticeHover, panelActive]);

    const rowsCols = latticeData && typeof latticeData.args['nrows'] === 'number' && typeof latticeData.args['ncols'] === 'number'
        ? { nrows: latticeData.args['nrows'] as number, ncols: latticeData.args['ncols'] as number } : null;
    const setRowsCols = (nrows: number, ncols: number) => {
        if (!latticeData) return;
        setLocalSelection({ name: latticeData.name, args: { ...latticeData.args, nrows: Math.max(1, Math.round(nrows)), ncols: Math.max(1, Math.round(ncols)) } });
    };

    return (
        <div>

            {/* The pattern as a whole: save to the library, its inputs (the channels its face elements use), rows and columns, and how far a
                loaded pattern is unlocked. Saved patterns are inserted from Insert Shape > Browse > Patterns. */}
            <div style={sectionStyle} data-testid="pattern-overview">
                {loadedName && (
                    <div style={{ fontSize: '0.72rem', marginBottom: 6 }} data-testid="pattern-loaded">
                        <strong>{loadedName}</strong> — unlocked: {LEVEL_LABELS.slice(0, level).join(', ')}
                        {level < maxLevel && (
                            <GlassButton size="sm" variant="outline-secondary" className="ms-2" data-testid="pattern-generalize"
                                onClick={() => setLevel(l => Math.min(maxLevel, l + 1))}>Generalize → {LEVEL_LABELS[level]}</GlassButton>
                        )}
                    </div>
                )}
                <PatternInputs ids={usedChannelIds} channels={channelRegistry} imageLayers={imageLayers ?? []} onChange={(id, patch) => updateChannel(id, patch)} />
                {rowsCols && (
                    <div className="d-flex gap-2 align-items-center mt-2" style={{ fontSize: '0.74rem' }} data-testid="pattern-rows-cols">
                        <span style={{ fontWeight: 600 }}>Rows</span>
                        <GlassInput size="sm" type="number" min={1} step={1} style={{ width: '4.2rem' }} value={rowsCols.nrows} data-testid="pattern-rows"
                            onChange={e => setRowsCols(parseInt(e.target.value) || 1, rowsCols.ncols)} />
                        <span style={{ fontWeight: 600 }}>Columns</span>
                        <GlassInput size="sm" type="number" min={1} step={1} style={{ width: '4.2rem' }} value={rowsCols.ncols} data-testid="pattern-cols"
                            onChange={e => setRowsCols(rowsCols.nrows, parseInt(e.target.value) || 1)} />
                    </div>
                )}
            </div>
            <SaveToLibraryModal open={saveOpen} title="Save pattern to library" onClose={() => setSaveOpen(false)}
                initial={{ name: loadedName ?? 'My pattern', tags: ['pattern'], keywords: [], description: '' }}
                onSave={async fields => {
                    if (!lattice) return;
                    const motifShapes = getMotifShapes?.(repetition.filter(id => id !== '__empty__')) ?? [];
                    const usedChannels = channelsUsedBy([motifShapes.map(m => m.origin)]);
                    for (const id of saveLocal) if (usedChannels[id]?.kind === 'manual') usedChannels[id] = { ...usedChannels[id], local: true };
                    const payload: LibraryPatternPayload & { tags: string[]; keywords: string[]; description: string } = {
                        motif: { shapes: motifShapes, repetition },
                        channels: usedChannels,
                        tiling: { repetition_group: repetitionGroup, proj_meth, seed, custom_transforms: customTransforms, split_multipolygons: splitMultipolygons },
                        lattice: latticeData ? {
                            name: latticeData.name, args: stripConfigIds(latticeData.args) as Record<string, unknown>,
                            row_index: latticeData.row_index, col_index: latticeData.col_index, el_index: latticeData.el_index, pinned,
                        } : null,
                        maxLevel: saveMaxLevel,
                        tags: fields.tags, keywords: fields.keywords, description: fields.description,
                    };
                    const id = await useLibraryStore.getState().save({ kind: 'pattern', name: fields.name, payload });
                    if (id) setSaveOpen(false);
                }}>
                {saveManual.length > 0 && (
                    <div data-testid="save-library-pattern-inputs" style={{ margin: '6px 0' }}>
                        <div style={{ fontSize: '0.72rem', fontWeight: 700, marginBottom: 2 }}>Manual inputs</div>
                        <div style={{ fontSize: '0.68rem', color: 'rgba(0,0,0,0.55)', marginBottom: 4 }}>
                            A <strong>local</strong> manual channel is part of the saved pattern: its slider is in the pattern's own inputs, not in the global Channels panel.
                        </div>
                        {saveManual.map(m => (
                            <label key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, fontSize: '0.72rem', cursor: 'pointer' }}>
                                <input type="checkbox" data-testid={`save-pattern-local-${m.id}`} checked={saveLocal.has(m.id)}
                                    onChange={e => setSaveLocal(prev => { const next = new Set(prev); if (e.target.checked) next.add(m.id); else next.delete(m.id); return next; })} />
                                <span style={{ fontWeight: 600 }}>{m.name}</span><span style={{ color: '#be185d' }}>local</span>
                            </label>
                        ))}
                    </div>
                )}
                <GlassParamRow>
                    <span className="glass-param-row-label" style={{ minWidth: '5.5rem' }}>Unlockable</span>
                    <div className="glass-param-row-control">
                        <GlassSelect size="sm" value={saveMaxLevel} data-testid="save-library-maxlevel" onChange={e => setSaveMaxLevel(parseInt(e.target.value))}
                            title="How far someone who loads this pattern may generalize it">
                            {LEVEL_LABELS.map((l, i) => <option key={l} value={i + 1}>{i === 0 ? 'Inputs only' : `Up to ${l.toLowerCase()}`}</option>)}
                        </GlassSelect>
                    </div>
                </GlassParamRow>
            </SaveToLibraryModal>

            {/* Lattice: the accordion sits where the lattice dropdown used to be. The lattice is part of the pattern and never inserted into the
                drawing; only its centre element is (to build the face elements from). Its preview shows while the pointer is over this section. */}
            {/* Hidden (not unmounted) below level 3: the lattice form still produces the lattice the pattern is built on. */}
            <div style={{ ...sectionStyle, display: show(3) ? undefined : 'none' }}>
                <PatternSection title="Lattice" icon={<MdGridOn size={13} />} description="The tiling the face elements repeat over. Hover to preview it; Insert center element puts its middle cell into the drawing.">
                    <LatticeElementForm
                        preloadedLatticesData={preloadedLatticesData}
                        onUpdate={d => setLatticeData({ name: d.name, args: d.args, row_index: d.row_index, col_index: d.col_index, el_index: d.el_index ?? 0, cell_positions: d.cell_positions })}
                        onInsertCenterElement={(polys, name, cellPos, placedArgs) => {
                            onInsertCenterElement?.(polys, name, cellPos, placedArgs);
                            const placedScale = placedArgs?.['scale'], formScale = latticeData?.args['scale'];
                            if (placedArgs && typeof placedArgs['anchor_x'] === 'number' && typeof placedArgs['anchor_y'] === 'number') {
                                setPinned({
                                    anchor_x: placedArgs['anchor_x'] as number, anchor_y: placedArgs['anchor_y'] as number,
                                    scaleRatio: typeof placedScale === 'number' && typeof formScale === 'number' && formScale > 0 ? placedScale / formScale : 1,
                                });
                                onPositionFollowsCameraChange?.(false);
                                onSizeFollowsCameraChange?.(false);
                            }
                        }}
                        onCurvatureHandleChange={onCurvatureHandleChange}
                        onAnchorMarkerChange={onAnchorMarkerChange}
                        onCellBoxChange={onCellBoxChange}
                        imageLayers={imageLayers}
                        onStartAnchorPick={onStartAnchorPick}
                        onCancelAnchorPick={onCancelAnchorPick}
                        externalSelection={localSelection ?? externalSelection}
                        onExternalSelectionApplied={() => { if (localSelection) setLocalSelection(null); else onExternalSelectionApplied?.(); }}
                        onGhostUpdate={onGhostUpdate}
                        previewActive={latticeHover && panelActive && !pinned}
                        positionFollowsCamera={positionFollowsCamera}
                        onPositionFollowsCameraChange={onPositionFollowsCameraChange}
                        onPositionFollowsCameraReset={onPositionFollowsCameraReset}
                        sizeFollowsCamera={sizeFollowsCamera}
                        onSizeFollowsCameraChange={onSizeFollowsCameraChange}
                        getInsertCenter={getInsertCenter}
                        ghostAnchorOffsetRef={ghostAnchorOffsetRef}
                    />
                    {pinned && (
                        <div style={{ fontSize: '0.7rem', color: '#0f766e', background: '#f0fdf4', borderRadius: 3, padding: '3px 6px', marginTop: 4, display: 'flex', alignItems: 'center', gap: 6 }} data-testid="lattice-pinned">
                            <span style={{ flex: 1 }}>The lattice sits where the center element was inserted.</span>
                            <GlassButton size="sm" variant="outline-secondary" data-testid="lattice-unpin" onClick={() => setPinned(null)}>Unpin</GlassButton>
                        </div>
                    )}
                </PatternSection>
            </div>
            <div style={{ ...sectionStyle, display: show(4) ? undefined : 'none' }}>
                {/* Valid-range hint for any rel:'index' reactive input used by the face elements in
                    this pattern, now that a real lattice (with real dimensions) is picked — the
                    row/col/cell index range isn't knowable earlier, while editing the shape itself,
                    since which lattice it'll end up in isn't decided yet at that point. */}
                {latticeData && (() => {
                    const dims = latticeDims(latticeCellPositions);
                    if (!dims) return null;
                    const found: ReactiveValue[] = [];
                    for (const id of repetition) {
                        const entry = shapesData[id];
                        if (entry && 'origin' in entry) findIndexReactiveValuesInOrigin(entry.origin, found);
                    }
                    if (found.length === 0) return null;
                    const subtypes = new Set(found.map(v => (v.subtype as string) ?? 'row_col_index'));
                    // row_col_index resolves to a (row, col) TUPLE, not a scalar -- no single
                    // lb/ub range applies to it (its two components each have their own range,
                    // shown separately below); only scalar subtypes get a flat range hint.
                    const rangeFor = (subtype: string): string | null => {
                        if (subtype === 'row_index') return `0 to ${dims.nrows - 1}`;
                        if (subtype === 'col_index') return `0 to ${dims.ncols - 1}`;
                        if (subtype === 'cell_index') return `0 to ${dims.nrows * dims.ncols - 1}`;
                        return null;
                    };
                    const parts = [...subtypes].map(st => {
                        if (st === 'row_col_index') return `row_col_index → row 0 to ${dims.nrows - 1}, col 0 to ${dims.ncols - 1}`;
                        const r = rangeFor(st);
                        return r ? `${st} ${r}` : null;
                    }).filter((s): s is string => s !== null);
                    if (parts.length === 0) return null;
                    return (
                        <div style={{ fontSize: '0.7rem', color: '#0f766e', marginTop: '4px', background: '#f0fdf4', borderRadius: '3px', padding: '3px 6px' }}>
                            Lattice is {dims.nrows}×{dims.ncols} ({dims.nrows * dims.ncols} cells). Index-based reactive input range{parts.length > 1 ? 's' : ''}:{' '}
                            {parts.join('; ')} — set easing lb/ub to match.
                        </div>
                    );
                })()}
                {/* Range hint for rel:'coords'/geo_ref:'cell' inputs, from raw-geometry face element
                    extents and each value's `anchor` (or 0,0); independent of the picked lattice. */}
                {(() => {
                    const bounds = faceElementGeomBounds(repetition, shapesData);
                    if (!bounds) return null;
                    const found: ReactiveValue[] = [];
                    for (const id of repetition) {
                        const entry = shapesData[id];
                        if (entry && 'origin' in entry) findCoordsReactiveValuesInOrigin(entry.origin, found);
                    }
                    if (found.length === 0) return null;
                    const parts = found.map((v, i) => {
                        const [ax, ay] = (v.anchor as [number, number]) ?? [0, 0];
                        const subtype = (v.subtype as string) ?? 'xy';
                        const segs: string[] = [];
                        if (subtype === 'x' || subtype === 'xy') segs.push(`x ${(bounds.minX - ax).toFixed(2)} to ${(bounds.maxX - ax).toFixed(2)}`);
                        if (subtype === 'y' || subtype === 'xy') segs.push(`y ${(bounds.minY - ay).toFixed(2)} to ${(bounds.maxY - ay).toFixed(2)}`);
                        return `#${i + 1} (${subtype}, anchor ${ax},${ay}): ${segs.join(', ')}`;
                    });
                    return (
                        <div style={{ fontSize: '0.7rem', color: '#0f766e', marginTop: '4px', background: '#f0fdf4', borderRadius: '3px', padding: '3px 6px' }}>
                            Face-element geometry spans x {bounds.minX.toFixed(2)} to {bounds.maxX.toFixed(2)}, y {bounds.minY.toFixed(2)} to {bounds.maxY.toFixed(2)} (dumb-shape face elements only). Coords-based reactive input range{parts.length > 1 ? 's' : ''} (extent − anchor):{' '}
                            {parts.join('; ')} — set easing lb/ub to match.
                        </div>
                    );
                })()}
            </div>

            {/* Face Elements */}
            {show(4) && <div style={{ display: 'contents' }} {...faceHoverProps}><PatternSection title="Face elements" icon={<MdViewModule size={13} />} description="Order and repetition of the shapes in the lattice cells.">

                {repetition.length === 0 && (
                    <div style={{ color: 'rgba(0,0,0,0.33)', fontSize: '0.78rem', fontStyle: 'italic', marginBottom: '6px' }}>
                        No face elements — all cells will be empty
                    </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '6px' }}>
                    {repetition.map((item, idx) => (
                        <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <MdDragHandle style={{ color: '#bbb', flexShrink: 0 }} />
                            <span style={{ color: 'rgba(0,0,0,0.4)', fontSize: '0.72rem', minWidth: '1.2rem' }}>
                                {idx + 1}.
                            </span>
                            <GlassSelect size="sm"
                               
                                value={item}
                                onChange={e => updateRepetitionItem(idx, e.target.value)}
                            >
                                <option value="__empty__">(empty)</option>
                                {shapeEntries.map((e, i) => (
                                    <option key={i} value={e.id}>{e.label}</option>
                                ))}
                            </GlassSelect>
                            <Tip content={<TipText title="Remove shape">Takes it out of the pattern.</TipText>}><button
                                onClick={() => removeRepetitionItem(idx)}
                                style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#dc3545', padding: '1px 3px', fontSize: '0.9rem', lineHeight: 1, flexShrink: 0 }}
                            >
                                ×
                            </button></Tip>
                        </div>
                    ))}
                </div>

                <GlassButton
                    size="sm"
                    variant="outline-secondary"
                    title="Add shape" hint="Adds a shape to the pattern, repeated over the lattice." onClick={addRepetitionItem}
                    disabled={shapeEntries.length === 0}
                    style={{ fontSize: '0.76rem', padding: '2px 8px' }}
                >
                    <MdAdd style={{ verticalAlign: 'middle' }} /> Add Shape
                </GlassButton>
            </PatternSection></div>}

            {/* Tiling rules (level 2): repetition, seed, projection. */}
            {show(2) && (<>
            {/* Repetition Pattern: dropdown filtered to groups valid for the lattice type. */}
            <div style={{ display: 'contents' }} {...faceHoverProps}>
            <PatternSection title="Repetition" icon={<MdRepeat size={13} />}
                description={`How the face elements are rotated and reflected from cell to cell${latticeSymType ? ` (${latticeSymType})` : ''}.`}>
                {(() => {
                    const symType = latticeSymType;
                    const available = WALLPAPER_GROUPS.filter(g =>
                        g.underlying.includes('any') || !symType || g.underlying.includes(symType)
                    );
                    return (
                        <>
                            <GlassSelect size="sm"
                                value={repetitionGroup}
                                onChange={e => setRepetitionGroup(e.target.value as WallpaperGroupId)}
                            >
                                {available.map(g => (
                                    <option key={g.id} value={g.id} title={g.hint}>
                                        {g.label}
                                    </option>
                                ))}
                            </GlassSelect>
                            <div style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.53)', marginTop: '4px' }}>
                                {WALLPAPER_GROUPS.find(g => g.id === repetitionGroup)?.hint}
                            </div>
                        </>
                    );
                })()}

                {repetitionGroup === 'custom' && (
                    <div style={{ marginTop: '8px' }}>
                        <div style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.53)', marginBottom: '6px' }}>
                            Reference a cell by its index (e.g. <code>#1</code>) or <code>row,col</code> (from the
                            lattice's cell_positions) and give it a rotation (degrees) and/or a reflection across a
                            mirror axis at any angle (not just a fixed left-right flip). Both rotation and reflection
                            always pivot on the cell's own center, never the face element's own centroid. Cells not
                            listed here use the face element unmodified.
                        </div>
                        {customTransforms.map((t, idx) => (
                            <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px', flexWrap: 'wrap' }}>
                                <input
                                    type="text"
                                    placeholder="#1 or row,col"
                                    value={t.cellRef}
                                    onChange={e => setCustomTransforms(prev => prev.map((v, i) => i === idx ? { ...v, cellRef: e.target.value } : v))}
                                    style={{ width: '90px', padding: '2px 6px', fontSize: '0.75rem', border: '1px solid #ced4da', borderRadius: '4px' }}
                                />
                                <input
                                    type="number"
                                    value={t.rotation}
                                    onChange={e => setCustomTransforms(prev => prev.map((v, i) => i === idx ? { ...v, rotation: Number(e.target.value) } : v))}
                                    style={{ width: '64px', padding: '2px 6px', fontSize: '0.75rem', border: '1px solid #ced4da', borderRadius: '4px' }}
                                    title="Rotation (degrees)"
                                />
                                <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>deg</span>
                                <GlassCheck type="switch"
                                    id={`custom-reflect-${idx}`}
                                    checked={t.reflectAngle !== null}
                                    onChange={e => setCustomTransforms(prev => prev.map((v, i) => i === idx ? { ...v, reflectAngle: e.target.checked ? 90 : null } : v))}
                                    label="Reflect"
                                />
                                {t.reflectAngle !== null && (
                                    <>
                                        <input
                                            type="number"
                                            value={t.reflectAngle}
                                            onChange={e => setCustomTransforms(prev => prev.map((v, i) => i === idx ? { ...v, reflectAngle: Number(e.target.value) } : v))}
                                            style={{ width: '64px', padding: '2px 6px', fontSize: '0.75rem', border: '1px solid #ced4da', borderRadius: '4px' }}
                                            title="Mirror axis angle (degrees) — 90° is a left-right flip, 0° is top-bottom"
                                        />
                                        <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.53)' }}>axis°</span>
                                    </>
                                )}
                                <GlassButton
                                    variant="link"
                                    size="sm"
                                    onClick={() => setCustomTransforms(prev => prev.filter((_, i) => i !== idx))}
                                    style={{ padding: '0 4px', color: '#c00' }}
                                >
                                    <MdClose />
                                </GlassButton>
                            </div>
                        ))}
                        <GlassButton
                            variant="outline-secondary"
                            size="sm"
                            onClick={() => setCustomTransforms(prev => [...prev, { cellRef: `#${prev.length + 1}`, rotation: 0, reflectAngle: null }])}
                            style={{ fontSize: '0.75rem' }}
                        >
                            <MdAdd /> Add cell override
                        </GlassButton>
                    </div>
                )}
            </PatternSection>
            </div>

            {/* Seed: label, input, clear and re-roll on one row. */}
            <div style={sectionStyle}>
                <div className="glass-param-row">
                    <label className="glass-param-row-label" style={{ minWidth: '4rem' }}>Seed</label>
                    <input
                        type="number"
                        value={seed ?? ''}
                        placeholder="random"
                        onChange={e => {
                            const v = e.target.value.trim();
                            setSeed(v === '' ? null : parseInt(v, 10));
                        }}
                        style={{
                            width: '80px', padding: '3px 6px', fontSize: '0.78rem',
                            border: '1px solid #ced4da', borderRadius: '4px',
                        }}
                    />
                    {seed !== null && (
                        <button
                            onClick={() => setSeed(null)}
                            title="Clear seed"
                            style={{ border: 'none', background: 'none', cursor: 'pointer', color: 'rgba(0,0,0,0.47)', fontSize: '0.85rem', lineHeight: 1, padding: '2px 4px' }}
                        >
                            ×
                        </button>
                    )}
                    <Tip content="Re-roll random shape attributes">
                        <GlassButton
                            size="sm"
                            variant="outline-secondary"
                            onClick={() => {
                                suppressPreviewRef.current = false;
                                setRerollNonce(n => n + 1);
                                setShadowSeed(drawShadowSeed());
                            }}
                            disabled={isRunning || !lattice}
                            style={{ padding: '2px 8px', display: 'flex', alignItems: 'center' }}
                        >
                            <FaDice />
                        </GlassButton>
                    </Tip>
                    <span style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.4)' }}>
                        {seed === null ? 'unique per run' : 'fixed'}
                    </span>
                </div>
            </div>

            {/* Projection Transformation -- same single-line compaction as Seed above. */}
            <div style={sectionStyle}>
                <div className="glass-param-row">
                    <label className="glass-param-row-label" style={{ minWidth: '4rem' }}>Projection</label>
                    <Tip content={PROJ_METH_HINTS[proj_meth]}>
                        <GlassSelect size="sm"
                            value={proj_meth}
                            onChange={e => setReproj_meth(e.target.value as typeof proj_meth)}
                        >
                            {(['homography', 'radial', 'mvc', 'bounds'] as const).map(t => (
                                <option key={t} value={t} title={PROJ_METH_HINTS[t]}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
                            ))}
                        </GlassSelect>
                    </Tip>
                </div>
            </div>

            </>)}

            {/* Output Layers */}
            <PatternSection title="Output layers" icon={<MdLayers size={13} />} description="Assigns the pattern's output to shapes layers.">

                {outputLayers.length === 0 && (
                    <div style={{ color: 'rgba(0,0,0,0.33)', fontSize: '0.78rem', fontStyle: 'italic', marginBottom: '6px' }}>
                        No output layers — pattern goes to default layer
                    </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '6px' }}>
                    {outputLayers.map((entry, idx) => (
                        <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <span style={{ color: 'rgba(0,0,0,0.4)', fontSize: '0.72rem', minWidth: '1.2rem' }}>
                                {idx + 1}.
                            </span>
                            <GlassSelect size="sm"
                               
                                value={entry.layerId ?? '__new__'}
                                onChange={e => {
                                    if (e.target.value === '__new__') {
                                        handleAddNewShapesLayer(idx);
                                    } else {
                                        const layer = shapeLayers.find(l => l.id === e.target.value);
                                        updateOutputLayerItem(idx, { layerId: e.target.value, color: layer?.color ?? null });
                                    }
                                }}
                            >
                                {onAddShapesLayer && (
                                    <option value="__new__">+ New Shapes Layer</option>
                                )}
                                {shapeLayers.map(l => (
                                    <option key={l.id} value={l.id}>{l.name}</option>
                                ))}
                            </GlassSelect>
                            <ColorPicker
                                title="Override color for this output layer"
                                value={entry.color ? rgbStringToHex(entry.color) : '#888888'}
                                onChange={hex => updateOutputLayerItem(idx, { color: hexToRgbString(hex) })}
                                size={24}
                                style={{ opacity: entry.color ? 1 : 0.35 }}
                            />
                            <button
                                title={entry.color ? 'Clear color override' : 'No color override'}
                                onClick={() => updateOutputLayerItem(idx, { color: entry.color ? null : '106 146 255' })}
                                style={{ border: 'none', background: 'none', cursor: 'pointer', color: entry.color ? '#0d6efd' : '#bbb', padding: '1px 2px', fontSize: '0.7rem', lineHeight: 1, flexShrink: 0 }}
                            >
                                {entry.color ? '●' : '○'}
                            </button>
                            <button
                                onClick={() => removeOutputLayerItem(idx)}
                                disabled={outputLayers.length <= 1}
                                style={{ border: 'none', background: 'none', cursor: outputLayers.length <= 1 ? 'default' : 'pointer', color: outputLayers.length <= 1 ? '#ccc' : '#dc3545', padding: '1px 3px', fontSize: '0.9rem', lineHeight: 1, flexShrink: 0 }}
                            >
                                ×
                            </button>
                        </div>
                    ))}
                </div>

                <GlassButton
                    size="sm"
                    variant="outline-secondary"
                    title="Add output layer" hint="Adds a layer the pattern can be written to." onClick={addOutputLayerItem}
                    style={{ fontSize: '0.76rem', padding: '2px 8px' }}
                >
                    <MdAdd style={{ verticalAlign: 'middle' }} /> Add Output Layer
                </GlassButton>
            </PatternSection>

            {/* Assigning Rule */}
            {outputLayers.length >= 2 && (
                <PatternSection title="Assigning rule" icon={<MdRule size={13} />} description="Which output layer each part of the pattern goes to.">

                    <div style={{ display: 'flex', gap: '6px', marginBottom: assigningRule === 'fit_colors' ? '10px' : 0 }}>
                        {(['none', 'fit_colors'] as AssigningRule[]).map(r => (
                            <button key={r}
                                onClick={() => setAssigningRule(r)}
                                style={{
                                    padding: '3px 10px', border: '1px solid',
                                    borderColor: assigningRule === r ? '#0d6efd' : '#ced4da',
                                    borderRadius: '4px', fontSize: '0.78rem', cursor: 'pointer',
                                    background: assigningRule === r ? 'rgba(13,110,253,0.08)' : 'white',
                                    color: assigningRule === r ? '#0d6efd' : '#555',
                                    fontWeight: assigningRule === r ? 600 : 400,
                                }}>
                                {r === 'none' ? 'None' : 'Fit Colors'}
                            </button>
                        ))}
                    </div>

                    {assigningRule === 'fit_colors' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            {/* Background color */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '0.78rem', color: 'rgba(0,0,0,0.67)', minWidth: '110px' }}>Background Color</span>
                                <ColorPicker
                                    value={rgbStringToHex(fitBgColor)}
                                    onChange={hex => setFitBgColor(hexToRgbString(hex))}
                                    size={28} />
                            </div>

                            {/* Image layer selector */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '0.78rem', color: 'rgba(0,0,0,0.67)', minWidth: '110px' }}>Image Layer</span>
                                {(!imageLayers || imageLayers.length === 0)
                                    ? <span style={{ fontSize: '0.75rem', color: '#dc3545' }}>No image layers with data</span>
                                    : <GlassSelect size="sm"
                                        value={fitImageLayerId ?? ''}
                                        onChange={e => setFitImageLayerId(e.target.value || null)}>
                                        {imageLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                                      </GlassSelect>
                                }
                            </div>

                            {/* Precision controls */}
                            <div style={{ borderTop: '1px solid #f0f0f0', paddingTop: '6px', marginTop: '2px' }}>
                                <div style={{ fontSize: '0.72rem', color: 'rgba(0,0,0,0.47)', marginBottom: '4px' }}>Precision</div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <span style={{ fontSize: '0.75rem', color: 'rgba(0,0,0,0.67)', minWidth: '110px' }}>Tile Size (px)</span>
                                        <GlassInput size="sm" style={{ width: '70px' }} type="number" min={1} max={100}
                                            value={tileSize}
                                            onChange={e => setTileSize(Math.max(1, parseInt(e.target.value) || 1))} />
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <span style={{ fontSize: '0.75rem', color: 'rgba(0,0,0,0.67)', minWidth: '110px' }}>Aggregation</span>
                                        <div style={{ display: 'flex', gap: '4px' }}>
                                            {(['mean', 'median'] as const).map(a => (
                                                <button key={a} onClick={() => setColorAggregation(a)}
                                                    style={{
                                                        padding: '2px 8px', border: '1px solid',
                                                        borderColor: colorAggregation === a ? '#6c757d' : '#ced4da',
                                                        borderRadius: '4px', fontSize: '0.73rem', cursor: 'pointer',
                                                        background: colorAggregation === a ? 'rgba(108,117,125,0.1)' : 'white',
                                                        color: colorAggregation === a ? '#495057' : '#777',
                                                    }}>
                                                    {a.charAt(0).toUpperCase() + a.slice(1)}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <span style={{ fontSize: '0.75rem', color: 'rgba(0,0,0,0.67)', minWidth: '110px' }}>Penalty Exp.</span>
                                        <GlassInput size="sm" style={{ width: '70px' }} type="number" min={1} max={10} step={0.5}
                                            value={penaltyExponent}
                                            onChange={e => setPenaltyExponent(Math.max(1, parseFloat(e.target.value) || 2))} />
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </PatternSection>
            )}

            {/* Run button */}
            <div style={{ padding: '8px 0 0', flexShrink: 0 }}>
                {patternWarnings.length > 0 && (
                    <div data-testid="pattern-warnings" style={{ color: '#92400e', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 4, fontSize: '0.74rem', padding: '4px 8px', marginBottom: '6px', wordBreak: 'break-word' }}>
                        <div style={{ fontWeight: 600 }}>Broken inputs ({patternWarnings.length}) use their defaults:</div>
                        {patternWarnings.map((w, i) => <div key={i}>• {w.message}</div>)}
                    </div>
                )}
                {(error || previewError) && (
                    <div style={{ color: '#dc3545', fontSize: '0.76rem', marginBottom: '6px', wordBreak: 'break-word' }}>
                        {error || previewError}
                    </div>
                )}
                {placeError && <div style={{ color: '#dc3545', fontSize: '0.76rem', marginBottom: '6px', wordBreak: 'break-word' }} data-testid="pattern-place-error">{placeError}</div>}
                <div style={{ padding: '2px 0 4px', fontSize: '0.68rem', color: '#999', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Insert Method</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                    <div className="panel-key-group" style={{ flexShrink: 0 }}>
                        {([
                            { mode: 'manual' as const, label: 'Manual', icon: <FaCog />, description: 'Build the pattern with the Create pattern button below.' },
                            { mode: 'fill' as const, label: 'Fill', icon: <TbResize />, description: 'Drag a box on the canvas: the pattern keeps its scale (lattice cells and face elements) and covers the box with as many rows and columns as it takes, from the box\'s top-left corner.' },
                            { mode: 'fit' as const, label: 'Fit', icon: <TbArrowsMaximize />, description: 'Drag a box on the canvas: the pattern, with its current rows and columns, is squeezed into the box (the lattice and the face elements are scaled to fit).' },
                            { mode: 'stamp' as const, label: 'Stamp', icon: <FaStamp />, description: 'Click on the canvas to place the pattern there, with its current rows and columns.' },
                        ]).map(m => (
                            <Tip key={m.mode} side="top" content={<TipText title={m.label}>{m.description}</TipText>}>
                                <PanelButton data-testid={`pattern-insert-method-${m.mode}`} aria-label={m.label} pressed={insertMode === m.mode}
                                    onClick={() => setInsertMode(m.mode)} style={{ fontSize: '1rem', minWidth: 38 }}>{m.icon}</PanelButton>
                            </Tip>
                        ))}
                    </div>
                    {insertMode === 'fill' && (
                        <Tip side="top" content={<TipText title="Cut at the box">{fillClip ? 'On: the pattern is cut at the dragged box.' : 'Off: the outermost cells may stick out over the box.'}</TipText>}>
                            <PanelButton look="icon" aria-label="Cut at the box" pressed={fillClip} data-testid="pattern-fill-clip" onClick={() => setFillClip(v => !v)}><MdContentCut /></PanelButton>
                        </Tip>
                    )}
                    {insertMode !== 'manual' && (
                        <span style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.55)' }}>{placing ? 'Building…' : insertMode === 'fill' || insertMode === 'fit' ? 'Drag a box on the canvas' : 'Click on the canvas'}</span>
                    )}
                </div>
                <GlassInput size="sm" type="text" value={patternName} placeholder="Pattern name (optional)" data-testid="pattern-name" aria-label="Pattern name"
                    className="mb-2" onChange={e => setPatternName(e.target.value)} />
                <div style={{ display: 'flex', gap: '6px' }} data-testid="pattern-library-row">
                    <Tip content={<TipText title="Save to library">Keeps this pattern (its face elements, the channels they use, the tiling rules and the lattice) in your library, usable in every project. Insert it again from Insert Shape, under Patterns.</TipText>}>
                        <PanelButton look="icon" className="flex-shrink-0" data-testid="pattern-library-save-open" aria-label="Save pattern to library"
                            disabled={!lattice || repetition.every(id => id === '__empty__')} onClick={() => setSaveOpen(true)}><MdBookmarkAdd /></PanelButton>
                    </Tip>
                    <Tip content={<TipText title="Keep parts together">
                        {splitMultipolygons
                            ? 'Off: multi-part results insert as separate, individually selectable shapes.'
                            : 'On: multi-part results insert as one combined path.'}
                    </TipText>}>
                        <PanelButton look="icon" className="flex-shrink-0" aria-label="Keep parts together" pressed={!splitMultipolygons}
                            data-testid="pattern-keep-parts" onClick={() => setSplitMultipolygons(v => !v)}>
                            {splitMultipolygons ? <MdLockOpen /> : <MdLock />}
                        </PanelButton>
                    </Tip>
                    <Tip content={<TipText title="Insert as background">
                        {insertAsBackground
                            ? 'On: the inserted shapes are non-interactable on the canvas (clicks and hovers pass through them); toggle it per shape later in the Properties panel.'
                            : 'Off: the inserted shapes can be clicked and selected on the canvas.'}
                    </TipText>}>
                        <PanelButton look="icon" className="flex-shrink-0" aria-label="Insert as background" pressed={insertAsBackground}
                            data-testid="pattern-insert-as-background" onClick={() => setInsertAsBackground(v => !v)}>
                            <MdWallpaper />
                        </PanelButton>
                    </Tip>
                    {insertMode === 'manual' && (
                    <Tip content={<TipText title="Create pattern">Builds the pattern and inserts it on the canvas.</TipText>}>
                        <PanelButton look="primary" onClick={() => handleRun()} style={{ flex: 1, minWidth: 0 }}
                            disabled={isRunning || repetition.length === 0 || !lattice}>
                            {isRunning ? 'Running…' : 'Create pattern'}
                        </PanelButton>
                    </Tip>
                    )}
                </div>
            </div>
        </div>
    );
}

import { useState, useEffect, useRef, useCallback } from 'react';
import { Button, Form, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { MdClose, MdAdd, MdDragHandle } from 'react-icons/md';
import type { ShapeOriginData, ShapeModuleData } from '../../../types';
import { isReactiveValue, type ReactiveValue } from '../../../reactiveHelpers';
import { perfFetch } from '../../../utils/perf';
import { extractApiErrorMessage } from '../../../utils/apiError';

/** One entry in the shapes dict sent to /api/create-pattern */
export type PatternShapeEntry =
    | { id: string; label: string; shapeClass: string; geom: number[][][] }
    | { id: string; label: string; shapeClass: string; origin: ShapeOriginData };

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

/** 'auto' is omitted from the dropdown below -- it behaves identically to 'homography' today
 *  (lattice_projections.py's _transform_pts already forces a stable fallback for non-quad cells
 *  regardless of which of the two was requested), so it was a confusing duplicate choice, not a
 *  real "smart" mode. Still accepted here for old saved values, migrated to 'homography' on load. */
const PROJ_METH_HINTS: Record<'auto' | 'homography' | 'radial' | 'mvc' | 'bounds', string> = {
    auto: 'Alias for Homography (kept for backward compatibility with old saves).',
    homography: 'Best for 4-sided (quadrilateral) cells — a true perspective-correct mapping. Falls back automatically to Radial for cells with a different vertex count.',
    radial: 'Maps by angle and distance from the cell centroid. Works for any cell shape; best for roughly star-convex/regular cells (triangles, hexagons, ...).',
    mvc: 'Mean value coordinates — a smooth generalized-barycentric mapping. Works for any (even irregular or concave) cell shape; the most robust general-purpose choice.',
    bounds: 'Simple bounding-box stretch, ignoring the cell\'s actual shape. Fastest and most predictable, but distorts non-rectangular cells the most.',
};

export interface CreatePatternParams {
    /** Shape ID of the lattice */
    lattice: string;
    /** Ordered list of shape IDs (with repetitions) */
    face_element_repetition: string[];
    proj_meth: 'auto' | 'homography' | 'radial' | 'mvc' | 'bounds';
    output_layer_assignment: OutputLayerAssignment;
    /** Global RNG seed. null = unique realizations per run/cell. */
    seed: number | null;
    /** Mirror the face element left-right in every other row/column for an alternating look. */
    alternate: boolean;
    /** Which axis `alternate` counts parity on. */
    alternate_axis: 'rows' | 'columns';
    /** Wallpaper-group-based repetition mode (see WALLPAPER_GROUPS below). Only a subset of
     *  the 17 groups is actually implemented server-side (PatternModule._group_transform_for_cell)
     *  — everything else falls back to 'p1' (no-op) rather than faking a transform. */
    repetition_group: WallpaperGroupId;
    /** For repetition_group='custom' — per-cell rotation/reflection overrides, keyed by cell
     *  index (stringified) or "row,col". */
    custom_transforms: Record<string, { rotation: number; reflect: boolean }>;
}

/** Underlying symmetry-lattice class a wallpaper group requires — coarse-grained (5 of the
 *  standard 2D crystal systems), used only to grey out groups that don't apply to the picked
 *  lattice. 'any' groups (p1, p2) work regardless of the lattice's underlying shape. */
export type LatticeSymmetryType = 'rectangular' | 'square' | 'hexagonal' | 'rhombic' | 'other';

export type WallpaperGroupId =
    | 'p1' | 'p2' | 'pm' | 'pg' | 'cm' | 'pmm' | 'pmg' | 'pgg' | 'cmm'
    | 'p4' | 'p4m' | 'p4g' | 'p3' | 'p3m1' | 'p31m' | 'p6' | 'p6m' | 'custom';

interface WallpaperGroupMeta {
    id: WallpaperGroupId;
    label: string;
    /** Which of the 5 underlying lattice shapes this group requires; 'any' = works everywhere. */
    underlying: LatticeSymmetryType | 'any';
    /** True if PatternModule actually implements this group's transform today. */
    implemented: boolean;
    hint: string;
}

/** The 17 wallpaper groups (IUC notation) as a picklist for "Repetition Pattern", plus the
 *  'custom' per-cell-override option. Only p1/p2/pm are implemented server-side as of this pass
 *  (see CHANGELOG) — the rest are listed (so the full picture is visible / not hidden) but
 *  disabled in the dropdown with a "(not yet implemented)" suffix rather than silently aliasing
 *  to p1's no-op behavior. */
const WALLPAPER_GROUPS: WallpaperGroupMeta[] = [
    { id: 'p1',   label: 'p1 — translations only',                         underlying: 'any',         implemented: true,  hint: 'No rotation/reflection — the plain default repetition (translations only).' },
    { id: 'p2',   label: 'p2 — 180° rotations',                            underlying: 'any',         implemented: true,  hint: 'Every other cell (checkerboard parity of row+col) is rotated 180°.' },
    { id: 'pm',   label: 'pm — parallel reflections',                      underlying: 'rectangular', implemented: true,  hint: 'Mirror reflection alternating by column parity.' },
    { id: 'pg',   label: 'pg — glide reflections',                         underlying: 'rectangular', implemented: false, hint: 'Not yet implemented — needs a sub-cell translation offset in addition to reflection.' },
    { id: 'cm',   label: 'cm — reflections + glide (centered)',            underlying: 'rhombic', implemented: false, hint: 'Not yet implemented — needs a centered/rhombic lattice model.' },
    { id: 'pmm',  label: 'pmm — perpendicular reflections',                underlying: 'rectangular', implemented: false, hint: 'Not yet implemented.' },
    { id: 'pmg',  label: 'pmg — reflections + perpendicular glide + 180°', underlying: 'rectangular', implemented: false, hint: 'Not yet implemented.' },
    { id: 'pgg',  label: 'pgg — perpendicular glide reflections + 180°',   underlying: 'rectangular', implemented: false, hint: 'Not yet implemented.' },
    { id: 'cmm',  label: 'cmm — perpendicular reflections + 180° (centered)', underlying: 'rhombic', implemented: false, hint: 'Not yet implemented.' },
    { id: 'p4',   label: 'p4 — 90° rotations',                             underlying: 'square',      implemented: false, hint: 'Not yet implemented.' },
    { id: 'p4m',  label: 'p4m — 90° rotations + reflections at 45°',       underlying: 'square',      implemented: false, hint: 'Not yet implemented.' },
    { id: 'p4g',  label: 'p4g — 90° rotations + reflections + glide',      underlying: 'square',      implemented: false, hint: 'Not yet implemented.' },
    { id: 'p3',   label: 'p3 — 120° rotations',                            underlying: 'hexagonal',   implemented: false, hint: 'Not yet implemented — needs genuine hexagonal-lattice rotation-center math.' },
    { id: 'p3m1', label: 'p3m1 — 120° rotations + reflections (all centers)', underlying: 'hexagonal', implemented: false, hint: 'Not yet implemented.' },
    { id: 'p31m', label: 'p31m — 120° rotations + reflections (not all centers)', underlying: 'hexagonal', implemented: false, hint: 'Not yet implemented.' },
    { id: 'p6',   label: 'p6 — 60° rotations',                             underlying: 'hexagonal',   implemented: false, hint: 'Not yet implemented.' },
    { id: 'p6m',  label: 'p6m — 60° rotations + reflections at 30°',       underlying: 'hexagonal',   implemented: false, hint: 'Not yet implemented.' },
    { id: 'custom', label: 'Custom — per-cell rotation/reflection override', underlying: 'any', implemented: true, hint: 'Pick a reference cell (e.g. "#1") and add a per-cell rotation (deg) + reflect override.' },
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
    /** Returns the [row, col, sub][] cell-position metadata for an inserted lattice shape id
     *  (only set for shapes inserted via the Lattice tab) — used to compute the valid index
     *  range (rows/cols/cell count) for `rel: 'index'` reactive inputs on the pattern's face
     *  elements, shown as a hint once a real lattice is picked. */
    getLatticeCellPositions?: (id: string) => [number, number, number][] | undefined;
    /** Returns the underlying symmetry-lattice class (rectangular/square/hexagonal/rhombic/other)
     *  for an inserted lattice shape id (only set for shapes inserted via the Lattice tab) —
     *  used to grey out wallpaper groups that don't apply to the picked lattice's shape. */
    getLatticeSymmetryType?: (id: string) => LatticeSymmetryType | undefined;
    /** Default selected lattice shape ID */
    defaultLattice?: string | null;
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
    onClose: () => void;
    /** cachedPolygons is provided when the preview already has an up-to-date result */
    onRun: (params: CreatePatternParams, cachedPolygons?: number[][][][]) => void;
    onPreviewUpdate?: (polygons: number[][][][] | null) => void;
    isRunning?: boolean;
    error?: string | null;
}

function hexToRgbString(hex: string): string {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `${r} ${g} ${b}`;
}

function rgbStringToHex(rgb: string): string {
    const [r, g, b] = rgb.split(' ').map(Number);
    return `#${r.toString(16).padStart(2,'0')}${g.toString(16).padStart(2,'0')}${b.toString(16).padStart(2,'0')}`;
}

const BACKGROUND_LATTICE = 'Background Lattice';

/** Recursively walk any value (dict/list/nested ShapeModuleData args+kwargs) collecting
 *  ReactiveValues with rel === 'index' — used to show a valid-range hint once a lattice is
 *  picked, since `subtype` (row_index/col_index/cell_index/row_col_index) determines what the
 *  raw resolved value's actual range is (0..nrows-1, 0..ncols-1, or the product of both). */
function findIndexReactiveValues(value: unknown, out: ReactiveValue[] = []): ReactiveValue[] {
    if (value == null) return out;
    if (isReactiveValue(value)) {
        if (value.rel === 'index') out.push(value);
        return out;
    }
    if (Array.isArray(value)) {
        for (const v of value) findIndexReactiveValues(v, out);
        return out;
    }
    if (typeof value === 'object') {
        for (const v of Object.values(value as Record<string, unknown>)) findIndexReactiveValues(v, out);
    }
    return out;
}

function findIndexReactiveValuesInOrigin(origin: ShapeOriginData | undefined, out: ReactiveValue[] = []): ReactiveValue[] {
    if (!origin) return out;
    if (origin.type === 'smart') {
        findIndexReactiveValues(origin.args, out);
    } else if (origin.type === 'module') {
        const walkModule = (m: ShapeModuleData | string | undefined) => {
            if (!m || typeof m === 'string') return;
            findIndexReactiveValues(m.args, out);
            findIndexReactiveValues(m.kwargs, out);
            if (m.shape && typeof m.shape !== 'string') walkModule(m.shape);
        };
        walkModule(origin.module);
    }
    return out;
}

/** row/col dimensions available for the picked lattice, from its own cell_positions metadata. */
function latticeDims(cellPositions: [number, number, number][] | undefined): { nrows: number; ncols: number } | null {
    if (!cellPositions || cellPositions.length === 0) return null;
    let maxRow = 0, maxCol = 0;
    for (const [r, c] of cellPositions) {
        if (r > maxRow) maxRow = r;
        if (c > maxCol) maxCol = c;
    }
    return { nrows: maxRow + 1, ncols: maxCol + 1 };
}

const CP_KEY = 'create-pattern-panel-last';
function lsGetCP(): Record<string, unknown> {
    try { return JSON.parse(localStorage.getItem(CP_KEY) ?? 'null') ?? {}; } catch { return {}; }
}

const sectionStyle: React.CSSProperties = {
    padding: '10px 12px',
    borderBottom: '1px solid #f0f0f0',
};

export default function CreatePatternPanel({
    shapeEntries,
    shapesData,
    getLatticeCellPositions,
    getLatticeSymmetryType,
    defaultLattice,
    defaultModuleLabel,
    shapeLayers = [],
    activeLayerId,
    imageLayers,
    onAddShapesLayer,
    onClose,
    onRun,
    onPreviewUpdate,
    isRunning = false,
    error = null,
}: CreatePatternPanelProps) {
    const ids = shapeEntries.map(e => e.id);
    const layerIds = shapeLayers.map(l => l.id);

    const [lattice, setLattice] = useState<string>(() => {
        const sv = lsGetCP().lattice as string | undefined;
        if (sv && (sv === BACKGROUND_LATTICE || ids.includes(sv))) return sv;
        return defaultLattice && ids.includes(defaultLattice) ? defaultLattice : BACKGROUND_LATTICE;
    });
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
    const [proj_meth, setReproj_meth] = useState<'auto' | 'homography' | 'radial' | 'mvc' | 'bounds'>(() => {
        // 'auto' and 'homography' behave identically today (lattice_projections.py's
        // _transform_pts already forces a stable fallback for non-quad cells regardless of which
        // of the two was requested), so 'auto' was a confusing duplicate choice rather than a
        // real "smart" mode -- dropped from the dropdown below. Old saved values still get
        // migrated forward so a returning user's choice doesn't silently change behavior.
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
    const [alternate, setAlternate] = useState<boolean>(() =>
        (lsGetCP().alternate as boolean) ?? false
    );
    const [alternateAxis, setAlternateAxis] = useState<'rows' | 'columns'>(() =>
        (lsGetCP().alternateAxis as 'rows' | 'columns') ?? 'rows'
    );
    const [repetitionGroup, setRepetitionGroup] = useState<WallpaperGroupId>(() =>
        (lsGetCP().repetitionGroup as WallpaperGroupId) ?? 'p1'
    );
    /** Custom per-cell overrides, keyed by cell ref string ("#<index>" or "row,col") typed by
     *  the user -- deliberately a lightweight list editor rather than reusing the full
     *  bind-to-cell pick-mode UI (that infrastructure targets picking a *shape* to bind an
     *  input to; here we need to reference an already-placed lattice *cell index*, which
     *  latticeCellPositionsByShapeIdRef/cell_positions already expose via the same "#1"-style
     *  labeling used elsewhere in this panel's reactive-input hints). */
    const [customTransforms, setCustomTransforms] = useState<Array<{ cellRef: string; rotation: number; reflect: boolean }>>(() => {
        const sv = lsGetCP().customTransforms;
        return Array.isArray(sv) ? sv as Array<{ cellRef: string; rotation: number; reflect: boolean }> : [];
    });
    const [previewing, setPreviewing] = useState(false);
    /** Surfaces a failed auto-preview request the same way a failed "Create Pattern" run does —
     *  previously the preview fetch discarded any error response entirely (just returned null),
     *  so a backend failure showed as "nothing happened" with no indication why. */
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [rerollNonce, setRerollNonce] = useState(0);
    const suppressPreviewRef = useRef(false);
    const previewAbortRef = useRef<AbortController | null>(null);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Persist form state to localStorage
    useEffect(() => {
        localStorage.setItem(CP_KEY, JSON.stringify({
            lattice, repetition, proj_meth, outputLayers,
            splitMultipolygons, assigningRule, fitBgColor, fitImageLayerId,
            tileSize, colorAggregation, penaltyExponent, seed, alternate, alternateAxis,
            repetitionGroup, customTransforms,
        }));
    }, [lattice, repetition, proj_meth, outputLayers, splitMultipolygons, assigningRule, fitBgColor, fitImageLayerId, tileSize, colorAggregation, penaltyExponent, seed, alternate, alternateAxis, repetitionGroup, customTransforms]);

    /** {cellRef: {rotation, reflect}} sent to the backend for repetition_group='custom'. */
    const buildCustomTransformsPayload = useCallback((): Record<string, { rotation: number; reflect: boolean }> => {
        const out: Record<string, { rotation: number; reflect: boolean }> = {};
        for (const t of customTransforms) {
            const ref = t.cellRef.trim().replace(/^#/, '');
            if (!ref) continue;
            out[ref] = { rotation: Number(t.rotation) || 0, reflect: !!t.reflect };
        }
        return out;
    }, [customTransforms]);
    /** Key (JSON body string) of the last successfully completed preview */
    const lastCacheKeyRef = useRef<string | null>(null);
    /** Polygons from the last successfully completed preview */
    const lastResultRef = useRef<number[][][][] | null>(null);
    /** Currently in-flight request, so identical concurrent triggers can share it */
    const inFlightRef = useRef<{ key: string; promise: Promise<number[][][][] | null> } | null>(null);

    // Debounced live preview whenever params change
    useEffect(() => {
        if (!onPreviewUpdate) return;

        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(async () => {
            // If preview was frozen after a run (and nothing meaningful changed), show cached result
            if (suppressPreviewRef.current) {
                suppressPreviewRef.current = false;
                if (lastResultRef.current !== null) onPreviewUpdate(lastResultRef.current);
                return;
            }

            if (lattice === BACKGROUND_LATTICE || lattice === '' || repetition.length === 0) {
                onPreviewUpdate(null);
                lastCacheKeyRef.current = null;
                lastResultRef.current = null;
                setPreviewError(null);
                return;
            }

            // Build the API body (no nonce — backend ignores it anyway, but keep clean)
            const body = {
                lattice, face_element_repetition: repetition, proj_meth, seed, shapes: shapesData,
                alternate, alternate_axis: alternateAxis,
                repetition_group: repetitionGroup,
                custom_transforms: repetitionGroup === 'custom' ? buildCustomTransformsPayload() : undefined,
                cell_positions: (alternate || repetitionGroup !== 'p1') ? getLatticeCellPositions?.(lattice) : undefined,
            };
            // Cache key includes nonce so Re-roll always busts it
            let key: string;
            try {
                key = JSON.stringify({ ...body, rerollNonce });
            } catch {
                key = '';
            }

            // ── Cache hit: params unchanged since last completed request ──────────
            if (key && key === lastCacheKeyRef.current) {
                onPreviewUpdate(lastResultRef.current);
                return;
            }

            // ── In-flight deduplication: same request already running ─────────────
            if (key && inFlightRef.current?.key === key) {
                setPreviewing(true);
                try {
                    onPreviewUpdate(await inFlightRef.current.promise);
                } catch { /* aborted / network */ } finally {
                    setPreviewing(false);
                }
                return;
            }

            // ── New request ───────────────────────────────────────────────────────
            previewAbortRef.current?.abort();
            const ctrl = new AbortController();
            previewAbortRef.current = ctrl;

            const promise: Promise<number[][][][] | null> = perfFetch('create-pattern', '/api/create-pattern', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: ctrl.signal,
                body: JSON.stringify(body),
            }).then(async res => {
                if (!res.ok) {
                    // Previously discarded entirely — a backend failure looked identical to "no
                    // preview yet", with no indication anything had gone wrong. Use the same
                    // extractApiErrorMessage() JSON/HTML/traceback fallback chain SmartShapeForm.tsx
                    // and ChainModulesPanel.tsx use, instead of only reading `data.error`.
                    setPreviewError(await extractApiErrorMessage(res));
                    return null;
                }
                const data = await res.json();
                setPreviewError(null);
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
            });

            if (key) inFlightRef.current = { key, promise };
            setPreviewing(true);

            try {
                const result = await promise;
                if (!ctrl.signal.aborted) {
                    if (key) {
                        lastCacheKeyRef.current = key;
                        lastResultRef.current = result;
                        inFlightRef.current = null;
                    }
                    onPreviewUpdate(result);
                }
            } catch { /* aborted */ } finally {
                if (!ctrl.signal.aborted) setPreviewing(false);
            }
        }, 400);

        return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
    }, [lattice, repetition, proj_meth, seed, rerollNonce, shapesData, onPreviewUpdate, alternate, alternateAxis, getLatticeCellPositions, repetitionGroup, customTransforms, buildCustomTransformsPayload]);

    // Clear preview on unmount
    useEffect(() => {
        return () => {
            previewAbortRef.current?.abort();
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

    function handleRun() {
        const rule: AssigningRule = outputLayers.length >= 2 ? assigningRule : 'none';
        const params: CreatePatternParams = {
            lattice,
            face_element_repetition: repetition,
            proj_meth,
            seed,
            alternate,
            alternate_axis: alternateAxis,
            repetition_group: repetitionGroup,
            custom_transforms: repetitionGroup === 'custom' ? buildCustomTransformsPayload() : {},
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
                lattice, face_element_repetition: repetition, proj_meth, seed, shapes: shapesData, rerollNonce,
                alternate, alternate_axis: alternateAxis,
                repetition_group: repetitionGroup,
                custom_transforms: repetitionGroup === 'custom' ? buildCustomTransformsPayload() : undefined,
                cell_positions: (alternate || repetitionGroup !== 'p1') ? getLatticeCellPositions?.(lattice) : undefined,
            });
            if (key && key === lastCacheKeyRef.current && lastResultRef.current) {
                cached = lastResultRef.current;
            }
        } catch { /* ignore */ }
        suppressPreviewRef.current = true;
        onRun(params, cached);
    }

    return (
        <div>
            {/* Header */}
            {/* <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '8px 12px', borderBottom: '1px solid #dee2e6',
                background: '#f8f9fa', flexShrink: 0,
            }}>
                <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>
                    Create Pattern
                    {previewing && <span style={{ fontSize: '0.7rem', color: '#888', marginLeft: '6px' }}>…</span>}
                </span>
                <button onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#666', padding: '2px', fontSize: '1.1rem', lineHeight: 1 }}>
                    <MdClose />
                </button>
            </div> */}

            {/* Lattice */}
            <div style={sectionStyle}>
                {/* <label style={{ fontWeight: 600, marginBottom: '4px', display: 'block', color: '#555' }}>
                    Lattice
                </label> */}
                <Form.Select
                    size="sm"
                    value={lattice}
                    onChange={e => setLattice(e.target.value)}
                    style={{ fontSize: '0.8rem' }}
                >
                    <option value={BACKGROUND_LATTICE}>{BACKGROUND_LATTICE}</option>
                    {shapeEntries.map((e, i) => (
                        <option key={i} value={e.id}>{e.label}</option>
                    ))}
                </Form.Select>
                {lattice === BACKGROUND_LATTICE && (
                    <div style={{ fontSize: '0.73rem', color: '#888', marginTop: '3px' }}>
                        Select a shape as lattice to enable preview
                    </div>
                )}
                {/* Valid-range hint for any rel:'index' reactive input used by the face elements in
                    this pattern, now that a real lattice (with real dimensions) is picked — the
                    row/col/cell index range isn't knowable earlier, while editing the shape itself,
                    since which lattice it'll end up in isn't decided yet at that point. */}
                {lattice !== BACKGROUND_LATTICE && (() => {
                    const dims = latticeDims(getLatticeCellPositions?.(lattice));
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
            </div>

            {/* Face Elements */}
            <div style={{ ...sectionStyle, flex: 1 }}>
                <label style={{ fontWeight: 600, marginBottom: '6px', display: 'block', color: '#555' }}>
                    Face Elements
                </label>
                <div style={{ fontSize: '0.73rem', color: '#888', marginBottom: '6px' }}>
                    Order and repetition of shapes in lattice cells
                </div>

                {repetition.length === 0 && (
                    <div style={{ color: '#aaa', fontSize: '0.78rem', fontStyle: 'italic', marginBottom: '6px' }}>
                        No face elements — all cells will be empty
                    </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '6px' }}>
                    {repetition.map((item, idx) => (
                        <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <MdDragHandle style={{ color: '#bbb', flexShrink: 0 }} />
                            <span style={{ color: '#999', fontSize: '0.72rem', minWidth: '1.2rem' }}>
                                {idx + 1}.
                            </span>
                            <Form.Select
                                size="sm"
                                value={item}
                                onChange={e => updateRepetitionItem(idx, e.target.value)}
                                style={{ fontSize: '0.78rem', flex: 1 }}
                            >
                                <option value="__empty__">(empty)</option>
                                {shapeEntries.map((e, i) => (
                                    <option key={i} value={e.id}>{e.label}</option>
                                ))}
                            </Form.Select>
                            <button
                                onClick={() => removeRepetitionItem(idx)}
                                style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#dc3545', padding: '1px 3px', fontSize: '0.9rem', lineHeight: 1, flexShrink: 0 }}
                            >
                                ×
                            </button>
                        </div>
                    ))}
                </div>

                <Button
                    size="sm"
                    variant="outline-secondary"
                    onClick={addRepetitionItem}
                    disabled={shapeEntries.length === 0}
                    style={{ fontSize: '0.76rem', padding: '2px 8px' }}
                >
                    <MdAdd style={{ verticalAlign: 'middle' }} /> Add Shape
                </Button>
            </div>

            {/* Transformation */}
            <div style={sectionStyle}>
                <label style={{ fontWeight: 600, marginBottom: '6px', display: 'block', color: '#555' }}>
                    Transformation
                </label>
                <OverlayTrigger placement="top" overlay={<Tooltip>{PROJ_METH_HINTS[proj_meth]}</Tooltip>}>
                    <select
                        value={proj_meth}
                        onChange={e => setReproj_meth(e.target.value as typeof proj_meth)}
                        style={{
                            padding: '3px 8px', border: '1px solid #ced4da',
                            borderRadius: '4px', fontSize: '0.78rem', cursor: 'pointer',
                            background: 'white', color: '#555',
                        }}
                    >
                        {(['homography', 'radial', 'mvc', 'bounds'] as const).map(t => (
                            <option key={t} value={t} title={PROJ_METH_HINTS[t]}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>
                        ))}
                    </select>
                </OverlayTrigger>
            </div>

            {/* Alternate repetition */}
            <div style={sectionStyle}>
                <label style={{ fontWeight: 600, marginBottom: '6px', display: 'block', color: '#555' }}>
                    Repetition
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <OverlayTrigger placement="top" overlay={<Tooltip>Mirrors the face element left-right in every other row (or column), so a single shape alternates between its normal and mirrored orientation across the pattern.</Tooltip>}>
                        <div>
                            <Form.Check
                                type="checkbox"
                                id="alternate-repetition"
                                checked={alternate}
                                onChange={e => setAlternate(e.target.checked)}
                                label="Alternate"
                                style={{ fontSize: '0.82rem', margin: 0 }}
                            />
                        </div>
                    </OverlayTrigger>
                    {alternate && (
                        <select
                            value={alternateAxis}
                            onChange={e => setAlternateAxis(e.target.value as 'rows' | 'columns')}
                            style={{
                                padding: '3px 8px', border: '1px solid #ced4da',
                                borderRadius: '4px', fontSize: '0.78rem', cursor: 'pointer',
                                background: 'white', color: '#555',
                            }}
                        >
                            <option value="rows">Rows</option>
                            <option value="columns">Columns</option>
                        </select>
                    )}
                </div>
                {alternate && !getLatticeCellPositions?.(lattice) && lattice !== BACKGROUND_LATTICE && (
                    <div style={{ fontSize: '0.7rem', color: '#b45309', marginTop: '4px' }}>
                        No row/column metadata for this lattice — Alternate has no effect. Insert the lattice via the Lattice tab to get cell positions.
                    </div>
                )}
            </div>

            {/* Wallpaper-group repetition pattern */}
            <div style={sectionStyle}>
                <label style={{ fontWeight: 600, marginBottom: '6px', display: 'block', color: '#555' }}>
                    Repetition Pattern
                </label>
                {(() => {
                    const symType = getLatticeSymmetryType?.(lattice);
                    return (
                        <>
                            <select
                                value={repetitionGroup}
                                onChange={e => setRepetitionGroup(e.target.value as WallpaperGroupId)}
                                style={{
                                    width: '100%', padding: '4px 8px', border: '1px solid #ced4da',
                                    borderRadius: '4px', fontSize: '0.78rem', cursor: 'pointer',
                                    background: 'white', color: '#555',
                                }}
                            >
                                {WALLPAPER_GROUPS.map(g => {
                                    const applies = g.underlying === 'any' || !symType || g.underlying === symType;
                                    const disabled = !g.implemented || !applies;
                                    const suffix = !g.implemented ? ' (not yet implemented)' : (!applies ? ` (needs ${g.underlying} lattice)` : '');
                                    return (
                                        <option key={g.id} value={g.id} disabled={disabled} title={g.hint}>
                                            {g.label}{suffix}
                                        </option>
                                    );
                                })}
                            </select>
                            <div style={{ fontSize: '0.7rem', color: '#777', marginTop: '4px' }}>
                                {WALLPAPER_GROUPS.find(g => g.id === repetitionGroup)?.hint}
                            </div>
                            {(repetitionGroup === 'p2' || repetitionGroup === 'pm' || repetitionGroup === 'custom')
                                && !getLatticeCellPositions?.(lattice) && lattice !== BACKGROUND_LATTICE && (
                                <div style={{ fontSize: '0.7rem', color: '#b45309', marginTop: '4px' }}>
                                    No row/column metadata for this lattice — this repetition pattern has no effect. Insert the lattice via the Lattice tab to get cell positions.
                                </div>
                            )}
                        </>
                    );
                })()}

                {repetitionGroup === 'custom' && (
                    <div style={{ marginTop: '8px' }}>
                        <div style={{ fontSize: '0.7rem', color: '#777', marginBottom: '6px' }}>
                            Reference a cell by its index (e.g. <code>#1</code>) or <code>row,col</code> (from the
                            lattice's cell_positions) and give it a rotation (degrees) and/or a left-right reflection.
                            Cells not listed here use the face element unmodified.
                        </div>
                        {customTransforms.map((t, idx) => (
                            <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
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
                                <span style={{ fontSize: '0.72rem', color: '#777' }}>deg</span>
                                <Form.Check
                                    type="checkbox"
                                    id={`custom-reflect-${idx}`}
                                    checked={t.reflect}
                                    onChange={e => setCustomTransforms(prev => prev.map((v, i) => i === idx ? { ...v, reflect: e.target.checked } : v))}
                                    label="Reflect"
                                    style={{ fontSize: '0.75rem', margin: 0 }}
                                />
                                <Button
                                    variant="link"
                                    size="sm"
                                    onClick={() => setCustomTransforms(prev => prev.filter((_, i) => i !== idx))}
                                    style={{ padding: '0 4px', color: '#c00' }}
                                >
                                    <MdClose />
                                </Button>
                            </div>
                        ))}
                        <Button
                            variant="outline-secondary"
                            size="sm"
                            onClick={() => setCustomTransforms(prev => [...prev, { cellRef: `#${prev.length + 1}`, rotation: 0, reflect: false }])}
                            style={{ fontSize: '0.75rem' }}
                        >
                            <MdAdd /> Add cell override
                        </Button>
                    </div>
                )}
            </div>

            {/* Seed */}
            <div style={sectionStyle}>
                <label style={{ fontWeight: 600, marginBottom: '6px', display: 'block', color: '#555' }}>
                    Seed
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input
                        type="number"
                        value={seed ?? ''}
                        placeholder="random"
                        onChange={e => {
                            const v = e.target.value.trim();
                            setSeed(v === '' ? null : parseInt(v, 10));
                        }}
                        style={{
                            width: '90px', padding: '3px 6px', fontSize: '0.78rem',
                            border: '1px solid #ced4da', borderRadius: '4px',
                        }}
                    />
                    {seed !== null && (
                        <button
                            onClick={() => setSeed(null)}
                            title="Clear seed"
                            style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#888', fontSize: '0.85rem', lineHeight: 1, padding: '2px 4px' }}
                        >
                            ×
                        </button>
                    )}
                    <span style={{ fontSize: '0.72rem', color: '#999' }}>
                        {seed === null ? 'unique per run' : 'fixed realizations'}
                    </span>
                </div>
            </div>

            {/* Output Layers */}
            <div style={sectionStyle}>
                <label style={{ fontWeight: 600, marginBottom: '6px', display: 'block', color: '#555' }}>
                    Output Layers
                </label>
                <div style={{ fontSize: '0.73rem', color: '#888', marginBottom: '6px' }}>
                    Assign pattern output to shapes layers
                </div>

                {outputLayers.length === 0 && (
                    <div style={{ color: '#aaa', fontSize: '0.78rem', fontStyle: 'italic', marginBottom: '6px' }}>
                        No output layers — pattern goes to default layer
                    </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '6px' }}>
                    {outputLayers.map((entry, idx) => (
                        <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <span style={{ color: '#999', fontSize: '0.72rem', minWidth: '1.2rem' }}>
                                {idx + 1}.
                            </span>
                            <Form.Select
                                size="sm"
                                value={entry.layerId ?? '__new__'}
                                onChange={e => {
                                    if (e.target.value === '__new__') {
                                        handleAddNewShapesLayer(idx);
                                    } else {
                                        const layer = shapeLayers.find(l => l.id === e.target.value);
                                        updateOutputLayerItem(idx, { layerId: e.target.value, color: layer?.color ?? null });
                                    }
                                }}
                                style={{ fontSize: '0.75rem', flex: 1 }}
                            >
                                {onAddShapesLayer && (
                                    <option value="__new__">+ New Shapes Layer</option>
                                )}
                                {shapeLayers.map(l => (
                                    <option key={l.id} value={l.id}>{l.name}</option>
                                ))}
                            </Form.Select>
                            <input
                                type="color"
                                title="Override color for this output layer"
                                value={entry.color ? rgbStringToHex(entry.color) : '#888888'}
                                onChange={e => updateOutputLayerItem(idx, { color: hexToRgbString(e.target.value) })}
                                style={{ width: 24, height: 22, padding: 1, border: '1px solid #ccc', borderRadius: 3, cursor: 'pointer', background: 'none', flexShrink: 0, opacity: entry.color ? 1 : 0.35 }}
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

                <Button
                    size="sm"
                    variant="outline-secondary"
                    onClick={addOutputLayerItem}
                    style={{ fontSize: '0.76rem', padding: '2px 8px' }}
                >
                    <MdAdd style={{ verticalAlign: 'middle' }} /> Add Output Layer
                </Button>
            </div>

            {/* Split Multipolygons */}
            <div style={sectionStyle}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Form.Check
                        type="checkbox"
                        id="split-multipolygons"
                        checked={splitMultipolygons}
                        onChange={e => setSplitMultipolygons(e.target.checked)}
                        label="Split Multipolygons"
                        style={{ fontSize: '0.82rem', margin: 0 }}
                    />
                </div>
            </div>

            {/* Assigning Rule */}
            {outputLayers.length >= 2 && (
                <div style={sectionStyle}>
                    <label style={{ fontWeight: 600, marginBottom: '6px', display: 'block', color: '#555' }}>
                        Assigning Rule
                    </label>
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
                                <span style={{ fontSize: '0.78rem', color: '#555', minWidth: '110px' }}>Background Color</span>
                                <input type="color"
                                    value={rgbStringToHex(fitBgColor)}
                                    onChange={e => setFitBgColor(hexToRgbString(e.target.value))}
                                    style={{ width: 28, height: 24, padding: 1, border: '1px solid #ccc', borderRadius: 3, cursor: 'pointer' }} />
                            </div>

                            {/* Image layer selector */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ fontSize: '0.78rem', color: '#555', minWidth: '110px' }}>Image Layer</span>
                                {(!imageLayers || imageLayers.length === 0)
                                    ? <span style={{ fontSize: '0.75rem', color: '#dc3545' }}>No image layers with data</span>
                                    : <Form.Select size="sm"
                                        value={fitImageLayerId ?? ''}
                                        onChange={e => setFitImageLayerId(e.target.value || null)}
                                        style={{ fontSize: '0.78rem', flex: 1 }}>
                                        {imageLayers.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                                      </Form.Select>
                                }
                            </div>

                            {/* Precision controls */}
                            <div style={{ borderTop: '1px solid #f0f0f0', paddingTop: '6px', marginTop: '2px' }}>
                                <div style={{ fontSize: '0.72rem', color: '#888', marginBottom: '4px' }}>Precision</div>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <span style={{ fontSize: '0.75rem', color: '#555', minWidth: '110px' }}>Tile Size (px)</span>
                                        <Form.Control size="sm" type="number" min={1} max={100}
                                            value={tileSize}
                                            onChange={e => setTileSize(Math.max(1, parseInt(e.target.value) || 1))}
                                            style={{ fontSize: '0.78rem', width: '70px' }} />
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <span style={{ fontSize: '0.75rem', color: '#555', minWidth: '110px' }}>Aggregation</span>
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
                                        <span style={{ fontSize: '0.75rem', color: '#555', minWidth: '110px' }}>Penalty Exp.</span>
                                        <Form.Control size="sm" type="number" min={1} max={10} step={0.5}
                                            value={penaltyExponent}
                                            onChange={e => setPenaltyExponent(Math.max(1, parseFloat(e.target.value) || 2))}
                                            style={{ fontSize: '0.78rem', width: '70px' }} />
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* Run button */}
            <div style={{ padding: '10px 12px', borderTop: '1px solid #dee2e6', flexShrink: 0, background: '#fafafa' }}>
                {(error || previewError) && (
                    <div style={{ color: '#dc3545', fontSize: '0.76rem', marginBottom: '6px', wordBreak: 'break-word' }}>
                        {error || previewError}
                    </div>
                )}
                <div style={{ display: 'flex', gap: '6px' }}>
                    <Button
                        size="sm"
                        variant="outline-secondary"
                        onClick={() => {
                            suppressPreviewRef.current = false;
                            setRerollNonce(n => n + 1);
                        }}
                        disabled={isRunning || lattice === BACKGROUND_LATTICE || lattice === ''}
                        title="Generate a new random realization"
                        style={{ fontSize: '0.82rem', flexShrink: 0 }}
                    >
                        Re-roll
                    </Button>
                    <Button
                        size="sm"
                        variant="primary"
                        onClick={handleRun}
                        disabled={isRunning || repetition.length === 0 || lattice === BACKGROUND_LATTICE || lattice === ''}
                        style={{ flex: 1, fontSize: '0.82rem' }}
                    >
                        {isRunning ? 'Running…' : 'Create Pattern'}
                    </Button>
                </div>
            </div>
        </div>
    );
}

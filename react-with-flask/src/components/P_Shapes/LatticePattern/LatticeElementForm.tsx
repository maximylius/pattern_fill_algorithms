import type { OffsetMarker } from '../SmartShape/smartShapeMarkers';
import { useState, useEffect, useRef, useMemo } from 'react';
import { GlassButton } from '../GlassForm/GlassButton';
import { PanelButton } from '../GlassForm/PanelButton';
import { GlassInput, GlassSelect, GlassCheck } from '../GlassForm/GlassInput';
import { GlassBadge } from '../GlassForm/GlassBadge';
import { GlassSpinner } from '../GlassForm/GlassSpinner';
import { GlassParamRow } from '../GlassForm/GlassParamRow';
import { Tip, TipText } from '../../ui/Tooltip';
import { AccordionSection } from '../SmartShape/AccordionSection';
import { FollowCameraToggle } from '../SmartShape/FollowCameraToggle';
import BrowseLatticesModal, { LatticeGlyph } from './BrowseLatticesModal';
import { ParamRow } from '../SmartShape/ParamRow';
import { useEditorStore } from '../../../stores/editorStore';
import { MdTune, MdOutlineTransform, MdOpenWith, MdCenterFocusStrong, MdShuffle, MdGradient, MdRestartAlt, MdAddLocationAlt, MdOpenInFull, MdMoreHoriz } from 'react-icons/md';
import { ParameterRenderer, NumericInput, TooltipLabel } from '../SmartShape/ParameterRenderer';
import { prepareArgsForApi, appliesWhenHolds, type ParamInfo } from '../../../parameterHelpers';
import { cachedFetch } from '../../../apiCache';
import { perfFetch } from '../../../utils/perf';
import { buildInputLayersPayload, inputLayersSignature } from './patternImageLayers';
import type { ImageLayerOption } from './CreatePatternPanel';

export type LatticeParams = ParamInfo[];
export type LatticesData = Record<string, LatticeParams>;

/** Minimal entry describing an existing on-canvas shape, for the face-element picker below —
 *  same {id, label} shape ChainModulesPanel's ShapeSelector consumes. */
export type FaceElementShapeEntry = { id: string; label: string };

/** Full shape data needed to send a shape to /api/create-pattern as a face element — same shape
 *  ChainModulesPanel's `shapesFullData` prop and CreatePatternPanel's `PatternShapeEntry` use. */
export type FaceElementShapeData = {
    id: string;
    label: string;
    shapeClass: string;
    geom?: number[][][];
    origin?: unknown;
};

type LatticeElementFormProps = {
    onUpdate: (latticeData: { name: string; args: Record<string, unknown>; row_index: number; col_index: number; el_index?: number; polygons?: number[][][][]; centered_index?: number; cell_positions?: [number, number, number][];
}) => void;
    // `args` is the generator params that produced `polygons` (ROADMAP_DATABASE.md: lattice-tab
    // insertions need to carry a recipe, not just baked geometry, same as smart shapes -- see
    // useLatticeInsertion.ts's own doc comment for how this becomes ShapeOriginData{type:'lattice'}).
    onInsertCenterElement?: (polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][], args?: Record<string, unknown>) => void;
    onInsertLattice?: (polygons: number[][][][], latticeName: string, cellPositions?: [number, number, number][], args?: Record<string, unknown>) => void;
    /** Pre-fetched data — skips network requests when provided */
    preloadedLatticesData?: LatticesData;
    /** Called whenever the draggable curvature handle's position/value changes (or it stops
     *  applying — no curvature param, or nothing built yet — with null), so the canvas-owning
     *  parent can render it. */
    onCurvatureHandleChange?: (handle: CurvatureHandle | null) => void;
    /** Click-on-canvas-to-set for the anchor param — same mechanism SmartShapeForm's offset
     *  triples use (P_Shapes.tsx's onStartAnchorPick). Lattice anchor_x/anchor_y are absolute
     *  canvas units already (no radius-factor scaling, unlike the smart-shape offset triples),
     *  so a clicked point maps straight through with no conversion. */
    onStartAnchorPick?: (callback: (x: number, y: number) => void) => void;
    /** Clicking "Pick"/"picking…" a second time cancels pick mode instead of silently re-arming
     *  an equivalent listener. */
    onCancelAnchorPick?: () => void;
    /** External request to select a lattice type (+ optional pre-filled args), e.g. from Detect
     *  Pattern's "Use this candidate" action. Applied once when it changes to a non-null value
     *  (matched against `latticesData`'s keys), then `onExternalSelectionApplied` fires so the
     *  caller can clear it -- this is a one-shot trigger, not a controlled prop. */
    externalSelection?: { name: string; args?: Record<string, unknown> } | null;
    onExternalSelectionApplied?: () => void;
    /** The preview is the shape insert's ghost: the polygons (generated at anchor 0) and which one is the centre cell; null clears it. */
    onGhostUpdate?: (polygons: number[][][][] | null, centerIndex: number | null) => void;
    /** The preview's draggable anchor (an x on the centre cell, the same marker the shape preview has); null when there is no preview. */
    onAnchorMarkerChange?: (marker: OffsetMarker | null) => void;
    /** The centre cell's bounding box (ghost coordinates) with the handlers its scale / rotate handles drive; null when no preview is shown. */
    onCellBoxChange?: (box: CellBox | null) => void;
    /** The project's image layers: a lattice parameter `image_layer` (Voronoi) picks one, and the generate request carries its pixels. */
    imageLayers?: ImageLayerOption[];
    /** Where the form remembers its last settings (localStorage); null: nowhere, and none are restored (an embedded use that must not touch Create Pattern's). */
    storageKey?: string | null;
    /** False: a newly selected lattice keeps the size it comes with (embedded use on a saved lattice); default true: it is scaled once to fit the canvas. */
    fitToCanvas?: boolean;
    /** False: this form never touches the canvas ghost's extra scale (an embedding form owns it); default true. */
    manageGhostScale?: boolean;
    /** False while the panel is minimized: the form stays mounted, the preview must not. */
    previewActive?: boolean;
    /** The same two camera-follow switches as the shape insert (state lives in P_Shapes). */
    positionFollowsCamera?: boolean;
    onPositionFollowsCameraChange?: (v: boolean) => void;
    /** Double click on the position toggle: back to the middle of the view (and following). */
    onPositionFollowsCameraReset?: () => void;
    sizeFollowsCamera?: boolean;
    onSizeFollowsCameraChange?: (v: boolean) => void;
    /** Where an insert lands: the camera centre, or the frozen centre while position doesn't follow the camera. */
    getInsertCenter?: () => { x: number; y: number };
    /** Offset of the preview from that centre (shared slot with the shape insert's anchor marker). */
    ghostAnchorOffsetRef?: { current: { x: number; y: number } };
};

/** A draggable on-canvas handle for a lattice's curvature param — horizontal drag distance
 *  from the handle's own (fixed) position maps to a curvature delta, mirroring how the on-canvas
 *  skew handle works. x/y are the handle's absolute SVG position (right-center edge of the last
 *  built lattice's bounding box); value is the curvature at render time, snapshotted by the
 *  dragging overlay at drag-start so it can compute new absolute values as the drag progresses. */
export type CurvatureHandle = {
    x: number;
    y: number;
    value: number;
    onDrag: (newValue: number) => void;
};

/** Named parameter presets per lattice type, offered as a quick-apply shortcut.
 *  Extend this map to add presets for other lattice types. */
const LATTICE_PRESETS: Record<string, { label: string; args: Record<string, unknown> }[]> = {
    'Quadrilateral Lattice': [
        { label: 'Square Lattice', args: { widths: [1.0], heights: [1.0], angles: [0.0], shifts: [0.0] } },
        { label: 'Rhombus Lattice', args: { widths: [1.0], heights: [1.0], angles: [60.0], angle_row: true, shifts: [0.0] } },
    ],
};

const LEF_KEY = 'lattice-element-form-last';
function lsGetLEF(key: string = LEF_KEY): Record<string, unknown> {
    try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? {}; } catch { return {}; }
}

/** Builds the default-args object for a freshly-selected lattice type. ROADMAP: "we want to
 *  force the lattice group to use a seed other than None default: 1" -- every lattice
 *  generator's own Python default is `seed=None` (matches smart shapes), but an unseeded lattice
 *  re-randomizes on every regenerate, which is more confusing for a grid/repeat structure than
 *  for a single shape; forcing 1 here (frontend-only, not touching the Python default other
 *  callers rely on) makes a freshly-picked lattice reproducible by default. Applied once here so
 *  the three call sites that build fresh default args (initial load, lattice-type switch,
 *  external selection) can't drift out of sync with each other. */
function buildLatticeDefaultArgs(params: LatticeParams): Record<string, unknown> {
    const defaultArgs: Record<string, unknown> = {};
    params.forEach(p => {
        // shading_mode's own backend default is 'add' (shading ON) -- fine for direct Python/
        // notebook usage, but the UI's Shading toggle (ROADMAP: "should be false by default")
        // should start OFF for a freshly-selected lattice, matching the same off-by-default
        // convention already applied to vertex_permute_iters. Only the UI-seeded default changes
        // here; the backend function's own signature default is untouched.
        defaultArgs[p.name] = p.name === 'seed' && p.default == null ? 1
            : p.name === 'shading_mode' ? 'none'
            : p.default;
    });
    return defaultArgs;
}

/** Bounding box of the lattice's centre cell with the actions its on-canvas handles perform. `begin` freezes the current values; `scale` / `rotate` are then
 *  cumulative from that moment (factors, degrees), so a drag is never compounded by its own re-renders. */
export interface CellBox {
    minX: number; minY: number; maxX: number; maxY: number;
    begin: () => void;
    scale: (fx: number, fy: number) => void;
    rotate: (deg: number) => void;
}

export default function LatticeElementForm({ onUpdate, onInsertCenterElement, onInsertLattice, preloadedLatticesData, onCurvatureHandleChange, onStartAnchorPick, onCancelAnchorPick, externalSelection, onExternalSelectionApplied, onGhostUpdate, onAnchorMarkerChange, onCellBoxChange, imageLayers = [], storageKey, fitToCanvas = true, manageGhostScale = true, previewActive = true, positionFollowsCamera = true, onPositionFollowsCameraChange, onPositionFollowsCameraReset, sizeFollowsCamera = true, onSizeFollowsCameraChange, getInsertCenter, ghostAnchorOffsetRef }: LatticeElementFormProps) {
    const randomizersData = useEditorStore(st => st.preloadedRandomizersData) ?? {};
    const [anchorPickPending, setAnchorPickPending] = useState(false);
    const [browseOpen, setBrowseOpen] = useState(false);
    const [latticesData, setLatticesData] = useState<LatticesData>({});
    const [selectedLattice, setSelectedLattice] = useState('');
    const [presetsOpen, setPresetsOpen] = useState(false);
    // Multi-open accordion, like the Insert Shape panel's.
    const [openSections, setOpenSections] = useState<Set<string>>(() => new Set(['Parameters']));
    const toggleSection = (name: string) => setOpenSections(prev => { const n = new Set(prev); if (n.has(name)) n.delete(name); else n.add(name); return n; });
    const openSection = (name: string) => setOpenSections(prev => (prev.has(name) ? prev : new Set(prev).add(name)));
    const [args, setArgs] = useState<Record<string, unknown>>({});
    const [rowIndex, setRowIndex] = useState<number | string>(0);
    const [colIndex, setColIndex] = useState<number | string>(0);
    const [elIndex, setElIndex] = useState<number>(0);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // The seed a lattice with a random part (Voronoi) uses while the user set none: the preview, the pattern built on it and the inserted lattice are all the
    // same lattice. Replaced after every insert (the next one differs from the last), never by a parameter change -- the same rule as the shape form's preview seed.
    const [autoSeed, setAutoSeed] = useState(() => Math.floor(Math.random() * 1_000_000));
    const autoSeedRef = useRef(autoSeed);
    autoSeedRef.current = autoSeed;
    const advanceAutoSeed = () => setAutoSeed(prev => { let next = prev; while (next === prev) next = Math.floor(Math.random() * 1_000_000); return next; });
    // Broken inputs the backend reported for the last generate (e.g. the image layer the lattice follows is gone): it used its defaults instead.
    const [warnings, setWarnings] = useState<{ message: string }[]>([]);
    const [isUpdating, setIsUpdating] = useState(false);
    const [lastPolygons, setLastPolygons] = useState<number[][][][] | null>(null);
    const [centeredIndex, setCenteredIndex] = useState<number | null>(null);
    const [lastCellPositions, setLastCellPositions] = useState<[number, number, number][] | null>(null);

    // Coalesce rapid updates instead of abort-and-refire (see handleUpdate) — abort() only stops
    // the client from waiting, not the server from still working.
    const isUpdatingRef = useRef(false);
    const pendingUpdateRef = useRef(false);
    // Set to true during initialization to suppress the first auto-update trigger
    const skipNextAutoUpdate = useRef(false);
    // A newly selected lattice is scaled once, from its first result, to fit the visible canvas with a margin (see handleUpdate).
    const fitOnNextResultRef = useRef(false);

    // Load lattices data
    useEffect(() => {
        const saved = storageKey === null ? {} : lsGetLEF(storageKey ?? LEF_KEY);

        const initWithLattice = (data: LatticesData, name: string) => {
            skipNextAutoUpdate.current = true;
            setSelectedLattice(name);
            const params = data[name];
            const defaultArgs = buildLatticeDefaultArgs(params);
            // Restore saved args if they're for the same lattice, otherwise use defaults
            const restoredArgs = (saved.selectedLattice === name && saved.args && typeof saved.args === 'object')
                ? saved.args as Record<string, unknown>
                : defaultArgs;
            if (restoredArgs === defaultArgs) fitOnNextResultRef.current = true;
            // The anchor used to be an absolute canvas position (earlier versions saved the camera's position into it); it is an offset from
            // the view centre now, so a value saved by an older version would push the preview far from the camera: start from 0.
            setArgs(restoredArgs === defaultArgs ? restoredArgs : { ...restoredArgs, anchor_x: 0, anchor_y: 0 });
            const nrows = typeof defaultArgs['nrows'] === 'number' ? (defaultArgs['nrows'] as number) : 10;
            const ncols = typeof defaultArgs['ncols'] === 'number' ? (defaultArgs['ncols'] as number) : 10;
            setRowIndex(typeof saved.rowIndex === 'number' && saved.selectedLattice === name ? saved.rowIndex : Math.floor(nrows / 2));
            setColIndex(typeof saved.colIndex === 'number' && saved.selectedLattice === name ? saved.colIndex : Math.floor(ncols / 2));
            if (typeof saved.elIndex === 'number' && saved.selectedLattice === name) setElIndex(saved.elIndex);
        };

        const pickLattice = (data: LatticesData) => {
            if (typeof saved.selectedLattice === 'string' && saved.selectedLattice in data) return saved.selectedLattice;
            return 'Quadrilateral Lattice' in data ? 'Quadrilateral Lattice' : Object.keys(data)[0];
        };

        if (preloadedLatticesData) {
            setLatticesData(preloadedLatticesData);
            const name = pickLattice(preloadedLatticesData);
            if (name) initWithLattice(preloadedLatticesData, name);
        } else {
            setIsLoading(true);
            setError(null);
            cachedFetch<LatticesData & { error?: string; traceback?: string }>('/api/load-interface/lattice-elements')
                .then((data) => {
                    if (data.error) { setError(`Failed to load lattices: ${data.error}\n${data.traceback ?? ''}`); return; }
                    setLatticesData(data);
                    const name = pickLattice(data);
                    if (name) initWithLattice(data, name);
                })
                .catch(e => setError(String(e)))
                .finally(() => setIsLoading(false));
        }
    }, [preloadedLatticesData]);

    // Persist form state
    useEffect(() => {
        if (!selectedLattice || storageKey === null) return;
        localStorage.setItem(storageKey ?? LEF_KEY, JSON.stringify({ selectedLattice, args, rowIndex, colIndex, elIndex }));
    }, [selectedLattice, args, rowIndex, colIndex, elIndex]);

    // Auto-update lattice when parameters change (debounced, skipped on initialization). The anchor is only an offset of the preview.
    const hasSeedParam = (latticesData[selectedLattice] ?? []).some(p => p.name === 'seed');
    const isUnseeded = (v: unknown) => v === null || v === undefined || v === '';
    /** The args with the auto seed filled in when the lattice has a random part and the user set no seed. */
    const withAutoSeed = (a: Record<string, unknown>) => hasSeedParam && isUnseeded(a['seed']) ? { ...a, seed: autoSeedRef.current } : a;
    // An image layer the lattice follows is part of what it is generated from: a repainted or replaced image regenerates it.
    const genKey = JSON.stringify({ ...args, anchor_x: 0, anchor_y: 0 }) + (hasSeedParam && isUnseeded(args['seed']) ? `|${autoSeed}` : '') + JSON.stringify(inputLayersSignature(buildInputLayersPayload(imageLayers, [args])));
    useEffect(() => {
        if (skipNextAutoUpdate.current) {
            skipNextAutoUpdate.current = false;
            return;
        }
        const delay = cameraDrivenRef.current ? 0 : 300;
        cameraDrivenRef.current = false;
        const timeoutId = setTimeout(() => {
            if (selectedLattice) handleUpdate();
        }, delay);
        return () => clearTimeout(timeoutId);
    }, [genKey, selectedLattice, rowIndex, colIndex, elIndex]);

    // The preview is the SAME ghost the shape insert uses (P_Shapes' ghostPolygons, positioned by CanvasViewSync in the same call as the
    // viewbox): the lattice is generated once at anchor 0, its bounding-box centre is put on the camera centre (position follows the
    // camera, or the frozen centre) plus the anchor as an offset, and "size follows camera" is `ghostExtraScale`, written live on every
    // zoom tick with no render and no backend call. Only once the zoom has settled does the Scale arg follow (debounced) and the lattice
    // get regenerated at the new size. Insert applies the identical transform to the polygons, so it lands exactly where the preview is.
    const followPosition = positionFollowsCamera;
    // "Size follows camera" is one setting for every form that draws a preview. This form follows the zoom only while its own preview is the one shown: it stays
    // mounted in a minimized Create Pattern panel, and following then rewrote the lattice's Scale on every zoom made to size a smart shape (the grid came out smaller
    // by about the zoom factor). Turning back active re-captures the reference from the current scale and zoom, so nothing jumps.
    const followSize = sizeFollowsCamera && previewActive !== false;
    const sizeRefPoint = useRef<{ zoom: number; scale: number } | null>(null);
    const genScaleRef = useRef(1);           // the Scale arg the polygons on the canvas were generated with
    const cameraDrivenRef = useRef(false);
    const argsRef = useRef(args);
    argsRef.current = args;
    const lastPolygonsRef = useRef<number[][][][] | null>(null);
    const centeredIndexRef = useRef<number | null>(null);
    const previewActiveRef = useRef(previewActive);
    previewActiveRef.current = previewActive;

    /** Scale the canvas preview shows right now relative to the one it was generated at (1 while size doesn't follow the camera). */
    const refreshExtraScale = () => {
        // Only while this form's preview is the one shown: a minimized pattern panel keeps this form mounted, and writing the shared extra scale then
        // fought with the live rescale of a smart shape being made (it shrank with the zoom and jumped back).
        if (!manageGhostScale || !previewActiveRef.current) return;
        const ref = sizeRefPoint.current;
        const zoom = useEditorStore.getState().zoom;
        const target = followSize && ref && zoom > 0 ? ref.scale * ref.zoom / zoom : null;
        useEditorStore.getState().setGhostExtraScale(target && genScaleRef.current > 0 ? target / genScaleRef.current : 1);
    };
    const cellBoxBaseRef = useRef<{ sx: number; sy: number; rot: number } | null>(null);
    const pushedGhostRef = useRef(false);
    const pushGhost = () => {
        const polys = lastPolygonsRef.current;
        // A clear is only sent for a preview this form drew: sending one regardless took away whatever else (a smart shape's preview, the pinned lattice) was shown.
        const showing = !!polys && previewActiveRef.current;
        if (showing || pushedGhostRef.current) onGhostUpdate?.(showing ? [...polys!] : null, centeredIndexRef.current);
        pushedGhostRef.current = showing;
        // The x on the centre cell: dragging it moves the whole lattice preview (its anchor offset), in the ghost's own coordinates.
        const idx = centeredIndexRef.current;
        const ring = polys && idx !== null && idx !== undefined ? polys[idx]?.[0] : undefined;
        if (onCellBoxChange) {
            if (!polys || !previewActiveRef.current || !ring || ring.length === 0) onCellBoxChange(null);
            else {
                const xs = ring.map(q => q[0]), ys = ring.map(q => q[1]);
                const num = (v: unknown, d: number) => (typeof v === 'number' ? v : d);
                onCellBoxChange({
                    minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys),
                    begin: () => {
                        const a = argsRef.current;
                        cellBoxBaseRef.current = { sx: num(a['scale_x'], 1), sy: num(a['scale_y'], 1), rot: num(a['rotation'], 0) };
                    },
                    scale: (fx, fy) => {
                        const b = cellBoxBaseRef.current;
                        if (b) setArgs(prev => ({ ...prev, scale_x: b.sx * fx, scale_y: b.sy * fy }));
                    },
                    rotate: deg => {
                        const b = cellBoxBaseRef.current;
                        if (b) setArgs(prev => ({ ...prev, rotation: (((b.rot + deg) % 360) + 360) % 360 }));
                    },
                });
            }
        }
        if (!onAnchorMarkerChange) return;
        if (!polys || !previewActiveRef.current || !ring || ring.length === 0) { onAnchorMarkerChange(null); return; }
        // The area centroid of the cell: where the generator puts the target cell before the anchor offset is added (it subtracts that cell's centroid).
        let area2 = 0, gx = 0, gy = 0;
        for (let i = 0; i < ring.length; i++) {
            const [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length];
            const cross = x0 * y1 - x1 * y0;
            area2 += cross; gx += (x0 + x1) * cross; gy += (y0 + y1) * cross;
        }
        const cellX = Math.abs(area2) > 1e-9 ? gx / (3 * area2) : ring.reduce((sum, q) => sum + q[0], 0) / ring.length;
        const cellY = Math.abs(area2) > 1e-9 ? gy / (3 * area2) : ring.reduce((sum, q) => sum + q[1], 0) / ring.length;
        onAnchorMarkerChange({
            key: 'anchor', label: 'Lattice position', x: cellX, y: cellY,
            onDrag: (px: number, py: number) => {
                const k = useEditorStore.getState().ghostExtraScale || 1;
                setArgs(prev => ({
                    ...prev,
                    anchor_x: (((prev['anchor_x'] as number) ?? 0) + k * (px - cellX)),
                    anchor_y: (((prev['anchor_y'] as number) ?? 0) + k * (py - cellY)),
                }));
            },
        });
    };
    useEffect(() => {
        if (!latticesData[selectedLattice]) return;
        const cur = argsRef.current['scale'];
        sizeRefPoint.current = followSize && typeof cur === 'number' ? { zoom: useEditorStore.getState().zoom, scale: cur } : null;
        refreshExtraScale();
        let timer: number | undefined;
        const commit = () => {
            timer = undefined;
            const ref = sizeRefPoint.current;
            const zoom = useEditorStore.getState().zoom;
            if (!followSize || !ref || !(zoom > 0)) return;
            const target = ref.scale * ref.zoom / zoom;
            if (Math.abs(target - (argsRef.current['scale'] as number)) > 1e-9) {
                cameraDrivenRef.current = true;
                setArgs(prev => ({ ...prev, scale: target }));
            }
        };
        const unsub = useEditorStore.subscribe((st, prevSt) => {
            if (st.zoom === prevSt.zoom) return;
            refreshExtraScale();
            if (timer !== undefined) window.clearTimeout(timer);
            timer = window.setTimeout(commit, 250);
        });
        return () => { unsub(); if (timer !== undefined) window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [followSize, selectedLattice, latticesData]);

    // The anchor is an offset of the preview from the camera centre (the same slot the shape insert's anchor marker uses).
    const anchorXArg = (args['anchor_x'] as number) ?? 0;
    const anchorYArg = (args['anchor_y'] as number) ?? 0;
    useEffect(() => {
        if (ghostAnchorOffsetRef && previewActiveRef.current) ghostAnchorOffsetRef.current = { x: anchorXArg, y: anchorYArg };
        pushGhost();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [anchorXArg, anchorYArg]);
    // Shown only while the panel is: a minimized panel keeps this form mounted.
    useEffect(() => { pushGhost(); // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [previewActive]);
    useEffect(() => () => {
        onGhostUpdate?.(null, null);
        onAnchorMarkerChange?.(null);
        onCellBoxChange?.(null);
        if (manageGhostScale) useEditorStore.getState().setGhostExtraScale(1);
        if (ghostAnchorOffsetRef) ghostAnchorOffsetRef.current = { x: 0, y: 0 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /** The polygons placed exactly as the preview shows them (bbox centre -> camera centre + anchor offset, scaled by the live
     *  extra scale), plus the args that regenerate that placement (anchor = absolute offset of the raw lattice, scale = final). */
    const placePolygons = (polys: number[][][][]) => {
        const all = lastPolygonsRef.current ?? polys;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const poly of all) for (const ring of poly) for (const [x, y] of ring) {
            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
        const st = useEditorStore.getState();
        const center = getInsertCenter?.() ?? st.viewBoxCenter;
        const k = st.ghostExtraScale || 1;
        const ao = ghostAnchorOffsetRef?.current ?? { x: 0, y: 0 };
        const tx = center.x + k * ao.x, ty = center.y + k * ao.y;
        const placed = polys.map(poly => poly.map(ring => ring.map(([x, y]) => [tx + k * (x - cx), ty + k * (y - cy)] as [number, number])));
        const placedArgs: Record<string, unknown> = { ...withAutoSeed(args), anchor_x: tx - k * cx, anchor_y: ty - k * cy };
        if (typeof args['scale'] === 'number') placedArgs['scale'] = genScaleRef.current * k;
        // Which cell the lattice was centred on (the generator puts that cell at the origin before the anchor is added): regenerating from these args
        // without it would centre on the default middle cell and land the whole lattice, or the centre element, somewhere else (project reload).
        const rowSel = rowIndex === '' ? null : parseInt(String(rowIndex)), colSel = colIndex === '' ? null : parseInt(String(colIndex));
        if (rowSel !== null && !Number.isNaN(rowSel)) placedArgs['__row_index'] = rowSel;
        if (colSel !== null && !Number.isNaN(colSel)) placedArgs['__col_index'] = colSel;
        placedArgs['__el_index'] = elIndex;
        return { placed, placedArgs };
    };

    const applySelection = (name: string) => {
        setSelectedLattice(name);
        const params = latticesData[name] ?? [];
        const newArgs = buildLatticeDefaultArgs(params);
        fitOnNextResultRef.current = true;
        setArgs(newArgs);
        const nrows = typeof newArgs['nrows'] === 'number' ? (newArgs['nrows'] as number) : 10;
        const ncols = typeof newArgs['ncols'] === 'number' ? (newArgs['ncols'] as number) : 10;
        setRowIndex(Math.floor(nrows / 2));
        setColIndex(Math.floor(ncols / 2));
        setElIndex(0);
    };

    // Apply an external selection request (e.g. Detect Pattern's "Use this candidate") once
    // latticesData is loaded and the requested lattice name actually exists in it.
    useEffect(() => {
        if (!externalSelection || !(externalSelection.name in latticesData)) return;
        const { name, args: incomingArgs } = externalSelection;
        setSelectedLattice(name);
        const params = latticesData[name] ?? [];
        const newArgs = buildLatticeDefaultArgs(params);
        // Merge in only args that are actually valid params of this lattice type, so a mapping
        // built for e.g. "Quadrilateral Lattice" can't accidentally leak stray keys onto some
        // other lattice type's arg set.
        if (incomingArgs) {
            const validNames = new Set(params.map(p => p.name));
            for (const [k, v] of Object.entries(incomingArgs)) {
                if (validNames.has(k)) newArgs[k] = v;
            }
        }
        setArgs(newArgs);
        const nrows = typeof newArgs['nrows'] === 'number' ? (newArgs['nrows'] as number) : 10;
        const ncols = typeof newArgs['ncols'] === 'number' ? (newArgs['ncols'] as number) : 10;
        setRowIndex(Math.floor(nrows / 2));
        setColIndex(Math.floor(ncols / 2));
        setElIndex(0);
        onExternalSelectionApplied?.();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [externalSelection, latticesData]);

    const handleUpdate = () => {
        if (!selectedLattice) return;
        if (isUpdatingRef.current) {
            // A request is already in flight. Previously this aborted it and fired a new one
            // immediately — but AbortController only stops the CLIENT from waiting on the old
            // fetch, it never tells the server to stop, so quickly trying several lattice types
            // (or dragging a slider) piled up multiple abandoned-but-still-running requests on
            // the backend. Concurrent CPU-bound Python threads don't parallelize (the GIL), they
            // just thrash each other — this was the actual cause of "lattice load is slow"
            // (confirmed directly, see CHANGELOG). Coalesce instead: remember an update is
            // wanted and let the in-flight request's own completion (below) fire it, using
            // whatever the latest params are by then.
            pendingUpdateRef.current = true;
            return;
        }
        isUpdatingRef.current = true;
        setIsUpdating(true);
        setError(null);

        const scaleAtRequest = typeof args['scale'] === 'number' ? (args['scale'] as number) : 1;
        const row = rowIndex === '' ? null : parseInt(String(rowIndex));
        const col = colIndex === '' ? null : parseInt(String(colIndex));

        perfFetch('lattice-load', '/api/load-interface/lattice-elements/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: selectedLattice,
                args: prepareArgsForApi({ ...withAutoSeed(args), anchor_x: 0, anchor_y: 0 }),
                row_index: row,
                col_index: col,
                el_index: elIndex,
                input_layers: buildInputLayersPayload(imageLayers, [args]),
            }),
        })
            .then(r => r.json())
            .then((data: any) => {
                if (data.error) { setError(`Failed to generate lattice: ${data.error}`); return; }
                setWarnings(Array.isArray(data.warnings) ? data.warnings : []);
                if (fitOnNextResultRef.current && !fitToCanvas) fitOnNextResultRef.current = false;
                if (fitOnNextResultRef.current) {
                    fitOnNextResultRef.current = false;
                    // The bounding box grows linearly with the cell size: rescale so its larger side takes 90% of the visible
                    // canvas (at least 5% margin on each side); the regenerated lattice replaces this result.
                    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                    for (const poly of data.polygons as number[][][][]) for (const ring of poly) for (const [x, y] of ring) {
                        if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
                    }
                    const dim = Math.max(maxX - minX, maxY - minY);
                    const cur = args['scale'];
                    const { zoom } = useEditorStore.getState();
                    if (isFinite(dim) && dim > 0 && typeof cur === 'number' && zoom > 0) {
                        const scale = cur * (0.9 * 10000 / zoom) / dim;
                        sizeRefPoint.current = { zoom, scale };
                        cameraDrivenRef.current = true;
                        setArgs(prev => ({ ...prev, scale }));
                        return;
                    }
                }
                setLastPolygons(data.polygons);
                setCenteredIndex(data.centered_index);
                setLastCellPositions(data.cell_positions ?? null);
                lastPolygonsRef.current = data.polygons;
                centeredIndexRef.current = data.centered_index ?? null;
                genScaleRef.current = scaleAtRequest;
                refreshExtraScale();
                pushGhost();
                onUpdate({ name: selectedLattice, args: withAutoSeed(args), row_index: row ?? data.row_index ?? 0, col_index: col ?? data.col_index ?? 0, el_index: elIndex, polygons: data.polygons, centered_index: data.centered_index, cell_positions: data.cell_positions });
            })
            .catch(e => setError(String(e)))
            .finally(() => {
                isUpdatingRef.current = false;
                setIsUpdating(false);
                if (pendingUpdateRef.current) {
                    pendingUpdateRef.current = false;
                    handleUpdate();
                }
            });
    };

    // ROADMAP: this used to also have a "Face element (existing shape) -> Insert as Pattern"
    // shortcut here (project one existing shape into every cell of the in-memory lattice preview
    // via /api/create-pattern, forced to `proj_meth: 'auto'`, a single face element only).
    // Investigated whether it does anything the dedicated Pattern tab (CreatePatternPanel.tsx)
    // doesn't: it doesn't -- CreatePatternPanel supports the full proj_meth choice (homography/
    // radial/mvc/bounds/auto), multiple face elements via `repetition`, output layers, background
    // fitting, tile size, color aggregation, custom transforms, seed -- a strict superset, reached
    // via the completely ordinary "Insert Lattice Dumb" (below) + Pattern tab workflow. Removed
    // as dead weight rather than kept as a redundant shortcut.

    // Curvature handle: fixed at the right-center edge of the last-built lattice's bounding box,
    // hidden whenever there's nothing to anchor it to, no curvature param on this lattice type, or
    // auto_curvature is on (curvature would just get overwritten on the next build anyway).
    const selectedParamsForHandle = latticesData[selectedLattice] ?? [];
    const curvatureHandle = useMemo<CurvatureHandle | null>(() => {
        if (!selectedParamsForHandle.some(p => p.name === 'curvature')) return null;
        if (args['auto_curvature']) return null;
        if (!lastPolygons || lastPolygons.length === 0) return null;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const poly of lastPolygons) {
            for (const ring of poly) {
                for (const [x, y] of ring) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (!isFinite(minX)) return null;
        const value = typeof args['curvature'] === 'number' ? (args['curvature'] as number) : 0;
        return {
            x: maxX,
            y: (minY + maxY) / 2,
            value,
            onDrag: (newValue: number) => setArgs(prev => ({ ...prev, curvature: newValue })),
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedParamsForHandle, args['auto_curvature'], args['curvature'], lastPolygons]);

    useEffect(() => {
        onCurvatureHandleChange?.(curvatureHandle);
    }, [curvatureHandle, onCurvatureHandleChange]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => () => { onCurvatureHandleChange?.(null); useEditorStore.getState().setLatticeCenterHover(false); }, []);

    if (isLoading) {
        return (
            <div className="d-flex align-items-center justify-content-center" style={{ minHeight: '200px' }}>
                <GlassSpinner />
            </div>
        );
    }

    const selectedParams = latticesData[selectedLattice] ?? [];
    const elIndexMax = selectedLattice === 'Cairo-Pentagon Lattice' ? 3
        : selectedLattice === 'Octagon Square Lattice' ? 1
        : null;
    // Transform group (ROADMAP: same "look" as SmartShapeForm's own Transform section) --
    // rotation (already a native, correctly-pivoting param on every generator) plus the
    // apply_lattice_transforms-injected post-hoc scale_x/scale_y/skew_x/skew_y/buffer, each
    // scale/skew pair with its own pivot-origin selector. Collapsed by default, same as
    // SmartShapeForm's, rendered after the anchor block below.
    const TRANSFORM_NAMES = new Set(['rotation', 'scale_x', 'scale_y', 'skew_x', 'skew_y', 'buffer', 'scale_origin', 'skew_origin']);
    const hasTransformSection = selectedParams.some(p => TRANSFORM_NAMES.has(p.name));
    const paramByName = (name: string) => selectedParams.find(p => p.name === name);
    const ORIGIN_OPTIONS = ['center', 'centroid', 'custom'] as const;
    const renderOriginSelect = (key: string) => {
        const raw = args[key];
        const isCustom = Array.isArray(raw) && raw.length === 2;
        const mode = isCustom ? 'custom' : (typeof raw === 'string' ? raw : 'center');
        return (
            <div className="d-flex flex-column gap-1" style={{ minWidth: '5.5rem' }}>
                <GlassSelect size="sm" id={`lattice-${key.replace(/_/g, '-')}`} data-testid={`lattice-${key.replace(/_/g, '-')}`} value={mode}
                    onChange={e => {
                        const v = e.target.value;
                        setArgs(prev => ({ ...prev, [key]: v === 'custom' ? [0, 0] : v }));
                    }}>
                    {ORIGIN_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                </GlassSelect>
                {isCustom && (
                    <div className="d-flex gap-1">
                        <NumericInput id={`lattice-${key.replace(/_/g, '-')}-x`} value={(raw as [number, number])[0]} isFloat={true} defaultValue={0}
                            onChange={v => setArgs(prev => ({ ...prev, [key]: [v ?? 0, (raw as [number, number])[1]] }))} />
                        <NumericInput id={`lattice-${key.replace(/_/g, '-')}-y`} value={(raw as [number, number])[1]} isFloat={true} defaultValue={0}
                            onChange={v => setArgs(prev => ({ ...prev, [key]: [(raw as [number, number])[0], v ?? 0] }))} />
                    </div>
                )}
            </div>
        );
    };

    const nonDefault = (names: string[]) => names.some(n => {
        const p = selectedParams.find(pp => pp.name === n);
        return p !== undefined && n in args && JSON.stringify(args[n]) !== JSON.stringify(p.default);
    });
    const restore = (names: string[]) => setArgs(prev => {
        const next = { ...prev };
        for (const n of names) { const p = selectedParams.find(pp => pp.name === n); if (p) next[n] = n === 'shading_mode' ? 'none' : p.default; }
        return next;
    });
    const permuteNames = ['vertex_permute_iters', 'vertex_weight_range'];
    // Every shading parameter of this lattice, whatever the lattice calls them (quadrilateral / octagon-square: shading_repeat_h, shading_mode, ...;
    // triangle: nshade1..3, shading_type, shading_repeat, ...): all of them belong to the Shading section.
    const shadingNames = selectedParams.filter(p => /^(shading|nshade)/.test(p.name)).map(p => p.name);
    const hasShadingMode = selectedParams.some(p => p.name === 'shading_mode');
    const anchorNames = ['anchor_x', 'anchor_y'];
    const transformNames = [...TRANSFORM_NAMES];
    const mainParams = selectedParams.filter(p => appliesWhenHolds(p, selectedParams, args) && !['plot', 'plot_range', 'anchor_x', 'anchor_y', 'return_type', 'auto_curvature', 'vertex_permute_iters', 'vertex_weight_range'].includes(p.name)
        && !shadingNames.includes(p.name) && !TRANSFORM_NAMES.has(p.name));
    mainParams.sort((a, b) => (a.name === 'nrows' ? -1 : b.name === 'nrows' ? 1 : a.name === 'ncols' ? -1 : b.name === 'ncols' ? 1 : 0));
    const mainNames = mainParams.map(p => p.name);
    const hasAutoCurvature = selectedParams.some(p => p.name === 'auto_curvature');
    const presets = LATTICE_PRESETS[selectedLattice] ?? [];
    const permuteOn = ((args['vertex_permute_iters'] as number) ?? 0) > 0;
    const shadingOn = ((args['shading_mode'] as string) ?? 'none') !== 'none';
    const ax = (args['anchor_x'] as number) ?? 0;
    const ay = (args['anchor_y'] as number) ?? 0;
    const setAnchor = (x: number, y: number) => setArgs(prev => ({ ...prev, anchor_x: x, anchor_y: y }));
    const resetAnchor = () => setAnchor(0, 0);
    const anchorNonDefault = nonDefault(anchorNames);
    const toggleFollowPosition = (v: boolean) => onPositionFollowsCameraChange?.(v);
    const toggleFollowSize = (v: boolean) => onSizeFollowsCameraChange?.(v);
    const hasScaleParam = selectedParams.some(pp => pp.name === 'scale');
    const defaultRow = Math.floor((typeof args['nrows'] === 'number' ? (args['nrows'] as number) : 10) / 2);
    const defaultCol = Math.floor((typeof args['ncols'] === 'number' ? (args['ncols'] as number) : 10) / 2);
    const hasAnchor = selectedParams.some(pp => pp.name === 'anchor_x') && selectedParams.some(pp => pp.name === 'anchor_y');
    const setArg = (name: string) => (val: unknown) => setArgs(prev => ({ ...prev, [name]: val }));
    // The very same row as the Insert Shape panel (name with tooltip + the input of its type).
    const renderParam = (p: ParamInfo, extra?: { disabled?: boolean }) => (
        <ParamRow key={p.name} param={p} value={args[p.name] ?? p.default} disabled={extra?.disabled}
            onChange={p.name === 'scale'
                ? (v => { if (typeof v === 'number') { sizeRefPoint.current = { zoom: useEditorStore.getState().zoom, scale: v }; refreshExtraScale(); } setArg('scale')(v); })
                : setArg(p.name)}
            randomizersData={randomizersData} moduleName={selectedLattice} imageLayers={imageLayers} />
    );
    const toggleHeader = (id: string, on: boolean, title: string, onText: string, offText: string, onChange: (v: boolean) => void) => (
        <Tip content={<TipText title={title}>{on ? onText : offText}</TipText>}>
            <span><GlassCheck type="switch" id={id} checked={on} onChange={e => onChange(e.target.checked)} /></span>
        </Tip>
    );

    return (
        <div style={{ fontSize: '0.85rem' }}>
            {error && <div className="text-danger mb-1" style={{ fontSize: '0.75rem' }}>{error}</div>}
            {warnings.length > 0 && <div data-testid="lattice-warnings" className="mb-1" style={{ color: '#92400e', fontSize: '0.74rem' }}>{warnings.map((w, i) => <div key={i}>• {w.message}</div>)}</div>}

            {/* Always one lattice type selected (the load effect picks a default). Square, hexagon and triangle are the quick keys; the rest is in
                the browse modal ("..."), and a lattice picked there shows as a third key while it is the selected one. */}
            {(() => {
                const SQUARE = 'Quadrilateral Lattice', HEX = 'Hexagon Lattice', TRI = 'Triangle Lattice';
                const quick = [SQUARE, HEX, TRI].filter(n => n in latticesData);
                const other = selectedLattice && !quick.includes(selectedLattice) ? selectedLattice : null;
                const label = (n: string) => (n === SQUARE ? 'Quad' : n === HEX ? 'Hex' : n === TRI ? 'Tri' : n.replace(/\s*Lattice\s*$/i, ''));
                return (
                    <div className="d-flex align-items-center gap-1" data-testid="lattice-type-keys">
                        <div className="panel-key-group" style={{ flex: '1 1 0', display: 'flex', minWidth: 0 }}>
                            {[...quick, ...(other ? [other] : [])].map(n => (
                                <Tip key={n} side="top" content={<TipText title={n}>The tiling the cells are laid out in.</TipText>}>
                                    <PanelButton data-testid={`lattice-type-${n}`} pressed={selectedLattice === n} onClick={() => applySelection(n)}
                                        style={{ flex: '1 1 0', minWidth: 0, gap: 5 }}>
                                        <LatticeGlyph name={n} params={latticesData[n]} /><span className="text-truncate" style={{ fontSize: '0.75rem' }}>{label(n)}</span>
                                    </PanelButton>
                                </Tip>
                            ))}
                        </div>
                        <Tip side="top" content={<TipText title="Browse lattices">Every lattice type, searchable.</TipText>}>
                            <PanelButton look="icon" data-testid="lattice-browse" aria-label="Browse lattices" onClick={() => setBrowseOpen(true)}><MdMoreHoriz /></PanelButton>
                        </Tip>
                    </div>
                );
            })()}
            <BrowseLatticesModal show={browseOpen} names={Object.keys(latticesData)} latticesData={latticesData} selected={selectedLattice}
                onSelect={applySelection} onClose={() => setBrowseOpen(false)} />

            {mainParams.length > 0 && (
                <AccordionSection title="Parameters" testId="lattice-params" icon={<MdTune size={13} />}
                    description="Size, spacing and shape of the cells."
                    open={openSections.has('Parameters')} onToggle={() => toggleSection('Parameters')}
                    hasNonDefault={nonDefault(mainNames) && !(followSize && mainNames.length === 1 && mainNames[0] === 'scale')}
                    onRestoreDefault={() => { restore(mainNames); sizeRefPoint.current = null; }}>
                    {presets.length > 0 && (
                        <GlassParamRow>
                            <span className="glass-param-row-label"><span style={{ display: 'block' }}>preset</span></span>
                            <div className="glass-param-row-control">
                                <GlassSelect size="sm" id="lattice-preset-select" data-testid="lattice-preset-select" defaultValue=""
                                    onChange={e => {
                                        const preset = presets.find(pp => pp.label === e.target.value);
                                        if (preset) setArgs(prev => ({ ...prev, ...preset.args }));
                                        e.target.value = '';
                                    }}>
                                    <option value="" disabled>choose…</option>
                                    {presets.map(pp => <option key={pp.label} value={pp.label}>{pp.label}</option>)}
                                </GlassSelect>
                            </div>
                        </GlassParamRow>
                    )}
                    {mainParams.map(param => {
                        if (param.name !== 'curvature' || !hasAutoCurvature) return renderParam(param);
                        const autoOn = !!args['auto_curvature'];
                        return (
                            <div key={param.name} className="d-flex align-items-start gap-1">
                                <div className="flex-grow-1">{renderParam(param, { disabled: autoOn })}</div>
                                <Tip content={<TipText title="Automatic curvature">{autoOn ? 'The curvature is calculated from the width. Click to set it by hand.' : 'Calculates the curvature from the width.'}</TipText>}>
                                    <PanelButton look="small" pressed={autoOn} style={{ marginTop: '0.3rem' }}
                                        onClick={() => setArgs(prev => ({ ...prev, auto_curvature: !autoOn }))}>auto</PanelButton>
                                </Tip>
                            </div>
                        );
                    })}
                </AccordionSection>
            )}

            {/* Off by default: the switch seeds one iteration, off forces 0 (the generators' own "off"). */}
            {selectedParams.some(p => p.name === 'vertex_permute_iters') && (
                <AccordionSection title="Permute vertices" testId="lattice-permute" icon={<MdShuffle size={13} />}
                    description="Randomly moves the corners of the cells."
                    open={openSections.has('Permute vertices')} onToggle={() => toggleSection('Permute vertices')}
                    hasNonDefault={nonDefault(permuteNames)} onRestoreDefault={() => restore(permuteNames)}
                    headerActions={toggleHeader('vertex-permute-enable', permuteOn, 'Permute vertices', 'On. Click to turn off.', 'Off. Click to turn on.',
                        v => { setArgs(prev => ({ ...prev, vertex_permute_iters: v ? 1 : 0 })); if (v) openSection('Permute vertices'); })}>
                    {permuteOn
                        ? permuteNames.map(n => selectedParams.find(p => p.name === n)).filter((p): p is ParamInfo => !!p).map(p => renderParam(p))
                        : <div className="text-muted px-1" style={{ fontSize: '0.72rem' }}>Off</div>}
                </AccordionSection>
            )}

            {/* Off by default: on switches to 'add' and seeds a repeat if both were 0, so it visibly does something. */}
            {shadingNames.length > 0 && (
                <AccordionSection title="Shading" testId="lattice-shading" icon={<MdGradient size={13} />}
                    description="Repeating pattern of shaded cells."
                    open={openSections.has('Shading')} onToggle={() => toggleSection('Shading')}
                    hasNonDefault={nonDefault(shadingNames)} onRestoreDefault={() => restore(shadingNames)}
                    headerActions={!hasShadingMode ? undefined : toggleHeader('shading-enable', shadingOn, 'Shading', 'On. Click to turn off.', 'Off. Click to turn on.', v => {
                        setArgs(prev => {
                            if (!v) return { ...prev, shading_mode: 'none' };
                            const bothZero = !((prev['shading_repeat_h'] as number) > 0) && !((prev['shading_repeat_v'] as number) > 0);
                            return { ...prev, shading_mode: 'add', ...(bothZero ? { shading_repeat_h: 1 } : {}) };
                        });
                        if (v) openSection('Shading');
                    })}>
                    {(shadingOn || !hasShadingMode)
                        ? shadingNames.map(n => selectedParams.find(p => p.name === n)).filter((p): p is ParamInfo => !!p).map(p => renderParam(p))
                        : <div className="text-muted px-1" style={{ fontSize: '0.72rem' }}>Off</div>}
                </AccordionSection>
            )}

            {/* Placement and shape of the lattice: the anchor (whole-lattice offset, "Pick" sets it by a click on the canvas),
                whether position and size follow the camera (like the "manual" insert method of shapes), rotation, scale, skew, buffer. */}
            {(hasTransformSection || selectedParams.some(pp => pp.name === 'anchor_x')) && (
                <AccordionSection title="Transform" testId="lattice-transform" icon={<MdOutlineTransform size={13} />}
                    description="Position, size, rotation, scale and skew of the lattice."
                    open={openSections.has('Transform')} onToggle={() => toggleSection('Transform')}
                    hasNonDefault={nonDefault(transformNames) || (hasAnchor && anchorNonDefault)}
                    onRestoreDefault={() => { restore(transformNames); if (hasAnchor) resetAnchor(); }}
                    headerActions={<span className="d-inline-flex align-items-center gap-1 me-1">
                        {hasScaleParam && (
                            <FollowCameraToggle id="lattice-size-follows-camera" title="Size follows camera" icon={<MdOpenInFull />}
                                onText="The cell size follows the zoom, so the lattice is made at the size you see."
                                offText="The cell size stays as set; zooming does not change it."
                                checked={followSize} onChange={toggleFollowSize} />
                        )}
                        {hasAnchor && (
                            <FollowCameraToggle id="lattice-position-follows-camera" title="Position follows camera" icon={<MdOpenWith />}
                                onText="The anchor stays where the camera looks (plus the offset you gave it) as you pan."
                                offText="The anchor stays where it is; panning does not move it."
                                onReset={onPositionFollowsCameraReset} resetText="Double click: back to the middle of the view."
                                checked={followPosition} onChange={toggleFollowPosition} />
                        )}
                        {onStartAnchorPick ? (
                        <Tip content={<TipText title={anchorPickPending ? 'Picking…' : 'Pick on the canvas'}>{anchorPickPending ? 'Click on the canvas, or here again to cancel.' : 'Click on the canvas to set the anchor.'}</TipText>}>
                            <PanelButton look="small" pressed={anchorPickPending} onClick={() => {
                                if (anchorPickPending) { onCancelAnchorPick?.(); setAnchorPickPending(false); return; }
                                setAnchorPickPending(true);
                                openSection('Transform');
                                onStartAnchorPick((x, y) => { setAnchorPickPending(false); const c = getInsertCenter?.() ?? useEditorStore.getState().viewBoxCenter; setAnchor(x - c.x, y - c.y); });
                            }}><MdAddLocationAlt size={13} /></PanelButton>
                        </Tip>
                        ) : null}
                    </span>}>
                    {hasAnchor && (<>
                    <GlassParamRow>
                        <span className="glass-param-row-label"><span style={{ display: 'block' }}>x</span></span>
                        <div className="glass-param-row-control">
                            <NumericInput id="lattice-anchor-x" value={ax} isFloat={true} defaultValue={0} onChange={v => setAnchor(v ?? 0, ay)} />
                        </div>
                    </GlassParamRow>
                    <GlassParamRow>
                        <span className="glass-param-row-label"><span style={{ display: 'block' }}>y</span></span>
                        <div className="glass-param-row-control">
                            <NumericInput id="lattice-anchor-y" value={ay} isFloat={true} defaultValue={0} onChange={v => setAnchor(ax, v ?? 0)} />
                        </div>
                    </GlassParamRow>
                    </>)}
                    {paramByName('rotation') && renderParam(paramByName('rotation')!)}
                    {(paramByName('scale_x') || paramByName('scale_y')) && (
                        <div className="d-flex align-items-start gap-2">
                            <div className="flex-grow-1">
                                {paramByName('scale_x') && renderParam(paramByName('scale_x')!)}
                                {paramByName('scale_y') && renderParam(paramByName('scale_y')!)}
                            </div>
                            {paramByName('scale_origin') && renderOriginSelect('scale_origin')}
                        </div>
                    )}
                    {(paramByName('skew_x') || paramByName('skew_y')) && (
                        <div className="d-flex align-items-start gap-2">
                            <div className="flex-grow-1">
                                {paramByName('skew_x') && renderParam(paramByName('skew_x')!)}
                                {paramByName('skew_y') && renderParam(paramByName('skew_y')!)}
                            </div>
                            {paramByName('skew_origin') && renderOriginSelect('skew_origin')}
                        </div>
                    )}
                    {paramByName('buffer') && renderParam(paramByName('buffer')!)}
                </AccordionSection>
            )}

            {/* Which cell the "centre element" insert takes; while the pointer is over this section (title or inputs) that cell is
                highlighted on the canvas. */}
            <div onMouseEnter={() => useEditorStore.getState().setLatticeCenterHover(true)} onMouseLeave={() => useEditorStore.getState().setLatticeCenterHover(false)}>
            <AccordionSection title="Center element" testId="lattice-center" icon={<MdCenterFocusStrong size={13} />}
                description="The cell that Insert centre element takes."
                open={openSections.has('Center element')} onToggle={() => toggleSection('Center element')}
                hasNonDefault={String(rowIndex) !== String(defaultRow) || String(colIndex) !== String(defaultCol) || elIndex !== 0}
                onRestoreDefault={() => { setRowIndex(defaultRow); setColIndex(defaultCol); setElIndex(0); }}>
                {([['Row', 'lattice-center-row', rowIndex, setRowIndex], ['Col', 'lattice-center-col', colIndex, setColIndex]] as const).map(([label, id, value, set]) => (
                    <GlassParamRow key={id}>
                        <span className="glass-param-row-label"><span style={{ display: 'block' }}>{label}</span></span>
                        <div className="glass-param-row-control">
                            <GlassInput size="sm" type="number" step={1} id={id} data-testid={id} value={value} placeholder="Auto"
                                onChange={e => set(e.target.value)} />
                        </div>
                    </GlassParamRow>
                ))}
                {elIndexMax !== null && (
                    <GlassParamRow>
                        <span className="glass-param-row-label"><span style={{ display: 'block' }}>Element</span><GlassBadge>0–{elIndexMax}</GlassBadge></span>
                        <div className="glass-param-row-control">
                            <GlassInput size="sm" type="number" step={1} min={0} max={elIndexMax} id="lattice-center-el" data-testid="lattice-center-el" value={elIndex}
                                onChange={e => setElIndex(Math.max(0, Math.min(elIndexMax, parseInt(e.target.value) || 0)))} />
                        </div>
                    </GlassParamRow>
                )}
            </AccordionSection>
            </div>

            {/* Both inserts make plain polygons: no link back to the generator. */}
            {lastPolygons && lastPolygons.length > 0 && (
                <div className="d-flex gap-1 mt-2">
                    {onInsertCenterElement && (
                        <Tip content={<TipText title="Insert center element">Inserts only the centre cell, as a plain polygon without the link to the lattice.</TipText>}>
                            <GlassButton variant="outline-success" size="sm" className="flex-grow-1"
                                onMouseEnter={() => useEditorStore.getState().setLatticeCenterHover(true)} onMouseLeave={() => useEditorStore.getState().setLatticeCenterHover(false)}
                                onClick={() => {
                                const idx = centeredIndex ?? 0;
                                const { placed, placedArgs } = placePolygons(lastPolygons);
                                const centerPolygon = placed[idx] ? [placed[idx]] : [];
                                const centerPosition = lastCellPositions?.[idx] ? [lastCellPositions[idx]] : undefined;
                                onInsertCenterElement(centerPolygon, selectedLattice, centerPosition, placedArgs);
                                advanceAutoSeed();
                            }}>Insert center element</GlassButton>
                        </Tip>
                    )}
                    {onInsertLattice && (
                        <Tip content={<TipText title="Insert lattice">Inserts the whole lattice, as plain polygons without the link to its generator.</TipText>}>
                            <GlassButton variant="outline-success" size="sm" className="flex-grow-1"
                                onClick={() => { const { placed, placedArgs } = placePolygons(lastPolygons); onInsertLattice(placed, selectedLattice, lastCellPositions ?? undefined, placedArgs); advanceAutoSeed(); }}>Insert lattice</GlassButton>
                        </Tip>
                    )}
                </div>
            )}
        </div>
    );
}

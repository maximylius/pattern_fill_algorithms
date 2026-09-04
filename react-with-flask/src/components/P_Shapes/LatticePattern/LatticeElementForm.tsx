import { useState, useEffect, useRef, useMemo } from 'react';
import { Form, Button, Badge, Spinner } from 'react-bootstrap';
import { ParameterRenderer, NumericInput, TooltipLabel } from '../SmartShape/ParameterRenderer';
import { prepareArgsForApi, type ParamInfo } from '../../../parameterHelpers';
import { cachedFetch } from '../../../apiCache';
import { perfFetch } from '../../../utils/perf';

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
    onClose?: () => void;
    onUpdate: (latticeData: { name: string; args: Record<string, unknown>; row_index: number; col_index: number; polygons?: number[][][][]; centered_index?: number; cell_positions?: [number, number, number][] }) => void;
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
function lsGetLEF(): Record<string, unknown> {
    try { return JSON.parse(localStorage.getItem(LEF_KEY) ?? 'null') ?? {}; } catch { return {}; }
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

export default function LatticeElementForm({ onClose, onUpdate, onInsertCenterElement, onInsertLattice, preloadedLatticesData, onCurvatureHandleChange, onStartAnchorPick, onCancelAnchorPick, externalSelection, onExternalSelectionApplied }: LatticeElementFormProps) {
    const [anchorPickPending, setAnchorPickPending] = useState(false);
    const [latticesData, setLatticesData] = useState<LatticesData>({});
    const [search, setSearch] = useState('');
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const [selectedLattice, setSelectedLattice] = useState('');
    const [presetsOpen, setPresetsOpen] = useState(false);
    const [transformExpanded, setTransformExpanded] = useState(false);
    const [args, setArgs] = useState<Record<string, unknown>>({});
    const [rowIndex, setRowIndex] = useState<number | string>(0);
    const [colIndex, setColIndex] = useState<number | string>(0);
    const [elIndex, setElIndex] = useState<number>(0);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isUpdating, setIsUpdating] = useState(false);
    const [lastPolygons, setLastPolygons] = useState<number[][][][] | null>(null);
    const [centeredIndex, setCenteredIndex] = useState<number | null>(null);
    const [lastCellPositions, setLastCellPositions] = useState<[number, number, number][] | null>(null);

    const containerRef = useRef<HTMLDivElement>(null);
    // Coalesce rapid updates instead of abort-and-refire (see handleUpdate) — abort() only stops
    // the client from waiting, not the server from still working.
    const isUpdatingRef = useRef(false);
    const pendingUpdateRef = useRef(false);
    // Set to true during initialization to suppress the first auto-update trigger
    const skipNextAutoUpdate = useRef(false);

    // Close dropdown on outside click
    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node))
                setDropdownOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    // Load lattices data
    useEffect(() => {
        const saved = lsGetLEF();

        const initWithLattice = (data: LatticesData, name: string) => {
            skipNextAutoUpdate.current = true;
            setSelectedLattice(name);
            const params = data[name];
            const defaultArgs = buildLatticeDefaultArgs(params);
            // Restore saved args if they're for the same lattice, otherwise use defaults
            const restoredArgs = (saved.selectedLattice === name && saved.args && typeof saved.args === 'object')
                ? saved.args as Record<string, unknown>
                : defaultArgs;
            setArgs(restoredArgs);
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
        if (!selectedLattice) return;
        localStorage.setItem(LEF_KEY, JSON.stringify({ selectedLattice, args, rowIndex, colIndex, elIndex }));
    }, [selectedLattice, args, rowIndex, colIndex, elIndex]);

    // Auto-update lattice when parameters change (debounced, skipped on initialization)
    useEffect(() => {
        if (skipNextAutoUpdate.current) {
            skipNextAutoUpdate.current = false;
            return;
        }
        const timeoutId = setTimeout(() => {
            if (selectedLattice) handleUpdate();
        }, 300);
        return () => clearTimeout(timeoutId);
    }, [args, selectedLattice, rowIndex, colIndex, elIndex]);

    const applySelection = (name: string) => {
        setSelectedLattice(name);
        const params = latticesData[name] ?? [];
        const newArgs = buildLatticeDefaultArgs(params);
        setArgs(newArgs);
        const nrows = typeof newArgs['nrows'] === 'number' ? (newArgs['nrows'] as number) : 10;
        const ncols = typeof newArgs['ncols'] === 'number' ? (newArgs['ncols'] as number) : 10;
        setRowIndex(Math.floor(nrows / 2));
        setColIndex(Math.floor(ncols / 2));
        setElIndex(0);
        setSearch('');
        setDropdownOpen(false);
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
        setSearch('');
        setDropdownOpen(false);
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

        const row = rowIndex === '' ? null : parseInt(String(rowIndex));
        const col = colIndex === '' ? null : parseInt(String(colIndex));

        perfFetch('lattice-load', '/api/load-interface/lattice-elements/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: selectedLattice,
                args: prepareArgsForApi(args),
                row_index: row,
                col_index: col,
                el_index: elIndex,
            }),
        })
            .then(r => r.json())
            .then((data: any) => {
                if (data.error) { setError(`Failed to generate lattice: ${data.error}`); return; }
                setLastPolygons(data.polygons);
                setCenteredIndex(data.centered_index);
                setLastCellPositions(data.cell_positions ?? null);
                onUpdate({ name: selectedLattice, args, row_index: row ?? data.row_index ?? 0, col_index: col ?? data.col_index ?? 0, polygons: data.polygons, centered_index: data.centered_index, cell_positions: data.cell_positions });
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

    const filteredLattices = Object.keys(latticesData).filter(name =>
        name.toLowerCase().includes(search.toLowerCase())
    );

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
    useEffect(() => () => { onCurvatureHandleChange?.(null); }, []);

    if (isLoading) {
        return (
            <div className="d-flex align-items-center justify-content-center" style={{ minHeight: '200px' }}>
                <Spinner animation="border" size="sm" />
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
                <Form.Select size="sm" value={mode} style={{ fontSize: '0.7rem', padding: '2px 4px' }}
                    onChange={e => {
                        const v = e.target.value;
                        setArgs(prev => ({ ...prev, [key]: v === 'custom' ? [0, 0] : v }));
                    }}>
                    {ORIGIN_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
                </Form.Select>
                {isCustom && (
                    <div className="d-flex gap-1">
                        <NumericInput value={(raw as [number, number])[0]} isFloat={true} defaultValue={0}
                            onChange={v => setArgs(prev => ({ ...prev, [key]: [v ?? 0, (raw as [number, number])[1]] }))} />
                        <NumericInput value={(raw as [number, number])[1]} isFloat={true} defaultValue={0}
                            onChange={v => setArgs(prev => ({ ...prev, [key]: [(raw as [number, number])[0], v ?? 0] }))} />
                    </div>
                )}
            </div>
        );
    };

    return (
        <div ref={containerRef} style={{ padding: '1rem', fontSize: '0.85rem' }}>
            {error && (
                <div className="alert alert-danger mb-3" style={{ fontSize: '0.8rem', padding: '0.5rem' }}>
                    {error}
                </div>
            )}

            {/* Lattice Selection */}
            <Form.Group className="mb-3 position-relative" ref={containerRef}>
                <div style={{ fontSize: '0.72rem', color: '#666', fontWeight: 600, marginBottom: '0.35rem' }}>Lattice Type</div>
                <div className="d-flex gap-2 align-items-center">
                    <div style={{ position: 'relative', flex: 1 }}>
                        <Form.Control size="sm"
                            placeholder="Search lattices…"
                            value={dropdownOpen ? search : selectedLattice}
                            onChange={e => { setSearch(e.target.value); setDropdownOpen(true); }}
                            onFocus={() => { setSearch(''); setDropdownOpen(true); }}
                            style={{ fontSize: '0.8rem' }}
                        />
                        {dropdownOpen && (
                            <div className="border rounded bg-white shadow"
                                style={{
                                    position: 'absolute', top: '100%', left: 0, right: 0, marginTop: '2px',
                                    maxHeight: '200px', overflowY: 'auto', zIndex: 1000,
                                }}>
                                {filteredLattices.length > 0 ? (
                                    filteredLattices.map(name => (
                                        <div key={name} onClick={() => applySelection(name)}
                                            className={`px-2 py-1 ${name === selectedLattice ? 'bg-primary text-white' : ''}`}
                                            style={{
                                                cursor: 'pointer', fontSize: '0.8rem',
                                            }}
                                        >
                                            {name}
                                        </div>
                                    ))
                                ) : (
                                    <div className="px-2 py-1 text-muted" style={{ fontSize: '0.8rem' }}>No lattices found</div>
                                )}
                            </div>
                        )}
                    </div>
                    {selectedLattice && (
                        <Button variant="outline-danger" size="sm"
                            style={{ padding: '0 4px', lineHeight: 1.2, fontSize: '0.7rem' }}
                            onClick={() => { setSelectedLattice(''); setArgs({}); setDropdownOpen(false); setLastPolygons(null); onCurvatureHandleChange?.(null); }}>
                            ×
                        </Button>
                    )}
                </div>
            </Form.Group>

            {/* Select pre-sets — expandable, only shown when the current lattice has any */}
            {LATTICE_PRESETS[selectedLattice]?.length > 0 && (
                <Form.Group className="mb-3">
                    <div
                        onClick={() => setPresetsOpen(o => !o)}
                        style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem', userSelect: 'none' }}>
                        {presetsOpen ? '▾' : '▸'} Select pre-sets
                    </div>
                    {presetsOpen && (
                        <Form.Select size="sm" className="mt-1" defaultValue=""
                            style={{ fontSize: '0.8rem' }}
                            onChange={e => {
                                const preset = LATTICE_PRESETS[selectedLattice]?.find(p => p.label === e.target.value);
                                if (preset) setArgs(prev => ({ ...prev, ...preset.args }));
                                e.target.value = '';
                            }}>
                            <option value="" disabled>— choose a pre-set —</option>
                            {LATTICE_PRESETS[selectedLattice].map(p => (
                                <option key={p.label} value={p.label}>{p.label}</option>
                            ))}
                        </Form.Select>
                    )}
                </Form.Group>
            )}

            {/* Lattice Parameters */}
            {selectedParams.length > 0 && (
                <Form.Group className="mb-3">
                    {/* ROADMAP: same small gray section-header style SmartShapeForm's Transform/
                        Rings/Cuts headers use, instead of a full bold Form.Label -- one more of
                        the visual-density gaps the two-forms comparison found. */}
                    <div style={{ fontSize: '0.72rem', color: '#666', fontWeight: 600, marginBottom: '0.35rem' }}>Parameters</div>
                    {/* nrows/ncols share one row (ROADMAP: "ncols and nrows could fit into one
                        input row") -- filtered out of the main list below and rendered here first. */}
                    {selectedParams.some(p => p.name === 'nrows') && selectedParams.some(p => p.name === 'ncols') && (
                        <div className="d-flex gap-2 mb-2">
                            {['nrows', 'ncols'].map(name => {
                                const p = selectedParams.find(pp => pp.name === name)!;
                                return (
                                    <div key={name} className="flex-grow-1">
                                        <ParameterRenderer
                                            param={p}
                                            value={args[name]}
                                            onChange={(val: unknown) => setArgs(prev => ({ ...prev, [name]: val }))}
                                            numberInputConfigs={{ nrows: { min: 1, step: 1 }, ncols: { min: 1, step: 1 } }}
                                        />
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    {/* Vertex permutation — off by default (ROADMAP: "the permutation logic shall
                        be grouped again under a toggle input that is off by default"). Toggling on
                        sets vertex_permute_iters to 1 (its own default is 0 = off); toggling off
                        forces it back to 0 -- matches the backend's own `if vertex_permute_iters >
                        0` gate in every lattice generator, so off really means off, not just hidden. */}
                    {selectedParams.some(p => p.name === 'vertex_permute_iters') && (() => {
                        const permuteOn = ((args['vertex_permute_iters'] as number) ?? 0) > 0;
                        const permuteParams = ['vertex_permute_iters', 'vertex_weight_range']
                            .map(name => selectedParams.find(p => p.name === name)).filter((p): p is ParamInfo => !!p);
                        return (
                            <div className="mb-2">
                                <Form.Check type="switch" id="vertex-permute-enable" checked={permuteOn}
                                    label={<span style={{ fontSize: '0.85rem' }}>Permute vertices</span>}
                                    onChange={e => setArgs(prev => ({ ...prev, vertex_permute_iters: e.target.checked ? 1 : 0 }))} />
                                {permuteOn && permuteParams.map(p => (
                                    <ParameterRenderer key={p.name} param={p} value={args[p.name]}
                                        onChange={(val: unknown) => setArgs(prev => ({ ...prev, [p.name]: val }))}
                                        numberInputConfigs={{ vertex_permute_iters: { min: 1, step: 1 } }} />
                                ))}
                            </div>
                        );
                    })()}
                    {/* Shading — off by default, same toggle convention as vertex permutation
                        above (ROADMAP: "shall all be gated behind a shading toggle"). Off forces
                        shading_mode to 'none' (the backend's own no-op value); on switches it to
                        'add' and seeds a non-zero shading_repeat_h if both repeats were still 0,
                        so the toggle visibly does something immediately instead of turning on an
                        effect with zero repeats (invisible). */}
                    {selectedParams.some(p => p.name === 'shading_mode') && (() => {
                        const shadingOn = (args['shading_mode'] as string ?? 'none') !== 'none';
                        const shadingParamNames = ['shading_repeat_h', 'shading_repeat_v', 'shading_widths', 'shading_heights', 'shading_origin', 'shading_mode'];
                        const shadingParams = shadingParamNames
                            .map(name => selectedParams.find(p => p.name === name)).filter((p): p is ParamInfo => !!p);
                        return (
                            <div className="mb-2">
                                <Form.Check type="switch" id="shading-enable" checked={shadingOn}
                                    label={<span style={{ fontSize: '0.85rem' }}>Shading</span>}
                                    onChange={e => setArgs(prev => {
                                        if (!e.target.checked) return { ...prev, shading_mode: 'none' };
                                        const bothZero = !((prev['shading_repeat_h'] as number) > 0) && !((prev['shading_repeat_v'] as number) > 0);
                                        return { ...prev, shading_mode: 'add', ...(bothZero ? { shading_repeat_h: 1 } : {}) };
                                    })} />
                                {shadingOn && shadingParams.map(p => (
                                    <ParameterRenderer key={p.name} param={p} value={args[p.name]}
                                        onChange={(val: unknown) => setArgs(prev => ({ ...prev, [p.name]: val }))} />
                                ))}
                            </div>
                        );
                    })()}
                    {(() => {
                        // Filter out plot and the anchor pair (rendered separately below, in the
                        // same paired-x/y-with-reset style SmartShapeForm's offset triples use),
                        // and return_type (the backend always forces this to 'list' when serving
                        // the frontend, per api.py -- exposing it as a choice here is a no-op
                        // control). auto_curvature isn't rendered as its own row -- it's folded
                        // into curvature's row below as an inline toggle button instead. nrows/ncols
                        // rendered together above, in one row; vertex permutation/shading rendered
                        // in their own toggle-gated groups above too.
                        const shadingNames = new Set(['shading_repeat_h', 'shading_repeat_v', 'shading_widths', 'shading_heights', 'shading_origin', 'shading_mode']);
                        const filtered = selectedParams.filter(p => p.name !== 'plot' && p.name !== 'plot_range' && p.name !== 'anchor_x' && p.name !== 'anchor_y' && p.name !== 'return_type' && p.name !== 'auto_curvature' && p.name !== 'nrows' && p.name !== 'ncols' && p.name !== 'vertex_permute_iters' && p.name !== 'vertex_weight_range' && !shadingNames.has(p.name) && !TRANSFORM_NAMES.has(p.name));
                        const hasAutoCurvature = selectedParams.some(p => p.name === 'auto_curvature');
                        // ROADMAP: "consolidate the input groups as much as possible... why is the
                        // lattice input group not re-using the design of the input groups of smart
                        // shapes" -- SmartShapeForm's own param rows alternate a light zebra-stripe
                        // background (renderParamRow in SmartShapeForm.tsx) that this list never
                        // had; wrapping each row here the same way is the single biggest visible gap
                        // an investigation into the two forms' structure found (both already share
                        // the same label/tooltip/badge treatment via ParameterRenderer's own
                        // TooltipLabel usage -- this list just wasn't given the row background).
                        return filtered.map((param, i) => {
                            const isCurvature = param.name === 'curvature';
                            const isAutoDisabled = isCurvature && !!args['auto_curvature'];
                            const rowBg = i % 2 === 0 ? '#f4f4f4' : 'transparent';
                            const renderer = (
                                <ParameterRenderer
                                    key={param.name}
                                    param={param}
                                    value={args[param.name]}
                                    onChange={(val: unknown) => {
                                        setArgs(prev => ({ ...prev, [param.name]: val }));
                                    }}
                                    disabled={isAutoDisabled}
                                    numberInputConfigs={{
                                        scale: { min: 0, step: 100 },
                                        curvature: { step: 0.01 }
                                    }}
                                />
                            );
                            if (!isCurvature || !hasAutoCurvature) {
                                return <div key={param.name} className="px-1 py-1" style={{ background: rowBg, borderRadius: '3px' }}>{renderer}</div>;
                            }
                            const autoOn = !!args['auto_curvature'];
                            return (
                                <div key={param.name} className="d-flex align-items-center gap-2 px-1 py-1" style={{ background: rowBg, borderRadius: '3px' }}>
                                    <div className="flex-grow-1">{renderer}</div>
                                    <button
                                        type="button"
                                        onClick={() => setArgs(prev => ({ ...prev, auto_curvature: !autoOn }))}
                                        style={{
                                            fontSize: '0.7rem', padding: '2px 8px',
                                            border: `1px solid ${autoOn ? '#3b82f6' : '#dee2e6'}`,
                                            borderRadius: '3px', cursor: 'pointer',
                                            background: autoOn ? '#dbeafe' : 'white',
                                            color: autoOn ? '#1d4ed8' : '#555',
                                            whiteSpace: 'nowrap', marginTop: '1.4rem',
                                        }}
                                        title="Automatically calculate curvature based on width"
                                    >
                                        auto
                                    </button>
                                </div>
                            );
                        });
                    })()}
                </Form.Group>
            )}

            {/* Anchor — rigid whole-lattice offset, same paired-x/y-with-reset style (and now the
                same tooltip-underlined label + click-on-canvas "Pick" button) as the smart-shape
                offset triples (anchor/vanishing_point/concentric_offset) in SmartShapeForm. */}
            {selectedParams.some(p => p.name === 'anchor_x') && selectedParams.some(p => p.name === 'anchor_y') && (() => {
                const ax = (args['anchor_x'] as number) ?? 0;
                const ay = (args['anchor_y'] as number) ?? 0;
                const isDefault = ax === 0 && ay === 0;
                const setAnchor = (x: number, y: number) => setArgs(prev => ({ ...prev, anchor_x: x, anchor_y: y }));
                const smallBtn = {
                    fontSize: '0.7rem', padding: '1px 7px', border: '1px solid #dee2e6' as string,
                    borderRadius: '3px', cursor: 'pointer' as const, background: 'white',
                    lineHeight: '1.4', whiteSpace: 'nowrap' as const,
                };
                return (
                    <Form.Group className="mb-3 d-flex align-items-start gap-2">
                        <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                            <TooltipLabel text="anchor" description="Rigid whole-lattice offset" />
                            <Badge bg="secondary" style={{ fontSize: '0.6rem', marginTop: '3px', display: 'inline-block' }}>x, y</Badge>
                        </div>
                        <div className="flex-grow-1 d-flex gap-1 align-items-center flex-wrap">
                            <div style={{ width: '5.5rem', flex: '0 0 5.5rem', fontFamily: 'monospace', fontSize: '0.75rem' }}>
                                <NumericInput value={ax} isFloat={true} defaultValue={0}
                                    onChange={v => setAnchor(v ?? 0, ay)} />
                            </div>
                            <div style={{ width: '5.5rem', flex: '0 0 5.5rem', fontFamily: 'monospace', fontSize: '0.75rem' }}>
                                <NumericInput value={ay} isFloat={true} defaultValue={0}
                                    onChange={v => setAnchor(ax, v ?? 0)} />
                            </div>
                            {!isDefault && (
                                <button onClick={() => setAnchor(0, 0)} style={{ ...smallBtn, color: '#888' }} title="Reset">
                                    ↺
                                </button>
                            )}
                            {onStartAnchorPick && (
                                <button
                                    onClick={() => {
                                        // Clicking again while pick is already pending cancels it instead of
                                        // silently re-arming an equivalent listener.
                                        if (anchorPickPending) {
                                            onCancelAnchorPick?.();
                                            setAnchorPickPending(false);
                                            return;
                                        }
                                        setAnchorPickPending(true);
                                        onStartAnchorPick((x, y) => {
                                            setAnchorPickPending(false);
                                            setAnchor(x, y);
                                        });
                                    }}
                                    style={{
                                        ...smallBtn,
                                        background: anchorPickPending ? '#dbeafe' : 'white',
                                        borderColor: anchorPickPending ? '#3b82f6' : '#dee2e6',
                                        color: anchorPickPending ? '#1d4ed8' : '#555',
                                    }}
                                    title={anchorPickPending ? 'Click on the canvas, or click again to cancel' : 'Click on the canvas to set this offset'}>
                                    {anchorPickPending ? '⊕ picking…' : '⊕ Pick'}
                                </button>
                            )}
                        </div>
                    </Form.Group>
                );
            })()}

            {/* Transform section — rotation + scale_x/scale_y/skew_x/skew_y/buffer, each scale/skew
                pair with its own pivot-origin selector. Collapsed by default, same as
                SmartShapeForm's own Transform section. */}
            {hasTransformSection && (
                <div className="mb-3" style={{ borderTop: '1px solid #dee2e6', paddingTop: '0.5rem' }}>
                    <div onClick={() => setTransformExpanded(x => !x)}
                        style={{ cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem', userSelect: 'none' }}>
                        {transformExpanded ? '▾' : '▸'} Transform
                    </div>
                    {transformExpanded && (
                        <div className="mt-2">
                            {paramByName('rotation') && (
                                <ParameterRenderer
                                    param={paramByName('rotation')!}
                                    value={args['rotation']}
                                    onChange={(val: unknown) => setArgs(prev => ({ ...prev, rotation: val }))}
                                />
                            )}
                            {(paramByName('scale_x') || paramByName('scale_y')) && (
                                <div className="d-flex align-items-start gap-2 mb-2">
                                    <div className="flex-grow-1 d-flex gap-1">
                                        {paramByName('scale_x') && (
                                            <div className="flex-grow-1">
                                                <ParameterRenderer param={paramByName('scale_x')!} value={args['scale_x']}
                                                    onChange={(val: unknown) => setArgs(prev => ({ ...prev, scale_x: val }))} />
                                            </div>
                                        )}
                                        {paramByName('scale_y') && (
                                            <div className="flex-grow-1">
                                                <ParameterRenderer param={paramByName('scale_y')!} value={args['scale_y']}
                                                    onChange={(val: unknown) => setArgs(prev => ({ ...prev, scale_y: val }))} />
                                            </div>
                                        )}
                                    </div>
                                    {paramByName('scale_origin') && renderOriginSelect('scale_origin')}
                                </div>
                            )}
                            {(paramByName('skew_x') || paramByName('skew_y')) && (
                                <div className="d-flex align-items-start gap-2 mb-2">
                                    <div className="flex-grow-1 d-flex gap-1">
                                        {paramByName('skew_x') && (
                                            <div className="flex-grow-1">
                                                <ParameterRenderer param={paramByName('skew_x')!} value={args['skew_x']}
                                                    onChange={(val: unknown) => setArgs(prev => ({ ...prev, skew_x: val }))} />
                                            </div>
                                        )}
                                        {paramByName('skew_y') && (
                                            <div className="flex-grow-1">
                                                <ParameterRenderer param={paramByName('skew_y')!} value={args['skew_y']}
                                                    onChange={(val: unknown) => setArgs(prev => ({ ...prev, skew_y: val }))} />
                                            </div>
                                        )}
                                    </div>
                                    {paramByName('skew_origin') && renderOriginSelect('skew_origin')}
                                </div>
                            )}
                            {paramByName('buffer') && (
                                <ParameterRenderer
                                    param={paramByName('buffer')!}
                                    value={args['buffer']}
                                    onChange={(val: unknown) => setArgs(prev => ({ ...prev, buffer: val }))}
                                />
                            )}
                        </div>
                    )}
                </div>
            )}

            {/* Row/Col Selection */}
            <Form.Group className="mb-3">
                <div style={{ fontSize: '0.72rem', color: '#666', fontWeight: 600, marginBottom: '0.35rem' }}>Center Element</div>
                <div className="d-flex gap-2 align-items-center">
                    <label style={{ fontSize: '0.75rem', fontWeight: 500, minWidth: '2rem' }}>Row</label>
                    <Form.Control size="sm" type="number" step={1}
                        value={rowIndex}
                        onChange={e => setRowIndex(e.target.value)}
                        placeholder="Auto"
                        style={{ fontSize: '0.8rem', flex: 1 }}
                    />
                    <label style={{ fontSize: '0.75rem', fontWeight: 500, minWidth: '2rem' }}>Col</label>
                    <Form.Control size="sm" type="number" step={1}
                        value={colIndex}
                        onChange={e => setColIndex(e.target.value)}
                        placeholder="Auto"
                        style={{ fontSize: '0.8rem', flex: 1 }}
                    />
                </div>
                {elIndexMax !== null && (
                    <div className="d-flex gap-2 align-items-center mt-2">
                        <label style={{ fontSize: '0.75rem', fontWeight: 500, minWidth: '2rem' }}>El</label>
                        <Form.Control size="sm" type="number" step={1} min={0} max={elIndexMax}
                            value={elIndex}
                            onChange={e => setElIndex(Math.max(0, Math.min(elIndexMax, parseInt(e.target.value) || 0)))}
                            style={{ fontSize: '0.8rem', flex: 1 }}
                        />
                        <span style={{ fontSize: '0.7rem', color: '#888' }}>0–{elIndexMax}</span>
                    </div>
                )}
            </Form.Group>

            {/* Close Button */}
            {onClose && (
                <div className="mt-3 mb-3">
                    <Button variant="secondary" size="sm" onClick={onClose}>Close</Button>
                </div>
            )}

            {/* Insert as Dumb Shapes */}
            {lastPolygons && lastPolygons.length > 0 && (
                <>
                    <div style={{ borderTop: '1px solid #dee2e6', paddingTop: '1rem', marginTop: '1rem' }}>
                        <Form.Label style={{ fontWeight: 600, marginBottom: '0.75rem', display: 'block' }}>Insert as Shapes</Form.Label>
                        <div className="d-flex flex-column gap-2">
                            {onInsertCenterElement && (
                                <Button variant="outline-success" size="sm" onClick={() => {
                                    const idx = centeredIndex ?? 0;
                                    const centerPolygon = lastPolygons[idx] ? [lastPolygons[idx]] : [];
                                    const centerPosition = lastCellPositions?.[idx] ? [lastCellPositions[idx]] : undefined;
                                    onInsertCenterElement(centerPolygon, selectedLattice, centerPosition, args);
                                }}>
                                    Insert Center Element Dumb
                                </Button>
                            )}
                            {onInsertLattice && (
                                <Button variant="outline-success" size="sm" onClick={() => {
                                    onInsertLattice(lastPolygons, selectedLattice, lastCellPositions ?? undefined, args);
                                }}>
                                    Insert Lattice Dumb
                                </Button>
                            )}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}

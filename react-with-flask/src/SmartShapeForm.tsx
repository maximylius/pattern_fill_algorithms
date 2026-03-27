import { useState, useEffect, useRef, useCallback } from 'react';
import { Form, Button, Badge, Spinner, OverlayTrigger, Tooltip } from 'react-bootstrap';
import { TbGeometry } from 'react-icons/tb';
import { MdBookmarkAdd } from 'react-icons/md';
import { GiRollingDices } from 'react-icons/gi';
import { ParameterRenderer, ChipListEditor, TupleEditor, ModeSelect, parseToken, type ParamInfo, type ParamMode } from './ParameterRenderer';

export type ShapeParams = ParamInfo[];
export type SmartShapesData = Record<string, ShapeParams>;
export type RandomizersData = Record<string, ShapeParams>;

export type RandomizerValue = { __type__: string; [key: string]: unknown };

const PRESETS_KEY = 'smart-shape-presets';

const SHAPE_DISPLAY_NAMES: Record<string, string> = {
    create_circle_rays:    'Circular Rays',
    create_circle_sectors: 'Circular Sectors',
    create_ngon:           'Polygon N-sided',
    create_smart_hex:      'Hexagon',
};
const shapeLabel = (fn: string) => SHAPE_DISPLAY_NAMES[fn] ?? fn;

type Preset = {
    id: string;
    name: string;
    shapeName: string;
    args: Record<string, unknown>;
    modes?: Record<string, ParamMode>;
};

function loadPresets(): Preset[] {
    try { return JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]'); }
    catch { return []; }
}
function savePresets(presets: Preset[]) {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(presets));
}

function isFuncRepr(val: unknown): boolean {
    return typeof val === 'string' && val.startsWith('<');
}
function isRandomizerValue(val: unknown): val is RandomizerValue {
    return !!val && typeof val === 'object' && '__type__' in (val as object);
}
function detectMode(val: unknown): ParamMode {
    return isRandomizerValue(val) ? 'random' : 'static';
}

// ---------------------------------------------------------------------------
// RandomizerPicker — searchable list of randomizer classes + sub-param form
// ---------------------------------------------------------------------------
export function RandomizerPicker({ value, onChange, randomizersData, parentParamType, parentDefaultValue }: {
    value: unknown;
    onChange: (v: unknown) => void;
    randomizersData: RandomizersData;
    parentParamType?: string;
    parentDefaultValue?: unknown;
}) {
    const rv = isRandomizerValue(value) ? value : null;
    const currentType = rv?.__type__ ?? '';
    const allTypes = Object.keys(randomizersData);
    const [search, setSearch] = useState('');
    const [open, setOpen] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node))
                setOpen(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    const selectType = (typeName: string) => {
        const params = randomizersData[typeName] ?? [];
        const init: RandomizerValue = { __type__: typeName };
        for (const p of params) {
            // Pre-populate 'n' or 'n_steps' with list length if parent is a list type
            if ((p.name === 'n' || p.name === 'n_steps') && parentParamType === 'list' && Array.isArray(parentDefaultValue)) {
                init[p.name] = parentDefaultValue.length;
            } else {
                init[p.name] = p.default ?? null;
            }
        }
        onChange(init);
        setOpen(false);
        setSearch('');
    };

    // Auto-select first type on mount if nothing is selected
    useEffect(() => {
        if (!currentType && allTypes.length > 0) selectType(allTypes[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [allTypes.length]);

    const updateParam = (key: string, val: unknown) => {
        onChange({ ...(rv ?? { __type__: currentType }), [key]: val });
    };

    const randParams = currentType ? (randomizersData[currentType] ?? []) : [];
    const stripped = (t: string) => t.replace(/^Randomizer/, '');
    const filtered = search
        ? allTypes.filter(t => stripped(t).toLowerCase().includes(search.toLowerCase()))
        : allTypes;

    return (
        <div>
            {/* Type selector */}
            <div ref={containerRef} className="position-relative mb-1">
                <Form.Control size="sm"
                    value={open ? search : stripped(currentType)}
                    placeholder="Select randomizer…"
                    onFocus={() => { setSearch(''); setOpen(true); }}
                    onChange={e => setSearch(e.target.value)}
                    style={{ fontSize: '0.75rem' }} />
                {open && (
                    <div className="border rounded bg-white shadow"
                        style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 300, maxHeight: '150px', overflowY: 'auto' }}>
                        <div className="px-2 pt-1" style={{ fontSize: '0.65rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            Randomizers
                        </div>
                        {filtered.map(t => (
                            <div key={t}
                                className={`px-2 py-1 ${t === currentType ? 'bg-primary text-white' : ''}`}
                                style={{ cursor: 'pointer', fontSize: '0.78rem' }}
                                onMouseDown={() => selectType(t)}>
                                {stripped(t)}
                            </div>
                        ))}
                        <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.65rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                            Custom
                        </div>
                        <div className="px-2 py-1 text-muted" style={{ fontSize: '0.75rem' }}>None defined</div>
                    </div>
                )}
            </div>
            {/* Sub-form */}
            {currentType && randParams.length > 0 && (
                <div className="ms-1 border-start ps-2">
                    {randParams.map(p => {
                        // Hide 'n' or 'n_steps' parameter if parent type is not 'list'
                        if ((p.name === 'n' || p.name === 'n_steps') && parentParamType !== 'list') {
                            return null;
                        }
                        return (
                            <div key={p.name} className="d-flex align-items-center gap-1 mb-1">
                                <span style={{ minWidth: '3.5rem', fontSize: '0.7rem', color: '#555' }}>{p.name}</span>
                                {renderSimpleInput(p, rv?.[p.name] ?? p.default, v => updateParam(p.name, v))}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

// Simple input for primitive types (used in randomizer sub-form & wiggle sub-form)
function renderSimpleInput(info: ParamInfo, val: unknown, onChange: (v: unknown) => void) {
    if (info.type === 'bool') {
        return <Form.Check type="switch" id={`si-${info.name}-${Math.random()}`} checked={!!val}
            onChange={e => onChange(e.target.checked)} />;
    }
    if (info.type === 'int') {
        return <Form.Control size="sm" type="number" step={1} value={val == null ? '' : val as number}
            placeholder={String(info.default ?? '')}
            onChange={e => onChange(e.target.value === '' ? null : parseInt(e.target.value))} />;
    }
    if (info.type === 'float') {
        return <Form.Control size="sm" type="number" step="any" value={val == null ? '' : val as number}
            placeholder={String(info.default ?? '')}
            onChange={e => onChange(e.target.value === '' ? null : parseFloat(e.target.value))} />;
    }
    return <Form.Control size="sm" type="text" value={val as string ?? ''}
        onChange={e => onChange(e.target.value)} />;
}


// Fallback used while /api/load-interface/wiggle-params is still loading
const WIGGLE_FALLBACK: ShapeParams = [
    { name: 'max_angle',      default: 30,   type: 'float' },
    { name: 'step_constrain', default: 15,   type: 'float' },
    { name: 'noise_points',   default: 20,   type: 'int'   },
    { name: 'smoothing',      default: true, type: 'bool'  },
    { name: 'seed',           default: null, type: 'int'   },
];

// ---------------------------------------------------------------------------
// WiggleEditor — special composite for wiggle_args
// ---------------------------------------------------------------------------
function WiggleEditor({ value, onChange, wiggleDefaults }: {
    value: unknown;
    onChange: (v: unknown) => void;
    wiggleDefaults: ShapeParams;
}) {
    const defs = wiggleDefaults.length > 0 ? wiggleDefaults : WIGGLE_FALLBACK;
    const items = Array.isArray(value) && (value as unknown[]).length > 0 ? value as unknown[] : null;
    const isEnabled = items !== null;

    // Current per-param values: from items if enabled, else from defaults
    const vals: unknown[] = defs.map((p, i) => (items != null && items[i] !== undefined ? items[i] : p.default));

    // Build the positional list, dropping trailing null/empty values (seed)
    const buildList = (v: unknown[]): unknown[] => {
        const arr = [...v];
        while (arr.length > 0 && (arr[arr.length - 1] === null || arr[arr.length - 1] === ''))
            arr.pop();
        return arr;
    };

    const handleUpdate = (i: number, v: unknown) => {
        const next = [...vals];
        next[i] = v;
        onChange(buildList(next));
    };

    const labelStyle: React.CSSProperties = { minWidth: '5.5rem', fontSize: '0.72rem' };
    const bs: React.CSSProperties = { fontSize: '0.55rem', verticalAlign: 'middle', marginLeft: '3px' };

    return (
        <div>
            <Form.Check type="switch" id="wiggle-enable" checked={isEnabled}
                label={<span style={{ fontSize: '0.75rem' }}>wiggle</span>}
                onChange={e => onChange(e.target.checked ? buildList(vals) : [])} />
            {isEnabled && defs.map((p, i) => (
                <div key={p.name} className="d-flex align-items-center gap-2 mb-1 mt-1">
                    {p.description ? (
                        <OverlayTrigger placement="top" overlay={<Tooltip style={{ fontSize: '0.72rem' }}>{p.description}</Tooltip>}>
                            <span style={{ ...labelStyle, cursor: 'help', textDecorationLine: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: '2px' }}>
                                {p.name}
                                {p.type && <Badge bg="secondary" style={bs}>{p.type}</Badge>}
                            </span>
                        </OverlayTrigger>
                    ) : (
                        <span style={labelStyle}>
                            {p.name}
                            {p.type && <Badge bg="secondary" style={bs}>{p.type}</Badge>}
                        </span>
                    )}
                    {renderSimpleInput({ ...p, name: `wiggle-${p.name}` }, vals[i], v => handleUpdate(i, v))}
                </div>
            ))}
        </div>
    );
}

// ---------------------------------------------------------------------------
// renderInput — dispatches to the right input component
// ---------------------------------------------------------------------------
function renderInput(
    key: string,
    info: ParamInfo,
    val: unknown,
    onChange: (v: unknown) => void,
    mode: ParamMode,
    randomizersData: RandomizersData,
    wiggleDefaults: ShapeParams,
) {
    if (mode === 'random') {
        return <RandomizerPicker value={val} onChange={onChange} randomizersData={randomizersData} parentParamType={info.type} parentDefaultValue={info.default} />;
    }
    if (mode === 'reactive') {
        return <span style={{ fontSize: '0.72rem', color: '#888', fontStyle: 'italic' }}>Reactive modules not yet available</span>;
    }

    if (key === 'wiggle_args') return <WiggleEditor value={val} onChange={onChange} wiggleDefaults={wiggleDefaults} />;
    if (info.type === 'tuple') return <TupleEditor value={val} info={info} onChange={onChange} />;
    if (info.type === 'list') return <ChipListEditor value={val} onChange={onChange} />;
    if (info.type === 'bool') {
        return <Form.Check type="switch" id={`param-${key}`} checked={!!val}
            onChange={e => onChange(e.target.checked)} />;
    }
    if (info.type === 'int') {
        return <Form.Control size="sm" type="number" step={1} value={val as number ?? ''}
            onChange={e => onChange(e.target.value === '' ? '' : parseInt(e.target.value))} />;
    }
    if (info.type === 'float') {
        const step = key === 'apex' ? 0.01 : 'any';
        return <Form.Control size="sm" type="number" step={step} value={val as number ?? ''}
            onChange={e => onChange(e.target.value === '' ? '' : parseFloat(e.target.value))} />;
    }
    return <Form.Control size="sm" type="text" value={val as string ?? ''}
        onChange={e => onChange(e.target.value)} />;
}

// ---------------------------------------------------------------------------
// SmartShapeForm
// ---------------------------------------------------------------------------
function toDumbLabel(label: string): string {
    return label.replace(/Smart/g, 'Dumb').replace(/smart/g, 'dumb');
}

function lowestUnusedLabel(base: string, existingLabels: string[]): string {
    const prefix = base + '_';
    const used = new Set(
        existingLabels
            .filter(l => l.startsWith(prefix))
            .map(l => parseInt(l.slice(prefix.length)))
            .filter(n => Number.isInteger(n) && n > 0)
    );
    let i = 1;
    while (used.has(i)) i++;
    return `${base}_${i}`;
}

type SmartShapeFormProps = {
    onClose?: () => void;
    onPreviewUpdate: (polygons: number[][][][]) => void;
    onInsert: (polygons: number[][][][], label: string, dumb?: boolean, shapeName?: string, args?: Record<string, unknown>) => void;
    existingLabels?: string[];
    /** Pre-select this shape on mount */
    initialShapeName?: string;
    /** Pre-fill args on mount (used together with initialShapeName) */
    initialArgs?: Record<string, unknown>;
    /** 'update' swaps Insert/Insert Dumb buttons to Update/Update Dumb and hides the instance name field */
    mode?: 'insert' | 'update';
    /** Pre-fetched data — skips network requests when provided */
    preloadedShapesData?: SmartShapesData;
    preloadedRandomizersData?: RandomizersData;
    preloadedWiggleDefaults?: ShapeParams;
};

export default function SmartShapeForm({ onClose, onPreviewUpdate, onInsert, existingLabels = [], initialShapeName, initialArgs, mode = 'insert', preloadedShapesData, preloadedRandomizersData, preloadedWiggleDefaults }: SmartShapeFormProps) {
    const [shapesData, setShapesData] = useState<SmartShapesData>({});
    const [randomizersData, setRandomizersData] = useState<RandomizersData>({});
    const [wiggleDefaults, setWiggleDefaults] = useState<ShapeParams>([]);
    const [search, setSearch] = useState('');
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const [selectedShape, setSelectedShape] = useState('');
    const [args, setArgs] = useState<Record<string, unknown>>({});
    const [modes, setModes] = useState<Record<string, ParamMode>>({});
    const [scale, setScale] = useState<[number, number]>([0, 0]);
    const [scaleMode, setScaleMode] = useState<ParamMode>('static');
    const [presets, setPresets] = useState<Preset[]>(loadPresets);
    const [currentPolygons, setCurrentPolygons] = useState<number[][][][]>([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const containerRef = useRef<HTMLDivElement>(null);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const onPreviewUpdateRef = useRef(onPreviewUpdate);
    useEffect(() => () => { if (debounceRef.current) clearTimeout(debounceRef.current); }, []);
    useEffect(() => { onPreviewUpdateRef.current = onPreviewUpdate; }, [onPreviewUpdate]);

    // Auto-update instance name when shape selection changes
    useEffect(() => {
        if (selectedShape) setInstanceName(lowestUnusedLabel(shapeLabel(selectedShape), existingLabels));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedShape]);

    // Load shapes + randomizers — use preloaded data if available, otherwise fetch
    useEffect(() => {
        if (preloadedShapesData) {
            setShapesData(preloadedShapesData);
            if (initialShapeName && preloadedShapesData[initialShapeName]) {
                applySelection(initialShapeName, preloadedShapesData, initialArgs);
            } else if (preloadedShapesData['create_circle_sectors']) {
                applySelection('create_circle_sectors', preloadedShapesData);
            } else {
                const first = Object.keys(preloadedShapesData)[0];
                if (first) applySelection(first, preloadedShapesData);
            }
        } else {
            fetch('/api/load-interface/smart-shapes')
                .then(r => r.json())
                .then((data: SmartShapesData & { error?: string; traceback?: string }) => {
                    if (data.error) { setError(`Failed to load shapes: ${data.error}\n${data.traceback ?? ''}`); return; }
                    setShapesData(data);
                    if (initialShapeName && data[initialShapeName]) {
                        applySelection(initialShapeName, data, initialArgs);
                    } else if (data['create_circle_sectors']) {
                        applySelection('create_circle_sectors', data);
                    } else {
                        const first = Object.keys(data)[0];
                        if (first) applySelection(first, data);
                    }
                })
                .catch(e => setError(`Network error: ${e}`));
        }

        if (preloadedRandomizersData) {
            setRandomizersData(preloadedRandomizersData);
        } else {
            fetch('/api/load-interface/randomizers').then(r => r.json()).then(setRandomizersData).catch(console.error);
        }

        if (preloadedWiggleDefaults) {
            setWiggleDefaults(preloadedWiggleDefaults);
        } else {
            fetch('/api/load-interface/wiggle-params').then(r => r.json()).then(setWiggleDefaults).catch(console.error);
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

    const fetchPreview = useCallback((shapeName: string, currentArgs: Record<string, unknown>, currentScale: [number, number] = [1, 1]) => {
        if (!shapeName) return;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        debounceRef.current = setTimeout(async () => {
            setIsLoading(true);
            setError(null);
            try {
                const resp = await fetch('/api/load-interface/smart-shapes/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ shape_name: shapeName, args: currentArgs, scale: currentScale }),
                });
                if (!resp.ok) {
                    const text = await resp.text();
                    const match = text.match(/<pre[^>]*>([\s\S]*?)<\/pre>/i);
                    setError(match ? match[1].trim() : `HTTP ${resp.status}`);
                    return;
                }
                const data = await resp.json();
                if (data.error) { setError(data.error); return; }
                if (data.polygons) {
                    setCurrentPolygons(data.polygons);
                    onPreviewUpdateRef.current(data.polygons);
                }
            } catch (e) {
                setError(String(e));
            } finally {
                setIsLoading(false);
            }
        }, 300);
    }, []);

    const applySelection = (name: string, data: SmartShapesData = shapesData, presetArgs?: Record<string, unknown>, presetModes?: Record<string, ParamMode>) => {
        setSelectedShape(name);
        setSearch('');
        setDropdownOpen(false);
        const defaults: Record<string, unknown> = {};
        for (const p of data[name] ?? [])
            defaults[p.name] = p.default ?? '';
        const newArgs = presetArgs ?? defaults;
        const newModes: Record<string, ParamMode> = {};
        for (const p of data[name] ?? []) {
            if (presetModes?.[p.name]) {
                newModes[p.name] = presetModes[p.name];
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
        setScale([1, 1]);
        setScaleMode('static');
        fetchPreview(name, newArgs, [1, 1]);
    };

    const handleArgChange = (key: string, val: unknown) => {
        const newArgs = { ...args, [key]: val };
        setArgs(newArgs);
        fetchPreview(selectedShape, newArgs, scale);
    };

    const handleModeChange = (paramName: string, newMode: ParamMode) => {
        setModes(prev => ({ ...prev, [paramName]: newMode }));
        if (newMode === 'random') {
            if (!isRandomizerValue(args[paramName])) {
                const allTypes = Object.keys(randomizersData);
                if (allTypes.length > 0) {
                    const typeName = allTypes[0];
                    const init: RandomizerValue = { __type__: typeName };
                    for (const p of randomizersData[typeName] ?? []) init[p.name] = p.default ?? null;
                    handleArgChange(paramName, init);
                }
            }
        } else if (newMode === 'static') {
            const paramDef = shapeParams.find(p => p.name === paramName);
            handleArgChange(paramName, paramDef?.default ?? '');
        }
    };

    const handleSavePreset = () => {
        const name = window.prompt('Preset name:', selectedShape);
        if (!name) return;
        const updated = [...presets, { id: Date.now().toString(), name, shapeName: selectedShape, args, modes }];
        savePresets(updated);
        setPresets(updated);
    };

    const handleDeletePreset = (id: string) => {
        const updated = presets.filter(p => p.id !== id);
        savePresets(updated);
        setPresets(updated);
    };

    const allShapeNames = Object.keys(shapesData);
    const filteredShapeNames = search
        ? allShapeNames.filter(n => shapeLabel(n).toLowerCase().includes(search.toLowerCase()))
        : allShapeNames;
    const filteredPresets = search
        ? presets.filter(p => p.name.toLowerCase().includes(search.toLowerCase()) || shapeLabel(p.shapeName).toLowerCase().includes(search.toLowerCase()))
        : presets;

    const [collapsed, setCollapsed] = useState(false);
    const [instanceName, setInstanceName] = useState('');
    const shapeParams = selectedShape ? (shapesData[selectedShape] ?? []) : [];
    const visibleParams = shapeParams.filter(p => !isFuncRepr(p.default) && p.name !== 'plot');
    const hasRandomParams = Object.values(modes).some(m => m === 'random');

    return (
        <div className="border rounded p-2 mb-2 bg-white shadow-sm" style={{ fontSize: '0.8rem' }}>
            {/* Header */}
            <div className="d-flex justify-content-between align-items-center mb-2">
                <span className="fw-semibold d-flex align-items-center gap-1" style={{ fontSize: '0.85rem' }}>
                    <TbGeometry /> Smart Shape
                    {isLoading && <Spinner animation="border" size="sm" style={{ width: '0.75rem', height: '0.75rem' }} />}
                </span>
                <div className="d-flex gap-1">
                    <OverlayTrigger placement="top" overlay={<Tooltip style={{ fontSize: '0.72rem' }}>Reroll random values</Tooltip>}>
                        <span>
                            <Button variant="outline-secondary" size="sm"
                                disabled={!hasRandomParams}
                                onClick={() => fetchPreview(selectedShape, args, scale)}
                                style={{ lineHeight: 1, padding: '1px 6px', color: hasRandomParams ? undefined : '#ccc' }}>
                                <GiRollingDices />
                            </Button>
                        </span>
                    </OverlayTrigger>
                    <Button variant="outline-secondary" size="sm" onClick={() => setCollapsed(c => !c)}
                        style={{ lineHeight: 1, padding: '1px 6px' }}>{collapsed ? '+' : '−'}</Button>
                    {onClose && (
                        <Button variant="outline-secondary" size="sm" onClick={onClose}
                            style={{ lineHeight: 1, padding: '1px 6px' }}>×</Button>
                    )}
                </div>
            </div>

            {/* Shape / preset selector */}
            {!collapsed && <div ref={containerRef} className="position-relative mb-2">
                <Form.Control size="sm" placeholder="Search shapes or presets…"
                    value={dropdownOpen ? search : shapeLabel(selectedShape)}
                    onFocus={() => { setSearch(''); setDropdownOpen(true); }}
                    onChange={e => setSearch(e.target.value)} />
                {dropdownOpen && (
                    <div className="border rounded bg-white shadow"
                        style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 200, maxHeight: '200px', overflowY: 'auto' }}>
                        {(() => {
                            const latticeNames = ['Quadrilateral Lattice', 'Hexagon Lattice', 'Kairo-Pentagon Lattice', 'Octagon Square Lattice', 'Triangle Lattice'];
                            const functionNames = filteredShapeNames.filter(n => !latticeNames.includes(n));
                            const filteredLattices = filteredShapeNames.filter(n => latticeNames.includes(n));
                            return (
                                <>
                                    <div className="px-2 pt-1" style={{ fontSize: '0.68rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Functions</div>
                                    {functionNames.length === 0 && filteredLattices.length === 0 && <div className="px-2 py-1 text-muted" style={{ fontSize: '0.8rem' }}>No matches</div>}
                                    {functionNames.map(name => (
                                        <div key={name} className={`px-2 py-1 ${name === selectedShape ? 'bg-primary text-white' : ''}`}
                                            style={{ cursor: 'pointer', fontSize: '0.8rem' }}
                                            onMouseDown={() => applySelection(name)}>{shapeLabel(name)}</div>
                                    ))}
                                    {filteredLattices.length > 0 && (
                                        <>
                                            <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.68rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Lattice</div>
                                            {filteredLattices.map(name => (
                                                <div key={name} className={`px-2 py-1 ${name === selectedShape ? 'bg-primary text-white' : ''}`}
                                                    style={{ cursor: 'pointer', fontSize: '0.8rem' }}
                                                    onMouseDown={() => applySelection(name)}>{name}</div>
                                            ))}
                                        </>
                                    )}
                                </>
                            );
                        })()}
                        <div className="px-2 pt-1 border-top mt-1" style={{ fontSize: '0.68rem', color: '#888', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' }}>Presets</div>
                        {filteredPresets.length === 0 && <div className="px-2 py-1 text-muted" style={{ fontSize: '0.8rem' }}>None saved</div>}
                        {filteredPresets.map(preset => (
                            <div key={preset.id} className="d-flex align-items-center px-2 py-1 gap-1"
                                style={{ cursor: 'pointer', fontSize: '0.8rem' }}
                                onMouseDown={() => applySelection(preset.shapeName, shapesData, preset.args, preset.modes)}>
                                <span className="flex-grow-1">{preset.name}
                                    <span className="text-muted ms-1" style={{ fontSize: '0.7rem' }}>({shapeLabel(preset.shapeName)})</span>
                                </span>
                                <Button variant="outline-danger" size="sm"
                                    style={{ padding: '0 4px', lineHeight: 1.2, fontSize: '0.7rem' }}
                                    onMouseDown={e => { e.stopPropagation(); handleDeletePreset(preset.id); }}>×</Button>
                            </div>
                        ))}
                    </div>
                )}
            </div>}

            {!collapsed && error && <div className="text-danger mb-1" style={{ fontSize: '0.75rem' }}>{error}</div>}
            {!collapsed && selectedShape && (
                <div>
                    {visibleParams.map((p, i) => {
                        const mode = modes[p.name] ?? 'static';
                        const isWiggle = p.name === 'wiggle_args';
                        const rowBg = i % 2 === 0 ? '#f4f4f4' : 'transparent';
                        if (isWiggle) {
                            return (
                                <Form.Group key={p.name} className="mb-0 px-1 py-1" style={{ background: rowBg, borderRadius: '3px' }}>
                                    {renderInput(p.name, p, args[p.name], v => handleArgChange(p.name, v), mode, randomizersData, wiggleDefaults)}
                                </Form.Group>
                            );
                        }
                        return (
                            <Form.Group key={p.name} className="mb-0 px-1 py-1 d-flex align-items-start gap-2" style={{ background: rowBg, borderRadius: '3px' }}>
                                <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                                    {p.description ? (
                                        <OverlayTrigger placement="top" overlay={<Tooltip style={{ fontSize: '0.72rem' }}>{p.description}</Tooltip>}>
                                            <span className="text-truncate d-block" style={{ fontSize: '0.75rem', cursor: 'help', textDecorationLine: 'underline', textDecorationStyle: 'dotted', textUnderlineOffset: '2px' }}>{p.name}</span>
                                        </OverlayTrigger>
                                    ) : (
                                        <span className="text-truncate d-block" style={{ fontSize: '0.75rem' }} title={p.name}>{p.name}</span>
                                    )}
                                    <div className="d-flex align-items-center gap-1 mt-1">
                                        <ModeSelect mode={mode} onChange={m => handleModeChange(p.name, m)} />
                                        {p.type && <Badge bg="secondary" style={{ fontSize: '0.6rem' }}>{p.type}</Badge>}
                                    </div>
                                </div>
                                <div className="flex-grow-1">
                                    {renderInput(p.name, p, args[p.name], v => handleArgChange(p.name, v), mode, randomizersData, wiggleDefaults)}
                                </div>
                            </Form.Group>
                        );
                    })}

                    {/* Scale Parameter */}
                    <Form.Group className="mb-0 px-1 py-1 d-flex align-items-start gap-2" style={{ background: visibleParams.length % 2 === 0 ? '#f4f4f4' : 'transparent', borderRadius: '3px' }}>
                        <div style={{ minWidth: '7rem', maxWidth: '7rem', paddingTop: '3px' }}>
                            <span className="text-truncate d-block" style={{ fontSize: '0.75rem' }}>scale</span>
                            <div className="d-flex align-items-center gap-1 mt-1">
                                <ModeSelect mode={scaleMode} onChange={setScaleMode} />
                                <Badge bg="secondary" style={{ fontSize: '0.6rem' }}>tuple</Badge>
                            </div>
                        </div>
                        <div className="flex-grow-1">
                            <div className="d-flex gap-1">
                                <Form.Control size="sm" type="number" step={1}
                                    value={scale[0]}
                                    onChange={e => { const newScale: [number, number] = [parseFloat(e.target.value) || 1, scale[1]]; setScale(newScale); fetchPreview(selectedShape, args, newScale); }}
                                    style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
                                    placeholder="Scale X"
                                />
                                <Form.Control size="sm" type="number" step={1}
                                    value={scale[1]}
                                    onChange={e => { const newScale: [number, number] = [scale[0], parseFloat(e.target.value) || 1]; setScale(newScale); fetchPreview(selectedShape, args, newScale); }}
                                    style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
                                    placeholder="Scale Y"
                                />
                            </div>
                        </div>
                    </Form.Group>
                </div>
            )}

            {/* Action buttons */}
            {!collapsed && (
                <>
                    {mode === 'insert' && (
                        <Form.Control
                            size="sm"
                            className="mt-2"
                            value={instanceName}
                            placeholder="Shape name…"
                            onChange={e => setInstanceName(e.target.value)}
                            style={{ fontSize: '0.78rem' }}
                        />
                    )}
                    <div className="d-flex gap-1 mt-1">
                        <Button variant="outline-secondary" size="sm" className="flex-shrink-0"
                            disabled={!selectedShape} onClick={handleSavePreset}
                            title="Save current configuration as preset">
                            <MdBookmarkAdd />
                        </Button>
                        <Button variant="primary" size="sm" className="flex-grow-1"
                            disabled={!selectedShape || currentPolygons.length === 0}
                            onClick={() => onInsert(currentPolygons, instanceName || selectedShape, false, selectedShape, args)}>
                            {mode === 'update' ? 'Update' : 'Insert'}
                        </Button>
                        <Button variant="outline-primary" size="sm" className="flex-grow-1"
                            disabled={!selectedShape || currentPolygons.length === 0}
                            title={mode === 'update' ? 'Update as plain polygon, discarding smart connections' : 'Insert as plain polygon, discarding smart connections'}
                            onClick={() => onInsert(currentPolygons, toDumbLabel(instanceName || selectedShape), true)}>
                            {mode === 'update' ? 'Update Dumb' : 'Insert Dumb'}
                        </Button>
                    </div>
                </>
            )}
        </div>
    );
}

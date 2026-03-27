import { useState, useEffect, useRef } from 'react';
import { Form, Button, Badge, Spinner } from 'react-bootstrap';
import { ParameterRenderer, type ParamInfo } from './ParameterRenderer';

export type LatticeParams = ParamInfo[];
export type LatticesData = Record<string, LatticeParams>;

type LatticeElementFormProps = {
    onClose?: () => void;
    onUpdate: (latticeData: { name: string; args: Record<string, unknown>; row_index: number; col_index: number; polygons?: number[][][][]; centered_index?: number }) => void;
    onInsertCenterElement?: (polygons: number[][][][], latticeName: string) => void;
    onInsertLattice?: (polygons: number[][][][], latticeName: string) => void;
    /** Pre-fetched data — skips network requests when provided */
    preloadedLatticesData?: LatticesData;
};

export default function LatticeElementForm({ onClose, onUpdate, onInsertCenterElement, onInsertLattice, preloadedLatticesData }: LatticeElementFormProps) {
    const [latticesData, setLatticesData] = useState<LatticesData>({});
    const [search, setSearch] = useState('');
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const [selectedLattice, setSelectedLattice] = useState('');
    const [args, setArgs] = useState<Record<string, unknown>>({});
    const [scale, setScale] = useState<[number, number]>([1000, 1000]);
    const [rowIndex, setRowIndex] = useState<number | string>('');
    const [colIndex, setColIndex] = useState<number | string>('');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isUpdating, setIsUpdating] = useState(false);
    const [lastPolygons, setLastPolygons] = useState<number[][][][] | null>(null);
    const [centeredIndex, setCenteredIndex] = useState<number | null>(null);

    const containerRef = useRef<HTMLDivElement>(null);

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
        if (preloadedLatticesData) {
            setLatticesData(preloadedLatticesData);
            const first = Object.keys(preloadedLatticesData)[0];
            if (first) {
                setSelectedLattice(first);
                const params = preloadedLatticesData[first];
                const initialArgs: Record<string, unknown> = {};
                params.forEach(p => { initialArgs[p.name] = p.default; });
                setArgs(initialArgs);
            }
        } else {
            setIsLoading(true);
            setError(null);
            fetch('/api/load-interface/lattice-elements')
                .then(r => r.json())
                .then((data: LatticesData & { error?: string; traceback?: string }) => {
                    if (data.error) { setError(`Failed to load lattices: ${data.error}\n${data.traceback ?? ''}`); return; }
                    setLatticesData(data);
                    const first = Object.keys(data)[0];
                    if (first) {
                        setSelectedLattice(first);
                        const params = data[first];
                        const initialArgs: Record<string, unknown> = {};
                        params.forEach(p => { initialArgs[p.name] = p.default; });
                        setArgs(initialArgs);
                    }
                })
                .catch(e => setError(String(e)))
                .finally(() => setIsLoading(false));
        }
    }, [preloadedLatticesData]);

    // Auto-update lattice when parameters change
    useEffect(() => {
        const timeoutId = setTimeout(() => {
            if (selectedLattice) {
                handleUpdate();
            }
        }, 300); // Debounce for 300ms
        return () => clearTimeout(timeoutId);
    }, [args, scale, selectedLattice, rowIndex, colIndex]);

    const applySelection = (name: string) => {
        setSelectedLattice(name);
        const params = latticesData[name] ?? [];
        const newArgs: Record<string, unknown> = {};
        params.forEach(p => { newArgs[p.name] = p.default; });
        setArgs(newArgs);
        setSearch('');
        setDropdownOpen(false);
    };

    const handleUpdate = () => {
        if (!selectedLattice) return;
        setIsUpdating(true);
        setError(null);

        const row = rowIndex === '' ? undefined : parseInt(String(rowIndex));
        const col = colIndex === '' ? undefined : parseInt(String(colIndex));

        fetch('/api/load-interface/lattice-elements/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: selectedLattice,
                args,
                row_index: row,
                col_index: col,
                scale: scale,
            }),
        })
            .then(r => r.json())
            .then((data: any) => {
                if (data.error) { setError(`Failed to generate lattice: ${data.error}`); return; }
                console.log("latticedata", data)
                setLastPolygons(data.polygons);
                setCenteredIndex(data.centered_index);
                onUpdate({ name: selectedLattice, args, row_index: row ?? 0, col_index: col ?? 0, polygons: data.polygons, centered_index: data.centered_index });
            })
            .catch(e => setError(String(e)))
            .finally(() => setIsUpdating(false));
    };

    const filteredLattices = Object.keys(latticesData).filter(name =>
        name.toLowerCase().includes(search.toLowerCase())
    );

    if (isLoading) {
        return (
            <div className="d-flex align-items-center justify-content-center" style={{ minHeight: '200px' }}>
                <Spinner animation="border" size="sm" />
            </div>
        );
    }

    const selectedParams = latticesData[selectedLattice] ?? [];

    return (
        <div ref={containerRef} style={{ padding: '1rem', fontSize: '0.85rem' }}>
            {error && (
                <div className="alert alert-danger mb-3" style={{ fontSize: '0.8rem', padding: '0.5rem' }}>
                    {error}
                </div>
            )}

            {/* Lattice Selection */}
            <Form.Group className="mb-3 position-relative" ref={containerRef}>
                <Form.Label style={{ fontWeight: 600, marginBottom: '0.5rem' }}>Lattice Type</Form.Label>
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
                            onClick={() => { setSelectedLattice(''); setArgs({}); setDropdownOpen(false); }}>
                            ×
                        </Button>
                    )}
                </div>
            </Form.Group>

            {/* Lattice Parameters */}
            {selectedParams.length > 0 && (
                <Form.Group className="mb-3">
                    <Form.Label style={{ fontWeight: 600, marginBottom: '0.5rem' }}>Parameters</Form.Label>
                    {(() => {
                        // Filter out plot parameter and reorder: auto_curvature before curvature
                        const filtered = selectedParams.filter(p => p.name !== 'plot');
                        const reordered = [...filtered];
                        const autoCurvIdx = reordered.findIndex(p => p.name === 'auto_curvature');
                        const curvIdx = reordered.findIndex(p => p.name === 'curvature');
                        if (autoCurvIdx > curvIdx && curvIdx !== -1 && autoCurvIdx !== -1) {
                            const [autoCurv] = reordered.splice(autoCurvIdx, 1);
                            reordered.splice(curvIdx, 0, autoCurv);
                        }
                        return reordered.map(param => {
                            const isDisabled = param.name === 'curvature' && !!args['auto_curvature'];
                            return (
                                <ParameterRenderer
                                    key={param.name}
                                    param={param}
                                    value={args[param.name]}
                                    onChange={(val: unknown) => {
                                        setArgs(prev => ({ ...prev, [param.name]: val }));
                                    }}
                                    disabled={isDisabled}
                                    numberInputConfigs={{
                                        scale: { min: 0, step: 100 },
                                        curvature: { step: 0.01 }
                                    }}
                                />
                            );
                        });
                    })()}
                </Form.Group>
            )}

            {/* Scale Parameter */}
            <Form.Group className="mb-3">
                <Form.Label style={{ fontWeight: 600, marginBottom: '0.5rem' }}>Scale</Form.Label>
                <div className="d-flex align-items-center gap-2">
                    <label style={{ minWidth: '6rem', fontSize: '0.75rem', fontWeight: 500 }}>
                        scale
                        <Badge bg="secondary" style={{ fontSize: '0.55rem', marginLeft: '3px' }}>tuple</Badge>
                    </label>
                    <div style={{ flex: 1 }}>
                        <div className="d-flex gap-1">
                            <Form.Control size="sm" type="number" step="any"
                                value={scale[0]}
                                onChange={e => setScale([parseFloat(e.target.value) || 1000, scale[1]])}
                                style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
                                placeholder="Scale X"
                            />
                            <Form.Control size="sm" type="number" step="any"
                                value={scale[1]}
                                onChange={e => setScale([scale[0], parseFloat(e.target.value) || 1000])}
                                style={{ fontFamily: 'monospace', fontSize: '0.75rem' }}
                                placeholder="Scale Y"
                            />
                        </div>
                    </div>
                </div>
            </Form.Group>

            {/* Row/Col Selection */}
            <Form.Group className="mb-3">
                <Form.Label style={{ fontWeight: 600, marginBottom: '0.5rem' }}>Center Element</Form.Label>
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
                                    const centerPolygon = lastPolygons[centeredIndex ?? 0] ? [lastPolygons[centeredIndex ?? 0]] : [];
                                    onInsertCenterElement(centerPolygon, selectedLattice);
                                }}>
                                    Insert Center Element Dumb
                                </Button>
                            )}
                            {onInsertLattice && (
                                <Button variant="outline-success" size="sm" onClick={() => {
                                    onInsertLattice(lastPolygons, selectedLattice);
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

import { useEffect, useMemo, useState } from 'react';
import { Modal } from 'react-bootstrap';
import { MdGridOn } from 'react-icons/md';
import { GlassInput } from '../GlassForm/GlassInput';
import { GlassSpinner } from '../GlassForm/GlassSpinner';
import { prepareArgsForApi, type ParamInfo } from '../../../parameterHelpers';

/** The lattice choice beyond the two quick keys (square, hexagon): every lattice generator, searchable. Reuses the look of the
 *  Browse Shapes modal (same classes, so it also sits above the floating panels). */
export function latticeTags(name: string): string[] {
    const n = name.toLowerCase();
    const tags: string[] = [];
    if (n.includes('quadrilateral')) tags.push('quad', 'square');
    if (n.includes('hexagon')) tags.push('hexagon');
    if (n.includes('triangle')) tags.push('triangle');
    if (n.includes('octagon')) tags.push('octagon', 'mixed');
    if (n.includes('pentagon')) tags.push('pentagon');
    if (n.includes('voronoi')) tags.push('organic', 'irregular', 'image');
    if (n.includes('einstein') || n.includes('hat') || n.includes('spectre')) tags.push('aperiodic');
    return tags;
}

const glyphCache = new Map<string, Promise<number[][][][] | null>>();

/** The lattice with its default settings but 2 rows x 2 columns (triangle: 2 x 4), from the backend (once per lattice and session). */
function loadGlyphPolygons(name: string, params: ParamInfo[]): Promise<number[][][][] | null> {
    let hit = glyphCache.get(name);
    if (!hit) {
        const args: Record<string, unknown> = {};
        for (const p of params) args[p.name] = p.name === 'seed' && p.default == null ? 1 : p.name === 'shading_mode' ? 'none' : p.default;
        if (params.some(p => p.name === 'nrows')) args['nrows'] = 2;
        if (params.some(p => p.name === 'ncols')) args['ncols'] = /triangle/i.test(name) ? 4 : 2; // triangles read better 2 x 4
        hit = fetch('/api/load-interface/lattice-elements/generate', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, args: prepareArgsForApi(args), row_index: args['nrows'] ? 1 : 0, col_index: args['ncols'] ? 1 : 0, el_index: 0 }),
        }).then(r => r.json()).then(d => (Array.isArray(d.polygons) ? d.polygons as number[][][][] : null)).catch(() => null);
        glyphCache.set(name, hit);
    }
    return hit;
}

/** The icon of a lattice: its real default tiling, 2 rows x 2 columns; a generic grid while it loads or if it can't. */
export function LatticeGlyph({ name, params }: { name: string; params?: ParamInfo[] }) {
    const [polys, setPolys] = useState<number[][][][] | null>(null);
    const [done, setDone] = useState(false);
    useEffect(() => {
        if (!params) return;
        let live = true;
        setDone(false);
        loadGlyphPolygons(name, params).then(p => { if (live) { setPolys(p); setDone(true); } });
        return () => { live = false; };
    }, [name, params]);
    const drawn = useMemo(() => {
        if (!polys || polys.length === 0) return null;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        const d: string[] = [];
        for (const poly of polys) for (const ring of poly) {
            ring.forEach(([x, y], i) => { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); d.push(`${i ? 'L' : 'M'}${x} ${y}`); });
            d.push('Z');
        }
        const w = maxX - minX || 1, h = maxY - minY || 1, pad = Math.max(w, h) * 0.06;
        return { d: d.join(''), viewBox: `${minX - pad} ${minY - pad} ${w + 2 * pad} ${h + 2 * pad}` };
    }, [polys]);
    if (!drawn) return done ? <MdGridOn /> : <GlassSpinner style={{ width: '0.8em', height: '0.8em', borderWidth: '0.1em' }} />;
    return (
        <svg width="1em" height="1em" viewBox={drawn.viewBox} fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinejoin="round">
            <path d={drawn.d} vectorEffect="non-scaling-stroke" />
        </svg>
    );
}

interface Props {
    show: boolean;
    names: string[];
    /** Parameters per lattice name, for the icons. */
    latticesData: Record<string, ParamInfo[]>;
    selected: string;
    onSelect: (name: string) => void;
    onClose: () => void;
}

export default function BrowseLatticesModal({ show, names, latticesData, selected, onSelect, onClose }: Props) {
    const [search, setSearch] = useState('');
    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return [...names].sort().filter(n => !q || n.toLowerCase().includes(q) || latticeTags(n).some(t => t.includes(q)));
    }, [names, search]);
    return (
        <Modal show={show} onHide={onClose} centered className="browse-shapes-modal" backdropClassName="browse-shapes-modal-backdrop">
            <Modal.Header closeButton>
                <Modal.Title style={{ fontSize: '1rem' }}>Browse Lattices</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <GlassInput size="sm" id="browse-lattices-search" data-testid="browse-lattices-search" autoFocus
                    placeholder="Search by name or tag (e.g. hexagon, triangle)…" value={search} onChange={e => setSearch(e.target.value)} className="mb-2" />
                <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
                    {filtered.length === 0 && <div className="text-muted" style={{ fontSize: '0.82rem' }}>No matches</div>}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '8px' }}>
                        {filtered.map(n => (
                            <div key={n} data-testid={`browse-lattice-${n}`}
                                onClick={() => { onSelect(n); onClose(); }}
                                className="border rounded d-flex flex-column align-items-center p-2"
                                style={{ cursor: 'pointer', background: n === selected ? '#dbe9fd' : '#fff' }}>
                                <span style={{ fontSize: '1.8rem', marginBottom: '4px' }}><LatticeGlyph name={n} params={latticesData[n]} /></span>
                                <span style={{ fontSize: '0.78rem', fontWeight: 500, textAlign: 'center' }}>{n.replace(/\s*Lattice\s*$/i, '')}</span>
                                <span style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.4)' }}>{latticeTags(n).join(', ')}</span>
                            </div>
                        ))}
                    </div>
                </div>
            </Modal.Body>
        </Modal>
    );
}

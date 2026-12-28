import { useEffect, useMemo, useState } from 'react';
import { Modal, Form } from 'react-bootstrap';
import { MdMoreHoriz } from 'react-icons/md';
import { PanelButton } from '../GlassForm/PanelButton';
import { Tip, TipText } from '../../ui/Tooltip';
import type { SmartShapesData } from '../SmartShape/SmartShapeForm';
import type { Point } from '../../../types';
import type { LinePenOptions } from '../utils/line-polygon';
import {
    BUILTIN_TIPS, generatorTipId, loadGeneratorTip, loadTipSimplify, saveTipSimplify, simplifiedTipPoints, normalizeTipPoints,
    type BrushTipEntry, type TipSimplify,
} from './brushTips';
import { loadQuickHistory, recordQuickUse, visibleQuickIds, type QuickUse } from './quickShapeHistory';

const HISTORY_KEY = 'brushTipQuickAccess.v1';
const HISTORY_DEFAULTS: QuickUse[] = [{ id: 'builtin:circle', t: 2 }, { id: 'builtin:square', t: 1 }];
/** How many tips the quick row shows (the most recently used ones). */
const QUICK_COUNT = 4;

/** A tip's outline as an icon: the polygon (or the native circle / square / star) in a 1em box. */
export function TipIcon({ entry, points, size = '1em' }: { entry: BrushTipEntry; points?: Point[]; size?: string }) {
    const pts = points ?? entry.points;
    let body: React.ReactNode;
    if (entry.native === 'circle') body = <circle cx={0} cy={0} r={0.92} />;
    else if (entry.native === 'square') body = <rect x={-0.8} y={-0.8} width={1.6} height={1.6} />;
    else if (entry.native === 'star') body = <polygon points={Array.from({ length: 10 }, (_, i) => { const r = i % 2 === 0 ? 0.95 : 0.38; const a = (i * Math.PI) / 5 - Math.PI / 2; return `${Math.cos(a) * r},${Math.sin(a) * r}`; }).join(' ')} />;
    else body = pts.length >= 3 ? <polygon points={pts.map(p => `${p[0]},${p[1]}`).join(' ')} /> : null;
    return (
        <svg viewBox="-1.1 -1.1 2.2 2.2" width={size} height={size} style={{ display: 'inline-block' }} fill="currentColor" fillOpacity={0.18} stroke="currentColor" strokeWidth={0.1} strokeLinejoin="round">
            {body}
        </svg>
    );
}

/** The brush's tip choice, built like the Insert Shape one: a group of keys with the tips used last, and a key that opens the modal with every tip. */
export default function BrushTipPicker({ options, onChange, canvasShapes, preloadedShapesData }: {
    options: LinePenOptions;
    onChange: (patch: Partial<LinePenOptions>) => void;
    /** Plain shapes on the canvas, offered as tips as well. */
    canvasShapes: { id: string; label: string; points: Point[] }[];
    preloadedShapesData?: SmartShapesData;
}) {
    const [open, setOpen] = useState(false);
    const [history, setHistory] = useState<QuickUse[]>(() => loadQuickHistory(HISTORY_KEY, HISTORY_DEFAULTS));
    const [simplify, setSimplify] = useState<TipSimplify>(() => loadTipSimplify());
    const [generatorTips, setGeneratorTips] = useState<BrushTipEntry[]>([]);
    const [search, setSearch] = useState('');

    // Every generator's default shape, fetched the first time the modal (or a remembered generator tip) is needed.
    const [wantGenerators, setWantGenerators] = useState(false);
    useEffect(() => {
        if (!wantGenerators && !history.some(h => h.id.startsWith('generator:'))) return;
        if (!preloadedShapesData) return;
        let live = true;
        const names = Object.keys(preloadedShapesData).filter(n => !/lattice/i.test(n));
        Promise.all(names.map(async name => {
            const pts = await loadGeneratorTip(name, preloadedShapesData[name] ?? []);
            return pts ? { id: generatorTipId(name), label: name, tags: ['smart shape', 'generator'], points: pts } as BrushTipEntry : null;
        })).then(list => { if (live) setGeneratorTips(list.filter((e): e is BrushTipEntry => !!e)); });
        return () => { live = false; };
    }, [wantGenerators, preloadedShapesData]); // eslint-disable-line react-hooks/exhaustive-deps

    const canvasTips: BrushTipEntry[] = useMemo(() => canvasShapes.map(s => ({
        id: `canvas:${s.id}`, label: s.label, tags: ['on canvas'], points: normalizeTipPoints(s.points),
    })), [canvasShapes]);
    const all = useMemo(() => [...BUILTIN_TIPS, ...generatorTips, ...canvasTips], [generatorTips, canvasTips]);
    const byId = useMemo(() => new Map(all.map(e => [e.id, e])), [all]);

    const isActive = (e: BrushTipEntry) => (e.native ? options.tipShape === e.native : options.tipShape === 'custom' && options.tipShapeLabel === e.label);
    const pick = (e: BrushTipEntry) => {
        const pts = simplifiedTipPoints(e, simplify);
        if (e.native) onChange({ tipShape: e.native, tipShapePoints: undefined, tipShapeLabel: undefined });
        else onChange({ tipShape: 'custom', tipShapePoints: pts, tipShapeLabel: e.label });
        setHistory(h => recordQuickUse(h, e.id, HISTORY_KEY));
    };
    const changeSimplify = (patch: Partial<TipSimplify>) => { const next = { ...simplify, ...patch }; setSimplify(next); saveTipSimplify(next); };

    const quick = visibleQuickIds(history, QUICK_COUNT).map(id => byId.get(id)).filter((e): e is BrushTipEntry => !!e);
    // The active tip is shown in the row even when it is not among the latest used (e.g. after loading a project).
    const activeEntry = all.find(isActive);
    const row = activeEntry && !quick.includes(activeEntry) ? [...quick.slice(-(QUICK_COUNT - 1)), activeEntry] : quick;

    const q = search.trim().toLowerCase();
    const filtered = q ? all.filter(e => e.label.toLowerCase().includes(q) || e.tags.some(t => t.includes(q))) : all;

    return (
        <>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <Tip side="top" content={<TipText title="Tip Shape">The outline the brush stamps along the stroke. The keys are the tips you used last; the right-hand key browses all of them.</TipText>}>
                    <span style={{ fontSize: '0.72rem', fontWeight: 'bold', flexShrink: 0, minWidth: '4.2rem' }}>Tip Shape</span>
                </Tip>
                <div className="panel-key-group" style={{ flex: '1 1 0', display: 'flex', minWidth: 0 }} data-testid="brush-tip-row">
                    {row.map(e => (
                        <Tip key={e.id} side="top" content={<TipText title={e.label}>{e.native ? 'Drawn by the brush itself.' : `${simplifiedTipPoints(e, simplify).length} vertices`}</TipText>}>
                            <PanelButton data-testid={`brush-tip-shape-${e.id}`} aria-label={e.label} pressed={isActive(e)} onClick={() => pick(e)}
                                style={{ fontSize: '1rem', flex: '1 1 0', minWidth: 0 }}>
                                <TipIcon entry={e} points={e.native ? undefined : simplifiedTipPoints(e, simplify)} />
                            </PanelButton>
                        </Tip>
                    ))}
                </div>
                <Tip side="top" content={<TipText title="Browse brush tips">Every tip, with the simplification of their outlines. The tips you use appear in this row.</TipText>}>
                    <PanelButton look="icon" data-testid="brush-tip-browse" aria-label="Browse brush tips" onClick={() => { setWantGenerators(true); setOpen(true); }} style={{ flex: '0 0 auto' }}>
                        <MdMoreHoriz />
                    </PanelButton>
                </Tip>
            </div>

            <Modal show={open} onHide={() => setOpen(false)} centered size="lg" dialogClassName="browse-shapes-dialog" className="browse-shapes-modal" backdropClassName="browse-shapes-modal-backdrop">
                <Modal.Header closeButton><Modal.Title style={{ fontSize: '1rem' }}>Brush tips</Modal.Title></Modal.Header>
                <Modal.Body data-testid="brush-tip-modal">
                    <Form.Control size="sm" autoComplete="off" data-testid="brush-tip-search" placeholder="Search by name or tag (e.g. triangle, basic, smart shape)…"
                        value={search} onChange={e => setSearch(e.target.value)} className="mb-2" />
                    {/* The outlines are simplified when a tip is picked: fewer vertices make a faster, cleaner brush. */}
                    <div className="d-flex flex-wrap gap-3 align-items-center mb-2" style={{ fontSize: '0.72rem' }} data-testid="brush-tip-simplify">
                        <label className="d-flex align-items-center gap-2 mb-0" title="Douglas-Peucker tolerance as a share of the tip radius: how far the simplified outline may stray from the original.">
                            <span style={{ fontWeight: 600 }}>Simplify</span>
                            <input type="range" min={0} max={10} step={0.1} value={simplify.tolerancePercent} data-testid="brush-tip-simplify-tolerance"
                                onChange={e => changeSimplify({ tolerancePercent: Number(e.target.value) })} />
                            <span style={{ minWidth: '2.6rem' }}>{simplify.tolerancePercent.toFixed(1)} %</span>
                        </label>
                        <label className="d-flex align-items-center gap-2 mb-0" title="The outline never has more vertices than this (the tolerance grows until it fits).">
                            <span style={{ fontWeight: 600 }}>Max vertices</span>
                            <input type="range" min={4} max={200} step={1} value={simplify.maxVertices} data-testid="brush-tip-simplify-max"
                                onChange={e => changeSimplify({ maxVertices: Number(e.target.value) })} />
                            <span style={{ minWidth: '2rem' }}>{simplify.maxVertices}</span>
                        </label>
                    </div>
                    <div style={{ maxHeight: '340px', overflowY: 'auto' }}>
                        {filtered.length === 0 && <div className="text-muted" style={{ fontSize: '0.82rem' }}>No matches</div>}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8 }}>
                            {filtered.map(e => {
                                const pts = e.native ? undefined : simplifiedTipPoints(e, simplify);
                                return (
                                    <div key={e.id} data-testid={`brush-tip-card-${e.id}`} onClick={() => { pick(e); setOpen(false); }}
                                        className="border rounded d-flex flex-column align-items-center p-2"
                                        style={{ cursor: 'pointer', background: isActive(e) ? '#dbe9fd' : '#fff' }}>
                                        <span style={{ fontSize: '2rem', marginBottom: 4 }}><TipIcon entry={e} points={pts} size="1em" /></span>
                                        <span style={{ fontSize: '0.78rem', fontWeight: 500, textAlign: 'center' }}>{e.label}</span>
                                        <span style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.4)' }}>{e.native ? 'smooth' : `${e.points.length} → ${pts!.length} vertices`}</span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                </Modal.Body>
            </Modal>
        </>
    );
}

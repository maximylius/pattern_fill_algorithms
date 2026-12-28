import { useEffect, useMemo, useRef, useState } from 'react';
import { MdTune, MdGridOn, MdRepeat } from 'react-icons/md';
import { AccordionSection } from '../SmartShape/AccordionSection';
import LatticeElementForm, { type LatticesData } from './LatticeElementForm';
import PatternInputs from './PatternInputs';
import { WALLPAPER_GROUPS, type ImageLayerOption } from './CreatePatternPanel';
import { buildInputLayersPayload } from './patternImageLayers';
import { apiLatticeNameToSymmetryType } from './useLatticeInsertion';
import { GlassSelect } from '../GlassForm/GlassInput';
import { PanelButton } from '../GlassForm/PanelButton';
import { useLibraryStore, type LibraryItem } from '../../../stores/libraryStore';
import { useEditorStore } from '../../../stores/editorStore';
import { channelsUsedBy, collectChannelIds } from '../Library/libraryHelpers';
import type { AnyChannel } from '../../../types';
import { prepareArgsForApi } from '../../../parameterHelpers';
import type { LibraryPatternPayload } from '../Library/patternMotif';

/** The name of the generator a saved pattern is inserted as (api/routes/saved_pattern_shape.py). */
export const SAVED_PATTERN_SHAPE = 'Saved Pattern';

interface Lattice { name: string; args: Record<string, unknown>; row_index: number; col_index: number; el_index: number }

interface Props {
    /** insert: a pattern picked in Browse (`patternItemId`); update: the recipe of an inserted one (`initialArgs`). */
    mode?: 'insert' | 'update';
    patternItemId?: string;
    initialArgs?: Record<string, unknown>;
    /** The preview (the ghost while inserting, the shape itself while editing); null clears it. */
    onPreviewUpdate: (polygons: number[][][][] | null) => void;
    /** Insert / update with this result. `args` is the recipe stored with the shape. */
    onCommit: (polygons: number[][][][], label: string, args: Record<string, unknown>) => void;
    imageLayers?: ImageLayerOption[];
    /** Insert: whether the pattern keeps its size on screen when the view is zoomed (the same switch the other shapes have). */
    sizeFollowsCamera?: boolean;
    /** Insert: the canvas gestures of the Stamp / Draw insert methods call this (Stamp: a click, no argument; Draw: the factors that fit the ghost to the dragged box). */
    insertApiRef?: { current: ((box?: { fx: number; fy: number }) => void) | null };
}

/** A saved pattern as a shape: its inputs (the manual channels of its motif as sliders), the lattice it tiles on (the full lattice form, starting on the
 *  saved one), and how the cells repeat. The result is the smart shape 'Saved Pattern' (a recipe: Edit Shape reopens this form, the project file keeps it). */
/** How much of the visible canvas a newly inserted pattern takes (fitted into it by width and height). */
const FIT_FRACTION = 0.8;

export default function SavedPatternForm({ mode = 'insert', patternItemId, initialArgs, onPreviewUpdate, onCommit, imageLayers = [], sizeFollowsCamera = true, insertApiRef }: Props) {
    const itemId = mode === 'update' ? String(initialArgs?.['pattern_id'] ?? '') : (patternItemId ?? '');
    const item = useLibraryStore(s => s.items.find(i => i.id === itemId && i.kind === 'pattern')) as LibraryItem<LibraryPatternPayload> | undefined;
    const channels = useEditorStore(s => s.channels);
    const updateChannel = useEditorStore(s => s.updateChannel);
    const imageLayersRef = useRef(imageLayers);
    imageLayersRef.current = imageLayers;
    const latticesData = useEditorStore(s => s.preloadedLatticesData) as LatticesData | undefined;
    const payload = item?.payload;
    const savedLattice = payload?.lattice ?? null;

    const inputIds = useMemo(() => (payload ? [...collectChannelIds(payload.motif.shapes.map(m => m.origin))] : []), [payload]);

    // The pattern's inputs belong to the shape, not to the project: every inserted copy keeps its OWN value of each manual input (in its recipe), so changing
    // one never changes another. The definitions come from the saved pattern (the project's channel of the same id is only a fallback).
    const definitions = useMemo<Record<string, AnyChannel>>(() => ({ ...channels, ...(payload?.channels ?? {}) }), [channels, payload]);
    const manualIds = useMemo(() => {
        // Every channel the motif reads, also through other channels (a calculation reading a manual one).
        const all = new Set<string>(inputIds);
        const queue = [...inputIds];
        while (queue.length > 0) {
            const ch = definitions[queue.pop()!];
            if (ch) for (const inner of collectChannelIds(ch)) if (!all.has(inner)) { all.add(inner); queue.push(inner); }
        }
        return [...all].filter(id => definitions[id]?.kind === 'manual');
    }, [inputIds, definitions]);
    const [inputValues, setInputValues] = useState<Record<string, number>>(() => ({ ...((initialArgs?.['input_values'] as Record<string, number> | undefined) ?? {}) }));
    useEffect(() => {
        // A new shape starts from the values the pattern was saved with; an edited one keeps its own.
        setInputValues(prev => {
            const next = { ...prev };
            let changed = false;
            for (const id of manualIds) if (!(id in next)) { next[id] = Number((definitions[id] as { value?: number }).value ?? 0); changed = true; }
            return changed ? next : prev;
        });
    }, [manualIds, definitions]);
    const shownChannels = useMemo<Record<string, AnyChannel>>(() => {
        const out: Record<string, AnyChannel> = { ...definitions };
        for (const [id, value] of Object.entries(inputValues)) if (out[id]?.kind === 'manual') out[id] = { ...out[id], value } as AnyChannel;
        return out;
    }, [definitions, inputValues]);
    const onInputChange = (id: string, patch: Partial<AnyChannel>) => {
        const value = (patch as { value?: number }).value;
        if (value !== undefined && definitions[id]?.kind === 'manual') setInputValues(prev => ({ ...prev, [id]: value }));
        else updateChannel(id, patch);  // another kind of input (e.g. the image layer a reactive channel reads) is the project's
    };

    const [open, setOpen] = useState<Set<string>>(new Set(['Inputs', 'Lattice']));
    const toggle = (name: string) => setOpen(prev => { const next = new Set(prev); if (next.has(name)) next.delete(name); else next.add(name); return next; });

    // Where the lattice form starts: the lattice the pattern was saved with, or (editing) the one this shape has.
    const [startSelection, setStartSelection] = useState<{ name: string; args?: Record<string, unknown> } | null>(null);
    const startedFor = useRef<string | null>(null);
    useEffect(() => {
        if (!savedLattice || startedFor.current === itemId) return;
        startedFor.current = itemId;
        if (mode === 'update' && initialArgs && initialArgs['lattice_name'] !== undefined) {
            setStartSelection({ name: String(initialArgs['lattice_name'] || savedLattice.name), args: (initialArgs['lattice_args'] as Record<string, unknown>) || savedLattice.args });
        } else {
            setStartSelection({ name: savedLattice.name, args: savedLattice.args });
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per pattern
    }, [itemId, savedLattice]);

    const [lattice, setLattice] = useState<Lattice | null>(null);
    const [group, setGroup] = useState<string>(() => String(initialArgs?.['repetition_group'] || ''));
    const [proj, setProj] = useState<string>(() => String(initialArgs?.['proj_meth'] || ''));
    useEffect(() => {
        if (!payload) return;
        setGroup(g => g || payload.tiling.repetition_group || 'p1');
        setProj(p => p || payload.tiling.proj_meth || 'auto');
    }, [payload]);

    const symType = lattice ? apiLatticeNameToSymmetryType(lattice.name) : undefined;
    const groups = WALLPAPER_GROUPS.filter(g => g.underlying.includes('any') || !symType || g.underlying.includes(symType));

    const patternArgs = useMemo(() => {
        if (!item || !lattice) return null;
        return {
            pattern_id: item.id,
            lattice_name: lattice.name,
            lattice_args: prepareArgsForApi({ ...lattice.args, anchor_x: 0, anchor_y: 0 }),
            row_index: lattice.row_index, col_index: lattice.col_index, el_index: lattice.el_index,
            repetition_group: group || 'p1', proj_meth: proj || 'auto',
            size_factor: mode === 'update' ? Number(initialArgs?.['size_factor'] ?? 1) || 1 : 1,
            // This shape's own value of every manual input of the pattern.
            input_values: inputValues,
            // Not read by the generator: these make the shape depend on the project's other channels its motif uses (never the manual ones: those are this
            // shape's own), so it is rebuilt when one of them changes.
            pattern_inputs: inputIds.filter(id => definitions[id]?.kind !== 'manual').map(id => ({ __channelBinding__: true, channelId: id })),
        } as Record<string, unknown>;
    }, [item, lattice, group, proj, inputIds, mode, initialArgs, inputValues, definitions]);

    // The preview is the shape itself, built by the same generator that rebuilds it later.
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const latest = useRef<number[][][][] | null>(null);
    // Size (insert): the first result of a pattern is fitted to the visible canvas (like a new lattice), after that its size follows the camera's zoom
    // unless that is switched off. `sizeRef` is the extra scale at the zoom it was fitted at; the ghost shows it (ghostExtraScale), the insert applies it.
    const sizeRef = useRef<{ zoom: number; k: number } | null>(null);
    const currentK = () => {
        const ref = sizeRef.current;
        if (!ref) return 1;
        const zoom = useEditorStore.getState().zoom;
        return sizeFollowsCamera && zoom > 0 ? ref.k * ref.zoom / zoom : ref.k;
    };
    const applyGhostScale = () => useEditorStore.getState().setGhostExtraScale(mode === 'insert' ? currentK() : 1);
    useEffect(() => {
        const unsub = useEditorStore.subscribe((st, prev) => { if (st.zoom !== prev.zoom) applyGhostScale(); });
        return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- applyGhostScale reads refs and the store
    }, [mode, sizeFollowsCamera]);
    useEffect(() => {
        if (!patternArgs || !payload) { latest.current = null; onPreviewUpdate(null); return; }
        const ctrl = new AbortController();
        setBusy(true);
        const timer = window.setTimeout(async () => {
            try {
                const used = { ...channelsUsedBy([payload.motif.shapes.map(m => m.origin)]), ...(payload.channels ?? {}) };
                const res = await fetch('/api/load-interface/smart-shapes/generate', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
                    body: JSON.stringify({ shape_name: SAVED_PATTERN_SHAPE, args: patternArgs, channels: used,
                        // The image layers the lattice follows or the motif's reactive inputs sample.
                        input_layers: buildInputLayersPayload(imageLayersRef.current, [patternArgs.lattice_args, payload.motif.shapes, used]) }),
                });
                const data = await res.json();
                if (!res.ok || data.error) {
                    latest.current = null; onPreviewUpdate(null);
                    setError(String(data.error ?? 'The pattern could not be built'));
                } else {
                    setError(null);
                    latest.current = Array.isArray(data.polygons) && data.polygons.length > 0 ? data.polygons : null;
                    if (mode === 'insert' && latest.current && !sizeRef.current) {
                        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                        for (const poly of latest.current) for (const ring of poly) for (const [x, y] of ring) {
                            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
                        }
                        const w = maxX - minX, h = maxY - minY;
                        const zoom = useEditorStore.getState().zoom;
                        if (isFinite(w) && isFinite(h) && w > 0 && h > 0 && zoom > 0) {
                            // 10000 / zoom is the visible extent along the canvas's SHORTER side; the longer one is that times the aspect.
                            const area = document.querySelector('[data-testid="shapes-canvas"]')?.getBoundingClientRect();
                            const aspect = area && area.width > 0 && area.height > 0 ? area.width / area.height : 1;
                            const visible = 10000 / zoom;
                            const visW = aspect >= 1 ? visible * aspect : visible, visH = aspect >= 1 ? visible : visible / aspect;
                            sizeRef.current = { zoom, k: FIT_FRACTION * Math.min(visW / w, visH / h) };
                        }
                    }
                    applyGhostScale();
                    onPreviewUpdate(latest.current);
                }
            } catch (e) {
                if ((e as { name?: string })?.name !== 'AbortError') setError(String(e));
            } finally {
                if (!ctrl.signal.aborted) setBusy(false);
            }
        }, 250);
        return () => { window.clearTimeout(timer); ctrl.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onPreviewUpdate is a setter-like callback; the channels' values are read when the request goes out
    }, [patternArgs, payload, channels]);
    useEffect(() => () => onPreviewUpdate(null), []);  // eslint-disable-line react-hooks/exhaustive-deps
    // Leaving the form: no extra scale is left behind for the next one.
    useEffect(() => () => { useEditorStore.getState().setGhostExtraScale(1); }, []);

    // Insert / update with the result at the size the ghost shows, or (Draw: `absolute`) at the scale that fits the dragged box, which the gesture computes
    // against the pattern's own unscaled outline. The result is scaled about the origin like the generator's size factor, and the recipe carries the same factor.
    const commitWith = (scale?: number) => {
        if (!latest.current || !patternArgs || !item) return;
        const k = mode === 'insert' ? (scale ?? currentK()) : 1;
        const polygons = k === 1 ? latest.current : latest.current.map(poly => poly.map(ring => ring.map(([x, y]) => [x * k, y * k] as [number, number])));
        onCommit(polygons, item.name, mode === 'insert' ? { ...patternArgs, size_factor: k } : patternArgs);
    };
    // The same insert as the button, callable from the canvas (Stamp click / Draw release); reassigned every render so it never closes over stale values. A pattern
    // keeps its proportions: Draw fits it into the dragged box (the smaller of the two factors), without mirroring.
    useEffect(() => {
        if (!insertApiRef || mode !== 'insert') return;
        insertApiRef.current = box => commitWith(box ? Math.max(1e-6, Math.min(Math.abs(box.fx), Math.abs(box.fy))) : undefined);
        return () => { if (insertApiRef) insertApiRef.current = null; };
    });

    if (!item || !payload) {
        return <div style={{ fontSize: '0.78rem', color: '#92400e', padding: '6px 4px' }} data-testid="saved-pattern-missing">This saved pattern is not in your library (any more): it cannot be edited here.</div>;
    }
    if (!savedLattice) {
        return <div style={{ fontSize: '0.78rem', color: '#92400e', padding: '6px 4px' }} data-testid="saved-pattern-no-lattice">This pattern was saved without a lattice.</div>;
    }

    return (
        <div style={{ fontSize: '0.8rem' }} data-testid="saved-pattern-form">
            {error && <div className="text-danger mb-1" style={{ fontSize: '0.75rem', wordBreak: 'break-word' }} data-testid="saved-pattern-error">{error}</div>}

            <AccordionSection title="Inputs" testId="pattern-inputs" icon={<MdTune size={13} />} description="The values this pattern was saved with as inputs: the manual ones are sliders."
                open={open.has('Inputs')} onToggle={() => toggle('Inputs')} hasNonDefault={false}>
                <PatternInputs ids={inputIds} channels={shownChannels} imageLayers={imageLayers} onChange={onInputChange} />
            </AccordionSection>

            <AccordionSection title="Lattice" testId="pattern-lattice" icon={<MdGridOn size={13} />} description="The tiling the pattern repeats over: type, size, spacing and shading."
                open={open.has('Lattice')} onToggle={() => toggle('Lattice')} hasNonDefault={false}>
                <LatticeElementForm
                    preloadedLatticesData={latticesData}
                    storageKey={null}
                    imageLayers={imageLayers}
                    fitToCanvas={false}
                    manageGhostScale={false}
                    positionFollowsCamera={false}
                    sizeFollowsCamera={false}
                    externalSelection={startSelection}
                    onExternalSelectionApplied={() => setStartSelection(null)}
                    onUpdate={d => setLattice({ name: d.name, args: d.args, row_index: d.row_index, col_index: d.col_index, el_index: d.el_index ?? 0 })}
                />
            </AccordionSection>

            <AccordionSection title="Repetition" testId="pattern-repetition" icon={<MdRepeat size={13} />} description="How the motif is turned and mirrored from cell to cell."
                open={open.has('Repetition')} onToggle={() => toggle('Repetition')} hasNonDefault={false}>
                <GlassSelect size="sm" data-testid="saved-pattern-group" value={group} onChange={e => setGroup(e.target.value)}>
                    {groups.map(g => <option key={g.id} value={g.id} title={g.hint}>{g.label}</option>)}
                </GlassSelect>
                <div style={{ fontSize: '0.7rem', color: 'rgba(0,0,0,0.53)', marginTop: 4 }}>{WALLPAPER_GROUPS.find(g => g.id === group)?.hint}</div>
            </AccordionSection>

            <div className="d-flex gap-1 mt-2">
                <PanelButton look="primary" data-testid="saved-pattern-commit" style={{ flex: 1, minWidth: 0 }}
                    disabled={busy || !patternArgs || !latest.current}
                    onClick={() => commitWith()}>
                    {busy ? 'Building…' : mode === 'update' ? 'Update shape' : 'Insert'}
                </PanelButton>
            </div>
        </div>
    );
}

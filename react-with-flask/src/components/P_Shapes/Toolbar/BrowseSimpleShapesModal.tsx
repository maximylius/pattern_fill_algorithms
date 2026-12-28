import { useMemo, useState } from 'react';
import { Modal, Form } from 'react-bootstrap';
import { FaStar, FaRegStar } from 'react-icons/fa';
import { TbGeometry } from 'react-icons/tb';
import { MdEdit } from 'react-icons/md';
import EditShapeMetaModal from './EditShapeMetaModal';
import { useShapeMetaOverrides } from './shapeMetaOverrides';
import { GeneratorIcon } from './GeneratorIcon';
import { SMART_SHAPE_PATTERN_NAMES } from './patternGenerators';
import { PanelButton } from '../GlassForm/PanelButton';
import { Tip, TipText } from '../../ui/Tooltip';
import { getSimpleShapeFavorites, toggleSimpleShapeFavorite, presetFavoriteId, generatorFavoriteId, isGreyDefaultFavorite } from './simpleShapeFavorites';

/** Phase 5 (catalog unification, ROADMAP: "integrate the smart shapes into the simple shape browse
 *  window") -- this catalog now covers all three categories a shape can be inserted from:
 *  - `dumb`: a true bbox-only dumb shape (unchanged from before this phase) -- selecting one picks
 *    it as the active dumb-shape tool, same as always.
 *  - `preset`: a `shapePresets.ts` restricted-parameter view onto a real smart-shape generator
 *    (e.g. Square/Semicircle/Plus) -- selecting one opens the Smart Shape tool pre-selected on that
 *    preset (the exact same `applyShapePreset` path `SmartShapeForm.tsx`'s own "Shapes" section
 *    already uses), restricted param form shown.
 *  - `generator`: a full, unrestricted smart-shape generator (e.g. "N-Sided Polygon", "Circle
 *    Sectors", "Circle Rays") -- selecting one opens the Smart Shape tool on that generator with
 *    its full param set, no restriction.
 *  A discriminated union rather than three separate optional fields on one flat type, so a
 *  consumer's `onSelect` switch is exhaustive-checkable and can't accidentally read e.g. `kind` off
 *  a preset entry. */
export { SMART_SHAPE_PATTERN_NAMES };

export type SimpleShapeCatalogEntry =
    | { category: 'preset'; presetId: string; baseGeneratorName: string; label: string; tags: string[]; aliases: string[]; icon: React.ReactNode;
        /** Set for a shape the user saved to the library (a delete button shows on its card). */
        userItemId?: string }
    | { category: 'generator'; generatorName: string; label: string; tags: string[]; aliases: string[]; icon: React.ReactNode }
    /** A pattern saved to the library: picking it opens Create Pattern with it loaded. */
    | { category: 'pattern'; patternItemId: string; label: string; tags: string[]; aliases: string[]; icon: React.ReactNode };

const GENERIC_GENERATOR_ICON = <TbGeometry />;

/** The order of the "Generators" section; a generator not listed follows. */
const GENERATOR_ORDER = [
    'generator:N-Sided Polygon', 'generator:Striped Polygon', 'generator:Circle Sectors', 'generator:Circle Rays', 'generator:Superellipse',
    'generator:Hypocycloid', 'generator:Tunnel', 'generator:Star', 'generator:Arrow', 'generator:Chevron', 'generator:Gear',
    'generator:Heart', 'generator:Teardrop', 'generator:Superformula', 'generator:Limacon', 'generator:Egg', 'generator:Circle Cluster',
    'generator:Epicycloid', 'generator:Rose', 'generator:Lemniscate', 'generator:Spiral',
];
const generatorRank = (id: string) => { const i = GENERATOR_ORDER.indexOf(id); return i < 0 ? GENERATOR_ORDER.length : i; };

function favoriteIdFor(entry: SimpleShapeCatalogEntry): string {
    switch (entry.category) {
        case 'preset': return presetFavoriteId(entry.presetId);
        case 'generator': return generatorFavoriteId(entry.generatorName);
        case 'pattern': return `pattern:${entry.patternItemId}`;
    }
}

function keyFor(entry: SimpleShapeCatalogEntry): string {
    return favoriteIdFor(entry);
}

interface BrowseSimpleShapesModalProps {
    show: boolean;
    onClose: () => void;
    shapes: SimpleShapeCatalogEntry[];
    onSelect: (entry: SimpleShapeCatalogEntry) => void;
    onFavoritesChange: (favorites: Set<string>) => void;
}

/** ROADMAP ("browse option in simple shapes... modal... search... tags (like circular etc)...
 *  mark or unmark as favorites -- the favorite (by default what we currently have) are those
 *  available in this quick access simple shapes"): a first draft, built without the original
 *  "described in more detail elsewhere" spec (never recovered) -- a simple, adjustable starting
 *  point rather than nothing. Search matches name OR tag; every catalog entry is tagged with a
 *  rough shape-family category (circular/quadrilateral/triangle/polygon/symbol/smart-shape/preset)
 *  as a starting taxonomy, not a definitive one -- easy to broaden once new shape kinds/tags exist.
 *  Clicking a shape's own row (not its star) selects it and closes the modal; the star toggles that
 *  entry's favorite status (see `simpleShapeFavorites.ts`) -- for a `dumb` entry this is read by
 *  `ShapeToolbar.tsx`'s own quick-access dropdown as before; `preset`/`generator` favorites don't
 *  feed any other UI yet (this modal is the only place they're browsable today), tracked mainly for
 *  future parity/consistency rather than an immediate second consumer. */
export default function BrowseSimpleShapesModal({ show, onClose, shapes: rawShapes, onSelect, onFavoritesChange }: BrowseSimpleShapesModalProps) {
    const [search, setSearch] = useState('');
    // What the user changed about an out-of-the-box shape's name / tags / keywords is applied over the catalog.
    const overrides = useShapeMetaOverrides();
    const shapes = useMemo(() => rawShapes.map(s => {
        const o = overrides[favoriteIdFor(s)];
        return o ? { ...s, label: o.label ?? s.label, tags: o.tags ?? s.tags, aliases: o.aliases ?? s.aliases } : s;
    }), [rawShapes, overrides]);
    const [editing, setEditing] = useState<SimpleShapeCatalogEntry | null>(null);
    const [favorites, setFavorites] = useState<Set<string>>(() => getSimpleShapeFavorites());

    // Tag filter: every tag of the catalog, all on to begin with; a shape shows while at least one of its tags is on.
    const allTags = useMemo(() => [...new Set(shapes.flatMap(s => s.tags))].sort(), [shapes]);
    const [hiddenTags, setHiddenTags] = useState<Set<string>>(() => new Set());
    const allTagsOn = allTags.every(t => !hiddenTags.has(t));
    const toggleTag = (t: string) => setHiddenTags(prev => { const next = new Set(prev); if (next.has(t)) next.delete(t); else next.add(t); return next; });
    const toggleAllTags = () => setHiddenTags(allTagsOn ? new Set(allTags) : new Set());
    const passesTags = (s: SimpleShapeCatalogEntry) =>
        s.tags.length === 0 ? !allTags.every(t => hiddenTags.has(t)) : s.tags.some(t => !hiddenTags.has(t));

    const q = search.trim().toLowerCase();
    const filtered = (q
        ? shapes.filter(s => s.label.toLowerCase().includes(q) || [...s.tags, ...s.aliases].some(t => t.toLowerCase().includes(q)))
        : shapes).filter(passesTags);

    // ROADMAP ("the shapes modal shall be organized like: so first favorites, then the general
    // generator functions, then other shapes"): favorites first (regardless of category), then
    // full/unrestricted generators (the most general/flexible entries -- Circle Rays, N-Sided
    // Polygon, ...), then everything else (presets + dumb shapes) -- relative order within each
    // bucket kept as the caller's own catalog order (no invented "generality" ranking within
    // presets/dumb shapes, since nothing in the data models that). Only grouped when not
    // searching -- a flat, unsectioned filtered list reads better for a live search result.
    const sections: { heading: string; entries: SimpleShapeCatalogEntry[]; hint?: string }[] = q
        ? [{ heading: '', entries: filtered }]
        : (() => {
            const favs = filtered.filter(s => favorites.has(favoriteIdFor(s)));
            const rest = filtered.filter(s => !favorites.has(favoriteIdFor(s)));
            const isLattice = (s: SimpleShapeCatalogEntry) => s.tags.includes('lattice');
            const isMine = (s: SimpleShapeCatalogEntry) => s.category === 'preset' && !!s.userItemId;
            const mine = rest.filter(isMine);
            const isListed = (s: SimpleShapeCatalogEntry) => GENERATOR_ORDER.includes(favoriteIdFor(s));
            const isGeneratorGroup = (s: SimpleShapeCatalogEntry) => (s.category === 'generator' && !isLattice(s) && !SMART_SHAPE_PATTERN_NAMES.includes(s.generatorName)) || isListed(s);
            const generators = rest.filter(isGeneratorGroup).sort((a, b) => generatorRank(favoriteIdFor(a)) - generatorRank(favoriteIdFor(b)));
            // Generators that make a whole pattern (an image-guided Voronoi, the vein net) sit with the saved patterns, not with the generators / lattices.
            const isPatternGenerator = (s: SimpleShapeCatalogEntry) => s.category === 'generator' && SMART_SHAPE_PATTERN_NAMES.includes(s.generatorName);
            const patterns = rest.filter(s => s.category === 'pattern' || isPatternGenerator(s));
            const others = rest.filter(s => !isGeneratorGroup(s) && !isMine(s) && !isLattice(s) && s.category !== 'pattern' && !isPatternGenerator(s));
            const lattices = rest.filter(isLattice);
            return [
                { heading: 'Favorites', entries: favs },
                { heading: 'My shapes', entries: mine },
                { heading: 'Generators', entries: generators },
                { heading: 'Other Shapes', entries: others },
                { heading: 'Lattices', entries: lattices },
                // Where the patterns saved to the library will be listed; empty for now.
                { heading: 'Patterns', entries: patterns, hint: 'Patterns you save to the library will appear here.' },
            ].filter(s => s.entries.length > 0 || !!s.hint);
        })();

    const toggleFavorite = (entry: SimpleShapeCatalogEntry, e: { stopPropagation: () => void }) => {
        e.stopPropagation();
        const next = new Set(toggleSimpleShapeFavorite(favoriteIdFor(entry)));
        setFavorites(next);
        onFavoritesChange(next);
    };

    return (
        // ROADMAP (direct ask: "the browse shapes modal shall close when clicked outside. and its
        // background thing shall also cover the floating panels"): `onHide` (Bootstrap's own
        // default backdrop-click-to-close, since `backdrop` isn't overridden to `'static'`) already
        // closes it on outside click -- the actual gap was the SECOND half: `FloatingPanel.tsx`'s
        // `Z_BASE = 2000` (+ up to `panel.zIndex + 9999` while drag-repositioning a bubble) sits
        // well above Bootstrap's own default modal/backdrop z-index (~1040-1050), so every floating
        // panel visually rendered ON TOP of this modal's darkened backdrop instead of being dimmed
        // by it. `className`/`backdropClassName` push both well above that entire range.
        <Modal show={show} onHide={onClose} centered size="lg" dialogClassName="browse-shapes-dialog"
            className="browse-shapes-modal" backdropClassName="browse-shapes-modal-backdrop">
            <Modal.Header closeButton>
                <Modal.Title style={{ fontSize: '1rem' }}>Browse Shapes</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <Form.Control
                    size="sm"
                    id="browse-shapes-search" data-testid="browse-shapes-search"
                    autoComplete="off" // no browser history dropdown of earlier searches over the modal; no autofocus either (it is what summoned it)
                    placeholder="Search by name or tag (e.g. circular, triangle, curve)…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    className="mb-2"
                />
                <div className="d-flex flex-wrap align-items-center gap-1 mb-2" role="group" aria-label="Filter by tag" data-testid="browse-shapes-tags">
                    {allTags.map(t => (
                        <PanelButton key={t} pressed={!hiddenTags.has(t)} data-testid={`browse-tag-${t}`} onClick={() => toggleTag(t)}
                            style={{ height: 22, fontSize: '0.68rem', padding: '0 8px' }}>
                            {t}
                        </PanelButton>
                    ))}
                    <Tip side="top" content={<TipText title={allTagsOn ? 'Unselect all tags' : 'Select all tags'}>{allTagsOn ? 'Hide every shape until you pick a tag.' : 'Show every shape again.'}</TipText>}>
                        <PanelButton data-testid="browse-tags-toggle-all" onClick={toggleAllTags}
                            style={{ height: 22, fontSize: '0.68rem', padding: '0 8px', marginLeft: 'auto' }}>
                            {allTagsOn ? 'Select none' : 'Select all'}
                        </PanelButton>
                    </Tip>
                </div>
                <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
                    {filtered.length === 0 && (
                        <div className="text-muted" style={{ fontSize: '0.82rem' }}>No matches</div>
                    )}
                    {sections.map(section => (
                        <div key={section.heading || 'flat'} className="mb-2">
                            {section.heading && (
                                <div style={{ fontSize: '0.68rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: 'rgba(0,0,0,0.47)', margin: '4px 0' }}>
                                    {section.heading}
                                </div>
                            )}
                            {section.entries.length === 0 && section.hint && (
                                <div className="text-muted" style={{ fontSize: '0.75rem' }} data-testid={`browse-section-empty-${section.heading.toLowerCase()}`}>{section.hint}</div>
                            )}
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '8px' }}>
                                {section.entries.map(s => {
                                    const favId = favoriteIdFor(s);
                                    return (
                                        <div key={keyFor(s)}
                                            id={`browse-shape-${keyFor(s)}`} data-testid={`browse-shape-${keyFor(s)}`}
                                            onClick={() => { onSelect(s); onClose(); }}
                                            className="border rounded d-flex flex-column align-items-center p-2"
                                            style={{ cursor: 'pointer', position: 'relative', background: '#fff' }}
                                            onMouseEnter={e => (e.currentTarget.style.background = '#f8f9fa')}
                                            onMouseLeave={e => (e.currentTarget.style.background = '#fff')}>
                                            {/* ROADMAP ("a third category: the default favorites -- grey stars. clicking one
                                                promotes it to a proper (yellow) favorite"): a grey-starred default is still a
                                                real favorite (shown in quick access) -- clicking it promotes rather than
                                                removes, `toggleSimpleShapeFavorite` handles that distinction internally. */}
                                            <span onClick={e => toggleFavorite(s, e)}
                                                id={`browse-shape-${keyFor(s)}-favorite`} data-testid={`browse-shape-${keyFor(s)}-favorite`}
                                                title={!favorites.has(favId) ? 'Add to favorites' : isGreyDefaultFavorite(favId) ? 'Default favorite -- click to confirm' : 'Remove from quick access'}
                                                style={{ position: 'absolute', top: 4, right: 4, cursor: 'pointer', color: !favorites.has(favId) ? '#ccc' : isGreyDefaultFavorite(favId) ? '#adb5bd' : '#f5b301' }}>
                                                {favorites.has(favId) ? <FaStar size={12} /> : <FaRegStar size={12} />}
                                            </span>
                                            <span onClick={e => { e.stopPropagation(); setEditing(s); }}
                                                id={`browse-shape-${keyFor(s)}-edit`} data-testid={`browse-shape-${keyFor(s)}-edit`} title="Edit name, tags and keywords"
                                                style={{ position: 'absolute', top: 4, right: 24, cursor: 'pointer', color: '#6c757d', display: 'inline-flex' }}>
                                                <MdEdit size={13} />
                                            </span>
                                            <span style={{ fontSize: s.category === 'pattern' ? '2.8rem' : '1.8rem', marginBottom: '4px' }}>{s.icon}</span>
                                            {/* Bottom right: which generator this is (a generator card) or is based on (a preset). */}
                                            <span title={s.category === 'generator' ? 'Generator' : s.category === 'pattern' ? 'Pattern' : `Based on ${s.baseGeneratorName}`}
                                                style={{ position: 'absolute', bottom: 4, right: 4, fontSize: '0.8rem', color: 'rgba(0,0,0,0.4)', display: 'inline-flex' }}>
                                                {s.category !== 'preset' ? GENERIC_GENERATOR_ICON : <GeneratorIcon name={s.baseGeneratorName} strokeWidth={0.6} />}
                                            </span>
                                            <span style={{ fontSize: '0.78rem', fontWeight: 500, textAlign: 'center' }}>{s.label}</span>
                                            <span style={{ fontSize: '0.62rem', color: 'rgba(0,0,0,0.4)' }}>{s.tags.join(', ')}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            </Modal.Body>
            {editing && <EditShapeMetaModal entry={editing} favoriteId={favoriteIdFor(editing)} onClose={() => setEditing(null)} />}
        </Modal>
    );
}

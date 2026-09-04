import { useState } from 'react';
import { Modal, Form } from 'react-bootstrap';
import { FaStar, FaRegStar } from 'react-icons/fa';
import type { DumbShapeKind } from '../../../types';
import { getSimpleShapeFavorites, toggleSimpleShapeFavorite } from './simpleShapeFavorites';

export interface SimpleShapeCatalogEntry {
    kind: DumbShapeKind;
    label: string;
    tags: string[];
    icon: React.ReactNode;
}

interface BrowseSimpleShapesModalProps {
    show: boolean;
    onClose: () => void;
    shapes: SimpleShapeCatalogEntry[];
    onSelect: (kind: DumbShapeKind) => void;
    onFavoritesChange: (favorites: Set<DumbShapeKind>) => void;
}

/** ROADMAP ("browse option in simple shapes... modal... search... tags (like circular etc)...
 *  mark or unmark as favorites -- the favorite (by default what we currently have) are those
 *  available in this quick access simple shapes"): a first draft, built without the original
 *  "described in more detail elsewhere" spec (never recovered) -- a simple, adjustable starting
 *  point rather than nothing. Search matches name OR tag; every existing simple shape is tagged
 *  with a rough shape-family category (circular/quadrilateral/triangle) as a starting taxonomy,
 *  not a definitive one -- easy to broaden once new shape kinds/tags exist. Clicking a shape's
 *  own row (not its star) selects it as the active dumb-shape tool and closes the modal; the star
 *  toggles that shape's favorite status, which `ShapeToolbar.tsx`'s own quick-access dropdown
 *  reads to decide what it shows (see `simpleShapeFavorites.ts`). */
export default function BrowseSimpleShapesModal({ show, onClose, shapes, onSelect, onFavoritesChange }: BrowseSimpleShapesModalProps) {
    const [search, setSearch] = useState('');
    const [favorites, setFavorites] = useState<Set<DumbShapeKind>>(() => getSimpleShapeFavorites());

    const q = search.trim().toLowerCase();
    const filtered = q
        ? shapes.filter(s => s.label.toLowerCase().includes(q) || s.tags.some(t => t.toLowerCase().includes(q)))
        : shapes;

    const toggleFavorite = (kind: DumbShapeKind, e: { stopPropagation: () => void }) => {
        e.stopPropagation();
        const next = new Set(toggleSimpleShapeFavorite(kind));
        setFavorites(next);
        onFavoritesChange(next);
    };

    return (
        <Modal show={show} onHide={onClose} centered>
            <Modal.Header closeButton>
                <Modal.Title style={{ fontSize: '1rem' }}>Browse Simple Shapes</Modal.Title>
            </Modal.Header>
            <Modal.Body>
                <Form.Control
                    size="sm"
                    autoFocus
                    placeholder="Search by name or tag (e.g. circular, triangle)…"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    className="mb-2"
                />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '8px', maxHeight: '360px', overflowY: 'auto' }}>
                    {filtered.length === 0 && (
                        <div className="text-muted" style={{ fontSize: '0.82rem', gridColumn: '1 / -1' }}>No matches</div>
                    )}
                    {filtered.map(s => (
                        <div key={s.kind}
                            onClick={() => { onSelect(s.kind); onClose(); }}
                            className="border rounded d-flex flex-column align-items-center p-2"
                            style={{ cursor: 'pointer', position: 'relative', background: '#fff' }}
                            onMouseEnter={e => (e.currentTarget.style.background = '#f8f9fa')}
                            onMouseLeave={e => (e.currentTarget.style.background = '#fff')}>
                            <span onClick={e => toggleFavorite(s.kind, e)}
                                title={favorites.has(s.kind) ? 'Remove from quick access' : 'Add to quick access'}
                                style={{ position: 'absolute', top: 4, right: 4, cursor: 'pointer', color: favorites.has(s.kind) ? '#f5b301' : '#ccc' }}>
                                {favorites.has(s.kind) ? <FaStar size={12} /> : <FaRegStar size={12} />}
                            </span>
                            <span style={{ fontSize: '1.8rem', marginBottom: '4px' }}>{s.icon}</span>
                            <span style={{ fontSize: '0.78rem', fontWeight: 500, textAlign: 'center' }}>{s.label}</span>
                            <span style={{ fontSize: '0.62rem', color: '#999' }}>{s.tags.join(', ')}</span>
                        </div>
                    ))}
                </div>
            </Modal.Body>
        </Modal>
    );
}

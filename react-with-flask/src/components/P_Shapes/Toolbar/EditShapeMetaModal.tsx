import { useState } from 'react';
import { Modal } from 'react-bootstrap';
import { GlassInput } from '../GlassForm/GlassInput';
import { PanelButton } from '../GlassForm/PanelButton';
import { useLibraryStore, type LibraryItem } from '../../../stores/libraryStore';
import { clearShapeMetaOverride, setShapeMetaOverride, useShapeMetaOverrides } from './shapeMetaOverrides';
import type { SimpleShapeCatalogEntry } from './BrowseSimpleShapesModal';

const splitList = (text: string) => text.split(',').map(t => t.trim()).filter(Boolean);

/** Edit the name, tags and search keywords of a shape in Browse Shapes. Every change is saved the moment it is made: for a shape of the
 *  user's library into the library, for an out-of-the-box shape into a per-browser override (with a way back to the defaults). Only a library
 *  shape can be deleted, after a confirmation. */
export default function EditShapeMetaModal({ entry, favoriteId, onClose }: { entry: SimpleShapeCatalogEntry; favoriteId: string; onClose: () => void }) {
    const userItemId = entry.category === 'preset' ? entry.userItemId : entry.category === 'pattern' ? entry.patternItemId : undefined;
    const overrides = useShapeMetaOverrides();
    const item = useLibraryStore(s => (userItemId ? s.items.find(i => i.id === userItemId) : undefined)) as LibraryItem<Record<string, unknown>> | undefined;
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [labelDraft, setLabelDraft] = useState(entry.label);
    const [tagsDraft, setTagsDraft] = useState(entry.tags.join(', '));
    const [aliasDraft, setAliasDraft] = useState(entry.aliases.join(', '));
    const [descDraft, setDescDraft] = useState(String(item?.payload.description ?? ''));

    const saveLibrary = (patch: { name?: string; tags?: string[]; keywords?: string[]; description?: string }) => {
        if (!item) return;
        const { name, ...payloadPatch } = patch;
        void useLibraryStore.getState().save({ id: item.id, kind: item.kind, name: name ?? item.name, payload: { ...item.payload, ...payloadPatch } });
    };
    const setLabel = (text: string) => {
        setLabelDraft(text);
        if (!text.trim()) return;
        if (item) saveLibrary({ name: text.trim() }); else setShapeMetaOverride(favoriteId, { label: text.trim() });
    };
    const setTags = (text: string) => { setTagsDraft(text); if (item) saveLibrary({ tags: splitList(text) }); else setShapeMetaOverride(favoriteId, { tags: splitList(text) }); };
    const setAliases = (text: string) => { setAliasDraft(text); if (item) saveLibrary({ keywords: splitList(text) }); else setShapeMetaOverride(favoriteId, { aliases: splitList(text) }); };
    const base = entry.category === 'preset' ? `Based on ${entry.baseGeneratorName}` : entry.category === 'pattern' ? 'Pattern' : 'Generator';

    return (
        <Modal show onHide={onClose} centered size="sm" className="browse-shapes-modal edit-shape-meta-modal" backdropClassName="browse-shapes-modal-backdrop">
            <Modal.Header closeButton><Modal.Title style={{ fontSize: '1rem' }}>Edit shape</Modal.Title></Modal.Header>
            <Modal.Body data-testid="edit-shape-meta" style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.8rem' }}>
                <div style={{ color: 'rgba(0,0,0,0.5)', fontSize: '0.7rem' }}>{base} · {userItemId ? 'your library' : 'out of the box'} · {favoriteId}</div>
                <label className="d-flex flex-column gap-1">Name
                    <GlassInput size="sm" data-testid="edit-meta-name" value={labelDraft} onChange={e => setLabel(e.target.value)} />
                </label>
                <label className="d-flex flex-column gap-1">Tags (comma separated)
                    <GlassInput size="sm" data-testid="edit-meta-tags" value={tagsDraft} onChange={e => setTags(e.target.value)} />
                </label>
                <label className="d-flex flex-column gap-1">Search keywords (comma separated)
                    <GlassInput size="sm" data-testid="edit-meta-keywords" value={aliasDraft} onChange={e => setAliases(e.target.value)} />
                </label>
                {item && (
                    <label className="d-flex flex-column gap-1">Description
                        <GlassInput size="sm" data-testid="edit-meta-description" value={descDraft} onChange={e => { setDescDraft(e.target.value); saveLibrary({ description: e.target.value }); }} />
                    </label>
                )}
                <div className="d-flex gap-2 align-items-center">
                    {!userItemId && overrides[favoriteId] && (
                        <PanelButton data-testid="edit-meta-reset" onClick={() => { clearShapeMetaOverride(favoriteId); onClose(); }} style={{ fontSize: '0.72rem', padding: '0 10px' }}>Reset to defaults</PanelButton>
                    )}
                    {userItemId && !confirmDelete && (
                        <PanelButton data-testid="edit-meta-delete" onClick={() => setConfirmDelete(true)} style={{ fontSize: '0.72rem', padding: '0 10px', color: '#dc3545', marginLeft: 'auto' }}>Delete…</PanelButton>
                    )}
                </div>
                {userItemId && confirmDelete && (
                    <div className="border rounded p-2" data-testid="edit-meta-delete-confirm" style={{ background: 'rgba(220,53,69,0.07)' }}>
                        <div className="mb-2">Delete “{entry.label}” from your library? This cannot be undone.</div>
                        <div className="d-flex gap-2 justify-content-end">
                            <PanelButton data-testid="edit-meta-delete-cancel" onClick={() => setConfirmDelete(false)} style={{ fontSize: '0.72rem', padding: '0 10px' }}>Cancel</PanelButton>
                            <PanelButton data-testid="edit-meta-delete-yes" onClick={() => { void useLibraryStore.getState().remove(userItemId); onClose(); }} style={{ fontSize: '0.72rem', padding: '0 10px', color: '#dc3545' }}>Delete</PanelButton>
                        </div>
                    </div>
                )}
            </Modal.Body>
        </Modal>
    );
}

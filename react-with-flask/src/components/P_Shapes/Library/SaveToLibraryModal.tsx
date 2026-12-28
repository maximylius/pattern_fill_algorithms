import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Dialog } from '../../ui/Dialog';
import { GlassButton } from '../GlassForm/GlassButton';
import { GlassInput, GlassTextarea } from '../GlassForm/GlassInput';
import { GlassParamRow } from '../GlassForm/GlassParamRow';

export interface LibraryItemFields {
    name: string;
    /** Family tags (circular, polygon, curve, ...): what the Browse Shapes tag filter groups by. */
    tags: string[];
    /** Other words the item is found by in the search (never shown). */
    keywords: string[];
    description: string;
}

const splitList = (s: string) => s.split(',').map(t => t.trim()).filter(Boolean);

/** "Save to library": every field of the item in one place, already filled in from the shape (name, its family's tags, the keywords it is
 *  found by). `children` holds fields only some kinds have (a pattern: how far a user may generalize it). */
export default function SaveToLibraryModal({ open, title, initial, onClose, onSave, children }: {
    open: boolean;
    title: string;
    initial: LibraryItemFields;
    onClose: () => void;
    onSave: (fields: LibraryItemFields) => void | Promise<void>;
    children?: ReactNode;
}) {
    const [name, setName] = useState(initial.name);
    const [tags, setTags] = useState(initial.tags.join(', '));
    const [keywords, setKeywords] = useState(initial.keywords.join(', '));
    const [description, setDescription] = useState(initial.description);
    const [saving, setSaving] = useState(false);
    // Re-fill every time it opens (the shape may have changed since).
    useEffect(() => {
        if (!open) return;
        setName(initial.name); setTags(initial.tags.join(', ')); setKeywords(initial.keywords.join(', ')); setDescription(initial.description); setSaving(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const row = (label: string, control: ReactNode) => (
        <GlassParamRow align="start">
            <span className="glass-param-row-label" style={{ minWidth: '5.5rem' }}>{label}</span>
            <div className="glass-param-row-control">{control}</div>
        </GlassParamRow>
    );
    return (
        <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }} variant="glass"
            title={<span style={{ fontSize: '0.9rem', fontWeight: 600 }}>{title}</span>}
            footer={
                <>
                    <GlassButton size="sm" variant="outline-secondary" data-testid="save-library-cancel" onClick={onClose}>Cancel</GlassButton>
                    <GlassButton size="sm" variant="primary" data-testid="save-library-confirm" disabled={!name.trim() || saving}
                        onClick={async () => {
                            setSaving(true);
                            await onSave({ name: name.trim(), tags: splitList(tags), keywords: splitList(keywords), description: description.trim() });
                            setSaving(false);
                        }}>Save to library</GlassButton>
                </>
            }>
            <div data-testid="save-library-modal">
                {row('Name', <GlassInput size="sm" autoFocus data-testid="save-library-name" value={name} onChange={e => setName(e.target.value)} />)}
                {row('Tags', <GlassInput size="sm" data-testid="save-library-tags" value={tags} placeholder="comma separated" onChange={e => setTags(e.target.value)} />)}
                {row('Keywords', <GlassInput size="sm" data-testid="save-library-keywords" value={keywords} placeholder="other words to find it by" onChange={e => setKeywords(e.target.value)} />)}
                {row('Note', <GlassTextarea rows={2} data-testid="save-library-description" value={description} placeholder="optional" onChange={e => setDescription(e.target.value)} />)}
                {children}
            </div>
        </Dialog>
    );
}

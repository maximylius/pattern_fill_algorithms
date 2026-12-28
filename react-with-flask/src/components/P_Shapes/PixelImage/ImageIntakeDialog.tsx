import { useEffect, useState } from 'react';
import { Modal } from 'react-bootstrap';
import { PanelButton } from '../GlassForm/PanelButton';
import { useEditorStore } from '../../../stores/editorStore';
import { lowestUnusedLabel } from '../../../utils/labelUtils';

export const NEW_IMAGE_LAYER = 'new';

/** An image that was pasted (from the clipboard, or a copied file) or chosen in File > Open > File asks where it goes: into one of the image
 *  layers, replacing the image that layer had, or into a newly created image layer. */
export default function ImageIntakeDialog({ imageLayers, allLayerNames, nextImageLayerNumber, onInsert }: {
    imageLayers: { id: string; name: string; hasImage: boolean }[];
    /** The names of every layer (the new layer's name must not repeat one). */
    allLayerNames: string[];
    /** The N of the default name "Image Layer N" a new image layer would get. */
    nextImageLayerNumber: number;
    /** `target` is an image layer id or NEW_IMAGE_LAYER. `newLayerName`: the name typed for a new layer, only when it differs from the proposed one. */
    onInsert: (img: HTMLImageElement, fileName: string | undefined, target: string, newLayerName?: string) => void;
}) {
    const pending = useEditorStore(s => s.pendingImage);
    const [img, setImg] = useState<HTMLImageElement | null>(null);
    const [failed, setFailed] = useState(false);
    const [target, setTarget] = useState<string>(NEW_IMAGE_LAYER);
    const [layerName, setLayerName] = useState('');
    // The name the new layer gets when nothing is typed: the file's name (made unique, as the layer does it when the image arrives), else "Image Layer N".
    const proposedName = pending?.name
        ? lowestUnusedLabel(pending.name.replace(/\.[^.]+$/, ''), allLayerNames)
        : `Image Layer ${nextImageLayerNumber}`;

    useEffect(() => {
        setImg(null); setFailed(false); setTarget(NEW_IMAGE_LAYER); setLayerName('');
        if (!pending) return;
        const url = URL.createObjectURL(pending.blob);
        const el = new Image();
        el.onload = () => setImg(el);
        el.onerror = () => setFailed(true);
        el.src = url;
        return () => URL.revokeObjectURL(url);
    }, [pending]);

    if (!pending) return null;
    const close = () => useEditorStore.getState().setPendingImage(null);
    return (
        <Modal show onHide={close} centered className="browse-shapes-modal" backdropClassName="browse-shapes-modal-backdrop" data-testid="image-intake-dialog">
            <Modal.Header closeButton><Modal.Title style={{ fontSize: '1rem' }}>Insert image{pending.name ? ` “${pending.name}”` : ''}</Modal.Title></Modal.Header>
            <Modal.Body style={{ fontSize: '0.85rem' }}>
                {failed && <div className="text-danger mb-2">This file could not be read as an image.</div>}
                {img && <div className="mb-2 text-center"><img src={img.src} alt="" style={{ maxWidth: '100%', maxHeight: 140, objectFit: 'contain' }} /></div>}
                <div className="d-flex flex-column gap-1" role="radiogroup" aria-label="Insert into">
                    <label className="d-flex align-items-center gap-2">
                        <input type="radio" name="image-intake-target" data-testid="image-intake-new" checked={target === NEW_IMAGE_LAYER} onChange={() => setTarget(NEW_IMAGE_LAYER)} />
                        <span>A new image layer</span>
                    </label>
                    {target === NEW_IMAGE_LAYER && (
                        <div className="d-flex align-items-center gap-2 ms-4 mb-1">
                            <span className="text-muted">Name</span>
                            <input type="text" className="form-control form-control-sm" data-testid="image-intake-name" value={layerName} placeholder={proposedName}
                                onChange={e => setLayerName(e.target.value)} />
                        </div>
                    )}
                    {imageLayers.map(l => (
                        <label key={l.id} className="d-flex align-items-center gap-2">
                            <input type="radio" name="image-intake-target" data-testid={`image-intake-layer-${l.id}`} checked={target === l.id} onChange={() => setTarget(l.id)} />
                            <span>{l.name}{l.hasImage ? <span className="text-muted"> — replaces its image</span> : <span className="text-muted"> — empty</span>}</span>
                        </label>
                    ))}
                </div>
            </Modal.Body>
            <Modal.Footer>
                <PanelButton data-testid="image-intake-cancel" onClick={close} style={{ padding: '0 12px' }}>Cancel</PanelButton>
                <PanelButton data-testid="image-intake-insert" pressed disabled={!img} style={{ padding: '0 12px' }}
                    onClick={() => { if (!img) return; const typed = layerName.trim(); onInsert(img, pending.name, target, target === NEW_IMAGE_LAYER && typed && typed !== proposedName ? typed : undefined); close(); }}>Insert</PanelButton>
            </Modal.Footer>
        </Modal>
    );
}

/** The first image of a paste event (a bitmap copied from an image editor, or a copied image file); null when there is none. */
export function imageFromClipboardEvent(e: ClipboardEvent): { blob: Blob; name?: string } | null {
    const files = Array.from(e.clipboardData?.files ?? []);
    const file = files.find(f => f.type.startsWith('image/'));
    if (file) return { blob: file, name: file.name && !/^image\.\w+$/i.test(file.name) ? file.name : undefined };
    const item = Array.from(e.clipboardData?.items ?? []).find(i => i.kind === 'file' && i.type.startsWith('image/'));
    const blob = item?.getAsFile();
    return blob ? { blob } : null;
}

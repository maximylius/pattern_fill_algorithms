import type { RefObject } from 'react';
import { useEditorStore } from '../../../stores/editorStore';

interface CanvasContextMenuProps {
    contextMenu: { x: number; y: number };
    contextMenuRef: RefObject<HTMLDivElement | null>;
    setContextMenu: (v: { x: number; y: number } | null) => void;
    selectedShapeIdsCount: number;
    copySelectedShapes: () => void;
    cutSelectedShapes: () => void;
    pasteClipboardShapes: () => void;
}

/** Right-click context menu (ROADMAP: copy/cut/paste/fullscreen). Shape-only copy/cut/paste (no
 *  image-layer clipboard concept exists yet -- flagged, not faked). Fullscreen always offered,
 *  since toggling it doesn't depend on anything being selected. Extracted verbatim out of
 *  P_Shapes.tsx -- the menu's own logic (`copySelectedShapes`/`cutSelectedShapes`/
 *  `pasteClipboardShapes`/`contextMenu` state) already lives in `useCanvasContextMenu.ts`; this is
 *  just the JSX that renders it, left inline until now. */
export default function CanvasContextMenu({
    contextMenu, contextMenuRef, setContextMenu, selectedShapeIdsCount,
    copySelectedShapes, cutSelectedShapes, pasteClipboardShapes,
}: CanvasContextMenuProps) {
    return (
        <div ref={contextMenuRef} className="border rounded bg-white shadow-sm"
            style={{ position: 'fixed', left: contextMenu.x, top: contextMenu.y, zIndex: 2000, minWidth: '160px', padding: '4px 0', fontSize: '0.82rem' }}>
            {([
                { label: 'Copy', shortcut: 'Ctrl+C', disabled: selectedShapeIdsCount === 0, onClick: copySelectedShapes },
                { label: 'Cut', shortcut: 'Ctrl+X', disabled: selectedShapeIdsCount === 0, onClick: cutSelectedShapes },
                { label: 'Paste', shortcut: 'Ctrl+V', disabled: !useEditorStore.getState().clipboard?.length, onClick: pasteClipboardShapes },
            ] as const).map(item => (
                <button key={item.label} disabled={item.disabled}
                    onClick={() => { item.onClick(); setContextMenu(null); }}
                    className="d-flex justify-content-between align-items-center w-100 border-0 bg-transparent text-start px-3 py-1"
                    style={{ opacity: item.disabled ? 0.4 : 1, cursor: item.disabled ? 'default' : 'pointer' }}>
                    <span>{item.label}</span>
                    <span className="text-muted" style={{ fontSize: '0.72rem' }}>{item.shortcut}</span>
                </button>
            ))}
            <div className="border-top my-1" />
            <button
                onClick={() => {
                    if (document.fullscreenElement) document.exitFullscreen();
                    else document.documentElement.requestFullscreen();
                    setContextMenu(null);
                }}
                className="d-flex justify-content-between align-items-center w-100 border-0 bg-transparent text-start px-3 py-1">
                <span>{document.fullscreenElement ? 'Exit Fullscreen' : 'Fullscreen'}</span>
                <span className="text-muted" style={{ fontSize: '0.72rem' }}>F11</span>
            </button>
        </div>
    );
}

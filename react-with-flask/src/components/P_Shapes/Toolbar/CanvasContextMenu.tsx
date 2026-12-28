import { useState } from 'react';
import { MdLink, MdLinkOff } from 'react-icons/md';
import type { RefObject } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import type { NearbyCanvasHandle } from '../Selection/canvasHandleRegistry';
import type { ShapeId } from '../../../types';

interface CanvasContextMenuProps {
    contextMenu: { x: number; y: number };
    contextMenuRef: RefObject<HTMLDivElement | null>;
    setContextMenu: (v: { x: number; y: number } | null) => void;
    selectedShapeIdsCount: number;
    copySelectedShapes: () => void;
    cutSelectedShapes: () => void;
    pasteClipboardShapes: () => void;
    /** Paste as plain polygons (offered when the clipboard holds a shape with a recipe, e.g. a smart shape). */
    pasteClipboardShapesPlain: () => void;
    /** Phase A (right-click-to-edit): opens the unified "edit the selected shape" panel.
     *  BUG FIX (direct ask: "i want to be able to right click edit any shape before previously
     *  selecting it"): enabled whenever EITHER at least one shape is already selected OR this
     *  right-click itself landed on a shape (`rightClickedShapeId`) -- `openShapeEditPanel`
     *  (P_Shapes.tsx) selects that shape first when nothing was already selected. */
    onEdit: () => void;
    /** ROADMAP (direct ask: "when right clicking in the canvas it should also show a 'select...'
     *  option if elements are closeby"): whichever on-canvas handles (anchor/vanishing_point/
     *  concentric_offset today, `canvasHandleRegistry.ts`) were found near THIS right-click's own
     *  position -- computed once, at the moment the menu opened, by `P_Shapes.tsx`. Empty means no
     *  "Select..." item at all, not a disabled one -- this option shouldn't exist when there's
     *  nothing to disambiguate. */
    nearbyHandles: NearbyCanvasHandle[];
    /** Whichever shape this right-click's own position actually landed on, independent of the
     *  current selection -- see `onEdit`'s own doc comment. `null` when the click was on empty
     *  canvas. */
    rightClickedShapeId: ShapeId | null;
    /** BUG FIX (direct ask: "hovering over the edit button shall trigger a hover of the element
     *  that would be edited"): fired true/false as the mouse enters/leaves the Edit item -- wired
     *  by P_Shapes.tsx to the same `setHoveredShapeId` the normal canvas mouseover/mouseout
     *  listener drives, so it reads as a genuine hover of that shape, not a separate preview style. */
    onEditHoverChange: (hovering: boolean) => void;
}

/** Right-click context menu (ROADMAP: copy/cut/paste/fullscreen). Shape-only copy/cut/paste (no
 *  image-layer clipboard concept exists yet -- flagged, not faked). Fullscreen always offered,
 *  since toggling it doesn't depend on anything being selected. Extracted verbatim out of
 *  P_Shapes.tsx -- the menu's own logic (`copySelectedShapes`/`cutSelectedShapes`/
 *  `pasteClipboardShapes`/`contextMenu` state) already lives in `useCanvasContextMenu.ts`; this is
 *  just the JSX that renders it, left inline until now. */
export default function CanvasContextMenu({
    contextMenu, contextMenuRef, setContextMenu, selectedShapeIdsCount,
    copySelectedShapes, cutSelectedShapes, pasteClipboardShapes, pasteClipboardShapesPlain, onEdit, nearbyHandles,
    rightClickedShapeId, onEditHoverChange,
}: CanvasContextMenuProps) {
    const editDisabled = selectedShapeIdsCount === 0 && rightClickedShapeId === null;
    // ROADMAP (direct ask: "the select option should be the top option... it shall be styled like
    // an accordion that opens and closes"): starts collapsed even when nearbyHandles is non-empty
    // -- an immediately-open accordion at the very top of a menu that just appeared would be as
    // noisy as the old always-visible popup this whole feature replaces (see OffsetPointsOverlay.tsx's
    // removed PopupState mechanism).
    const [selectExpanded, setSelectExpanded] = useState(false);
    return (
        <div ref={contextMenuRef} className="border rounded bg-white shadow-sm"
            style={{ position: 'fixed', left: contextMenu.x, top: contextMenu.y, zIndex: 2000, minWidth: '160px', padding: '4px 0', fontSize: '0.82rem' }}>
            {/* ROADMAP (direct ask: "when right clicking in the canvas it should also show a
                'select...' option if elements are closeby... it shall show a dropdown with the
                different available elements"): only rendered at all when something was actually
                found nearby -- a disabled/empty "Select..." item would just be confusing clutter
                for the overwhelmingly common case of right-clicking empty canvas. Direct ask: this
                is now THE top item (previously below Edit/Copy/Cut/Paste) and an accordion
                (click to expand/collapse in place) rather than a hover-triggered flyout submenu --
                also now the sole way to disambiguate coincident on-canvas markers (anchor/
                vanishing_point/concentric_offset, ...), replacing OffsetPointsOverlay.tsx's old
                left-click "which one did you mean" popup entirely. */}
            {nearbyHandles.length > 0 && (
                <>
                    <button
                        onClick={() => setSelectExpanded(v => !v)}
                        className="d-flex justify-content-between align-items-center w-100 border-0 bg-transparent text-start px-3 py-1"
                        style={{ cursor: 'pointer' }}>
                        <span>Select...</span>
                        <span className="text-muted" style={{ fontSize: '0.72rem', transform: selectExpanded ? 'rotate(90deg)' : 'none', transition: 'transform 0.12s ease' }}>▶</span>
                    </button>
                    {selectExpanded && nearbyHandles.map((h, i) => (
                        <button key={i}
                            onClick={() => { h.activate(); setContextMenu(null); }}
                            className="d-flex align-items-center w-100 border-0 bg-transparent text-start ps-4 pe-3 py-1"
                            style={{ cursor: 'pointer', fontSize: '0.8rem' }}>
                            <span>{h.label}</span>
                        </button>
                    ))}
                    <div className="border-top my-1" />
                </>
            )}
            {/* Split out of the shared map below (unlike Copy/Cut/Paste) so it can carry its own
                hover handlers -- see `onEditHoverChange`'s own doc comment. */}
            <button disabled={editDisabled}
                onClick={() => { onEdit(); setContextMenu(null); }}
                onMouseEnter={() => onEditHoverChange(true)}
                onMouseLeave={() => onEditHoverChange(false)}
                className="d-flex justify-content-between align-items-center w-100 border-0 bg-transparent text-start px-3 py-1"
                style={{ opacity: editDisabled ? 0.4 : 1, cursor: editDisabled ? 'default' : 'pointer' }}>
                <span>Edit</span>
            </button>
            {(() => {
                const clipboard = useEditorStore.getState().clipboard;
                // A copied smart shape can come back linked (the default: it stays what it was) or as a plain polygon: two entries then.
                const hasLinked = !!clipboard?.some(c => c.origin);
                const noClipboard = !clipboard?.length;
                return ([
                    { key: 'copy', label: 'Copy', shortcut: 'Ctrl+C', disabled: selectedShapeIdsCount === 0, onClick: copySelectedShapes, icon: null },
                    { key: 'cut', label: 'Cut', shortcut: 'Ctrl+X', disabled: selectedShapeIdsCount === 0, onClick: cutSelectedShapes, icon: null },
                    { key: 'paste', label: 'Paste', shortcut: 'Ctrl+V', disabled: noClipboard, onClick: pasteClipboardShapes, icon: hasLinked ? <MdLink /> : null, title: hasLinked ? 'Paste, staying linked to the parameters (smart shapes stay smart)' : undefined },
                    ...(hasLinked ? [{ key: 'paste-plain', label: 'Paste', shortcut: 'Ctrl+Shift+V', disabled: noClipboard, onClick: pasteClipboardShapesPlain, icon: <MdLinkOff />, title: 'Paste as plain polygons, without the link to the parameters' }] : []),
                ] as { key: string; label: string; shortcut: string; disabled: boolean; onClick: () => void; icon: React.ReactNode; title?: string }[]).map(item => (
                    <button key={item.key} disabled={item.disabled} title={item.title} data-testid={`context-menu-${item.key}`}
                        onClick={() => { item.onClick(); setContextMenu(null); }}
                        className="d-flex justify-content-between align-items-center w-100 border-0 bg-transparent text-start px-3 py-1"
                        style={{ opacity: item.disabled ? 0.4 : 1, cursor: item.disabled ? 'default' : 'pointer' }}>
                        <span className="d-inline-flex align-items-center gap-1">{item.label}{item.icon}</span>
                        <span className="text-muted" style={{ fontSize: '0.72rem' }}>{item.shortcut}</span>
                    </button>
                ));
            })()}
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

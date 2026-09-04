import type { RefObject } from 'react';
import type { ShapeId } from '../../../types';
import type { AmbiguousCandidate } from './useAmbiguousRightClick';

interface AmbiguousClickMenuProps {
    menu: { x: number; y: number; candidates: AmbiguousCandidate[] };
    menuRef: RefObject<HTMLDivElement | null>;
    onHoverCandidate: (id: ShapeId) => void;
    onLeaveCandidate: () => void;
    onPickCandidate: (id: ShapeId, x: number, y: number) => void;
}

/** ROADMAP ("right clicked in the canvas... multiple clickable instance closeby... dropdown menu
 *  offering the decision between what could have been meant"). A first draft covering only
 *  overlapping shapes -- see `useAmbiguousRightClick.ts`'s own doc comment for the full scoping
 *  note (vertex/handle/pick-point candidates aren't included yet). Positioned/styled to match
 *  `Toolbar/CanvasContextMenu.tsx`'s own fixed-position dropdown convention; a `max-height` +
 *  `overflow-y: auto` per the ROADMAP's own explicit ask for a scrollable list when there are many
 *  candidates. */
export default function AmbiguousClickMenu({ menu, menuRef, onHoverCandidate, onLeaveCandidate, onPickCandidate }: AmbiguousClickMenuProps) {
    return (
        <div ref={menuRef} className="border rounded bg-white shadow-sm"
            style={{
                position: 'fixed', left: menu.x, top: menu.y, zIndex: 2000, minWidth: '200px',
                maxHeight: '260px', overflowY: 'auto', padding: '4px 0', fontSize: '0.82rem',
            }}>
            <div className="px-3 py-1 text-muted" style={{ fontSize: '0.7rem', fontWeight: 'bold', textTransform: 'uppercase' }}>
                What did you mean?
            </div>
            {menu.candidates.map(c => (
                <button key={c.id}
                    onMouseEnter={() => onHoverCandidate(c.id)}
                    onMouseLeave={onLeaveCandidate}
                    onClick={() => onPickCandidate(c.id, menu.x, menu.y)}
                    className="d-flex align-items-center w-100 border-0 bg-transparent text-start px-3 py-1"
                    style={{ cursor: 'pointer' }}>
                    <span className="text-truncate">{c.label}</span>
                </button>
            ))}
        </div>
    );
}

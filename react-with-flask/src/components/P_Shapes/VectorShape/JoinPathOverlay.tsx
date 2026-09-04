import { createPortal } from 'react-dom';
import type { JoinPathPick } from './useJoinPathTool';

interface JoinPathOverlayProps {
    svgRef: SVGSVGElement;
    firstPick: JoinPathPick | null;
    hoverPick: JoinPathPick | null;
}

/** Visual feedback for the Join Path tool (`useJoinPathTool.ts`): the already-picked first
 *  endpoint (solid) and whichever endpoint is currently nearest the cursor (hollow, live) --
 *  same "confirm before committing" spirit as the ambiguous-right-click menu's own hover preview.
 *  Portals into the same SVG root every other click-driven overlay in this app already does. */
export default function JoinPathOverlay({ svgRef, firstPick, hoverPick }: JoinPathOverlayProps) {
    if (!firstPick && !hoverPick) return null;
    return createPortal(
        <g className="join-path-overlay" style={{ pointerEvents: 'none' }}>
            {hoverPick && !(firstPick && firstPick.id === hoverPick.id && firstPick.which === hoverPick.which) && (
                <circle cx={hoverPick.point[0]} cy={hoverPick.point[1]}
                    r="calc(90px / var(--zoom, 1))" className="join-path-hover-marker" />
            )}
            {firstPick && (
                <circle cx={firstPick.point[0]} cy={firstPick.point[1]}
                    r="calc(90px / var(--zoom, 1))" className="join-path-picked-marker" />
            )}
        </g>,
        svgRef
    );
}

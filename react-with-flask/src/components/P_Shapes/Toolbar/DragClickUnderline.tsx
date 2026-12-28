import { useGlobalDragModeSync } from './useGlobalDragModeSync';

/** Solid underline = drag mode, dotted = click mode, placed by the caller inside its `position:
 *  relative` wrapper. Used by the 5 tools whose variant follows `globalDragMode` (see
 *  `useGlobalDragModeSync.ts`). Color: Selection tracks its own icon color; drawing tools use the
 *  Add/Substract button colors (`#28a745`/`#dc3545`). */
export function DragClickUnderline({ dragMode, color = '' }: { dragMode: boolean; color?: string }) {
    return (
        <div style={{
            position: 'absolute', left: '50%', bottom: '4px', transform: 'translateX(-50%)',
            width: '1.1rem', height: 0, pointerEvents: 'none',
            borderBottomWidth: '1.5px',
            borderBottomStyle: dragMode ? 'solid' : 'dotted',
            ...(color ? { borderBottomColor: color } : {}),
            opacity: 0.75,
            // z-index: the raised glass key's drop shadow (glass.css `.glass-indented-button`) would
            // otherwise paint over this line and make it look duplicated.
            zIndex: 5,
        }} />
    );
}

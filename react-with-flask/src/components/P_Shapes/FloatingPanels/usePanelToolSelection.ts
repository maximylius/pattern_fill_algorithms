import { useEffect, useRef } from 'react';
import { useEditorStore } from '../../../stores/editorStore';

/** Panel-driven tools that are `shapeType` values, mutually exclusive with the drawing tools. */
export const PANEL_TOOL_KINDS = ['smart', 'module', 'pattern', 'text-tool'] as const;

/** FloatingPanel kind each panel tool lives in (smart/module/text-tool share one 'shape-edit'
 *  panel). Used by the sibling-auto-minimize effect. */
const PANEL_KIND_FOR_TOOL: Record<typeof PANEL_TOOL_KINDS[number], 'shape-edit' | 'pattern'> = {
    smart: 'shape-edit', module: 'shape-edit', 'text-tool': 'shape-edit', pattern: 'pattern',
};

export interface UsePanelToolSelectionArgs {
    shapeType: string;
    setShapeType: (t: string) => void;
    activeTab: string;
    minimizePanelAsBubble: (id: string) => void;
}

/** Tracks the last non-panel tool (restored when a panel tool closes/minimizes) and collapses
 *  sibling panel kinds to bubbles when `shapeType` moves into a panel tool. */
export function usePanelToolSelection({
    shapeType, setShapeType, activeTab, minimizePanelAsBubble: windowManagerMinimizePanelAsBubble,
}: UsePanelToolSelectionArgs) {
    // Last non-panel-tool `shapeType`, restored when a panel tool closes/minimizes; 'pan' fallback.
    const lastRealToolRef = useRef<string>('pan');
    useEffect(() => {
        if (!PANEL_TOOL_KINDS.includes(shapeType as typeof PANEL_TOOL_KINDS[number])) {
            lastRealToolRef.current = shapeType;
        }
    }, [shapeType]);
    /** Close/Minimize on a panel-tool panel deselects the tool. No-op unless `shapeType` is
     *  currently a panel tool (a background panel must not steal focus from the active tool).
     *  Keeps no memory of which tool it was: a single shared ref would be clobbered when two
     *  panels are minimized at once (shape-edit uses its own `shapeEditLastToolRef`). */
    const unselectPanelTool = () => {
        if (!PANEL_TOOL_KINDS.includes(shapeType as typeof PANEL_TOOL_KINDS[number])) return;
        setShapeType(lastRealToolRef.current);
    };

    /** When `shapeType` moves into a panel tool, collapse the other open panel kinds to bubbles.
     *  Must not call `setShapeType` (it would stomp the new selection). Skips 'shape-edit' while
     *  its `activeTab` is 'props' (right-click "Edit Shape" panel, not a tool). */
    const prevShapeTypeForSiblingMinimizeRef = useRef<string | null>(null);
    useEffect(() => {
        const prevShapeType = prevShapeTypeForSiblingMinimizeRef.current;
        prevShapeTypeForSiblingMinimizeRef.current = shapeType;
        const newPanelKind = PANEL_KIND_FOR_TOOL[shapeType as typeof PANEL_TOOL_KINDS[number]];
        if (!newPanelKind || shapeType === prevShapeType) return;
        const panels = useEditorStore.getState().panels;
        (['shape-edit', 'pattern'] as const).forEach(kind => {
            if (kind === newPanelKind) return;
            if (kind === 'shape-edit' && activeTab === 'props') return;
            const instance = Object.values(panels).find(p => p.kind === kind);
            if (instance && !instance.minimized) windowManagerMinimizePanelAsBubble(instance.id);
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shapeType]);

    return { lastRealToolRef, unselectPanelTool };
}

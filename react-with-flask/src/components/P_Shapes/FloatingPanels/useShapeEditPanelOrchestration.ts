import { useEffect, useRef } from 'react';
import { useEditorStore } from '../../../stores/editorStore';
import type { SelectedShapeEntry } from '../../../types';
import { PANEL_TOOL_KINDS } from './usePanelToolSelection';

export interface UseShapeEditPanelOrchestrationArgs {
    activeTab: string;
    setActiveTab: (t: string) => void;
    shapeEditPanelOpen: boolean;
    setShapeEditPanelOpen: (open: boolean) => void;
    editTextShapeId: string | null;
    selectedShapeIds: SelectedShapeEntry[];
    selectedCountTracker: number;
    windowManagerPanels: ReturnType<typeof useEditorStore.getState>['panels'];
    windowManagerOpenPanel: ReturnType<typeof useEditorStore.getState>['openPanel'];
    windowManagerClosePanel: ReturnType<typeof useEditorStore.getState>['closePanel'];
    windowManagerSetPanelMinimized: ReturnType<typeof useEditorStore.getState>['setPanelMinimized'];
    windowManagerEnsurePanelInView: ReturnType<typeof useEditorStore.getState>['ensurePanelInView'];
    windowManagerSetPanelTitle: ReturnType<typeof useEditorStore.getState>['setPanelTitle'];
    setShapeType: (t: string) => void;
    lastRealToolRef: React.MutableRefObject<string>;
    unselectPanelTool: () => void;
}

/** Keeps the single 'shape-edit' FloatingPanel in sync with `activeTab`/`shapeEditPanelOpen`/
 *  `editTextShapeId`, plus its close/minimize/restore callbacks and live title. */
export function useShapeEditPanelOrchestration({
    activeTab, setActiveTab, shapeEditPanelOpen, setShapeEditPanelOpen, editTextShapeId,
    selectedShapeIds, selectedCountTracker, windowManagerPanels, windowManagerOpenPanel,
    windowManagerClosePanel, windowManagerSetPanelMinimized, windowManagerEnsurePanelInView,
    windowManagerSetPanelTitle, setShapeType, lastRealToolRef, unselectPanelTool,
}: UseShapeEditPanelOrchestrationArgs) {
    // Keeps exactly one 'shape-edit' FloatingPanel open/closed to match `shapeEditPanelOpen`/
    // `activeTab`/`editTextShapeId` (panel existence is driven by those, not `shapeType`, which
    // only tracks the focused tool -- a panel can stay open in the background).
    // Existence is derived from live store state: under StrictMode the effect double-invokes and
    // a ref-only guard let both invocations create a panel.
    const shapeEditPanelIdRef = useRef<string | null>(null);
    // See `isFreshToolSelection` in the effect below.
    const lastToolSelectionSignalRef = useRef<string | null>(null);
    useEffect(() => {
        const shouldShow = (activeTab === 'props' && shapeEditPanelOpen)
            || (activeTab === 'text' && (editTextShapeId === null || shapeEditPanelOpen))
            || activeTab === 'module';
        // getState(), not the `windowManagerPanels` snapshot: a StrictMode double-invoke would
        // see the same stale snapshot twice and create two panels.
        const existing = Object.values(useEditorStore.getState().panels).find(p => p.kind === 'shape-edit');
        if (shouldShow && !existing) {
            shapeEditPanelIdRef.current = windowManagerOpenPanel('shape-edit', {
                title: `Edit Shape${selectedShapeIds.length > 1 ? 's':''} (${selectedShapeIds.length})`,
                defaultBounds: { x: 140, y: 140, width: 360, height: 540 },
                minimizedVariant: 'bubble',
                // Never restore as minimized: tool selection means "open the real panel".
                neverRestoreMinimized: true,
            });
        // Minimizing must not reset `activeTab`/`shapeEditPanelOpen` (see
        // `onShapeEditBeforeMinimize`): that flipped `shouldShow` false and destroyed the panel
        // being minimized, and the bubble's icon/title read the live `activeTab`. Only destroy a
        // panel that isn't minimized; explicit Close goes through `closePanel` directly.
        } else if (!shouldShow && existing && !existing.minimized) {
            windowManagerClosePanel(existing.id);
            shapeEditPanelIdRef.current = null;
        } else if (existing) {
            shapeEditPanelIdRef.current = existing.id;
            // Reselecting a tool whose panel sits minimized un-minimizes it. Only on a changed
            // tool-selection signal: `shouldShow` stays true for smart/module, and this effect also
            // re-runs when minimizing writes to the store, which would otherwise undo the minimize.
            const toolSelectionSignal = `${activeTab}|${shapeEditPanelOpen}|${editTextShapeId}`;
            const isFreshToolSelection = toolSelectionSignal !== lastToolSelectionSignalRef.current;
            lastToolSelectionSignalRef.current = toolSelectionSignal;
            if (shouldShow) {
                if (existing.minimized && isFreshToolSelection) windowManagerSetPanelMinimized(existing.id, false);
                // This path bypasses `openOrFocusPanel`, so it needs its own in-view check.
                windowManagerEnsurePanelInView(existing.id);
            }
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab, shapeEditPanelOpen, editTextShapeId, windowManagerPanels, selectedCountTracker]);
    // Fallback reset for closes that bypass `onBeforeClose`/`onBeforeMinimize` (the primary path,
    // synchronous). Without a synchronous reset, the open-effect above sees stale "should show"
    // state on a plain closePanel() and recreates the panel ("I can't close it, it reopens").
    useEffect(() => {
        const id = shapeEditPanelIdRef.current;
        // getState(), not the closure snapshot: under StrictMode a stale pre-open snapshot would
        // null the ref right after the open-effect set it, hiding a live panel.
        if (id && !useEditorStore.getState().panels[id]) {
            shapeEditPanelIdRef.current = null;
            setShapeEditPanelOpen(false);
            setActiveTab('props');
            const st = useEditorStore.getState().shapeType;
            if (PANEL_TOOL_KINDS.includes(st as typeof PANEL_TOOL_KINDS[number])) {
                setShapeType(lastRealToolRef.current);
            }
        }
    }, [windowManagerPanels]);
    // Primary close path (`onBeforeClose`): runs synchronously with the close, avoiding the reopen
    // race of the fallback effect above. Resets existence-driving state; `unselectPanelTool`
    // no-ops unless a panel tool is active.
    const onShapeEditBeforeClose = () => {
        unselectPanelTool();
        setShapeEditPanelOpen(false);
        setActiveTab('props');
    };
    // Must NOT reset `activeTab`/`shapeEditPanelOpen`: the bubble's icon/title read the live
    // `activeTab`, so resetting made a minimized Module bubble show the Props icon.
    const onShapeEditBeforeMinimize = () => {
        unselectPanelTool();
    };
    // Re-selects the tool matching the live sub-view; no-op for 'props' (not tool-tied).
    const onShapeEditRestoreFromBubbleOrFocus = () => {
        if (activeTab === 'smart') setShapeType('smart');
        else if (activeTab === 'module') setShapeType('module');
        else if (activeTab === 'text') setShapeType('text-tool');
    };
    // Panel title follows the live sub-view (like its icon). 'smart' is only reached for fresh
    // shapes, so it is always "Insert Shape".
    useEffect(() => {
        const id = shapeEditPanelIdRef.current;
        if (!id) return;
        const title = activeTab === 'text' ? (editTextShapeId !== null ? 'Edit Text' : 'Add Text')
            : activeTab === 'module' ? 'Create Shape Module'
            : activeTab === 'smart' ? 'Insert Shape'
            : `Edit Shape${selectedShapeIds.length > 1 ? 's':''} (${selectedShapeIds.length})}`;
        windowManagerSetPanelTitle(id, title);
    }, [activeTab, editTextShapeId, windowManagerPanels, windowManagerSetPanelTitle, selectedCountTracker]);

    return { onShapeEditBeforeClose, onShapeEditBeforeMinimize, onShapeEditRestoreFromBubbleOrFocus };
}

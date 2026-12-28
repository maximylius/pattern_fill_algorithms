import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { animate, motion, useMotionValue, useTransform } from 'framer-motion';
import { MdCropSquare, MdFilterNone, MdRemove } from 'react-icons/md';
import { Tip } from '../../ui/Tooltip';
import { useEditorStore } from '../../../stores/editorStore';
import { useCloseOnOutsideClick } from '../../../hooks/useCloseOnOutsideClick';
import { BUBBLE_SIZE, BUBBLE_RADIUS_PX, BUBBLE_REGROW_DISTANCE, BUBBLE_GROW_START_DISTANCE, bubbleDockPosition, nearestBubbleDock, layoutBubbles, type BubbleEdge } from './bubbleDock';
import { registerGlassButton, unregisterGlassButton, requestDropRefractionRebuild } from './GlassButtonRefraction';
import { updateElementZoom, getPanelZoom, getChromeVerticalBounds, GLASS_BACKDROP_EVENT, GLASS_ZOOM_CHANGED_EVENT, type GlassScreenRect } from './glassZoom';

/** Bubble gestures: a panel<->bubble morph driven by one progress value (`morphT`: 0 = panel,
 *  1 = bubble) that squashes the panel's transform/clip toward the bubble while a copy of the icon
 *  flies from the titlebar to the bubble; a right-edge squeeze zone (cursor within `HOTZONE_WIDTH` of the right edge)
 *  layered on the `SHRINK_FLOOR_FRACTION` shrink; and free bubbles docked to any screen edge
 *  (`bubbleDock.ts`), draggable along or between edges, regrowing into a panel when dropped away
 *  from every edge. The morph duration is deliberately slow (2x the original). */
const HOTZONE_WIDTH = 200;
const SQUEEZE_MINIMIZE_THRESHOLD = 0.5;
const TOSS_VELOCITY_PX_PER_S = 1200;

/** Draggable/resizable/minimizable/maximizable panel container (`position: fixed`, overlays the
 *  canvas). Knows nothing about its content. State lives in `editorStore.ts`'s `WindowManagerSlice`
 *  keyed by `panelId`; transient per-drag bookkeeping stays in local refs. */
interface FloatingPanelProps {
    panelId: string;
    children?: React.ReactNode;
    /** Same icon as the panel's toolbar button; undefined falls back to a first-letter bubble badge
     *  and no titlebar icon slot. */
    icon?: React.ReactNode;
    /** Bump (e.g. a counter) to pulse the minimized bubble; no-op unless it is a bubble. */
    pulseKey?: number;
    /** Called SYNCHRONOUSLY before the close/minimize store action so the owner resets its
     *  tool/tab-active state in the same tick; otherwise an auto-open effect keyed on that state
     *  sees it stale and recreates the panel immediately (panel "reopens when closed"). Only
     *  tool-tied panels pass these. */
    onBeforeClose?: () => void;
    onBeforeMinimize?: () => void;
    /** Called when restoring from a bubble; re-selects the tool that `onBeforeMinimize` reset, so
     *  the panel's existence-driving effect sees `shouldShow` again. */
    onRestoreFromBubble?: () => void;
    /** Shows a Minimize button; Close then always destroys (no bubble). Without it, Close on a
     *  `minimizedVariant === 'bubble'` kind minimizes instead. */
    showMinimizeButton?: boolean;
    /** No Close button, for a panel whose tool can't be deselected (the selection tool). */
    hideCloseButton?: boolean;
    /** Called when a click inside brings this panel to front; tool-tied panels re-select their tool. */
    onFocusSelectsTool?: () => void;
    /** Forces "Close always destroys" for a bubble-variant kind that is only partly tool-tied
     *  (shape-edit's non-tool `props` sub-view). */
    closeDestroysAlways?: boolean;
    /** Drag-to-edge collapse gestures (shrink-floor and squeeze zone) call `closePanel` instead of
     *  `minimizePanelAsBubble`, for utility panels (e.g. Settings) that have no bubble. */
    disableBubbleCollapse?: boolean;
}

const MIN_WIDTH = 220;
const MIN_HEIGHT = 120;

/** Per-panel `zIndex` is a small counter; the base lifts panels above Bootstrap's `sticky-top`
 *  navbar (z-index 1020). */
const Z_BASE = 2000;

type ResizeCorner = 'e' | 'w' | 's' | 'se' | 'sw';

export const FloatingPanel: React.FC<FloatingPanelProps> = ({
    panelId, children, pulseKey, icon,
    onBeforeClose, onBeforeMinimize, onRestoreFromBubble, showMinimizeButton, hideCloseButton, onFocusSelectsTool,
    closeDestroysAlways, disableBubbleCollapse,
}) => {
    const panel = useEditorStore((s) => s.panels[panelId]);
    const closePanel = useEditorStore((s) => s.closePanel);
    const toggleMinimizePanel = useEditorStore((s) => s.toggleMinimizePanel);
    const minimizePanelAsBubble = useEditorStore((s) => s.minimizePanelAsBubble);
    const toggleMaximizePanel = useEditorStore((s) => s.toggleMaximizePanel);
    const movePanel = useEditorStore((s) => s.movePanel);
    const resizePanel = useEditorStore((s) => s.resizePanel);
    const setPanelPreShrinkWidth = useEditorStore((s) => s.setPanelPreShrinkWidth);
    const restoreNaturalWidth = useEditorStore((s) => s.restoreNaturalWidth);
    const setPanelAutoWidth = useEditorStore((s) => s.setPanelAutoWidth);
    const fitPanelToContent = useEditorStore((s) => s.fitPanelToContent);
    const bringPanelToFront = useEditorStore((s) => s.bringPanelToFront);
    const dockBubble = useEditorStore((s) => s.dockBubble);
    const setBubbleDrag = useEditorStore((s) => s.setBubbleDrag);
    const bubbleDrag = useEditorStore((s) => s.bubbleDrag);
    const allPanels = useEditorStore((s) => s.panels);
    const ensureBubbleDock = useEditorStore((s) => s.ensureBubbleDock);
    const ensurePanelInView = useEditorStore((s) => s.ensurePanelInView);

    // Nothing else reacts to a window resize, so a shrink could strand a panel off-screen.
    // Debounced since 'resize' fires continuously during an edge drag.
    useEffect(() => {
        let t = 0;
        const onResize = () => {
            window.clearTimeout(t);
            t = window.setTimeout(() => ensurePanelInView(panelId), 200);
        };
        window.addEventListener('resize', onResize);
        return () => { window.removeEventListener('resize', onResize); window.clearTimeout(t); };
    }, [panelId, ensurePanelInView]);

    // Skips the first render so a fresh mount doesn't pulse.
    const [pulsing, setPulsing] = useState(false);
    const didMountPulseRef = useRef(false);
    useEffect(() => {
        if (!didMountPulseRef.current) { didMountPulseRef.current = true; return; }
        if (pulseKey === undefined) return;
        setPulsing(true);
        const t = setTimeout(() => setPulsing(false), 1500);
        return () => clearTimeout(t);
    }, [pulseKey]);
    // Second trigger: `openOrFocusPanel` bumps `panel.pulseNonce` when a toolbar click reuses an
    // already-open panel.
    const didMountPulseNonceRef = useRef(false);
    useEffect(() => {
        if (!didMountPulseNonceRef.current) { didMountPulseNonceRef.current = true; return; }
        if (panel?.pulseNonce === undefined) return;
        setPulsing(true);
        const t = setTimeout(() => setPulsing(false), 1500);
        return () => clearTimeout(t);
    }, [panel?.pulseNonce]);

    // One-time: re-anchor `y` from the panel's real rendered height (autoHeight panels differ from
    // the `defaultBounds.height` guess) so its bottom sits `anchorBottomMargin`px above the viewport
    // bottom; persisted so it then behaves like a user-placed position.
    const bottomAnchorDoneRef = useRef(false);
    useEffect(() => {
        if (bottomAnchorDoneRef.current) return;
        if (panel?.anchorBottomMargin === undefined) return;
        if (!panelRef.current) return;
        bottomAnchorDoneRef.current = true;
        const realHeight = panelRef.current.getBoundingClientRect().height;
        const correctedY = Math.max(20, window.innerHeight - realHeight - panel.anchorBottomMargin);
        movePanel(panelId, panel.x, correctedY, true);
    }, [panel?.anchorBottomMargin, panel?.x, panelId, movePanel]);

    useEffect(() => {
        if (panel?.minimized && panel.minimizedVariant === 'bubble') ensureBubbleDock(panel.id);
    }, [panel?.minimized, panel?.minimizedVariant, panel?.id, ensureBubbleDock]);
    // The drag loop writes left/top/width/height straight to the DOM and a minimize-from-drag leaves
    // the store at the pre-drag geometry, so React sees no change and the leftover release-point
    // styles would survive a restore. Re-apply the store geometry whenever the panel un-minimizes.
    useLayoutEffect(() => {
        const el = panelRef.current;
        if (!el || !panel || panel.minimized || panel.maximized) return;
        el.style.left = `${panel.x}px`;
        el.style.top = `${panel.y}px`;
        el.style.width = panel.autoWidth ? 'auto' : `${panel.width}px`;
        el.style.height = panel.autoHeight ? 'auto' : `${panel.height}px`;
        el.style.minWidth = minWidthRef.current !== undefined ? `${minWidthRef.current}px` : '';
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [panel?.minimized]);
    // `fitPanelToContent` (double-click, tool switch) must beat any px size the drag/resize loops wrote.
    useLayoutEffect(() => {
        const el = panelRef.current;
        if (!el || !panel?.fitNonce) return;
        el.style.width = 'auto';
        el.style.height = 'auto';
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [panel?.fitNonce]);
    // Docked bubbles are positioned from the live viewport, so a window resize needs a re-render.
    const [resizeTick, setResizeTick] = useState(0);
    useEffect(() => {
        const onResize = () => setResizeTick(n => n + 1);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);
    // Displayed along position of every docked bubble: each keeps its own home and yields to the
    // anchor (dragged or most recently placed bubble); see `layoutBubbles`.
    const bubbleLayout = useMemo(() => layoutBubbles(
        Object.values(allPanels)
            .filter(o => o.minimized && o.minimizedVariant === 'bubble' && o.bubbleAlong !== undefined)
            .map(o => ({ id: o.id, home: o.bubbleAlong as number, stamp: o.bubbleStamp ?? 0 })),
        bubbleDrag,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    ), [allPanels, bubbleDrag, resizeTick]);
    const bubbleLayoutRef = useRef(bubbleLayout);
    bubbleLayoutRef.current = bubbleLayout;

    // Motion value, not state, so the drag rAF loop updates it per frame without re-rendering.
    const squeezeProgressMV = useMotionValue(0);
    const ghostOpacity = useTransform(squeezeProgressMV, [0, SQUEEZE_MINIMIZE_THRESHOLD, 1], [0, 0, 0.9]);
    // Only mounting/unmounting the ghost node needs real state.
    // Panel morph toward the bubble: flat until the point where a release would really minimize.
    const [showGhost, setShowGhostState] = useState(false);
    // The drag handler lives in a closure made at mouse-down, so it must read the CURRENT value from a ref: with the
    // stale state it never saw `showGhost` turn true, so leaving the edge zone never cleared it and the title bar
    // icon stayed hidden for the rest of the drag.
    const showGhostRef = useRef(false);
    const setShowGhost = (v: boolean) => { if (showGhostRef.current !== v) { showGhostRef.current = v; setShowGhostState(v); } };

    // --- Panel <-> bubble morph -------------------------------------------------------------
    // `morphT` rests at 0 (open panel) or 1 (bubble). On a minimized-state change it animates between
    // them: the panel (full layout size, never reflowed) is translated and non-uniformly scaled so
    // its box lands on the bubble's box, clipped with a rounded inset whose radius is corrected for
    // the scale, then fades as the bubble fades in. The icon is a separate copy flying over both.
    const isBubbleMinimized = !!panel && panel.minimized && panel.minimizedVariant === 'bubble';
    const MORPH_DURATION_S = 1.08;
    const morphT = useMotionValue(isBubbleMinimized ? 1 : 0);
    // Geometry (panel position, bubble target) changes every drag frame without `morphT` changing;
    // toggling this tick nudges `foldProg` by 1e-7 so every derived transform recomputes.
    const foldTick = useMotionValue(0);
    const foldProg = useTransform([morphT, foldTick], ([t, k]) => (t as number) + (k as number) * 1e-7);
    const foldCurRef = useRef(0);
    const iconLocalRef = useRef<{ dx: number; dy: number; w: number; h: number } | null>(null);
    const [growing, setGrowing] = useState(false);
    const growingRef = useRef(false);
    const growSizeRef = useRef<{ w: number; h: number; hh: number; r0: number } | null>(null);
    const bubbleOverrideRef = useRef<{ x: number; y: number } | null>(null);
    const minWidthRef = useRef<number | undefined>(undefined);
    const morphGeomRef = useRef<{ px: number; py: number; w: number; h: number; hh: number; bx: number; by: number; r0: number; icon: { x: number; y: number; w: number; h: number } | null } | null>(null);
    const morphAnimRef = useRef<{ stop: () => void } | null>(null);
    const [prevBubbleMin, setPrevBubbleMin] = useState(isBubbleMinimized);
    const [morphDir, setMorphDir] = useState<'in' | 'out' | null>(null);
    const [iconGeom, setIconGeom] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
    if (prevBubbleMin !== isBubbleMinimized) {
        // Derived state, set during render so the very first commit already keeps the panel mounted
        // and measurable (a display:none panel can't be measured).
        setPrevBubbleMin(isBubbleMinimized);
        setMorphDir(isBubbleMinimized ? 'in' : 'out');
    }
    const smooth = (a: number, b: number, t: number) => { const k = Math.min(1, Math.max(0, (t - a) / (b - a))); return k * k * (3 - 2 * k); };
    // Header and content move separately. The header (titlebar) keeps its height and full width,
    // travelling in a straight line toward the bubble (its top edge to the bubble's top edge), and only
    // shrinks horizontally late in the morph. The content below it is cut off from the bottom
    // (a clip, not a squash) evenly over the whole flight, down to the bubble's height minus the
    // header's, i.e. the visible rectangle ends exactly 40px tall. The panel element's translate and
    // horizontal scale are solved so its visible top-left and width land on that rectangle.
    const boxAt = (t: number) => {
        const g = morphGeomRef.current;
        if (!g) return null;
        const hh = Math.min(g.hh, g.h);
        const hs = smooth(0.55, 1, t);
        const restStart = g.h - hh, restEnd = Math.max(0, BUBBLE_SIZE - hh);
        const hc = hh + restStart + (restEnd - restStart) * t;
        const cx = g.px + g.w / 2 + (g.bx + BUBBLE_SIZE / 2 - (g.px + g.w / 2)) * t;
        const wNow = g.w + (BUBBLE_SIZE - g.w) * hs;
        const L = cx - wNow / 2, T = g.py + (g.by - g.py) * t;
        const sx = Math.max(0.001, wNow / g.w);
        return { sx, hc, hs, L, T, wNow, tx: L - g.px - (g.w / 2) * (1 - sx), ty: T - g.py };
    };
    const foldX = useTransform(foldProg, (t) => boxAt(t)?.tx ?? 0);
    const foldY = useTransform(foldProg, (t) => boxAt(t)?.ty ?? 0);
    const foldSX = useTransform(foldProg, (t) => boxAt(t)?.sx ?? 1);
    const foldClip = useTransform(foldProg, (t) => {
        const g = morphGeomRef.current;
        const box = boxAt(t);
        if (!g || !box || t <= 0) return 'none';
        const r = g.r0 + (BUBBLE_RADIUS_PX - g.r0) * box.hs;
        return `inset(0px 0px ${Math.max(0, g.h - box.hc)}px 0px round ${r / box.sx}px / ${r}px)`;
    });
    const panelOpacity = useTransform(foldProg, (t) => 1 - smooth(0.97, 1, t));
    // Never fade the bubble with `opacity`: below 1 the browser isolates it, and its backdrop-blur
    // child layers then blur only the bubble's own white tint (a milky, brighter bubble) instead of the
    // page behind. It simply appears, under the still-opaque panel, just before the panel fades out.
    const bubbleVisible = useTransform(foldProg, (t) => (t >= 0.98 ? 'visible' : 'hidden'));
    // The icon rides inside the header box (so it can never trail the panel): it keeps its offset from
    // the header's left/top, scaled with the header horizontally, and drifts to the header's centre as
    // the header shrinks into the bubble.
    const iconCenterAt = (t: number) => {
        const g = morphGeomRef.current;
        const box = boxAt(t);
        if (!g?.icon || !box) return null;
        const xOff = (g.icon.x + g.icon.w / 2 - g.px) * box.sx;
        const yOff = g.icon.y + g.icon.h / 2 - g.py;
        return {
            x: box.L + xOff * (1 - box.hs) + (box.wNow / 2) * box.hs,
            y: box.T + yOff * (1 - box.hs) + (BUBBLE_SIZE / 2) * box.hs,
            hs: box.hs,
        };
    };
    const iconFlyX = useTransform(foldProg, (t) => { const c = iconCenterAt(t); const g = morphGeomRef.current; return c && g?.icon ? c.x - g.icon.w / 2 : 0; });
    const iconFlyY = useTransform(foldProg, (t) => { const c = iconCenterAt(t); const g = morphGeomRef.current; return c && g?.icon ? c.y - g.icon.h / 2 : 0; });
    const iconFlyScale = useTransform(foldProg, (t) => 1 + (1.1 / 0.95 - 1) * (iconCenterAt(t)?.hs ?? 0));
    const ghostX = useTransform(foldProg, () => morphGeomRef.current?.bx ?? 0);
    const ghostY = useTransform(foldProg, () => morphGeomRef.current?.by ?? 0);
    useLayoutEffect(() => {
        if (!morphDir) return;
        const el = panelRef.current;
        if (!el || !panel) return;
        // Measure the untransformed layout box (a previous morph may have left a transform on it).
        const prevTransform = el.style.transform;
        el.style.transform = 'none';
        const rect = el.getBoundingClientRect();
        const iconRect = el.querySelector('[data-morph-icon]')?.getBoundingClientRect();
        const r0 = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12;
        el.style.transform = prevTransform;
        const edge = panel.bubbleEdge ?? nearestBubbleDock(rect.left + rect.width / 2, rect.top + rect.height / 2).edge;
        const along = bubbleLayoutRef.current[panel.id] ?? panel.bubbleAlong ?? nearestBubbleDock(rect.left + rect.width / 2, rect.top + rect.height / 2).along;
        const b = bubbleOverrideRef.current ?? bubbleDockPosition(edge, along);
        const icon0 = iconRect && icon ? { x: iconRect.left, y: iconRect.top, w: iconRect.width, h: iconRect.height } : null;
        morphGeomRef.current = { px: rect.left, py: rect.top, w: rect.width, h: rect.height, hh: titlebarRef.current?.offsetHeight ?? 32, bx: b.x, by: b.y, r0, icon: icon0 };
        setIconGeom(icon0);
        morphAnimRef.current?.stop();
        morphAnimRef.current = animate(morphT, morphDir === 'in' ? 1 : 0, {
            duration: MORPH_DURATION_S, ease: [0.4, 0, 0.2, 1],
            onComplete: () => { setMorphDir(null); setIconGeom(null); bubbleOverrideRef.current = null; },
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [morphDir]);
    useEffect(() => () => morphAnimRef.current?.stop(), []);
    const [isDraggingBubble, setIsDraggingBubble] = useState(false);
    const [draggedBubblePos, setDraggedBubblePos] = useState<{ x: number; y: number } | null>(null);
    const didDragBubbleRef = useRef(false);
    // The bubble is a water-drop lens (`glassDropMap.ts`) registered with the same refraction filter
    // pipeline as the glass buttons. Refraction is the expensive state, so it only shows while the
    // bubble is settled; whenever it moves, drags, morphs or is displaced it crossfades to the cheap
    // blur layer (see `.floating-panel-bubble` in glass.css).
    const glassId = `bubble-${panelId.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    const setBubbleNode = useCallback((node: HTMLButtonElement | null) => {
        bubbleNodeRef.current = node;
        if (node) registerGlassButton(glassId, node, BUBBLE_RADIUS_PX, 'drop');
        else unregisterGlassButton(glassId);
    }, [glassId]);
    const [bubbleSettled, setBubbleSettled] = useState(true);
    const bubbleAlongNow = bubbleLayout[panelId];
    useEffect(() => {
        setBubbleSettled(false);
        if (isDraggingBubble || morphDir || growing || !isBubbleMinimized) return;
        let cancelled = false;
        const settle = () => {
            if (cancelled) return;
            updateElementZoom(bubbleNodeRef.current, getPanelZoom(), lastScreenRectRef.current);
            requestDropRefractionRebuild();
            setBubbleSettled(true);
        };
        // Settled = no drag/morph and the left/top glide (a CSS transition on the bubble) has finished.
        // Waiting on the transition itself, not a fixed delay, also covers a bubble pushed aside by another.
        const raf = requestAnimationFrame(() => {
            const glides = (bubbleNodeRef.current?.getAnimations() ?? []).filter(a => a instanceof CSSTransition);
            if (glides.length === 0) { settle(); return; }
            Promise.allSettled(glides.map(a => a.finished)).then(settle);
        });
        return () => { cancelled = true; cancelAnimationFrame(raf); };
    }, [bubbleAlongNow, isDraggingBubble, morphDir, growing, isBubbleMinimized]);
    // Bubble dragged far enough to start growing the panel: measure its natural size and icon offset.
    useLayoutEffect(() => {
        if (!growing) return;
        const el = panelRef.current;
        if (!el) return;
        const prevTransform = el.style.transform;
        el.style.transform = 'none';
        const rect = el.getBoundingClientRect();
        const ir = el.querySelector('[data-morph-icon]')?.getBoundingClientRect();
        const r0 = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 12;
        el.style.transform = prevTransform;
        growSizeRef.current = { w: rect.width, h: rect.height, hh: titlebarRef.current?.offsetHeight ?? 32, r0 };
        iconLocalRef.current = ir && icon ? { dx: ir.left - rect.left, dy: ir.top - rect.top, w: ir.width, h: ir.height } : null;
        setIconGeom(iconLocalRef.current ? { x: 0, y: 0, w: iconLocalRef.current.w, h: iconLocalRef.current.h } : null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [growing]);


    // Transient per-drag state: refs, not store (nothing else reads it).
    const dragRef = useRef<{ startX: number; startY: number; startPanelX: number; startPanelY: number; startPanelWidth: number; startPanelHeight: number } | null>(null);
    const resizeRef = useRef<{ startX: number; startY: number; startW: number; startH: number; startPanelX: number; corner: ResizeCorner } | null>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const titlebarRef = useRef<HTMLDivElement>(null);
    const bodyRef = useRef<HTMLDivElement>(null);
    // Vertically undersized: the body has more content than fits its height (it scrolls). Such a panel gets the "expand to its default
    // width" button even when it was never squeezed sideways, since a scrollbar also takes width from the content.
    const [bodyOverflowing, setBodyOverflowing] = useState(false);
    useEffect(() => {
        const body = bodyRef.current;
        if (!body) return;
        const measure = () => setBodyOverflowing(body.scrollHeight > body.clientHeight + 1);
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(body);
        if (body.firstElementChild) ro.observe(body.firstElementChild);
        return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [panel?.id, panel?.height, panel?.width, panel?.minimized]);
    const xMinimizes = !!panel && !showMinimizeButton && !closeDestroysAlways && panel.minimizedVariant === 'bubble';
    // Measures the uncapped natural size after an auto-size render and shifts the panel into the frame.
    const shiftIntoFrame = useCallback(() => {
        requestAnimationFrame(() => requestAnimationFrame(() => {
            const el = panelRef.current;
            if (!el || !panel) return;
            const prevMaxW = el.style.maxWidth, prevMaxH = el.style.maxHeight;
            el.style.maxWidth = 'none'; el.style.maxHeight = 'none';
            const { width: nw, height: nh } = el.getBoundingClientRect();
            el.style.maxWidth = prevMaxW; el.style.maxHeight = prevMaxH;
            const { top, bottom, left } = getChromeVerticalBounds();
            const margin = 8;
            const availW = window.innerWidth - left - margin * 2;
            const availH = bottom - top;
            const x = Math.max(left + margin, Math.min(panel.x, window.innerWidth - margin - Math.min(nw, availW)));
            const y = Math.max(top, Math.min(panel.y, bottom - Math.min(nh, availH)));
            movePanel(panel.id, x, y, true);
        }));
    }, [panel, movePanel]);
    const handleFitDoubleClick = useCallback(() => {
        if (!panel || panel.minimized || panel.maximized) return;
        fitPanelToContent(panel.id);
        // Clear imperatively-written sizes (see the drag-end note) so 'auto' really takes effect.
        if (panelRef.current) { panelRef.current.style.width = 'auto'; panelRef.current.style.height = 'auto'; }
        shiftIntoFrame();
    }, [panel, fitPanelToContent, shiftIntoFrame]);
    const initialFitDoneRef = useRef(false);
    useEffect(() => {
        if (initialFitDoneRef.current || !panel || panel.minimized || !panel.autoWidth) return;
        initialFitDoneRef.current = true;
        shiftIntoFrame();
    }, [panel, shiftIntoFrame]);
    // Plain `overflow: auto` shows a scrollbar on sub-pixel flex/rounding overflow; only switch from
    // `hidden` once overflow exceeds a tolerance.
    const OVERFLOW_TOLERANCE_PX = 6;
    const [bodyOverflowY, setBodyOverflowY] = useState<'hidden' | 'auto'>('hidden');
    const [bodyOverflowX, setBodyOverflowX] = useState<'hidden' | 'auto'>('hidden');
    useEffect(() => {
        const el = bodyRef.current;
        if (!el) return;
        const check = () => {
            setBodyOverflowY(el.scrollHeight - el.clientHeight > OVERFLOW_TOLERANCE_PX ? 'auto' : 'hidden');
            setBodyOverflowX(el.scrollWidth - el.clientWidth > OVERFLOW_TOLERANCE_PX ? 'auto' : 'hidden');
        };
        check();
        const ro = new ResizeObserver(check);
        ro.observe(el);
        return () => ro.disconnect();
    });

    // Own zoom here, not via a per-frame `querySelectorAll` in GlassBackdropSync: cache the last
    // backdrop rect from `GLASS_BACKDROP_EVENT` (fires only on real movement). The zoom factor is
    // read fresh via `getPanelZoom()` each time; a one-time cache broke live zoom sliders.
    const lastScreenRectRef = useRef<GlassScreenRect | null>(null);
    const bubbleNodeRef = useRef<HTMLButtonElement | null>(null);
    useEffect(() => {
        const onBackdropMove = (e: Event) => {
            const rect = (e as CustomEvent<GlassScreenRect>).detail;
            lastScreenRectRef.current = rect;
            updateElementZoom(panelRef.current, getPanelZoom(), rect);
            updateElementZoom(bubbleNodeRef.current, getPanelZoom(), rect);
        };
        // A zoom-factor change alone (no pan/drag) triggers no other update path; reapply with the
        // cached rect.
        const onZoomFactorChanged = () => {
            updateElementZoom(panelRef.current, getPanelZoom(), lastScreenRectRef.current);
            updateElementZoom(bubbleNodeRef.current, getPanelZoom(), lastScreenRectRef.current);
        };
        window.addEventListener(GLASS_BACKDROP_EVENT, onBackdropMove);
        window.addEventListener(GLASS_ZOOM_CHANGED_EVENT, onZoomFactorChanged);
        return () => {
            window.removeEventListener(GLASS_BACKDROP_EVENT, onBackdropMove);
            window.removeEventListener(GLASS_ZOOM_CHANGED_EVENT, onZoomFactorChanged);
        };
    }, []);
    // Glass backdrop is one shared viewport snapshot (`--glass-backdrop`, GlassBackdropSync) sampled
    // via `background-attachment: fixed` in index.css; no per-panel rasterization.

    // A maximized panel acts as a modal: clicking outside minimizes it.
    useCloseOnOutsideClick(!!panel?.maximized, panelRef, () => {
        if (panel) toggleMinimizePanel(panel.id);
    });

    // While dragging, the `dragging` class drops the SVG displacement filter (no fast path; it
    // re-runs on every repaint) and keeps the cheap blur.
    const [dragging, setDragging] = useState(false);

    // Drag: raw mousemove only records the latest event in a ref; one rAF loop applies it by writing
    // `left`/`top` directly to the DOM (no store `set()` per frame), and `movePanel` is called once
    // on mouseup. Top is a hard clamp; left/right shrink the width proportionally past the edge,
    // recomputed from the ORIGINAL width each frame so dragging back regrows it. Crossing the 25%
    // floor minimizes mid-drag without ever committing the transient geometry, so un-minimizing
    // restores the pre-drag position/size.
    const SHRINK_FLOOR_FRACTION = 0.25;
    const handleTitleMouseDown = useCallback((e: React.MouseEvent) => {
        if (!panel || panel.maximized) return;
        e.preventDefault();
        bringPanelToFront(panel.id);
        setDragging(true);
        // Real rendered height, not `panel.height` (an autoHeight panel's stored value can differ).
        const startRect = panelRef.current?.getBoundingClientRect();
        const startPanelHeight = startRect?.height ?? panel.height;
        // Real rendered width too: an autoWidth panel's stored `width` is stale.
        const startPanelWidth = startRect?.width ?? panel.width;
        dragRef.current = { startX: e.clientX, startY: e.clientY, startPanelX: panel.x, startPanelY: panel.y, startPanelWidth, startPanelHeight };
        const dragHH = titlebarRef.current?.offsetHeight ?? 32;
        const dragR0 = panelRef.current ? parseFloat(getComputedStyle(panelRef.current).borderTopLeftRadius) || 12 : 12;
        const iconRect0 = panelRef.current?.querySelector('[data-morph-icon]')?.getBoundingClientRect();
        iconLocalRef.current = iconRect0 && startRect && icon ? { dx: iconRect0.left - startRect.left, dy: iconRect0.top - startRect.top, w: iconRect0.width, h: iconRect0.height } : null;
        setIconGeom(iconLocalRef.current ? { x: 0, y: 0, w: iconLocalRef.current.w, h: iconLocalRef.current.h } : null);
        foldCurRef.current = 0;
        let lastDragAlong: number | null = null;
        const originalWidthAtDragStart = startPanelWidth;
        const originalHeightAtDragStart = startPanelHeight;
        const latestEvRef = { current: null as MouseEvent | null };
        let finalX = panel.x, finalY = panel.y, finalWidth = startPanelWidth, finalHeight = startPanelHeight;
        let raf = 0;
        let collapsed = false;
        // `vx` (px/s) is estimated between the last two RAW mousemoves, not rAF frames, for finest resolution.
        const velocity = { lastX: e.clientX, lastT: performance.now(), vx: 0 };
        const stopListening = () => {
            cancelAnimationFrame(raf);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        const applyLatest = () => {
            const d = dragRef.current;
            const ev = latestEvRef.current;
            if (d && ev && panelRef.current) {
                const rawX = d.startPanelX + (ev.clientX - d.startX);
                // Top clamp is the header's real bottom edge.
                const { top: chromeTop, left: chromeLeft } = getChromeVerticalBounds();
                const rawY = Math.max(chromeTop, d.startPanelY + (ev.clientY - d.startY));

                const originalWidth = d.startPanelWidth;
                const minWidth = originalWidth * SHRINK_FLOOR_FRACTION;
                let x = rawX, width = originalWidth;
                // Left edge is pinned to the toolbar's right edge, not x=0.
                if (rawX < chromeLeft) {
                    width = Math.max(minWidth, originalWidth + rawX - chromeLeft);
                    x = chromeLeft;
                } else if (rawX + originalWidth > window.innerWidth) {
                    const overflow = (rawX + originalWidth) - window.innerWidth;
                    width = Math.max(minWidth, originalWidth - overflow);
                    x = window.innerWidth - width;
                }

                // Mirrors the horizontal shrink for the bottom edge (top is hard-clamped): height
                // shrinks past the footer's top edge, floored at the absolute `MIN_HEIGHT`.
                const { bottom: chromeBottom } = getChromeVerticalBounds();
                let y = rawY, height = originalHeightAtDragStart;
                if (rawY + originalHeightAtDragStart > chromeBottom) {
                    const overflowY = (rawY + originalHeightAtDragStart) - chromeBottom;
                    height = Math.max(MIN_HEIGHT, originalHeightAtDragStart - overflowY);
                    y = chromeBottom - height;
                }

                if (width <= minWidth + 0.5 && !collapsed) {
                    collapsed = true;
                    setBubbleDrag(null);
                    dragRef.current = null;
                    setDragging(false);
                    squeezeProgressMV.set(0);
                    setShowGhost(false);
                    stopListening();
                    // Forces the bubble variant regardless of the kind's minimize style; the store's
                    // x/y/width are untouched mid-shrink, so restoring lands at the pre-drag spot.
                    if (disableBubbleCollapse) closePanel(panel.id);
                    else minimizePanelAsBubble(panel.id, 'right', { x: x + width / 2, y: ev.clientY });
                    return;
                }

                // Squeeze zone: cursor proximity to the right edge, independent of the panel's box.
                const distanceToRightEdge = window.innerWidth - ev.clientX;
                if (distanceToRightEdge <= HOTZONE_WIDTH) {
                    squeezeProgressMV.set(1 - distanceToRightEdge / HOTZONE_WIDTH);
                    setShowGhost(true);
                } else {
                    squeezeProgressMV.set(0);
                    setShowGhost(false);
                }

                finalX = x; finalY = y; finalWidth = width; finalHeight = height;
                panelRef.current.style.left = `${x}px`;
                panelRef.current.style.top = `${y}px`;
                panelRef.current.style.width = `${width}px`;
                panelRef.current.style.height = `${height}px`;
                // The min-width floor must not stop an edge squeeze from narrowing the panel.
                if (width < originalWidth - 0.5) panelRef.current.style.minWidth = '0px';
                // Pass the just-written geometry: letting `updateElementZoom` call
                // `getBoundingClientRect()` right after the style writes forces a layout flush
                // every drag frame (stutter).
                updateElementZoom(panelRef.current, getPanelZoom(), lastScreenRectRef.current, { left: x, top: y, width, height });

                // Fold progress follows the cursor's distance to the edge (0 until a release would
                // really minimize), eased so it never snaps; the bubble target sits at the cursor's height.
                const foldTarget = smooth(SQUEEZE_MINIMIZE_THRESHOLD, 1, squeezeProgressMV.get());
                foldCurRef.current += (foldTarget - foldCurRef.current) * 0.3;
                if (foldTarget === 0 && foldCurRef.current < 0.001) foldCurRef.current = 0;
                if (foldCurRef.current > 0 || morphT.get() > 0) {
                    const dockP = bubbleDockPosition('right', ev.clientY - chromeTop - BUBBLE_SIZE / 2);
                    const il = iconLocalRef.current;
                    morphGeomRef.current = { px: x, py: y, w: width, h: height, hh: dragHH, bx: dockP.x, by: dockP.y, r0: dragR0, icon: il ? { x: x + il.dx, y: y + il.dy, w: il.w, h: il.h } : null };
                    morphT.set(foldCurRef.current);
                    foldTick.set(foldTick.get() ? 0 : 1);
                }
                // Other bubbles make way only while a release here would really minimize this panel.
                if (foldCurRef.current > 0.02) {
                    const along = ev.clientY - chromeTop - BUBBLE_SIZE / 2;
                    if (lastDragAlong === null || Math.abs(lastDragAlong - along) > 1) { lastDragAlong = along; setBubbleDrag({ id: panel.id, along }); }
                } else if (lastDragAlong !== null) {
                    lastDragAlong = null;
                    setBubbleDrag(null);
                }
            }
            raf = requestAnimationFrame(applyLatest);
        };
        const onMove = (ev: MouseEvent) => {
            latestEvRef.current = ev;
            const now = performance.now();
            const dt = now - velocity.lastT;
            if (dt > 0) velocity.vx = ((ev.clientX - velocity.lastX) / dt) * 1000;
            velocity.lastX = ev.clientX;
            velocity.lastT = now;
        };
        const onUp = () => {
            if (collapsed) return; // already handled + listeners already removed mid-drag
            dragRef.current = null;
            setDragging(false);
            stopListening();
            setBubbleDrag(null);
            const distanceToRightEdge = window.innerWidth - velocity.lastX;
            const squeezedPastThreshold = squeezeProgressMV.get() > SQUEEZE_MINIMIZE_THRESHOLD;
            const tossedToRightEdge = velocity.vx > TOSS_VELOCITY_PX_PER_S && distanceToRightEdge < HOTZONE_WIDTH * 1.5;
            squeezeProgressMV.set(0);
            setShowGhost(false);
            if (squeezedPastThreshold || tossedToRightEdge) {
                // Store geometry stays untouched, so restoring lands at the pre-drag geometry.
                if (disableBubbleCollapse) closePanel(panel.id);
                else minimizePanelAsBubble(panel.id, 'right', { x: finalX + finalWidth / 2, y: latestEvRef.current?.clientY ?? finalY + finalHeight / 2 });
                return;
            }
            foldCurRef.current = 0;
            if (morphT.get() > 0) animate(morphT, 0, { duration: 0.3, onComplete: () => setIconGeom(null) });
            movePanel(panel.id, finalX, finalY, false);
            // A squeezed height must flip `manualHeight`, or the next render's
            // `panel.autoHeight ? 'auto' : panel.height` regrows the panel on release.
            const heightSqueezed = finalHeight < originalHeightAtDragStart - 0.5;
            resizePanel(panel.id, finalWidth, finalHeight, heightSqueezed);
            // Record the pre-drag width so the expand button can restore it; cleared on regrow.
            const widthShrunk = finalWidth < originalWidthAtDragStart - 0.5;
            if (widthShrunk) setPanelPreShrinkWidth(panel.id, originalWidthAtDragStart);
            else setPanelPreShrinkWidth(panel.id, undefined);
            // The drag loop wrote px width/height straight to the DOM; React's own value for an
            // auto panel is still 'auto' (unchanged), so it would never overwrite them and the panel
            // would stay frozen at its drag-time size (scrolling, not following its content).
            const el = panelRef.current;
            if (el) {
                // A width squeezed at an edge keeps its px width and min-width 0 (the Expand tab restores it);
                // otherwise the panel would snap back to its natural width and hang past the screen edge.
                if (!widthShrunk) el.style.minWidth = minWidthRef.current !== undefined ? `${minWidthRef.current}px` : '';
                if (panel.autoWidth && !widthShrunk) el.style.width = 'auto';
                if (panel.autoHeight && !heightSqueezed) el.style.height = 'auto';
            }
            // Do NOT call `setPanelAutoWidth(false)` here: the 'shape-edit' panel is ONE shared
            // instance across tool tabs and nothing resets `autoWidth` on tab change, so a shrunk
            // width would leak into the next tool's content.
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        raf = requestAnimationFrame(applyLatest);
    }, [panel, movePanel, resizePanel, minimizePanelAsBubble, closePanel, disableBubbleCollapse, bringPanelToFront, setPanelPreShrinkWidth, squeezeProgressMV, showGhost]);

    const handleResizeMouseDown = useCallback((corner: ResizeCorner) => (e: React.MouseEvent) => {
        if (!panel || panel.maximized) return;
        e.preventDefault();
        e.stopPropagation();
        bringPanelToFront(panel.id);
        // Reuse `dragging` so resize gets the same perf-motivated filter drop as a move.
        setDragging(true);
        // Seed from the real DOM size: an auto-fit panel's stored width/height are stale, which
        // inverted `dy` (dragging 's' up grew the panel).
        const rect = panelRef.current?.getBoundingClientRect();
        resizeRef.current = { startX: e.clientX, startY: e.clientY, startW: rect?.width ?? panel.width, startH: rect?.height ?? panel.height, startPanelX: panel.x, corner };
        const onMove = (ev: MouseEvent) => {
            const r = resizeRef.current;
            if (!r) return;
            const dx = ev.clientX - r.startX;
            const dy = ev.clientY - r.startY;
            let w = r.startW, h = r.startH;
            if (r.corner.includes('e')) w = Math.max(MIN_WIDTH, r.startW + dx);
            // The right edge stays put, so `x` moves by however much `w` actually changed.
            if (r.corner.includes('w')) w = Math.max(MIN_WIDTH, r.startW - dx);
            // Clamp growth to the room left below the panel's top, up to the footer's top edge.
            if (r.corner.includes('s')) h = Math.min(Math.max(MIN_HEIGHT, r.startH + dy), Math.max(MIN_HEIGHT, getChromeVerticalBounds().bottom - panel.y));
            if (r.corner.includes('w')) {
                // Stop growing at the toolbar: clamp `x` at `chromeLeft` and cap `w` to match.
                const { left: chromeLeft } = getChromeVerticalBounds();
                let x = r.startPanelX + (r.startW - w);
                if (x < chromeLeft) {
                    w = Math.max(MIN_WIDTH, r.startPanelX + r.startW - chromeLeft);
                    x = chromeLeft;
                }
                movePanel(panelId, x, panel.y, false);
            }
            resizePanel(panelId, w, h, r.corner.includes('s'));
            // A manual width resize supersedes drag-shrink memory and `autoWidth`.
            if (r.corner.includes('e') || r.corner.includes('w')) {
                setPanelPreShrinkWidth(panelId, undefined);
                setPanelAutoWidth(panelId, false);
            }
        };
        const onUp = () => {
            resizeRef.current = null;
            setDragging(false);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    }, [panel, panelId, resizePanel, movePanel, bringPanelToFront, setPanelPreShrinkWidth]);

    if (!panel) return null;

    // `minimizedVariant === 'bubble'` collapses to a round bubble on the right edge.
    const showBubble = isBubbleMinimized || morphDir === 'out';
    const collapsedForLayout = panel.minimized && !morphDir && !growing;
    // Only dropped imperatively while a drag actually squeezes the panel at an edge; see the drag loop.
    const minWidthPx = panel.autoWidth && !collapsedForLayout ? Math.min(panel.defaultWidth ?? MIN_WIDTH, window.innerWidth - 24) : undefined;
    minWidthRef.current = minWidthPx;
    // Never early-return a differently-shaped tree for the bubble: React unmounts `children` (losing
    // draft state) when its tree position changes. `bubbleElement` is a sibling inside the ONE
    // shared return, so `children` stays in `.floating-panel-body` whether bubble, strip or open.
    let bubbleElement: React.ReactNode = null;
    if (showBubble) {
        const rectNow = panelRef.current?.getBoundingClientRect();
        const centerX = panel.x + (rectNow?.width ?? panel.width) / 2;
        const centerY = panel.y + (rectNow?.height ?? panel.height) / 2;
        const fallbackDock = nearestBubbleDock(centerX, centerY);
        const dockEdge: BubbleEdge = panel.bubbleEdge ?? fallbackDock.edge;
        const dockAlong = bubbleLayout[panel.id] ?? panel.bubbleAlong ?? fallbackDock.along;
        const dockPos = bubbleDockPosition(dockEdge, dockAlong);
        const bubblePos = isDraggingBubble && draggedBubblePos
            ? { x: draggedBubblePos.x - BUBBLE_SIZE / 2, y: draggedBubblePos.y - BUBBLE_SIZE / 2 }
            : (morphDir === 'out' && bubbleOverrideRef.current) || dockPos;

        // Where a panel of size w x h sits when dropped with the cursor at (cx, cy): centred
        // horizontally, with its top (the header) level with the top of the bubble, which is centred
        // on the cursor, so the content grows downward from there. Only if it would run past the
        // footer is it shifted up, as little as needed.
        const placePanelAt = (cx: number, cy: number, w: number, h: number) => {
            const { top: chromeTop, bottom: chromeBottom, left: chromeLeft } = getChromeVerticalBounds();
            const x = Math.min(Math.max(cx - w / 2, chromeLeft + 8), window.innerWidth - w - 8);
            let y = cy - BUBBLE_SIZE / 2;
            if (y + h > chromeBottom) y = chromeBottom - h;
            y = Math.min(Math.max(y, chromeTop + 8), Math.max(chromeTop + 8, chromeBottom - h));
            return { x, y };
        };

        // Plain mouse listeners, not framer's `drag`. While the bubble is pulled away from its edge
        // the panel grows out of it (progress = distance past the regrow threshold); releasing past
        // the threshold keeps it, releasing short of it docks the bubble again.
        const handleBubbleMouseDown = (e: React.MouseEvent) => {
            e.preventDefault();
            bringPanelToFront(panel.id);
            didDragBubbleRef.current = false;
            growSizeRef.current = null;
            setIsDraggingBubble(true);
            setDraggedBubblePos({ x: e.clientX, y: e.clientY });
            const startX = e.clientX, startY = e.clientY;
            const lastPosRef = { x: e.clientX, y: e.clientY };
            // Growth runs from 1.5 bubble widths away from the edge (0) to the regrow threshold (1), so the panel
            // is already full-size exactly where a release would keep it, and a bubble that is only being moved
            // around near its edge never starts to morph.
            const onMove = (ev: MouseEvent) => {
                lastPosRef.x = ev.clientX; lastPosRef.y = ev.clientY;
                if (Math.abs(ev.clientY - startY) > 3 || Math.abs(ev.clientX - startX) > 3) didDragBubbleRef.current = true;
                setDraggedBubblePos({ x: ev.clientX, y: ev.clientY });
                const near = nearestBubbleDock(ev.clientX, ev.clientY);
                // The other bubbles make way for this one, unless it is being pulled out into a panel.
                setBubbleDrag(didDragBubbleRef.current && near.distance <= BUBBLE_REGROW_DISTANCE ? { id: panel.id, along: near.along } : null);
                const span = Math.max(1, BUBBLE_REGROW_DISTANCE - BUBBLE_GROW_START_DISTANCE);
                const g = didDragBubbleRef.current ? smooth(0, 1, (near.distance - BUBBLE_GROW_START_DISTANCE) / span) : 0;
                if (g > 0 && !growingRef.current) {
                    morphAnimRef.current?.stop();
                    growingRef.current = true;
                    setGrowing(true);
                }
                const size = growSizeRef.current;
                const el = panelRef.current;
                if (growingRef.current && size && el) {
                    const pos = placePanelAt(ev.clientX, ev.clientY, size.w, size.h);
                    el.style.left = `${pos.x}px`;
                    el.style.top = `${pos.y}px`;
                    const il = iconLocalRef.current;
                    morphGeomRef.current = {
                        px: pos.x, py: pos.y, w: size.w, h: size.h, hh: size.hh,
                        bx: ev.clientX - BUBBLE_SIZE / 2, by: ev.clientY - BUBBLE_SIZE / 2, r0: size.r0,
                        icon: il ? { x: pos.x + il.dx, y: pos.y + il.dy, w: il.w, h: il.h } : null,
                    };
                    morphAnimRef.current?.stop();
                    morphAnimRef.current = animate(morphT, 1 - g, { duration: 0.12, ease: 'easeOut' });
                    foldTick.set(foldTick.get() ? 0 : 1);
                }
            };
            const onUp = () => {
                setBubbleDrag(null);
                setIsDraggingBubble(false);
                setDraggedBubblePos(null);
                window.removeEventListener('mousemove', onMove);
                window.removeEventListener('mouseup', onUp);
                if (!didDragBubbleRef.current) return;
                const near = nearestBubbleDock(lastPosRef.x, lastPosRef.y);
                if (near.distance <= BUBBLE_REGROW_DISTANCE) {
                    dockBubble(panel.id, near.edge, near.along);
                    if (growingRef.current) {
                        morphAnimRef.current?.stop();
                        morphAnimRef.current = animate(morphT, 1, {
                            duration: 0.3,
                            onComplete: () => { growingRef.current = false; setGrowing(false); setIconGeom(null); },
                        });
                    }
                    return;
                }
                // Dropped clearly away from every edge: restore with the size it had before minimizing,
                // centred under the drop point, the panel finishing its growth out of the bubble.
                const size = growSizeRef.current;
                const pos = placePanelAt(lastPosRef.x, lastPosRef.y, size?.w ?? panel.width, size?.h ?? panel.height);
                bubbleOverrideRef.current = { x: lastPosRef.x - BUBBLE_SIZE / 2, y: lastPosRef.y - BUBBLE_SIZE / 2 };
                if (panel.minimized) toggleMinimizePanel(panel.id);
                movePanel(panel.id, pos.x, pos.y, true);
                bringPanelToFront(panel.id);
                growingRef.current = false;
                setGrowing(false);
            };
            window.addEventListener('mousemove', onMove);
            window.addEventListener('mouseup', onUp);
        };

        // Tooltip opens away from the docked edge so it never clips.
        const tipSide = ({ right: 'left', left: 'right', top: 'bottom', bottom: 'top' } as const)[dockEdge];
        bubbleElement = (
            <Tip content={panel.title} side={tipSide}>
                <motion.button
                    type="button"
                    ref={setBubbleNode}
                    className={`floating-panel-bubble${pulsing ? ' floating-panel-bubble-pulse' : ''}${bubbleSettled && !morphDir && !isDraggingBubble ? ' is-settled' : ''}`}
                    data-testid={`floating-panel-bubble-${panel.kind}`}
                    onMouseDown={handleBubbleMouseDown}
                    onClick={() => {
                        // A drag past the reorder threshold must not also restore.
                        if (didDragBubbleRef.current) return;
                        onRestoreFromBubble?.();
                        bringPanelToFront(panel.id);
                        toggleMinimizePanel(panel.id);
                    }}
                    style={{
                        ['--glass-btn-filter-up' as string]: `url(#glass-btn-refraction-${glassId}-up)`,
                        // Only layout-dynamic props inline: inline background/border/boxShadow beat
                        // the `.floating-panel-bubble` glass rule even over `!important`.
                        position: 'fixed', left: bubblePos.x, top: bubblePos.y, zIndex: isDraggingBubble ? Z_BASE + 9999 : Z_BASE + panel.zIndex,
                        width: `${BUBBLE_SIZE}px`, height: `${BUBBLE_SIZE}px`, borderRadius: `${BUBBLE_RADIUS_PX}px`,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: icon ? '1.1rem' : '0.85rem', fontWeight: 700, cursor: 'grab', padding: 0,
                        visibility: bubbleVisible,
                        transition: isDraggingBubble ? 'none' : 'left 0.25s ease, top 0.25s ease',
                    }}
                >
                    <span className="floating-panel-bubble-rim" aria-hidden="true" />
                    <span style={{ display: 'inline-flex', position: 'relative', zIndex: 1, visibility: morphDir && icon ? 'hidden' : 'visible' }}>
                        {icon ?? panel.title.slice(0, 1).toUpperCase()}
                    </span>
                </motion.button>
            </Tip>
        );
    }

    return (
        <>
        {bubbleElement}
        {morphDir && (
            // The morphing panel/bubble ignore the pointer, so without this shield a click mid-animation
            // would reach the canvas behind and draw into it.
            <div aria-hidden="true" data-testid={`floating-panel-morph-shield-${panel.kind}`}
                style={{ position: 'fixed', inset: 0, zIndex: Z_BASE + 9990, background: 'transparent', pointerEvents: 'auto' }} />
        )}
        {(morphDir || showGhost || growing) && iconGeom && icon && (
            <motion.div
                aria-hidden="true"
                style={{
                    position: 'fixed', left: 0, top: 0, width: iconGeom.w, height: iconGeom.h,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.95rem',
                    pointerEvents: 'none', zIndex: Z_BASE + 9999,
                    x: iconFlyX, y: iconFlyY, scale: iconFlyScale,
                }}
            >
                {icon}
            </motion.div>
        )}
        {panel.maximized && (
            <div
                className="floating-panel-backdrop"
                data-testid={`floating-panel-backdrop-${panel.kind}`}
                style={{
                    position: 'fixed', inset: 0, zIndex: Z_BASE + panel.zIndex - 1,
                    background: 'rgba(0,0,0,0.35)',
                }}
            />
        )}
        <motion.div
            ref={panelRef}
            className={`floating-panel${pulsing ? ' floating-panel-pulse' : ''}${dragging ? ' floating-panel-dragging' : ''}`}
            data-testid={`floating-panel-${panel.kind}`}
            onMouseDownCapture={() => { onFocusSelectsTool?.(); bringPanelToFront(panel.id); }}
            style={{
                position: 'fixed',
                opacity: panelOpacity,
                x: foldX, y: foldY, scaleX: foldSX, clipPath: foldClip,
                transformOrigin: morphDir || growing || showGhost ? 'center' : 'right center',
                pointerEvents: growing ? 'none' : undefined,
                left: panel.x,
                top: panel.y,
                width: panel.autoWidth ? 'auto' : panel.width,
                minWidth: minWidthPx,
                maxWidth: (collapsedForLayout || !panel.autoWidth) ? undefined : `${Math.max(MIN_WIDTH, window.innerWidth - panel.x - 8)}px`,
                // Auto-fit height until a manual vertical resize flips `autoHeight` false; the max is
                // the room between header and footer below `panel.y`, not `100vh`.
                height: collapsedForLayout ? 'auto' : (panel.autoHeight ? 'auto' : panel.height),
                maxHeight: collapsedForLayout ? undefined
                    : `${Math.max(MIN_HEIGHT, getChromeVerticalBounds().bottom - panel.y)}px`,
                zIndex: Z_BASE + panel.zIndex,
                // Glass look lives in index.css `.floating-panel`.
                borderRadius: 'var(--glass-panel-radius)',
                // Always mounted, just hidden, so `children` never unmounts.
                display: isBubbleMinimized && !morphDir && !growing ? 'none' : 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                transition: panel.maximized ? 'left 0.15s ease, top 0.15s ease, width 0.15s ease, height 0.15s ease' : undefined,
            }}
        >
            <div
                ref={titlebarRef}
                className="floating-panel-titlebar"
                onMouseDown={handleTitleMouseDown}
                // No-op while minimized/maximized.
                onDoubleClick={handleFitDoubleClick}
                style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '4px 6px',
                    borderBottom: collapsedForLayout ? 'none' : '1px solid rgba(255,255,255,0.5)',
                    cursor: panel.maximized ? 'default' : 'move', userSelect: 'none',
                    fontSize: '0.8rem', fontWeight: 600, flexShrink: 0,
                }}
            >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '5px' }}>
                    {icon && <span data-morph-icon style={{ display: 'inline-flex', flexShrink: 0, fontSize: '0.95rem', visibility: morphDir || growing || showGhost ? 'hidden' : 'visible' }}>{icon}</span>}
                    {panel.title}
                </span>
                <div className="floating-panel-chrome-group">
                    {/* Vector icons: Unicode glyphs rendered as tofu boxes in some system fonts. */}
                    <button type="button" title={panel.maximized ? 'Restore' : 'Maximize'}
                        className="floating-panel-chrome-btn"
                        data-testid={`floating-panel-maximize-${panel.kind}`}
                        onClick={(e) => { e.stopPropagation(); toggleMaximizePanel(panel.id); }}
                        style={{ fontSize: '0.7rem', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', width: '1.3rem', height: '1.3rem' }}>
                        {panel.maximized ? <MdFilterNone /> : <MdCropSquare />}
                    </button>
                    {/* Needs `minimizedVariant: 'bubble'` too (nothing to minimize to otherwise). */}
                    {(
                        <button type="button" title="Minimize"
                            className="floating-panel-chrome-btn"
                            data-testid={`floating-panel-minimize-${panel.kind}`}
                            onClick={(e) => { e.stopPropagation(); onBeforeMinimize?.(); toggleMinimizePanel(panel.id); }}
                            style={{ fontSize: '0.8rem', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', width: '1.3rem', height: '1.3rem' }}>
                            <MdRemove />
                        </button>
                    )}
                    {/* A panel whose close would only minimize gets just the Minimize button (no X);
                        X always destroys the tool. */}
                    {!hideCloseButton && (
                        <button type="button" className="btn-close floating-panel-chrome-btn"
                            title="Close" aria-label="Close"
                            data-testid={`floating-panel-close-${panel.kind}`}
                            onClick={(e) => { e.stopPropagation(); onBeforeClose?.(); closePanel(panel.id); }}
                            style={{ fontSize: '0.55rem', width: '1.3rem', height: '1.3rem', padding: 0 }} />
                    )}
                </div>
            </div>
            {
                // Always rendered, hidden via `display:none` while minimized, so `children` keeps its
                // state. `flex: 1` collapses to zero height under an `auto`-height parent, so
                // auto-fit uses a plain block and `flex: 1` applies only with a fixed height.
                <div className="floating-panel-body" ref={bodyRef}
                    style={{ display: collapsedForLayout ? 'none' : undefined, flex: panel.autoHeight ? '0 1 auto' : 1, minHeight: 0, overflowY: bodyOverflowY, overflowX: bodyOverflowX, padding: '8px', position: 'relative' }}>
                    {children}
                </div>
            }
            {!collapsedForLayout && !panel.maximized && (
                <>
                    <div onMouseDown={handleResizeMouseDown('se')}
                        style={{ position: 'absolute', right: 0, bottom: 0, width: '14px', height: '14px', cursor: 'nwse-resize' }} />
                    <div onMouseDown={handleResizeMouseDown('e')}
                        style={{ position: 'absolute', right: 0, top: '24px', bottom: '14px', width: '6px', cursor: 'ew-resize' }} />
                    <div onMouseDown={handleResizeMouseDown('s')}
                        style={{ position: 'absolute', left: 0, right: '14px', bottom: 0, height: '6px', cursor: 'ns-resize' }} />
                    <div onMouseDown={handleResizeMouseDown('sw')}
                        style={{ position: 'absolute', left: 0, bottom: 0, width: '14px', height: '14px', cursor: 'nesw-resize' }} />
                    <div onMouseDown={handleResizeMouseDown('w')}
                        style={{ position: 'absolute', left: 0, top: '24px', bottom: '14px', width: '6px', cursor: 'ew-resize' }} />
                </>
            )}
            {/* Expand overlay, shown only while a drag-shrink left the panel narrower than its
                pre-drag width; a glass tab straddling the left border (`translate(-40%, -50%)`). */}
            {!collapsedForLayout && !panel.maximized && (panel.preShrinkWidth ?? (bodyOverflowing ? panel.defaultWidth : undefined)) !== undefined && (panel.preShrinkWidth ?? panel.defaultWidth) > panel.width + 0.5 && (
                <button type="button"
                    title="Expand to natural width"
                    aria-label="Expand to natural width"
                    id={`floating-panel-expand-${panel.kind}`}
                    data-testid={`floating-panel-expand-${panel.kind}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        const el = panelRef.current;
                        if (el) { el.style.width = 'auto'; el.style.minWidth = minWidthRef.current !== undefined ? `${minWidthRef.current}px` : ''; }
                        // A panel that was never squeezed has no remembered natural width: its default width is the target then.
                        if (panel.preShrinkWidth === undefined) setPanelPreShrinkWidth(panel.id, Math.min(panel.defaultWidth, window.innerWidth - 16));
                        restoreNaturalWidth(panel.id);
                    }}
                    style={{
                        position: 'absolute', left: 0, top: '50%', transform: 'translate(-40%, -50%)',
                        width: '1.3rem', height: '2.4rem', padding: 0, zIndex: 5,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        borderRadius: '0 10px 10px 0',
                        border: '1px solid var(--glass-form-border)', borderLeft: 'none',
                        background: 'var(--glass-form-bg)',
                        backdropFilter: 'blur(var(--glass-widget-blur))',
                        WebkitBackdropFilter: 'blur(var(--glass-widget-blur))',
                        boxShadow: 'inset 0.5px 1px 0 rgba(255,255,255,0.6), inset -0.5px -1px 0 rgba(0,0,0,0.25), 1px 1px 3px rgba(0,0,0,0.25)',
                        color: 'var(--glass-form-text)', cursor: 'pointer', fontSize: '0.7rem',
                    }}>
                    ◀
                </button>
            )}
        </motion.div>
        {/* Ghost preview of the eventual bubble, shown while dragging through the squeeze zone. */}
        {showGhost && (
            <motion.div
                aria-hidden="true"
                style={{
                    position: 'fixed', left: 0, top: 0, x: ghostX, y: ghostY,
                    width: `${BUBBLE_SIZE}px`, height: `${BUBBLE_SIZE}px`, borderRadius: `${BUBBLE_RADIUS_PX}px`,
                    // Glass droplet resting at the screen edge, like the real bubble it becomes: soft rim
                    // highlight, inner sheen and a drop shadow, no dashed "UI" outline.
                    border: '1px solid rgba(255,255,255,0.65)',
                    background: 'radial-gradient(circle at 32% 28%, rgba(255,255,255,0.75), rgba(255,255,255,0.25) 45%, rgba(120,160,255,0.22) 100%)',
                    backdropFilter: 'blur(6px)',
                    boxShadow: '0 6px 18px rgba(0,0,0,0.22), inset 0 -3px 6px rgba(80,120,255,0.25), inset 0 2px 3px rgba(255,255,255,0.8)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontSize: icon ? '1.1rem' : '0.85rem', fontWeight: 700, pointerEvents: 'none',
                    zIndex: Z_BASE + 9998,
                    visibility: bubbleVisible,
                }}
            >
                <span style={{ visibility: icon ? 'hidden' : 'visible' }}>{icon ?? panel.title.slice(0, 1).toUpperCase()}</span>
            </motion.div>
        )}
        {/* Edge "pull": a soft glow along the right edge that strengthens as the panel nears it. */}
        {showGhost && (
            <motion.div
                aria-hidden="true"
                style={{
                    position: 'fixed', right: 0, top: 0, bottom: 0, width: '70px', pointerEvents: 'none',
                    zIndex: Z_BASE + 9997,
                    background: 'linear-gradient(to left, rgba(120,160,255,0.35), rgba(120,160,255,0))',
                    opacity: ghostOpacity,
                }}
            />
        )}
        </>
    );
};

export default FloatingPanel;

import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { ShapeId, ShapesDict, SelectedShapeEntry } from '../../../types';

export interface AmbiguousCandidate {
    id: ShapeId;
    label: string;
}

export interface UseAmbiguousRightClickArgs {
    elementToShapeIdRef: RefObject<WeakMap<object, ShapeId>>;
    shapes: ShapesDict;
    selectShapes: (e: MouseEvent, selectedShapeIdPoints: SelectedShapeEntry[]) => void;
    /** Called once a candidate is picked (or the check found <2 candidates and did nothing) --
     *  lets the caller chain into its own normal right-click behavior (e.g. opening the existing
     *  copy/cut/paste context menu) at the same screen position. */
    onResolved?: (x: number, y: number) => void;
    /** Hovering a candidate row hovers its shape on the canvas (-1 clears). */
    setHoveredShapeId?: (id: ShapeId | number) => void;
}

/** ROADMAP ("if right clicked in the canvas: when there are multiple clickable instances
 *  closeby... it should open the dropdown menu with offering the decision between what could
 *  have been meant with the click") -- a first draft, scoped to the single most common and
 *  clearly-valuable case: two or more SHAPES overlapping at (or immediately around) the
 *  right-click point, where today's click resolution always silently picks whichever one happens
 *  to be topmost in z-order. Vertex/anchor points, bbox transform handles, and offset-triple
 *  pick-points (also named in the original ask) are NOT covered by this first draft -- they only
 *  render while something is already selected/being edited, a materially different, smaller-scope
 *  problem than "which of several overlapping shapes did you mean," and are flagged here rather
 *  than silently left out.
 *
 *  Detection uses the browser's own `document.elementsFromPoint` (returns every element stacked
 *  at a pixel, in z-order) sampled at the click point plus a small ring of nearby offsets, instead
 *  of reimplementing polygon-distance hit-testing in SVG space -- simpler, and correct across any
 *  zoom/pan/rotation for free since the browser has already resolved the real rendered geometry to
 *  screen pixels. Each hit DOM element is resolved to a shape id via the SAME
 *  `elementToShapeIdRef` WeakMap the app's one delegated hover/click listener already uses
 *  (`Selection/useShapeHoverAndClick.ts`), so this stays consistent with how "which shape is this
 *  element" is answered everywhere else. */
export function useAmbiguousRightClick({ elementToShapeIdRef, shapes, selectShapes, onResolved, setHoveredShapeId }: UseAmbiguousRightClickArgs) {
    // The right-click handler is registered once and would otherwise read the shapes (their names) from an old render.
    const shapesRef = useRef(shapes);
    shapesRef.current = shapes;
    const [ambiguousMenu, setAmbiguousMenu] = useState<{ x: number; y: number; candidates: AmbiguousCandidate[] } | null>(null);
    const ambiguousMenuRef = useRef<HTMLDivElement | null>(null);
    const highlightedNodeRef = useRef<Element | null>(null);

    useEffect(() => {
        if (!ambiguousMenu) return;
        const close = (e: Event) => {
            if (ambiguousMenuRef.current && ambiguousMenuRef.current.contains(e.target as Node)) return;
            setAmbiguousMenu(null);
        };
        window.addEventListener('mousedown', close);
        window.addEventListener('keydown', close);
        return () => { window.removeEventListener('mousedown', close); window.removeEventListener('keydown', close); };
    }, [ambiguousMenu]);

    const resolveShapeId = (el: Element | null): ShapeId | null => {
        let node: Element | null = el;
        while (node) {
            const id = elementToShapeIdRef.current.get(node);
            if (id) return id;
            node = node.parentElement;
        }
        return null;
    };

    const findNearbyShapeCandidates = (clientX: number, clientY: number): ShapeId[] => {
        // A small ring of sample offsets around the exact click point approximates "closeby"
        // (not just the exact pixel) using the browser's own stacking-order hit-testing, rather
        // than a real geometric radius in SVG space -- a pragmatic first-draft approximation, not
        // a precise closeness metric.
        const RADIUS_PX = 10;
        const offsets: [number, number][] = [
            [0, 0], [RADIUS_PX, 0], [-RADIUS_PX, 0], [0, RADIUS_PX], [0, -RADIUS_PX],
            [RADIUS_PX, RADIUS_PX], [-RADIUS_PX, -RADIUS_PX], [RADIUS_PX, -RADIUS_PX], [-RADIUS_PX, RADIUS_PX],
        ];
        const found = new Set<ShapeId>();
        for (const [dx, dy] of offsets) {
            const els = document.elementsFromPoint(clientX + dx, clientY + dy);
            for (const el of els) {
                const id = resolveShapeId(el);
                if (id) found.add(id);
            }
        }
        return [...found];
    };

    /** Call from the canvas's own onContextMenu handler, BEFORE any other right-click behavior.
     *  Returns true if it found 2+ nearby shape candidates and opened the disambiguation menu
     *  (caller should skip its own normal right-click handling for this event); false otherwise
     *  (0 or 1 candidate -- proceed exactly as before). */
    const handlePossibleAmbiguousRightClick = (e: MouseEvent): boolean => {
        const ids = findNearbyShapeCandidates(e.clientX, e.clientY);
        if (ids.length < 2) return false;
        e.preventDefault();
        const candidates = ids.map(id => ({ id, label: shapesRef.current[id]?.label || id }));
        setAmbiguousMenu({ x: e.clientX, y: e.clientY, candidates });
        return true;
    };

    const clearHighlight = () => {
        if (highlightedNodeRef.current) {
            highlightedNodeRef.current.classList.remove('ambiguous-click-preview');
            highlightedNodeRef.current = null;
        }
        setHoveredShapeId?.(-1);
    };

    /** Hovering a candidate row temporarily outlines the real canvas element it refers to, so the
     *  user can confirm before clicking (per the ROADMAP's own ask). */
    const previewCandidate = (id: ShapeId) => {
        clearHighlight();
        setHoveredShapeId?.(id);
        const node = shapesRef.current[id]?.shapeInstance.node as Element | undefined;
        if (node) {
            node.classList.add('ambiguous-click-preview');
            highlightedNodeRef.current = node;
        }
    };

    const pickCandidate = (id: ShapeId, x: number, y: number) => {
        clearHighlight();
        selectShapes(new MouseEvent('contextmenu'), [[id, [], []]]);
        setAmbiguousMenu(null);
        onResolved?.(x, y);
    };

    return {
        ambiguousMenu, ambiguousMenuRef, handlePossibleAmbiguousRightClick,
        previewCandidate, clearHighlight, pickCandidate,
    };
}
